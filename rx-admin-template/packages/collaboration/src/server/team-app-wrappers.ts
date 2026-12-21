/**
 * @fileoverview 一条 Admin 命令范围内的 Admin 存储包装（ADMIN-US-290 阶段 C 起，阶段 E2 挂在平台命令入口的命令扩展上）：
 * - {@link oncePerCommand}：经平台几步执行的一条命令里，`pull_meta` 的修订号（Admin 的编号）只加一次；
 * - {@link deferredUsage}：用量不在平台那一步里累加，交给收尾在写回的最后几条语句里按上限条件累加。
 */
import type { TeamCommitPartition } from '@aiao/rx-plugin-team/server';
import type { QuotaLimits } from '../model.js';
import { adminKey, type AdminAppStore } from './team-app-store.js';
import type { PullMeta } from './team-rules.js';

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
    lockPullMeta: (partition, pullIds) => store.lockPullMeta(partition, pullIds),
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
    addUsage: (partition, usage, member, cap) => store.addUsage(partition, usage, member, cap),
    appendChanges: (partition, log) => store.appendChanges(partition, log),
    newId: () => store.newId()
  };
}

/** 一条 Admin 命令里累下的用量（{@link deferredUsage}）：主干版本数、存储、各写入者的分支用量与推送通过配额判定时的上限。 */
export interface UsageHolder {
  versions: number;
  storage: number;
  readonly members: Record<string, { versions: number; bytes: number }>;
  cap: QuotaLimits | null;
}

/**
 * 一条 Admin 命令范围内的 Admin 存储：用量不在平台那一步里累加，记在 `holder` 里，由收尾在写回的最后几条语句里按上限条件累加（写入者的
 * 分支用量、版本行，同 Admin 专属命令的写回 `pg-workspace.ts`）：并发的写入先提交、累加之后越线即以 `limit` 整笔回滚，越过 80% 按版本行
 * 那条语句带回的前后值判定。行锁因此只覆盖提交本身，同一成员推送不同的分支、合并与推送彼此不在用量行上排队。
 *
 * @param store - 这个事务的 Admin 存储（可写）
 * @param holder - 这条命令累下的用量
 * @returns 包过的存储
 */
export function deferredUsage(store: AdminAppStore, holder: UsageHolder): AdminAppStore {
  return {
    ...bound(store),
    addUsage: (_partition, usage, member, cap) => {
      holder.versions += usage.versions;
      holder.storage += usage.storage;
      if (member !== null) {
        const mine = holder.members[member.userId] ?? { versions: 0, bytes: 0 };
        holder.members[member.userId] = { versions: mine.versions + member.versions, bytes: mine.bytes + member.bytes };
      }
      if (cap !== undefined && cap !== null) holder.cap = cap;
      return Promise.resolve(null);
    }
  };
}

/** 存储的方法绑在它自己身上（类的方法展开之后不带 `this`）。 */
function bound(store: AdminAppStore): AdminAppStore {
  return {
    workbench: partition => store.workbench(partition),
    schema: (partition, version) => store.schema(partition, version),
    tasks: (partition, taskIds) => store.tasks(partition, taskIds),
    pullIdsOf: (partition, sourceRef) => store.pullIdsOf(partition, sourceRef),
    memberUsage: (partition, userId) => store.memberUsage(partition, userId),
    pullMeta: (partition, pullIds) => store.pullMeta(partition, pullIds),
    lockPullMeta: (partition, pullIds) => store.lockPullMeta(partition, pullIds),
    candidateMeta: (partition, candidateIds) => store.candidateMeta(partition, candidateIds),
    reviewMeta: (partition, pullId) => store.reviewMeta(partition, pullId),
    threads: (partition, pullIds) => store.threads(partition, pullIds),
    registerTask: (partition, task) => store.registerTask(partition, task),
    addVersionAuthor: (partition, taskId, userId) => store.addVersionAuthor(partition, taskId, userId),
    putPullMeta: (partition, pullId, meta) => store.putPullMeta(partition, pullId, meta),
    putCandidateMeta: (partition, candidateId, meta) => store.putCandidateMeta(partition, candidateId, meta),
    putReviewMeta: (partition, pullId, seq, meta) => store.putReviewMeta(partition, pullId, seq, meta),
    addUsage: (partition, usage, member, cap) => store.addUsage(partition, usage, member, cap),
    appendChanges: (partition, log) => store.appendChanges(partition, log),
    newId: () => store.newId()
  };
}
