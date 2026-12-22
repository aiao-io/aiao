import {
  demand,
  type Commit,
  type Environment,
  type QuotaItem,
  type QuotaLimits,
  type QuotaSettings,
  type Workspace,
  type WorkspaceUsage
} from '../model.js';
import { nearLimitRatio, quotaLimits } from '../quota-limits.js';
import type { Effects } from './plan.js';

/**
 * 工作台的配额与用量（ADMIN-US-248，契约 C10）：主干版本数（主干第一父链上的版本个数，只经合并增长）与存储（已接受版本的修改单元内容字节数
 * 累计），以及每名成员的分支用量份额（他写入的分支版本个数与字节数，份额是两项配额的同一比例）。用量只增不减（C09：版本不删）。
 *
 * @remarks
 * 判定只在写入新版本的命令里（上传、另存为新分支、接替登记），在接受版本链之前，三项依次：存储——本次写入之后超过即拒；写入者的分支用量——
 * 本次写入之后版本数或字节数超过份额即拒；主干版本数——已达配额时不再接受新的上传。都以 `limit` 拒绝，详情写明哪一项、用量与配额。
 * 合并（含批准并合并、自动合并与一键合并）不判定：它不带入新的上传内容，用量因此可以略超 100%。这里的判定按事务内读到的用量做快速失败；
 * 并发写入同时越线时的硬上限由 PostgreSQL 写回的条件累加兜住（`pg-workspace.ts`），引擎经 {@link Effects} 的 `quota` 把这次的上限交给它。
 */

/** 部署级默认配额（部署手册写明的值）：主干版本数 5 万、存储 1 GiB、每名成员 20% 的份额、超过 1 万个主干版本时提示首次载入要下载全部历史。 */
export const defaultQuota: QuotaSettings = Object.freeze({
  versions: 50_000,
  storage: 1024 ** 3,
  share: 20,
  historyHint: 10_000
});

const encoder = new TextEncoder();
/** 量过的变更：版本写下就不变，一次上传里配额、写附表与用量各要一次，上万条变更不各拼一遍文本。 */
const measured = new WeakMap<readonly unknown[], number>();
/**
 * 版本的存储字节数：修改单元按 JSON 序列化后的 UTF-8 字节数（不含索引、审计与回执）。同一份变更只量一次。
 *
 * @param commit - 版本（平台交换记录）
 * @returns 字节数
 */
export function commitBytes({ units }: { readonly units: readonly unknown[] }): number {
  const bytes = measured.get(units) ?? encoder.encode(JSON.stringify(units)).length;
  measured.set(units, bytes);
  return bytes;
}

/**
 * 写入新版本之前的配额判定（三项依次，见文件说明），只判不写：平台扩展的 `beforeUpload` 在引用锁之下用它（ADMIN-US-290，
 * `team-rules.ts`），引擎的 {@link assertQuota} 也用它。只计这次真正新增的版本（重发已接受的版本不重复计）。
 *
 * @param state - 带配额覆盖值、用量与写入者分支用量的状态
 * @param userId - 写入者
 * @param commits - 这次新增的版本
 * @param settings - 部署级默认值
 * @returns 这次生效的上限（写回据此做条件累加）
 */
export function quotaGuard(
  state: Pick<Workspace, 'quota' | 'usage' | 'memberUsage'>,
  userId: string,
  commits: readonly { readonly units: readonly unknown[] }[],
  settings: QuotaSettings
): QuotaLimits {
  const limits = quotaLimits(state, settings);
  const bytes = commits.reduce((sum, commit) => sum + commitBytes(commit), 0);
  const mine = state.memberUsage[userId] ?? { versions: 0, bytes: 0 };
  const refuse = (item: QuotaItem, used: number, quota: number) =>
    demand(false, 'limit', '超过工作台的配额', { item, used, quota });
  if (state.usage.storage + bytes > limits.storage) refuse('storage', state.usage.storage, limits.storage);
  if (mine.versions + commits.length > limits.memberVersions)
    refuse('member-versions', mine.versions, limits.memberVersions);
  if (mine.bytes + bytes > limits.memberBytes) refuse('member-bytes', mine.bytes, limits.memberBytes);
  if (state.usage.versions >= limits.versions) refuse('versions', state.usage.versions, limits.versions);
  return limits;
}

/**
 * 写入新版本之前的配额判定（{@link quotaGuard}）。通过时把这次的上限记进 `effects.quota`，写回据此做条件累加。
 *
 * @param state - 局部状态（带用量与写入者的分支用量）
 * @param userId - 写入者
 * @param commits - 这次新增的版本
 * @param settings - 部署级默认值
 * @param effects - 要落到存储的效果
 */
export function assertQuota(
  state: Workspace,
  userId: string,
  commits: readonly Commit[],
  settings: QuotaSettings,
  effects: Effects
): void {
  effects.quota = quotaGuard(state, userId, commits, settings);
}

/**
 * 记下这次写入的用量：工作台的存储加上新版本的字节数；分支上的版本另计入写入者的分支用量，主干上的合并版本计入主干版本数。
 *
 * @param state - 局部状态（引擎的副本）
 * @param commits - 这次新增的版本
 * @param branch - 写入者（分支上的版本）；合并版本为 null
 */
export function recordUsage(state: Workspace, commits: readonly Commit[], branch: string | null): void {
  const bytes = commits.reduce((sum, commit) => sum + commitBytes(commit), 0);
  state.usage = {
    versions: state.usage.versions + (branch === null ? commits.length : 0),
    storage: state.usage.storage + bytes
  };
  if (branch === null) return;
  const mine = state.memberUsage[branch] ?? { versions: 0, bytes: 0 };
  state.memberUsage[branch] = { versions: mine.versions + commits.length, bytes: mine.bytes + bytes };
}

/**
 * 越过 80% 时的通知（契约 C07 的通知清单）：某一项由低于 80% 变为不低于 80% 时，给工作台里持有 manage 的有效成员各写一条「用量接近上限」，
 * 含触发越线的那一位（这条通知说的是工作台的状态，不是对某人这一步的回应）。详情带越线项、用量与配额，没有变更请求。
 *
 * @param state - 局部状态（引擎的副本，用量已更新）
 * @param before - 命令执行之前的用量
 * @param settings - 部署级默认值
 * @param env - 当前时间与标识生成器
 */
export function notifyNearLimit(
  state: Workspace,
  before: WorkspaceUsage,
  settings: QuotaSettings,
  env: Environment
): void {
  const limits = quotaLimits(state, settings);
  const items = (['versions', 'storage'] as const).filter(
    item => before[item] < limits[item] * nearLimitRatio && state.usage[item] >= limits[item] * nearLimitRatio
  );
  const admins = Object.values(state.members).filter(
    member => member.active && member.permissions.includes('read') && member.permissions.includes('manage')
  );
  for (const item of items)
    for (const admin of admins)
      state.notifications.push({
        id: env.id(),
        userId: admin.id,
        prId: null,
        threadId: null,
        candidateId: null,
        read: false,
        at: env.now,
        kind: 'quota-near-limit',
        details: { item, used: state.usage[item], quota: limits[item] }
      });
}
