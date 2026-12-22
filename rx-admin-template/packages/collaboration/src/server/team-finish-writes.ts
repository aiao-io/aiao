/**
 * @fileoverview 平台的命令收尾时要写的 Admin 行（ADMIN-US-290 阶段 E2，构建计划 X20、X27、X28，判据 C24）：新预览与新审核的附表、订阅者、
 * 重新打开的讨论、通知与审计、累下的用量，最后是版本行与广播。收尾（`team-finish.ts`）只说写什么，怎么写归存储：{@link writeInSteps} 是定义，按取锁的先后一样一样写，内存的存储
 * 就用它；PostgreSQL 的合成一条语句（`pg-finish-writes.ts`），写下的与它相同。
 */
import type { Notice, QuotaLimits, QuotaOverride, WorkspaceUsage } from '../model.js';
import type { Broadcast } from './signal.js';
import type { AuditEntry } from './state-changes.js';
import type { AdminAppStore, QuotaMiss } from './team-app-store.js';
import type { CandidateMeta, ReviewMeta } from './team-rules.js';

/**
 * 一条命令里累下的用量：主干版本数、存储、各写入者的分支用量与推送通过配额判定时的上限。写附表时只记着，由收尾在最后按上限条件累加：
 * 版本行的锁因此只覆盖提交本身，取锁的先后也与 Admin 专属命令的写回相同（`pull_meta` → 写入者的份额 → 版本行）。
 */
export interface AccruedUsage {
  versions: number;
  storage: number;
  readonly members: Record<string, { versions: number; bytes: number }>;
  cap: QuotaLimits | null;
}

/** 工作台在版本行锁住之后的配额与用量，与这条命令累加之前的用量。 */
export interface SettledUsage {
  readonly quota: QuotaOverride;
  readonly before: WorkspaceUsage;
  readonly after: WorkspaceUsage;
}

/** 平台那一步写下的新预览与新审核在 Admin 的附表里的行：只新增，没有人等它们。 */
export interface FreshRows {
  /** 新预览的 Admin 形状（`candidate_meta`） */
  readonly previews: readonly { readonly candidateId: string; readonly meta: CandidateMeta }[];
  /** 新审核的附表（`review_meta`），`seq` 是平台的审核序号 */
  readonly reviews: readonly { readonly pullId: string; readonly seq: number; readonly meta: ReviewMeta }[];
}

/** 收尾要写的 Admin 行，见文件说明。 */
export interface FinishWrites extends FreshRows {
  /** 各条变更请求上新加的订阅者，按加入的先后 */
  readonly subscribers: readonly { readonly pullId: string; readonly userIds: readonly string[] }[];
  /** 要重新打开的讨论 */
  readonly reopened: readonly string[];
  /** 新通知，不含「用量接近上限」 */
  readonly notices: readonly Notice[];
  /** 新审计，按发生顺序 */
  readonly audit: readonly AuditEntry[];
  readonly accrued: AccruedUsage;
  /** 读过的配额与按它算的「接近上限」的两条线；写的时候配额又变了的，按那时的另判 */
  readonly quota: QuotaOverride;
  readonly nearAt: WorkspaceUsage;
  /** 这次累加越过了「接近上限」的线时要写的通知；没有越过为空 */
  nearLimit(usage: SettledUsage): readonly Notice[];
  /** 广播的内容；`nearLimit` 是另外写下的「用量接近上限」 */
  signal(nearLimit: readonly Notice[]): Broadcast['changed'];
}

/** 一样一样写用到的方法。 */
export type StepwiseWrites = Pick<
  AdminAppStore,
  | 'putCandidateMeta'
  | 'putReviewMeta'
  | 'addSubscriber'
  | 'reopenThreads'
  | 'insertNotifications'
  | 'insertAudit'
  | 'addUsage'
  | 'workbench'
  | 'bumpVersion'
>;
type Partition = Parameters<AdminAppStore['workbench']>[0];

/**
 * 按上限条件累加一条命令累下的用量：先是写入者的份额，再是版本行（之后事务里只剩版本行的写，X28）。
 *
 * @param app - 可写的 Admin 存储
 * @param partition - 分区
 * @param accrued - 累下的用量
 * @returns 全部累加了为 `null`；并发的写入先提交、累加之后越线时是越过的那一项，后面的不再累加
 */
export async function accrue(
  app: Pick<AdminAppStore, 'addUsage'>,
  partition: Partition,
  { versions, storage, members, cap }: AccruedUsage
): Promise<QuotaMiss | null> {
  for (const [userId, mine] of Object.entries(members)) {
    const missed = await app.addUsage(partition, { versions: 0, storage: 0 }, { userId, ...mine }, cap);
    if (missed !== null) return missed;
  }
  return versions > 0 || storage > 0 ? app.addUsage(partition, { versions, storage }, null, cap) : null;
}

/** 这次累加越过了「接近上限」的线时写通知：按版本行锁住之后读到的值与这次的增量判定，并发越线时只有越过的那一条写。 */
async function writeNearLimit(
  app: StepwiseWrites,
  partition: Partition,
  { accrued: { versions, storage }, nearLimit }: FinishWrites
): Promise<readonly Notice[]> {
  if (versions === 0 && storage === 0) return [];
  const row = await app.workbench(partition);
  if (row === null) throw new Error(`workbench ${partition.teamId}/${partition.appId} vanished during the command`);
  const before = { versions: row.usage.versions - versions, storage: row.usage.storage - storage };
  const notices = nearLimit({ quota: row.quota, before, after: row.usage });
  await app.insertNotifications(partition, notices);
  return notices;
}

/**
 * 一行一行写新预览与新审核的附表。
 *
 * @param app - 可写的 Admin 存储
 * @param partition - 分区
 * @param rows - 要写的行
 */
export async function writeFreshRows(
  app: Pick<AdminAppStore, 'putCandidateMeta' | 'putReviewMeta'>,
  partition: Partition,
  { previews, reviews }: FreshRows
): Promise<void> {
  for (const { candidateId, meta } of previews) await app.putCandidateMeta(partition, candidateId, meta);
  for (const { pullId, seq, meta } of reviews) await app.putReviewMeta(partition, pullId, seq, meta);
}

/**
 * 按取锁的先后（X28）一样一样写：新预览与新审核的附表 → 订阅者（`pull_meta`）→ 讨论、通知与审计 → 用量 → 版本行与广播最后。
 *
 * @param app - 可写的 Admin 存储
 * @param partition - 分区
 * @param writes - 要写的行
 * @returns 写完为 `null`；累加之后越过配额时是越过的那一项，这时整笔要回滚
 */
export async function writeInSteps(
  app: StepwiseWrites,
  partition: Partition,
  writes: FinishWrites
): Promise<QuotaMiss | null> {
  await writeFreshRows(app, partition, writes);
  for (const { pullId, userIds } of writes.subscribers)
    for (const userId of userIds) await app.addSubscriber(partition, pullId, userId);
  await app.reopenThreads(partition, writes.reopened);
  await app.insertNotifications(partition, writes.notices);
  await app.insertAudit(partition, writes.audit);
  const missed = await accrue(app, partition, writes.accrued);
  if (missed !== null) return missed;
  const signal = writes.signal(await writeNearLimit(app, partition, writes));
  await app.bumpVersion(partition, { auditCount: writes.audit.length, signal });
  return null;
}
