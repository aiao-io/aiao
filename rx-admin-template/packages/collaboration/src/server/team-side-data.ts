/**
 * @fileoverview 平台的一条命令写完之后 Admin 的附表（ADMIN-US-290 阶段 C、E2，构建计划 §5、X9、X20、X28）：变更请求的修订号、当前预览与
 * 订阅者（`pull_meta`）、预览的 Admin 形状（`candidate_meta`）、审核的附表（`review_meta`）、分支登记与版本作者、合并的变更日志，并累下
 * 这条命令的用量。
 *
 * {@link writeSideData} 只认平台的事件与钩子的上下文。`pull_meta` 由 {@link revisePulls} 写：按请求写明的 Admin 修订号比较交换，其余加一，都是
 * 一条语句，与并发的订阅互不写丢。
 *
 * 取锁的先后（X28）：这条命令要改的 `pull_meta` 一次取齐，在别的 Admin 行之前；用量（写入者的份额、版本行）只累着，由调用方在最后写。
 */
import type { TeamCommandEvent, TeamCommandHookContext } from '@aiao/rx-plugin-team/server';
import type { RecordCheck } from '../checks.js';
import { CollaborationError, type QuotaSettings } from '../model.js';
import { commitBytes, quotaGuard } from './quota.js';
import { RetryCommand } from './store.js';
import type { AdminAppStore, PullSource } from './team-app-store.js';
import { adminChecksOf } from './team-checks.js';
import { adminMessages, adminRefusal, guarded, refusalOf } from './team-errors.js';
import { candidatesOf, mergesOf, stepsOf, type TeamCandidateMade, type TeamStepEvent } from './team-events.js';
import type { FreshRows } from './team-finish-writes.js';
import { noUsage, type AccruedUsage } from './team-finish.js';
import { previewHistoryOf } from './team-history.js';
import type { HookFacts } from './team-hook-facts.js';
import { branchOf, uploadTargetOf } from './team-hook-reads.js';
import { adminChangesOf, adminConflictOf, adminResolutionOf, changedRecordsOf } from './team-keys.js';
import { declaredOrigin, type CandidateMeta } from './team-rules.js';

/** 写附表要的部署设置。 */
export interface SideDataOptions {
  /** 部署级的配额设置（`config.ts` 的 `quotaSettings()`） */
  readonly quota: QuotaSettings;
  /** 部署注入的特殊业务检查：追加在清单规则的检查之后；没有时不给 */
  readonly checks?: RecordCheck;
}

/** 一条命令对一条变更请求的 `pull_meta` 的改动：平台的几步合成一次。 */
interface PullTouch {
  readonly pullId: string;
  /** 这条命令建出来的变更请求的作者（建出时唯一的订阅者）；原来就有的为 `null` */
  readonly author: string | null;
  /** 修订号加不加一：原来就有的总要加；这条命令建出来的从 0 起，只有同一条命令里又合并了才加 */
  readonly bump: boolean;
  /** 当前预览换成哪一份：`null` 是清掉，不给是不动 */
  readonly candidateId?: string | null;
}

/** 写完附表之后还没写的，由收尾合进它的那一条语句（`team-finish-writes.ts`）。 */
export interface SideData extends FreshRows {
  /** 这条命令累下、还没写的用量 */
  readonly accrued: AccruedUsage;
  /** 新预览让重新打开的讨论，按变更请求标识（{@link previewHistoryOf}）；还没写 */
  readonly reopened: ReadonlyMap<string, readonly string[]>;
}

// ———————————————————————————————————————— pull_meta ————————————————————————————————————————

/** 平台的一步对 `pull_meta` 的改动；`bump` 是 `merge` 时连这条命令刚建出来的也加一。 */
type PullStep = Pick<PullTouch, 'pullId' | 'candidateId'> & {
  readonly author?: string;
  readonly bump: 'none' | 'step' | 'merge';
};

/** 一个单步改到的 `pull_meta`；不动它的为 `null`。上传另算（{@link uploadTouches}）。 */
function pullStepOf(step: TeamStepEvent): PullStep | null {
  switch (step.command) {
    case 'create':
      return { pullId: step.result.pullId, author: step.result.authorId, bump: 'none', candidateId: null };
    case 'candidate':
      return { pullId: step.before.pullId, bump: 'step', candidateId: step.result.candidateId };
    case 'merge':
      return { pullId: step.before.pullId, bump: 'merge' };
    case 'close':
    case 'reopen':
    case 'draft':
    case 'retarget':
      return { pullId: step.before.pullId, bump: 'step', candidateId: null };
    case 'edit':
    case 'auto_merge':
      return { pullId: step.before.pullId, bump: 'step' };
    case 'upload':
    case 'review':
    case 'policy':
    case 'schema':
      return null;
    default:
      return unknownStep(step);
  }
}

/** 新的单步种类：编译期报出来。 */
function unknownStep(step: never): never {
  throw new Error(`unknown team step ${JSON.stringify(step)}`);
}

/** 接上同一条命令里的下一步：修订号至多加一次，当前预览取最后一步写的。 */
function joined(touch: PullTouch | undefined, { pullId, author, bump, candidateId }: PullStep): PullTouch {
  const by = touch?.author ?? author ?? null;
  const latest = candidateId === undefined ? touch?.candidateId : candidateId;
  return {
    pullId,
    author: by,
    bump: touch?.bump === true || bump === 'merge' || (bump === 'step' && by === null),
    ...(latest === undefined ? {} : { candidateId: latest })
  };
}

/** 推送：分支名下的变更请求（任何状态）都加一、清掉预览，审核中的那一条换成平台当场重算的。 */
const uploadTouches = (
  pullIds: readonly string[],
  { regenerated }: Extract<TeamCommandEvent, { readonly command: 'upload' }>
): PullTouch[] =>
  pullIds.map(pullId => ({
    pullId,
    author: null,
    bump: true,
    candidateId: regenerated?.pull.pullId === pullId ? regenerated.candidate.candidateId : null
  }));

/** 一条命令对 `pull_meta` 的全部改动，按变更请求标识的先后（取锁的先后）。 */
async function touchesOf(facts: HookFacts, event: TeamCommandEvent): Promise<PullTouch[]> {
  const byId = (a: PullTouch, b: PullTouch) => (a.pullId < b.pullId ? -1 : 1);
  if (event.command === 'upload') return uploadTouches(await facts.pulls(event.input.ref), event).sort(byId);
  const touches = new Map<string, PullTouch>();
  const touch = (step: PullStep) => touches.set(step.pullId, joined(touches.get(step.pullId), step));
  // 转到它已经在的状态：平台一步都没有，Admin 照样加一、清掉预览
  if (event.command === 'transition') touch({ pullId: event.before.pullId, bump: 'step', candidateId: null });
  for (const step of stepsOf(event).map(pullStepOf)) if (step !== null) touch(step);
  return [...touches.values()].sort(byId);
}

/** 这条命令建出来的变更请求的 `pull_meta`：作者是唯一的订阅者。 */
const createdMeta = ({ bump, candidateId }: PullTouch, author: string) => ({
  revision: bump ? 1 : 0,
  candidateId: candidateId ?? null,
  subscribers: [author]
});

/** 挨着的几条改成同一份预览的并成一段：每段一条语句，取锁的先后仍是标识的先后。 */
function runsOf(touches: readonly PullTouch[]): PullTouch[][] {
  const runs: PullTouch[][] = [];
  for (const touch of touches) {
    const last = runs.at(-1);
    if (last !== undefined && last[0].candidateId === touch.candidateId) last.push(touch);
    else runs.push([touch]);
  }
  return runs;
}
/** 改当前预览的写法：不动时不给。 */
const patchOf = ({ candidateId }: PullTouch) => (candidateId === undefined ? {} : { candidateId });

/** 写 `pull_meta` 时按什么核对。 */
export interface PullExpectations {
  /** 请求写明的 Admin 修订号；这种命令不按它核对时为 `null` */
  readonly revision: number | null;
  /** 这条命令新建的变更请求各自的来源分支，已共享锁住 */
  readonly created: ReadonlyMap<string, PullSource>;
}

/**
 * 原子地写 `pull_meta`：新建的只在来源分支的头没有移动时写；请求写明了 Admin 修订号的按它比较交换，其余加一。守卫判过修订号之后、写之前推送
 * 可能又加了一次，对不上时整笔拒绝，带此刻的修订号。
 *
 * @param context - `afterCommand` 的上下文
 * @param touches - 这条命令对 `pull_meta` 的改动
 * @param expectations - 见 {@link PullExpectations}
 * @throws RetryCommand 新建的变更请求的来源分支在守卫读过之后又推送过：整笔重来
 * @throws TeamCommitError `ext:stale`
 */
async function revisePulls(
  { app, partition }: Pick<TeamCommandHookContext<AdminAppStore>, 'app' | 'partition'>,
  touches: readonly PullTouch[],
  { revision, created }: PullExpectations
): Promise<void> {
  for (const touch of touches) {
    if (touch.author === null) continue;
    const source = created.get(touch.pullId);
    if (source === undefined) throw new Error(`the source of the new pull ${touch.pullId} is not held`);
    if (!(await app.createPullMeta(partition, touch.pullId, createdMeta(touch, touch.author), source)))
      throw new RetryCommand('the source of the new PR moved');
  }
  const existing = touches.filter(touch => touch.author === null);
  if (revision === null) {
    for (const run of runsOf(existing))
      await app.bumpPullMeta(
        partition,
        run.map(touch => touch.pullId),
        patchOf(run[0])
      );
    return;
  }
  for (const touch of existing) {
    if (await app.casPullRevision(partition, touch.pullId, revision, patchOf(touch))) continue;
    const meta = (await app.pullMeta(partition, [touch.pullId]))[touch.pullId];
    if (meta === undefined) throw new Error(`pull ${touch.pullId} has no pull_meta`);
    throw adminRefusal('stale', adminMessages.stale, { current: meta.revision });
  }
}

// ———————————————————————————————————————— 其余的附表 ————————————————————————————————————————

/** 写附表的一次调用：部署设置、`afterCommand` 的上下文与 Admin 的事实（从哪里取见 `team-hook-facts.ts`）。 */
export interface SideDataScope {
  readonly options: SideDataOptions;
  readonly context: TeamCommandHookContext<AdminAppStore>;
  readonly facts: HookFacts;
}

/** 一份新预览，连同它所在的来源分支。 */
interface PreviewMade {
  readonly sourceRef: string;
  readonly made: TeamCandidateMade;
}
/** 一个单步里的新预览：直接生成的来源分支看那条变更请求，推送里重算的就是推送的那一条。 */
function previewsIn(step: TeamStepEvent): PreviewMade[] {
  if (step.command !== 'candidate' && step.command !== 'upload') return [];
  const sourceRef = step.command === 'upload' ? step.input.ref : step.before.sourceRef;
  return candidatesOf(step).map(made => ({ sourceRef, made }));
}

/**
 * 新候选的 `candidate_meta`：Admin 形状的选择、冲突、变更与检查，接替过的分支另带「覆盖了主干的更新」的标注。
 *
 * 同一条命令里已经合并了的预览（`landed`，一键合并）没有检查，不再算一遍：合并之前扩展的 `mergeBlockers` 按同一份增量、同一份主干内容算过，
 * 有一条就整笔拒绝，走不到这里。
 *
 * @returns 要写的一行，与新预览让重新打开的讨论
 */
async function candidateMetaOf(
  { options, context: { app, reads, partition }, facts }: SideDataScope,
  { sourceRef, made }: PreviewMade,
  landed: boolean
): Promise<{ readonly meta: CandidateMeta; readonly reopenedThreads: readonly string[] }> {
  const task = await facts.task(branchOf(sourceRef));
  const threads = await facts.threads(made.pullId);
  const schema = await facts.schema(made.candidate.schemaVersion);
  const { overrides, reopenedThreads } = await previewHistoryOf(
    { app, reads, partition },
    { task, threads, schema },
    made
  );
  const meta = {
    resolutions: made.candidate.resolutions.map(adminResolutionOf),
    conflicts: made.candidate.conflicts.map(adminConflictOf),
    checks: landed ? [] : await adminChecksOf(reads, partition, schema, made.delta, options.checks),
    changes: adminChangesOf(made.delta),
    overrides: [...overrides]
  };
  return { meta, reopenedThreads };
}

/** 推送之后：首次推送登记分支，记版本作者，累下写入者的份额与工作台的存储，连同这次配额判定的上限。 */
async function uploaded(
  { options: { quota }, context: { app, partition, userId }, facts }: SideDataScope,
  accrued: AccruedUsage,
  step: Extract<TeamStepEvent, { readonly command: 'upload' }>
): Promise<void> {
  const upload = uploadTargetOf(step.input);
  if (step.previous === null && upload.register !== null)
    await app.registerTask(partition, {
      id: upload.taskId,
      name: upload.register.name,
      ownerId: userId,
      base: upload.register.base,
      originTaskId: null,
      succeededFrom: null,
      originBase: declaredOrigin(upload),
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [userId],
      versionAuthors: [userId],
      transfer: null
    });
  // 版本作者只增不减，推送又持有分支的引用：读到时已经是的不用再写
  else if (!(await facts.task(upload.taskId)).versionAuthors.includes(userId))
    await app.addVersionAuthor(partition, upload.taskId, userId);
  const usage = await facts.usage(userId);
  // 权威的一次在最后：按这时的上限条件累加，并发的写入先提交、越线时整笔拒绝（同 Admin 专属命令的写回）
  accrued.cap = guarded(() => quotaGuard(usage, userId, step.fresh, quota));
  const bytes = step.fresh.reduce((sum, commit) => sum + commitBytes(commit), 0);
  accrued.storage += bytes;
  accrued.members[userId] = { versions: step.fresh.length, bytes };
}

/** 合并之后：变更日志，累下主干版本数与存储。 */
async function merged(
  { app, reads, partition }: TeamCommandHookContext<AdminAppStore>,
  accrued: AccruedUsage,
  step: Extract<TeamStepEvent, { readonly command: 'merge' }>
): Promise<void> {
  const head = step.result.mergeCommitId;
  const records = changedRecordsOf(step.delta).map(({ id, before = null, after = null }) => ({ id, before, after }));
  await app.appendChanges(partition, { head, records });
  const [commit] = await reads.readCommitRecords(partition, [head]);
  if (commit === undefined) throw new Error(`merge commit ${head} vanished`);
  accrued.versions += 1;
  accrued.storage += commitBytes(commit);
}

/** 审核的附表：审核标识、所审的分支头（撤销没有）与审核者名下的修订号。 */
async function reviewed(
  { context: { app }, facts }: SideDataScope,
  { pull, input, result }: Extract<TeamStepEvent, { readonly command: 'review' }>
): Promise<FreshRows['reviews'][number]> {
  const meta = {
    id: app.newId(),
    source: input.verdict === 'dismiss' ? null : await facts.head(pull.sourceRef),
    revision: input.expectedRevision + 1,
    stageId: ''
  };
  return { pullId: pull.pullId, seq: result.seq, meta };
}

/** 只有审核权的成员刷新出有冲突的预览：整笔拒绝，留给分支所有者处理（构建计划 F4）。 */
async function refreshGuard({ context: { caller }, facts }: SideDataScope, event: TeamCommandEvent): Promise<void> {
  if (event.command !== 'candidate' || caller === null || event.result.conflicts.length === 0) return;
  const task = await facts.task(branchOf(event.before.sourceRef));
  const manages =
    (task.ownerId === caller.userId && caller.permissions.includes('edit')) || caller.permissions.includes('merge');
  if (!manages) refusalOf(new CollaborationError('conflict', adminMessages.unresolved));
}

/**
 * 平台的一条命令写完之后写 Admin 的附表（见文件说明）。新预览与新审核的附表、用量与要重新打开的讨论不写，交回给调用方（{@link SideData}）。
 * 推送主干的根不是 Admin 的命令，调用方不要交进来。
 *
 * @param scope - 见 {@link SideDataScope}
 * @param event - 平台交出的事件
 * @param expectations - 写 `pull_meta` 时按什么核对，见 {@link PullExpectations}
 * @returns 还没写的，见 {@link SideData}
 * @throws RetryCommand 新建的变更请求的来源分支在守卫读过之后又推送过：整笔重来
 * @throws TeamCommitError 配额（`ext:limit`）、只能刷新的人刷新出冲突（`ext:conflict`）、修订号已过期（`ext:stale`）
 * @throws Error 按设计必在的行缺了（内部错误）
 */
export async function writeSideData(
  scope: SideDataScope,
  event: TeamCommandEvent,
  expectations: PullExpectations
): Promise<SideData> {
  const { context, facts } = scope;
  await refreshGuard(scope, event);
  await revisePulls(context, await touchesOf(facts, event), expectations);
  const accrued = noUsage();
  const reviews: FreshRows['reviews'][number][] = [];
  for (const step of stepsOf(event)) {
    if (step.command === 'upload') await uploaded(scope, accrued, step);
    if (step.command === 'merge') await merged(context, accrued, step);
    if (step.command === 'review') reviews.push(await reviewed(scope, step));
  }
  const reopened = new Map<string, readonly string[]>();
  const landed = new Set(mergesOf(event).map(merge => merge.candidate.candidateId));
  const previews: FreshRows['previews'][number][] = [];
  for (const preview of stepsOf(event).flatMap(previewsIn)) {
    const { pullId, candidate } = preview.made;
    const { meta, reopenedThreads } = await candidateMetaOf(scope, preview, landed.has(candidate.candidateId));
    previews.push({ candidateId: candidate.candidateId, meta });
    reopened.set(pullId, reopenedThreads);
  }
  return { accrued, reopened, previews, reviews };
}
