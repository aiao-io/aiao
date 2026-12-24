import { MAIN_BRANCH_ID } from '@aiao/rx';
import { toRemoteFromChangeId } from './branch-change-id.js';
import { assertSyncOnMainCheckout } from './sync-manager.utils.js';
import type { SyncManager } from './SyncManager.js';

export interface PushBranchResult {
  synced: number;
  skipped: string[];
  /**
   * 分叉点变更还没有 `remoteId`，本次只能带 `fromChangeId: null` 上行。
   *
   * 调用方应在实体变更推送完成、分叉点拿到 `remoteId` 之后重推一次分支，
   * 把远端那一行补全。
   */
  forkPointPending: boolean;
}

/**
 * 将当前激活分支推送到远程
 *
 * 规则:
 * 1. 不推送根分支（{@link MAIN_BRANCH_ID}）
 * 2. 不修改远程分支的 activated 属性（由 SQL 函数保证）
 * 3. `fromChangeId` 翻译成远端 id 后再上行（见 {@link toRemoteFromChangeId}）
 */
export async function pushBranch(sm: SyncManager): Promise<PushBranchResult> {
  assertSyncOnMainCheckout(sm.rx.worktreeTableSet, 'push');
  const branch = await sm.getCurrentBranch();
  assertSyncOnMainCheckout(sm.rx.worktreeTableSet, 'push', branch);
  if (!branch || branch.id === MAIN_BRANCH_ID) {
    return { synced: 0, skipped: branch ? [MAIN_BRANCH_ID] : [], forkPointPending: false };
  }

  const { adapter: remoteAdapter } = await sm.getRemoteRepositories();

  if (!remoteAdapter.pushBranches) {
    return { synced: 0, skipped: [], forkPointPending: false };
  }

  const { adapter: localAdapter, branchRepository, changeRepository } = await sm.getLocalRepositories();

  // 本地 change id 对远端毫无意义，必须翻译成 remoteId 再上行。
  // 分叉点还没推上去时只能发 null（远端此刻确实不知道这个分叉点），并把这件事报给调用方。
  const localFromChangeId = branch.fromChangeId ?? null;
  const remoteFromChangeId =
    localFromChangeId === null ? null : await toRemoteFromChangeId(changeRepository, localFromChangeId);
  const forkPointPending = localFromChangeId !== null && remoteFromChangeId === null;

  const branchData: Record<string, unknown> = {
    id: branch.id,
    fromChangeId: remoteFromChangeId,
    local: branch.local,
    remote: true,
    parentId: branch.parentId
  };

  // 推完要在本地记 `remote`：本地还写不进去就不发。已经记过的没有要写的，照发
  if (!branch.remote) await localAdapter.assertStorageWritable?.();
  assertSyncOnMainCheckout(sm.rx.worktreeTableSet, 'push');
  const result = await remoteAdapter.pushBranches([branchData]);

  // 推送成功后更新本地分支的 remote 标记
  if (result.synced > 0 && !branch.remote) {
    await branchRepository.update(branch, { remote: true, updatedAt: new Date() });
  }

  return { ...result, forkPointPending };
}
