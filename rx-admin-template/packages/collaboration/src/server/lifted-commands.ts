/**
 * @fileoverview 阶段 C 的命令入口经平台引擎执行 13 种上移命令（ADMIN-US-290 阶段 C，构建计划 C1～C3、C6、C15、§4、§5），阶段 E2 删掉。
 *
 * 这一步（S2）先落纯的部分，还没有接线：
 * - {@link liftedExtension}：包在常设扩展（`team-extension.ts`）外面，记下这次请求里平台交出的事件（收尾写审计、通知与回执用），最后
 *   一次重试时把跨工作台的商品标识冲突换成可读的拒绝（现行的 `publishRejection()`）；
 * - {@link oncePerCommand}：一条 Admin 命令经平台的几步执行时（草稿送审、改状态为待审核），`pull_meta` 的修订号只加一次，与 Admin
 *   现行的编号一致（C6）。
 *
 * 命令入口本身（守卫预检、翻译、平台调用、收尾）在 S5 接上。
 */
import type { TeamCommandEvent, TeamCommitPartition, TeamServerExtension } from '@aiao/rx-plugin-team/server';
import { adminKey, type AdminAppStore } from './team-app-store.js';
import { adminRefusal } from './team-errors.js';
import type { PullMeta } from './team-rules.js';

/** 一次请求（一次尝试）的范围：平台交出的事件记在这里；是不是最后一次重试。 */
export interface LiftedScope {
  readonly events: TeamCommandEvent[];
  readonly lastAttempt: boolean;
}

/**
 * 包在常设扩展外面的阶段 C 扩展：钩子都委托给常设扩展；`afterCommand` 成功之后记下事件；`mapError` 在最后一次重试时把常设扩展交给
 * 重试的跨工作台商品标识冲突换成 `invalid`「商品的记录标识已被别的工作台占用」（详情 `reason: 'id-taken'`，同现行）。
 *
 * @param permanent - 常设扩展
 * @param scope - 这次请求的范围
 * @returns 交给平台引擎的扩展
 */
export function liftedExtension(
  permanent: TeamServerExtension<AdminAppStore>,
  scope: LiftedScope
): TeamServerExtension<AdminAppStore> {
  return {
    ...permanent,
    afterCommand: async (context, event) => {
      const effects = await permanent.afterCommand?.(context, event);
      scope.events.push(event);
      return effects;
    },
    mapError: error => {
      const mapped = permanent.mapError?.(error) ?? null;
      if (mapped !== 'transient' || !scope.lastAttempt) return mapped;
      return adminRefusal('invalid', '商品的记录标识已被别的工作台占用', { reason: 'id-taken' });
    }
  };
}

/**
 * 一条 Admin 命令范围内的 Admin 存储：`pull_meta` 的修订号相对这条命令开始时（这条命令里新建的 PR 是它建出时）至多加一，当前预览与
 * 订阅者取最后一次写入的；别的读写原样委托。每条 Admin 命令新包一个。
 *
 * @param store - 这个事务的 Admin 存储（可写）
 * @returns 包过的存储
 */
export function oncePerCommand(store: AdminAppStore): AdminAppStore {
  const baselines = new Map<string, number>();
  const baselineOf = async (partition: TeamCommitPartition, pullId: string, meta: PullMeta) => {
    const key = adminKey(partition, pullId);
    const known = baselines.get(key);
    if (known !== undefined) return known;
    const existing = (await store.pullMeta(partition, [pullId]))[pullId];
    const baseline = existing === undefined ? meta.revision : existing.revision;
    baselines.set(key, baseline);
    return baseline;
  };
  return {
    workbench: partition => store.workbench(partition),
    schema: (partition, version) => store.schema(partition, version),
    tasks: (partition, taskIds) => store.tasks(partition, taskIds),
    pullIdsOf: (partition, sourceRef) => store.pullIdsOf(partition, sourceRef),
    memberUsage: (partition, userId) => store.memberUsage(partition, userId),
    pullMeta: (partition, pullIds) => store.pullMeta(partition, pullIds),
    candidateMeta: (partition, candidateIds) => store.candidateMeta(partition, candidateIds),
    reviewMeta: (partition, pullId) => store.reviewMeta(partition, pullId),
    threads: (partition, pullIds) => store.threads(partition, pullIds),
    registerTask: (partition, task) => store.registerTask(partition, task),
    addVersionAuthor: (partition, taskId, userId) => store.addVersionAuthor(partition, taskId, userId),
    putPullMeta: async (partition, pullId, meta) => {
      const baseline = await baselineOf(partition, pullId, meta);
      await store.putPullMeta(partition, pullId, { ...meta, revision: Math.min(meta.revision, baseline + 1) });
    },
    putCandidateMeta: (partition, candidateId, meta) => store.putCandidateMeta(partition, candidateId, meta),
    putReviewMeta: (partition, pullId, seq, meta) => store.putReviewMeta(partition, pullId, seq, meta),
    addUsage: (partition, usage, member) => store.addUsage(partition, usage, member),
    appendChanges: (partition, log) => store.appendChanges(partition, log),
    newId: () => store.newId()
  };
}
