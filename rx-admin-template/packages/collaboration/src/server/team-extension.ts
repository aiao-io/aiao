/**
 * @fileoverview 平台扩展点上常设的 Admin 扩展（ADMIN-US-290 阶段 C、E2，构建计划 §3.2、T19～T21）。
 *
 * 只认钩子的上下文与平台的事件，不依赖哪一次请求，挂到平台的命令入口上（`teamCommitHandler` 的 `extension`）就承担整条命令。Admin 的规则在
 * 平台的同一个事务、同一把锁之下成立：
 * - `beforePullCommand`：变更请求与主干保护的守卫（`team-guards.ts`），在任何校验与写入之前；
 * - `beforeUpload`：推送先核对 `meta.admin` 与命令入口的字段规则（版本链在内），再按 F5 第 1～9 步依次（所有者、终态、登记、分支头，再配额，
 *   再版本链）；
 * - `beforeOpenPull`、`pullSteward`、`excludedReviewers`、`mergeBlockers`、`beforeReplay`：建 PR 与重开、掌舵人是分支的当前所有者、
 *   历任所有者与版本作者回避、按分支与来源链延续的退回修改与必须处理的讨论、来源链过长、平台查不出而 Admin 查得出的检查；
 * - `afterCommand`：写 Admin 的附表（`team-side-data.ts`），再收尾（`team-finish.ts`：通知、审计、用量、版本行与广播），交回 Admin 的结果；
 * - `mapError`：公开商品的发布触发器（`ZA282`）与跨工作台的商品标识冲突；`mergeMessage`：`Merge <标题>`。
 *
 * 不带 `meta.admin` 的平台调用不能走守卫与收尾，它们用 {@link AdminTeamExtension.sideData}（X5）。规则都调 `team-rules.ts`（引擎与阶段 C 的
 * 守卫预检用的同一份）。拒绝经 `team-errors.ts` 的 `adminRefusal()` 带 Admin 的错误码、说明与详情交出。
 */
import type { TeamCandidate, TeamExtensionBlocker, TeamPull, TeamRecordKey } from '@aiao/rx-plugin-team';
import type {
  TeamCommandEffects,
  TeamCommandEvent,
  TeamCommandHookContext,
  TeamCommitPartition,
  TeamHookReads,
  TeamJsonObject,
  TeamJsonValue,
  TeamMemberState,
  TeamPullHookContext,
  TeamPullStatusView,
  TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { lineageBlockers, lineageLimit, lineageOf, lineageTooLong, type BlockingReview } from '../approval.js';
import { applyChanges, revertChanges } from '../changes.js';
import {
  demand,
  permissions,
  type ChangeSet,
  type Commit,
  type CommitMeta,
  type Member,
  type PullRequest,
  type Records,
  type SchemaManifest,
  type Workspace
} from '../model.js';
import { taskRef } from '../team-commands/request.js';
import { editTask } from './access.js';
import { demandUploadFields } from './input.js';
import { quotaGuard } from './quota.js';
import { RetryCommand } from './store.js';
import type { AdminAppStore, AdminCommandStore, GuardedRequest, TeamTaskRow } from './team-app-store.js';
import { adminChecksOf } from './team-checks.js';
import { adminRefusal, guarded } from './team-errors.js';
import { stepsOf } from './team-events.js';
import { addAccrued, finishCommand, storedListLimit } from './team-finish.js';
import { guardPullCommand, rulesOf, uploadFingerprintOf } from './team-guards.js';
import { touchedKeys, trunkSeqOf } from './team-history.js';
import {
  adminUploadOf,
  branchOf,
  schemaOf,
  taskOf,
  workbenchOf,
  type AdminUpload,
  type UploadRuleReads
} from './team-hook-reads.js';
import { adminRecordsOf } from './team-keys.js';
import {
  acceptedChain,
  assertNotSucceeded,
  assertOpen,
  declaredOrigin,
  mergeMessage,
  registrationGuards,
  uploadHeadGuards,
  uploadTaskGuards,
  type RegistrationFacts
} from './team-rules.js';
import { replacePulls, revisePulls, writeSideData, type PullTouch, type SideDataOptions } from './team-side-data.js';

/** {@link adminTeamExtension} 的选项：部署级的配额设置与部署注入的特殊业务检查。 */
export type AdminExtensionOptions = SideDataOptions;

/**
 * 常设扩展，另带只写附表的一份（X5）。挂在平台命令入口上的是它自己：每条命令都要写明 Admin 操作，收尾也由它做。
 */
export interface AdminTeamExtension extends TeamServerExtension<AdminCommandStore> {
  /**
   * 同一份规则与附表，没有守卫、不核对 `meta.admin`、不收尾：给自己做守卫与收尾、不写明 Admin 操作的平台调用——阶段 C 的命令入口
   * （`lifted-commands.ts`）与接替登记里的改指来源（`pg-workspace.ts`，它只取规则，附表自己写）。只要阶段 C 的附表存储。不能挂在平台的命令
   * 入口上：谁都能直接调它，守卫不能省。
   */
  readonly sideData: TeamServerExtension<AdminAppStore>;
}

/** 沿来源分支往回走、读主干合并记录时至多的步数（平台读任务链的同一个上限）。 */
const chainLimit = 10_000;

/** `beforeUpload` 的上下文。 */
type UploadContext<X> = Parameters<NonNullable<TeamServerExtension<X>['beforeUpload']>>[0];

// ———————————————————————————————————————— 推送之前 ————————————————————————————————————————

/** 平台的成员状态翻成 Admin 的有效成员（平台只交出有效成员）。 */
const memberOf = (state: TeamMemberState): Member => ({
  id: state.userId,
  email: '',
  permissions: [...state.permissions] as Member['permissions'],
  generation: state.generation,
  active: true
});

/** 上传者此刻一定持有的两项权限：平台的 `canWrite` 核对过 read（有效成员）与 edit。 */
const writerPermissions = permissions.filter(permission => permission === 'read' || permission === 'edit');

/**
 * 上传者：平台在任何钩子之前已核对他是带 edit 的有效成员（`canWrite`），上传的守卫只读这两项权限（`editTask()`、`authorize(edit)`）。
 */
const writerOf = (userId: string): Member => ({
  id: userId,
  email: '',
  permissions: writerPermissions,
  generation: 0,
  active: true
});

/**
 * 首次登记的两项（扩展的 `beforeUpload` 与阶段 C 命令入口的守卫预检共用）：起点在主干第一父链上（读得到它所在的主干序号），原起点（有时）
 * 也在且不晚于起点。不登记时为空。
 *
 * @param reads - 平台的读取（只用 `readTaskChain`）
 * @param partition - 分区
 * @param register - 上传里的登记信息；不登记为 `null`
 * @returns 守卫要的两项
 */
export async function registrationFactsOf(
  reads: Pick<TeamHookReads, 'readTaskChain'>,
  partition: TeamCommitPartition,
  register: { readonly base: string; readonly originBase?: string | null } | null
): Promise<RegistrationFacts> {
  if (register === null) return {};
  const base = await trunkSeqOf(reads, partition, register.base);
  const originBase = register.originBase ?? null;
  const origin = originBase === null ? null : await trunkSeqOf(reads, partition, originBase);
  return { onMain: base !== null, originOnMain: base !== null && origin !== null && origin <= base };
}

/** 平台上传里的首次登记两项，见 {@link registrationFactsOf}。 */
const registrationFacts = (reads: TeamHookReads, partition: TeamCommitPartition, upload: AdminUpload) =>
  registrationFactsOf(
    reads,
    partition,
    upload.register === null ? null : { ...upload.register, originBase: declaredOrigin(upload) }
  );

/** 平台存下的提交翻成 Admin 的元数据（版本链核对读它）。 */
const metaOf = (record: CommitExchangeRecord): CommitMeta => ({
  id: record.commitId,
  parentIds: [...record.parentIds],
  kind: record.kind,
  authorId: record.authorId,
  message: record.message,
  createdAt: record.createdAt.toISOString(),
  contentFingerprint: record.contentFingerprint
});

/**
 * 新增的记录在清单的每种实体里的位置：Admin 的记录以标识为键，这个标识不论在哪种实体里已经有一条，都不能再新增；平台以命名空间、实体与
 * 主键为键，要逐种实体去读。
 */
const insertedKeys = ({ entities }: SchemaManifest, units: readonly ChangeSet[]): TeamRecordKey[] =>
  units
    .filter(unit => unit.operation === 'insert')
    .flatMap(({ entityId }) => entities.map(({ namespace, entity }) => ({ namespace, entity, entityId })));

/**
 * 版本链核对要的已有数据（`acceptedChain()` 的 `ChainFacts`）：命令里已存在的版本；起点沿第一父链到共同起点（主干上的版本）的路径；
 * 新版本改到的记录在起点时的内容——主干头的内容按共同起点之后的合并倒回去，再接上任务分支自己的版本。找不到可信共同起点时内容为 null，
 * 其中碰到已经压缩合并进主干的版本（从已合并的分支另存而来）另记 `carriesMerged`。
 */
async function chainFacts(
  reads: UploadRuleReads,
  partition: TeamCommitPartition,
  schema: SchemaManifest,
  start: string,
  commits: readonly Commit[]
) {
  const stored = await reads.readCommitRecords(
    partition,
    commits.map(commit => commit.commitId)
  );
  const existing = new Map(stored.map(record => [record.commitId, metaOf(record)]));
  const chain = await reads.readTaskChain(partition, start, chainLimit);
  if (chain.kind !== 'mainline')
    return { existing, path: new Set<string>(), content: null, carriesMerged: chain.kind === 'merged' };
  const path = new Set([chain.base, ...chain.commits.map(commit => commit.commitId)]);
  const units = commits.flatMap(commit => commit.units);
  const ids = new Set(units.map(unit => unit.entityId));
  // 平台存下的单元都经过 Admin 的解析与核对，取值只有 JSON 标量
  const relevant = (history: readonly { readonly units: readonly TeamRecordKey[] }[]) =>
    history.flatMap(version => version.units.filter(unit => ids.has(unit.entityId))) as unknown as ChangeSet[];
  const own = relevant(chain.commits);
  // 记录以标识为键，实体可以换过（删掉再以同一个标识新增）：历史里的单元把它写成别的实体时，主干上的也按那种实体读，
  // 它在起点时属于哪种实体才还原得对，写错实体的上传由版本链的核对拒绝。通常第一遍就读全。
  // 还原失败不是上传的错，不换成拒绝：推送没有锁主干，两次读取之间恰好有合并提交时也会对不上，按内部错误回答，重试即可
  let keys = touchedKeys([...units, ...own, ...insertedKeys(schema, units)]);
  for (;;) {
    const content: Records = adminRecordsOf(await reads.readRecords(partition, keys));
    const merged = relevant(await reads.readMainlineAfter(partition, chain.seq));
    const wider = touchedKeys([...keys, ...merged]);
    if (wider.length === keys.length)
      return { existing, path, content: applyChanges(revertChanges(content, merged), own), carriesMerged: false };
    keys = wider;
  }
}

/** 上传的守卫、配额与版本链，按 F5 的先后（见文件说明）；`upload` 是翻好的命令，字段规则已核对过。 */
async function uploadRules(
  options: AdminExtensionOptions,
  context: UploadContext<AdminAppStore>,
  upload: AdminUpload
): Promise<void> {
  const { app, reads, partition, userId, current } = context;
  const [row] = await app.tasks(partition, [upload.taskId]);
  if (row !== undefined && current === null) throw new Error(`branch ${upload.taskId} is registered without a ref`);
  const tasks = row === undefined || current === null ? {} : { [row.id]: { ...row, head: current.head } };
  const state = { members: { [userId]: writerOf(userId) }, tasks, prs: {} };
  const user = { id: userId, email: '', verified: true };
  const facts = row === undefined ? await registrationFacts(reads, partition, upload) : {};
  guarded(() => {
    const task = uploadTaskGuards(state, user, upload);
    if (task === undefined) registrationGuards(upload, facts);
    // 名下的变更请求这里不用读：已合并看引用的终态，见下面
    else uploadHeadGuards(state, task, upload);
  });
  // 已合并（压缩合并过）的分支（F5 第 7 步）先于配额与版本链判：放行，平台紧接着以 source_merged 拒（平台后续 P-E4）
  if (current?.squashedBy !== undefined) return;
  await uploadChainRules(options, { app, reads, partition, userId }, upload);
}

/**
 * 平台的命令入口上推送之前：核对 `meta.admin`（X6）与命令入口的字段规则（{@link demandUploadFields}），按规则判（{@link uploadRules}），再把
 * 推送之前的状态与翻好的命令留在这次尝试的暂存里，收尾据此算命令前后的差异。推送主干的根不是 Admin 的命令，都不做。
 */
async function guardUpload(options: AdminExtensionOptions, context: UploadContext<AdminCommandStore>): Promise<void> {
  const { app, partition, userId, command, current, trunk } = context;
  if (command.ref === trunk) return;
  const fingerprint = uploadFingerprintOf(command);
  const upload = adminUploadOf(command);
  const { operationId, taskId, commits } = upload;
  // 登记信息按请求里写的核对：翻好的那一份已经丢掉了多余的字段
  const register = command.meta?.['register'] ?? null;
  guarded(() => demandUploadFields({ operationId, taskId, commits, register }));
  await uploadRules(options, context, upload);
  // 平台紧接着以 source_merged 拒绝，不会走到收尾
  if (current?.squashedBy !== undefined) return;
  const loader = app.loader(partition);
  if (!(await loader.workbench())) throw new Error(`workbench ${partition.teamId}/${partition.appId} has no Admin row`);
  const state = await rulesOf(loader, upload, { id: userId });
  const request: GuardedRequest = { command: upload, fingerprint, revision: null };
  Object.assign(app.scratch(), { before: state, rules: state, request });
}

/** 只写附表的路径上推送之前：只按规则判，字段规则由调用方的命令入口核对过。推送主干的根不判（平台的 `protected_ref` 已判过）。 */
async function sideUploadRules(options: AdminExtensionOptions, context: UploadContext<AdminAppStore>): Promise<void> {
  const { command, trunk } = context;
  if (command.ref !== trunk) await uploadRules(options, context, adminUploadOf(command));
}

/** {@link uploadChainRules} 读写的范围：Admin 存储、平台的读取、分区与上传者。 */
export interface UploadRuleScope {
  readonly app: AdminAppStore;
  readonly reads: UploadRuleReads;
  readonly partition: TeamCommitPartition;
  readonly userId: string;
}

/**
 * 上传的配额与版本链（F5 第 8、9 步，扩展的 `beforeUpload` 与阶段 C 命令入口的守卫预检共用一份）：先按命令里还不存在的版本判配额，再核对
 * 版本链（普通版本、父链、同一 ID 换内容、作者、只能接管本分支路径上的版本、清单与前像）。只读、什么都不写；拒绝是扩展的拒绝
 * （`ext:<Admin 错误码>`）。
 *
 * @param options - 部署级的配额设置
 * @param scope - 见 {@link UploadRuleScope}
 * @param upload - 预期的分支头（首次推送是声明的起点）与版本链
 */
export async function uploadChainRules(
  options: Pick<AdminExtensionOptions, 'quota'>,
  scope: UploadRuleScope,
  upload: { readonly expectedHead: string; readonly commits: Commit[] }
): Promise<void> {
  const { app, reads, partition, userId } = scope;
  const user = { id: userId, email: '', verified: true };
  const schema = await schemaOf(app, reads, partition);
  const chain = await chainFacts(reads, partition, schema, upload.expectedHead, upload.commits);
  const fresh = upload.commits.filter(commit => !chain.existing.has(commit.commitId));
  const workbench = await workbenchOf(app, partition);
  const usage = {
    quota: workbench.quota,
    usage: workbench.usage,
    memberUsage: { [userId]: await app.memberUsage(partition, userId) }
  };
  guarded(() => quotaGuard(usage, userId, fresh, options.quota));
  guarded(() => acceptedChain({ schema }, user, upload.expectedHead, upload.commits, chain));
}

// ———————————————————————————————————————— 变更请求 ————————————————————————————————————————

/** 建 PR 与重开：调用者是分支所有者且有 edit（建），分支没被接替、没归档或删除，有已推送的版本（建）。 */
async function beforeOpenPull(
  context: TeamPullHookContext<AdminAppStore>,
  opening: Parameters<NonNullable<TeamServerExtension<AdminAppStore>['beforeOpenPull']>>[1]
): Promise<void> {
  const { app, partition, caller } = context;
  if (opening.kind === 'reopen') {
    const task = await taskOf(app, partition, branchOf(opening.pull.sourceRef));
    guarded(() => {
      assertNotSucceeded(task);
      assertOpen(task);
    });
    return;
  }
  const row = await taskOf(app, partition, branchOf(opening.sourceRef));
  const task = { ...row, head: opening.sourceHead };
  const state = { members: { [caller.userId]: memberOf(caller) } };
  guarded(() => {
    editTask(state, { id: caller.userId, email: '', verified: true }, task);
    assertNotSucceeded(task);
    assertOpen(task);
    demand(task.head !== task.base, 'empty', '先推送分支的修改再创建变更请求');
  });
}

/** 一条分支沿来源链往回的分支登记行（至多读到来源链的深度上限之外一条，用来判断是否超过上限）。 */
async function lineageRows(app: AdminAppStore, partition: TeamCommitPartition, taskId: string): Promise<TeamTaskRow[]> {
  const rows: TeamTaskRow[] = [];
  let next: string | null = taskId;
  while (next !== null && rows.length <= lineageLimit + 1 && !rows.some(row => row.id === next)) {
    const [row] = await app.tasks(partition, [next]);
    if (row === undefined) break;
    rows.push(row);
    next = row.originTaskId ?? row.succeededFrom;
  }
  return rows;
}

/** 平台 PR 的状态在 Admin 里的写法（拦截项只看是不是已合并）。 */
const statusOf = (pull: TeamPull): PullRequest['status'] =>
  pull.state === 'open' ?
    pull.draft === true ?
      'draft'
    : 'review'
  : pull.state;

/**
 * 一条分支连同来源链上仍拦着合并的退回修改与必须处理的讨论（`approval.ts` 的 `lineageBlockers()`，与引擎同一份规则）。只读平台的 PR、
 * 审核与成员和 Admin 的讨论：组合命令里刚建的 PR 与刚写的审核要到 `afterCommand` 才有附表，这里用不着它们。
 */
async function lineageBlocking(
  context: TeamPullHookContext<AdminAppStore>,
  rows: readonly TeamTaskRow[],
  taskId: string
) {
  const { app, reads, partition } = context;
  const tasks = Object.fromEntries(rows.map(row => [row.id, row]));
  const chain = lineageOf(tasks, taskId).slice(0, lineageLimit + 1);
  const branches: Pick<PullRequest, 'id' | 'status'>[][] = [];
  const written: { readonly seq: number; readonly review: BlockingReview }[] = [];
  for (const id of chain) {
    const prs: Pick<PullRequest, 'id' | 'status'>[] = [];
    for (const pullId of await app.pullIdsOf(partition, taskRef(id))) {
      const pull = await reads.readPull(partition, pullId);
      if (pull === null) throw new Error(`pull ${pullId} vanished`);
      prs.push({ id: pull.pullId, status: statusOf(pull) });
      const found = await reads.readReviews(partition, pullId);
      for (const { seq, reviewerId, verdict: decision, dismissedReviewerId } of found) {
        const dismissed = dismissedReviewerId === null ? {} : { dismissedReviewerId };
        written.push({ seq, review: { prId: pullId, reviewerId, decision, ...dismissed } });
      }
    }
    branches.push(prs);
  }
  // 同一名审核者在几条变更请求上的结论以最后写下的为准：按平台的审核序号跨变更请求排好，才能交给规则
  const reviews = written.sort((a, b) => a.seq - b.seq).map(({ review }) => review);
  const reviewers = [...new Set(reviews.map(review => review.reviewerId))].sort();
  const members = Object.fromEntries(
    [...(await context.members(reviewers)).values()].map(member => [member.userId, memberOf(member)])
  );
  const threads = await app.threads(
    partition,
    branches.flat().map(pr => pr.id)
  );
  return lineageBlockers(members, branches, reviews, threads);
}

/** 一种阻塞的列表：平台的阻塞合计至多 64 KiB，超过 {@link storedListLimit} 项时只带前面的，`omitted` 写明没带上的还有几项。 */
const listed = (name: string, items: readonly TeamJsonValue[]): TeamJsonObject => ({
  [name]: items.slice(0, storedListLimit),
  ...(items.length > storedListLimit ? { omitted: items.length - storedListLimit } : {})
});

/** 合并阻塞（见文件说明）：只交回阻塞，不抛 Admin 的拒绝。 */
async function mergeBlockers(
  options: AdminExtensionOptions,
  context: TeamPullHookContext<AdminAppStore>,
  pull: TeamPull,
  status: TeamPullStatusView
): Promise<TeamExtensionBlocker[]> {
  const { app, partition } = context;
  const taskId = branchOf(pull.sourceRef);
  const rows = await lineageRows(app, partition, taskId);
  const found: TeamExtensionBlocker[] = [];
  const tasks = Object.fromEntries(rows.map(row => [row.id, row]));
  if (lineageTooLong(lineageOf(tasks, taskId))) found.push({ reason: 'ext:lineage', details: { limit: lineageLimit } });
  const { reviews, threads } = await lineageBlocking(context, rows, taskId);
  const sentBack = reviews.map(({ prId, reviewerId }) => ({ prId, reviewerId }));
  if (reviews.length > 0) found.push({ reason: 'ext:sent_back', details: listed('reviews', sentBack) });
  const threadIds = threads.map(thread => thread.id);
  if (threads.length > 0) found.push({ reason: 'ext:required_thread', details: listed('threads', threadIds) });
  const candidate = status.candidate;
  if (candidate !== null && status.current && candidate.findings.length === 0) {
    const checks = await adminChecksCount(options, context, candidate);
    if (checks > 0) found.push({ reason: 'ext:checks', details: { count: checks } });
  }
  return found;
}

/**
 * 当前预览的 Admin 检查有几条：清单规则的结果由预览绑定的主干头与数据模式版本定，读 `candidate_meta` 里存下的。两种情形照写附表的同一份算法
 * 当场算：
 * - 同一条组合命令里刚生成、附表还没写的（一键合并在平台的一步里生成预览随即合并，X9）；
 * - 部署注入了特殊业务检查：它是部署的代码，预览生成之后可以换掉，合并之前要按此刻的重算（同阶段 C 的合并）。
 */
async function adminChecksCount(
  options: AdminExtensionOptions,
  { app, reads, partition }: TeamPullHookContext<AdminAppStore>,
  { pullId, candidateId }: TeamCandidate
): Promise<number> {
  const meta = (await app.candidateMeta(partition, [candidateId]))[candidateId];
  if (meta !== undefined && options.checks === undefined) return meta.checks.length;
  const schema = await schemaOf(app, reads, partition);
  const delta = await reads.readCandidateDelta(partition, pullId, candidateId);
  return (await adminChecksOf(reads, partition, schema, delta, options.checks)).length;
}

/**
 * 回避名单：分支的当前与历任所有者、版本作者。名单上的人不能批准、退回修改与撤销阻塞意见。当前预览里手动填写过取值的生成者不列进来：平台
 * 自己不让他批准与撤销，退回修改他照常可以（契约 C05 修订第 ① 项的第四类）。
 */
async function excludedReviewers(
  { app, partition }: TeamPullHookContext<AdminAppStore>,
  pull: TeamPull
): Promise<string[]> {
  const { ownerId, pastOwners, versionAuthors } = await taskOf(app, partition, branchOf(pull.sourceRef));
  return [...new Set([ownerId, ...pastOwners, ...versionAuthors])];
}

// ———————————————————————————————————————— afterCommand ————————————————————————————————————————

/** 推送主干的根：不是 Admin 的命令，附表与收尾都不做（工作台由初始化另写）。 */
const isTrunkUpload = async (
  { reads, partition }: Pick<TeamCommandHookContext<AdminAppStore>, 'reads' | 'partition'>,
  event: TeamCommandEvent
): Promise<boolean> => event.command === 'upload' && event.input.ref === (await reads.readTrunk(partition));

/**
 * 新建变更请求的命令在写附表之前共享锁住来源分支的引用，分支头与守卫读到的不同即整笔重来。平台读来源头时不锁引用，而新的那一行提交之前别人
 * 看不到、也没有 `pull_meta` 可等：同一条分支上的推送既等不到它，也不会给它重算预览，留下的就是一条按旧的分支头送审的变更请求。取锁的先后
 * 照旧（X28）：变更请求行 → 引用 → `pull_meta`。
 */
async function holdSource(
  { app, partition }: Pick<TeamCommandHookContext<AdminCommandStore>, 'app' | 'partition'>,
  before: Workspace,
  taskId: string
): Promise<void> {
  const loader = app.loader(partition);
  await loader.task(taskId, 'share');
  if (loader.state.tasks[taskId].head !== before.tasks[taskId].head)
    throw new RetryCommand('the source of the new PR moved');
}

/**
 * 推送要改的变更请求与推送之前读到的对得上：读过之后又多了一条、或审核中的换了一条时整笔重来（同阶段 C 的命令入口），不按过时的状态拼结果
 * 与通知。
 */
function demandSamePulls(
  before: Workspace,
  event: Extract<TeamCommandEvent, { readonly command: 'upload' }>,
  touches: readonly PullTouch[]
): void {
  const taskId = branchOf(event.input.ref);
  const known = Object.values(before.prs).filter(pr => pr.taskId === taskId);
  const reviewing = known.find(pr => pr.status === 'review')?.id;
  const same = touches.length === known.length && touches.every(({ pullId }) => known.some(pr => pr.id === pullId));
  if (!same || event.regenerated?.pull.pullId !== reviewing) throw new RetryCommand('PRs of the task changed');
}

/**
 * 推送拿到这些变更请求的 `pull_meta` 之后，状态与推送之前读到的相同。推送只锁名下审核中的那一条变更请求行：读过之后草稿进入了审核中时，推送
 * 等在 `pull_meta` 上、等到了才看得见，整笔重来，下一次平台锁住它、当场重算预览。拿到之后，没在审核的那几条也改不了状态：改状态的命令都要按
 * 修订号比较交换这一行。
 */
async function demandSameStatus(
  { reads, partition }: Pick<TeamCommandHookContext<AdminCommandStore>, 'reads' | 'partition'>,
  before: Workspace,
  touches: readonly PullTouch[]
): Promise<void> {
  for (const { pullId } of touches) {
    const pull = await reads.readPull(partition, pullId);
    if (pull === null) throw new Error(`pull ${pullId} vanished`);
    if (statusOf(pull) !== before.prs[pullId].status) throw new RetryCommand('PRs of the task changed');
  }
}

/**
 * 平台的命令入口上命令写完之后：附表、新预览的历史部分，再收尾，`output` 是 Admin 的结果。守卫留下的状态与命令一定在，没有说明这条命令绕过
 * 了守卫，按内部错误处理，整笔回滚。
 */
async function finishOnPlatform(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminCommandStore>,
  event: TeamCommandEvent
): Promise<TeamCommandEffects | undefined> {
  if (await isTrunkUpload(context, event)) return undefined;
  const { before, request } = context.app.scratch();
  if (before === null || request === undefined)
    throw new Error(`the platform command ${event.command} reached afterCommand without its Admin guard`);
  const { command, fingerprint, revision } = request;
  for (const step of stepsOf(event))
    if (step.command === 'create') await holdSource(context, before, branchOf(step.result.sourceRef));
  const { accrued, reopened } = await writeSideData(options, context, event, async touches => {
    if (event.command === 'upload') demandSamePulls(before, event, touches);
    await revisePulls(context, touches, revision);
    if (event.command === 'upload') await demandSameStatus(context, before, touches);
  });
  const { quota } = options;
  const input = { before, command, fingerprint, events: [event], reopened, accrued, quota };
  return { output: await finishCommand(context, input) };
}

/** 只写附表的路径上命令写完之后：附表，最后是用量；重新打开讨论与收尾由调用方做。 */
async function sideDataOnly(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminAppStore>,
  event: TeamCommandEvent
): Promise<void> {
  if (await isTrunkUpload(context, event)) return;
  const { accrued } = await writeSideData(options, context, event, touches => replacePulls(context, touches));
  await addAccrued(context, accrued);
}

// ———————————————————————————————————————— mapError ————————————————————————————————————————

/** 公开商品的发布触发器（`ZA282`）给出的原因，与现行的说明。 */
const catalogMessages: Readonly<Record<string, string>> = {
  'price-range': '公开商品的售价超出范围：最多 10 位整数、2 位小数',
  'id-taken': '商品的记录标识已被别的工作台占用',
  'invalid-id': '商品的记录标识必须是规范的小写 UUID'
};

/** 回滚之后的数据库错误（纯函数）：商品的发布触发器换成 Admin 的拒绝，跨工作台的商品标识冲突交给重试；别的不认。 */
function mapError(error: unknown): ReturnType<NonNullable<TeamServerExtension<AdminAppStore>['mapError']>> {
  if (!(error instanceof Error)) return null;
  const { code, schema, table, detail } = error as Error & Record<'code' | 'schema' | 'table' | 'detail', unknown>;
  if (code === '23505' && schema === 'admin_private' && table === 'catalog_item_ids') return 'transient';
  if (code !== 'ZA282' || typeof detail !== 'string' || !Object.hasOwn(catalogMessages, detail)) return null;
  return adminRefusal('invalid', catalogMessages[detail], { reason: detail });
}

/**
 * 平台扩展点上常设的 Admin 扩展（见文件说明）。
 *
 * @param options - 部署级的配额设置与部署注入的特殊业务检查
 * @returns 交给平台命令入口的扩展；阶段 C 的命令入口与改指来源取它的 `sideData`
 *
 * @example
 * ```ts
 * const extension = adminTeamExtension({ quota: quotaSettings(env), checks });
 * const database = adminTeamDatabase(pool);
 * const options = { deployOnlySchema: true, regenerateOnPush: true, onlyActiveReviewersBlock: true };
 * const handler = teamCommitHandler({ database, extension, verifier, origins, ...options });
 * ```
 */
export function adminTeamExtension(options: AdminExtensionOptions): AdminTeamExtension {
  const rules: TeamServerExtension<AdminAppStore> = {
    beforeOpenPull,
    pullSteward: async (context, pull) =>
      (await taskOf(context.app, context.partition, branchOf(pull.sourceRef))).ownerId,
    excludedReviewers,
    mergeBlockers: (context, pull, status) => mergeBlockers(options, context, pull, status),
    beforeReplay: async (context, replay) => {
      if (replay.command !== 'upload' || replay.input.ref === (await context.reads.readTrunk(context.partition)))
        return;
      const task = await taskOf(context.app, context.partition, branchOf(replay.input.ref));
      const state = { members: { [context.userId]: writerOf(context.userId) } };
      guarded(() => editTask(state, { id: context.userId, email: '', verified: true }, task));
    },
    mapError,
    mergeMessage: pull => mergeMessage(pull.title)
  };
  return {
    ...rules,
    beforePullCommand: guardPullCommand,
    beforeUpload: context => guardUpload(options, context),
    afterCommand: (context, event) => finishOnPlatform(options, context, event),
    sideData: {
      ...rules,
      beforeUpload: context => sideUploadRules(options, context),
      afterCommand: (context, event) => sideDataOnly(options, context, event)
    }
  };
}
