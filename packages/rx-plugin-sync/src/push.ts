import {
  AiaoRxError,
  AiaoRxPartialSyncError,
  PushOptions,
  PushResult,
  SyncBeginEvent,
  SyncCompleteEvent,
  SyncErrorEvent
} from '@aiao/rx';
import { BulkSyncOptions } from './bulk-sync.js';
import { pushBranch } from './push-branch.js';
import type { SyncManager } from './SyncManager.js';

/**
 * Push 功能实现
 *
 * 将本地未同步的变更推送到远程
 * 先同步分支数据，再使用 bulkSync 批量推送所有 repositories
 *
 * @param sm - SyncManager 实例
 * @param options - Push 选项
 * @returns Push 结果
 */
export async function push(sm: SyncManager, options?: PushOptions): Promise<PushResult> {
  const rx = sm.rx;

  // 验证远程适配器配置
  const remoteAdapterName = rx.config.sync?.remote?.adapter;
  if (!remoteAdapterName) {
    throw new AiaoRxError('Remote adapter not configured.');
  }

  // 触发同步开始事件
  rx.dispatchEvent(new SyncBeginEvent('push'));

  try {
    // 先同步分支数据到远程（确保远程有该分支后再推送实体数据）
    const branchPush = await pushBranch(sm);

    // 使用 bulkSync 批量推送
    const bulkOptions: BulkSyncOptions = {
      operation: 'push',
      repositories: options?.repositoryFilter?.map(item => {
        if (typeof item === 'string') {
          return { namespace: 'public', entity: item };
        }
        return item;
      }),
      ...(options?.batchSize === undefined ? {} : { push: { batchSize: options.batchSize } })
    };

    const bulkResult = await sm.bulkSyncInSession(bulkOptions);

    // 汇总结果
    const pushResult: PushResult = {
      pushed: 0,
      rejected: 0,
      failed: 0,
      compacted: 0,
      originalCount: 0,
      failures: []
    };

    for (const result of bulkResult.results) {
      // 失败仓库自己已提交的进度也要累加 —— 它藏在 `AiaoRxPartialSyncError.result` 里，
      // 被 bulkSync 原样挂在 `result.result` 上（见 syncSingleRepository）。
      // 与 pull.ts 同口径。
      const repoResult = result.result?.pushResult;
      if (repoResult) {
        pushResult.pushed += repoResult.pushed;
        pushResult.rejected += repoResult.rejected;
        pushResult.failed += repoResult.failed;
        pushResult.compacted += repoResult.compacted;
        pushResult.originalCount += repoResult.originalCount;
      }

      if (result.success) continue;

      // 失败**不折算成 failed += 1**：failed 的单位是变更条数，混进仓库计数会破坏
      // `originalCount = pushed + failed + rejected + compacted`。失败结构化保留在 failures 里。
      const failure =
        result.error ??
        new AiaoRxError(`Repository push failed: ${result.repository.namespace}:${result.repository.entity}`);
      pushResult.failures.push({
        repository: result.repository,
        // 嵌套的 partial error 解包成根因，避免调用方拿到「错误里套错误」（与 pull.ts 同口径）
        error: failure instanceof AiaoRxPartialSyncError ? failure.cause : failure
      });
    }

    // 分叉点在本轮推送前还没有 remoteId 时，上一步只能带 null 上行。
    // 实体变更推完后分叉点已拿到 remoteId，补推一次把远端那一行补全。
    // 被拒也算有了结果：分叉点改用它前面收下的那一条。
    if (branchPush.forkPointPending && pushResult.pushed + pushResult.rejected > 0) {
      await pushBranch(sm);
    }

    // 触发同步完成事件
    rx.dispatchEvent(new SyncCompleteEvent('push', pushResult));

    return pushResult;
  } catch (error) {
    // 触发同步错误事件
    rx.dispatchEvent(new SyncErrorEvent('push', error as Error));
    throw error;
  }
}
