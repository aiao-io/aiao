/**
 * @fileoverview 平台扩展点上常设的 Admin 扩展（ADMIN-US-290 阶段 C、E2，构建计划 §3.2、T19～T21）。
 *
 * 只认钩子的上下文与平台的事件，不依赖哪一次请求，挂到平台的命令入口上（`teamCommitHandler` 的 `extension`）就承担整条命令。Admin 的规则在
 * 平台的同一个事务、同一把锁之下成立：
 * - `beforePullCommand`：变更请求与主干保护的守卫（`team-guards.ts`），在任何校验与写入之前；
 * - `beforeUpload`：推送先核对 `meta.admin` 与 Admin 的字段规则（版本链在内），再按 F5 第 1～9 步依次（所有者、终态、登记、分支头，再配额，
 *   再版本链）；
 * - `beforeOpenPull`、`pullSteward`、`excludedReviewers`、`mergeBlockers`、`beforeReplay`：建 PR 与重开、掌舵人是分支的当前所有者、
 *   历任所有者与版本作者回避、按分支与来源链延续的退回修改与必须处理的讨论、来源链过长、平台查不出而 Admin 查得出的检查；
 * - `afterCommand`：写 Admin 的附表（`team-side-data.ts`），再收尾（`team-finish.ts`：通知、审计、用量、版本行与广播），交回 Admin 的结果；
 * - `mapError`：宿主应用在合并事务里的检查（`ZA001`）、公开商品的发布触发器（`ZA282`）与跨工作台的商品标识冲突；`mergeMessage`：`Merge <标题>`。
 *
 * 不带 `meta.admin` 的平台调用不能走守卫与收尾，接替登记里的改指来源用 {@link adminTeamRules}。规则都调 `team-rules.ts`。拒绝经
 * `team-errors.ts` 的 `adminRefusal()` 带 Admin 的错误码、说明与详情交出。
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
  TeamRecord,
  TeamServerExtension,
  TeamTaskChain
} from '@aiao/rx-plugin-team/server';
import { lineageBlockers, lineageLimit, lineageOf, lineageTooLong } from '../approval.js';
import { applyChanges, revertChanges } from '../changes.js';
import {
  demand,
  permissions,
  type ChangeSet,
  type Check,
  type Commit,
  type CommitMeta,
  type Member,
  type Records,
  type SchemaManifest,
  type Workspace
} from '../model.js';
import { schemaModel, type EntityModel } from '../schema.js';
import { editTask } from './access.js';
import { demandUploadFields } from './input.js';
import { quotaGuard } from './quota.js';
import { RetryCommand } from './store.js';
import type { AdminAppStore, BranchState, GuardedRequest, LineageFacts, PullSource } from './team-app-store.js';
import { adminChecksOf } from './team-checks.js';
import { adminRefusal, guarded } from './team-errors.js';
import { stepsOf } from './team-events.js';
import { finishCommand, storedListLimit } from './team-finish.js';
import { guardPullCommand, rulesOf, uploadFingerprintOf } from './team-guards.js';
import { touchedKeys, trunkSeqOf } from './team-history.js';
import { guardedFacts, storedFacts, type HookFacts } from './team-hook-facts.js';
import { adminUploadOf, branchOf, taskOf, type AdminUpload, type UploadRuleReads } from './team-hook-reads.js';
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
import { writeSideData, type SideDataOptions } from './team-side-data.js';

/** {@link adminTeamExtension} 的选项：部署级的配额设置与部署注入的特殊业务检查。 */
export type AdminExtensionOptions = SideDataOptions;

/** 常设扩展：每条命令都要写明 Admin 操作，收尾也由它做。 */
export type AdminTeamExtension = TeamServerExtension<AdminAppStore>;

/** 沿来源分支往回走、读主干合并记录时至多的步数（平台读任务链的同一个上限）。 */
const chainLimit = 10_000;

/** `beforeUpload` 的上下文。 */
type UploadContext = Parameters<NonNullable<TeamServerExtension<AdminAppStore>['beforeUpload']>>[0];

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
 * 首次登记的两项：起点在主干第一父链上（读得到它所在的主干序号），原起点（有时）
 * 也在且不晚于起点。不登记时为空。
 *
 * @param reads - 平台的读取（只用 `readTaskChain`）
 * @param partition - 分区
 * @param register - 上传里的登记信息；不登记为 `null`
 * @returns 守卫要的两项
 */
async function registrationFactsOf(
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
const registrationFacts = (reads: UploadRuleReads, partition: TeamCommitPartition, upload: AdminUpload) =>
  registrationFactsOf(
    reads,
    partition,
    upload.register === null ? null : { ...upload.register, originBase: declaredOrigin(upload) }
  );

/**
 * 新增的记录在清单的每种实体里的位置：Admin 的记录以标识为键，这个标识不论在哪种实体里已经有一条，都不能再新增；平台以命名空间、实体与
 * 主键为键，要逐种实体去读。
 */
const insertedKeys = ({ entities }: SchemaManifest, units: readonly ChangeSet[]): TeamRecordKey[] =>
  units
    .filter(unit => unit.operation === 'insert')
    .flatMap(({ entityId }) => entities.map(({ namespace, entity }) => ({ namespace, entity, entityId })));

/** 主干头与几条记录在它上面的内容，出自同一个快照。 */
interface TrunkContent {
  readonly head: string;
  /** 按标识读到的，不论在哪种实体里 */
  readonly records: readonly TeamRecord[];
}

const placeOf = ({ namespace, entity, entityId }: TeamRecordKey) => JSON.stringify([namespace, entity, entityId]);

/**
 * 版本链核对要的已有数据（`acceptedChain()` 的 `ChainFacts`）：命令里已存在的版本；起点沿第一父链到共同起点（主干上的版本）的路径；
 * 新版本改到的记录在起点时的内容——主干头的内容按共同起点之后的合并倒回去，再接上任务分支自己的版本。找不到可信共同起点时内容为 null，
 * 其中碰到已经压缩合并进主干的版本（与一条已合并的分支共用，见 `carriesMergedMessage`）另记 `carriesMerged`。共同起点就是 `trunk` 的主干头时，
 * 内容从它里面取，没有之后的合并要倒回去。
 */
async function chainFacts(
  reads: UploadRuleReads,
  partition: TeamCommitPartition,
  schema: SchemaManifest,
  { expectedHead: start, commits }: ChainUpload,
  existing: ReadonlyMap<string, CommitMeta>,
  trunk: TrunkContent | null
) {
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
  // 两样同时读：推送没有锁主干，PostgreSQL 上一条语句读完，出自同一个快照，其间提交的合并不会只看到一半。还原失败不是上传的错，不换成拒绝
  let keys = touchedKeys([...units, ...own, ...insertedKeys(schema, units)]);
  if (trunk !== null && trunk.head === chain.base) {
    const wanted = new Set(keys.map(placeOf));
    const content = adminRecordsOf(trunk.records.filter(record => wanted.has(placeOf(record))));
    return { existing, path, content: applyChanges(content, own), carriesMerged: false };
  }
  for (;;) {
    const [records, merges] = await Promise.all([
      reads.readRecords(partition, keys),
      reads.readMainlineAfter(partition, chain.seq)
    ]);
    const content: Records = adminRecordsOf(records);
    const merged = relevant(merges);
    const wider = touchedKeys([...keys, ...merged]);
    if (wider.length === keys.length)
      return { existing, path, content: applyChanges(revertChanges(content, merged), own), carriesMerged: false };
    keys = wider;
  }
}

/** 版本自己就在主干上时，从它往回走一步也不用走：它的来源链就是它自己。 */
const trunkChain = (commitId: string, seq: number): TeamTaskChain => ({
  kind: 'mainline',
  base: commitId,
  seq,
  commits: []
});

/**
 * 版本自己就在主干上时，读几步交回的都一样（{@link trunkChain}）：读过的不再读一次。
 *
 * @param reads - 平台的读取
 * @param known - 已经知道的来源链，按版本
 * @returns 同样的读取，只在一次核对里用
 */
function rememberTrunk(reads: UploadRuleReads, known: Map<string, TeamTaskChain>): UploadRuleReads {
  return {
    ...reads,
    readTaskChain: async (partition, commitId, limit) => {
      const chain = known.get(commitId) ?? (await reads.readTaskChain(partition, commitId, limit));
      if (chain.kind === 'mainline' && chain.base === commitId) known.set(commitId, chain);
      return chain;
    }
  };
}

/**
 * 分支与首次登记的守卫：不用工作台的清单与配额就能判。
 *
 * @param context - 平台交来的推送
 * @param reads - 查登记的起点用的读取
 * @param upload - 翻好的命令，字段规则已核对过
 * @param known - 推送之前读到的这条分支；没登记、或应用没有工作台时为空
 */
async function branchRules(
  { partition, userId, current }: UploadContext,
  reads: UploadRuleReads,
  upload: AdminUpload,
  known: BranchState['state']['tasks']
): Promise<void> {
  const row = Object.hasOwn(known, upload.taskId) ? known[upload.taskId] : null;
  if (row !== null && current === null) throw new Error(`branch ${upload.taskId} is registered without a ref`);
  const tasks = row === null || current === null ? {} : { [row.id]: { ...row, head: current.head } };
  const state = { members: { [userId]: writerOf(userId) }, tasks, prs: {} };
  const user = { id: userId, email: '', verified: true };
  const facts = row === null ? await registrationFacts(reads, partition, upload) : {};
  guarded(() => {
    const task = uploadTaskGuards(state, user, upload);
    if (task === undefined) registrationGuards(upload, facts);
    // 名下的变更请求这里不用读：已合并看引用的终态，见 uploadRules()
    else uploadHeadGuards(state, task, upload);
  });
}

/**
 * 上传的守卫、配额与版本链，按 F5 的先后（见文件说明）；`upload` 是翻好的命令，字段规则已核对过；`branch` 是推送之前读到的工作台、用量与这条
 * 分支。
 */
async function uploadRules(
  options: AdminExtensionOptions,
  context: UploadContext,
  upload: AdminUpload,
  branch: BranchState
): Promise<void> {
  const { partition, userId, current } = context;
  const { expectedHead: start } = upload;
  const chains = new Map(branch.startSeq === null ? [] : [[start, trunkChain(start, branch.startSeq)]]);
  const reads = rememberTrunk(context.reads, chains);
  await branchRules(context, reads, upload, branch.state.tasks);
  // 已合并（压缩合并过）的分支（F5 第 7 步）先于配额与版本链判：放行，平台紧接着以 source_merged 拒（平台后续 P-E4）
  if (current?.squashedBy !== undefined) return;
  await uploadChainRules(options, { reads, partition, userId }, upload, branch);
}

/**
 * 推送之前的状态：名下有变更请求时连同它们一起读，审核中的那条另有审核记录、讨论与讨论锚定的预览（当场重算预览要）。
 */
async function pushedState(
  { app, partition, userId }: UploadContext,
  upload: AdminUpload,
  { state, pullIds }: BranchState
): Promise<Workspace> {
  if (pullIds.length === 0) return state;
  const known = { root: state.root, schema: state.schema };
  const loader = app.loader(partition, { taskId: upload.taskId, reviews: true, threads: 'open', known });
  await loader.workbench();
  return rulesOf(loader, upload, { id: userId });
}

/**
 * 平台的命令入口上推送之前：核对 `meta.admin`（X6）与 Admin 的字段规则（{@link demandUploadFields}），读工作台与这条分支，按规则判
 * （{@link uploadRules}），再把推送之前的状态（{@link pushedState}）与翻好的命令留在这次尝试的暂存里，写附表与收尾接着用。推送主干的根不是
 * Admin 的命令，都不做。
 */
async function guardUpload(options: AdminExtensionOptions, context: UploadContext): Promise<void> {
  const { app, partition, command, current, trunk } = context;
  if (command.ref === trunk) return;
  const fingerprint = uploadFingerprintOf(command);
  const upload = adminUploadOf(command);
  const { operationId, taskId } = upload;
  // 登记信息按请求里写的核对：翻好的那一份已经丢掉了多余的字段
  const register = command.meta?.['register'] ?? null;
  guarded(() => demandUploadFields({ operationId, taskId, register }, command.commits));
  const { expectedHead: start, commits } = upload;
  const branch = await app.branchState(partition, taskId, {
    start,
    commitIds: commits.map(commit => commit.commitId),
    entityIds: [...new Set(commits.flatMap(commit => commit.units.map(unit => unit.entityId)))]
  });
  if (branch === null) {
    // 应用没有工作台（例如已经删掉）：分支与起点都不在，先给出明确的拒绝；规则都过了才是 Admin 的行缺了，算服务端故障
    await branchRules(context, context.reads, upload, {});
    throw new Error(`workbench ${partition.teamId}/${partition.appId} has no Admin row`);
  }
  await uploadRules(options, context, upload, branch);
  // 平台紧接着以 source_merged 拒绝，不会走到收尾
  if (current?.squashedBy !== undefined) return;
  const before = await pushedState(context, upload, branch);
  const request: GuardedRequest = { command: upload, fingerprint, revision: null };
  Object.assign(app.scratch(), { before, rules: before, request });
}

/** 要核对的版本链：预期的分支头（首次推送是声明的起点）与命令里的版本。 */
interface ChainUpload {
  readonly expectedHead: string;
  readonly commits: Commit[];
}

/** {@link uploadChainRules} 读的范围：平台的读取、分区与上传者。 */
interface UploadRuleScope {
  readonly reads: UploadRuleReads;
  readonly partition: TeamCommitPartition;
  readonly userId: string;
}

/**
 * 上传的配额与版本链（F5 第 8、9 步）：先按命令里还不存在的版本判配额，再核对
 * 版本链（普通版本、父链、同一 ID 换内容、作者、只能接管本分支路径上的版本、清单与前像）。只读、什么都不写；拒绝是扩展的拒绝
 * （`ext:<Admin 错误码>`）。
 *
 * @param options - 部署级的配额设置
 * @param scope - 见 {@link UploadRuleScope}
 * @param upload - 预期的分支头（首次推送是声明的起点）与版本链
 * @param branch - 推送之前读到的工作台（清单、配额与用量）、命令里已经存在的版本，与一起读好的改到的记录
 */
async function uploadChainRules(
  options: Pick<AdminExtensionOptions, 'quota'>,
  { reads, partition, userId }: UploadRuleScope,
  upload: ChainUpload,
  branch: BranchState
): Promise<void> {
  const user = { id: userId, email: '', verified: true };
  const { state, stored, trunkRecords } = branch;
  const { schema } = state;
  const existing = new Map(stored.map(commit => [commit.id, commit]));
  const trunk = trunkRecords === null ? null : { head: state.head, records: trunkRecords };
  const chain = await chainFacts(reads, partition, schema, upload, existing, trunk);
  const fresh = upload.commits.filter(commit => !chain.existing.has(commit.commitId));
  guarded(() => quotaGuard(state, userId, fresh, options.quota));
  guarded(() => acceptedChain({ schema }, user, upload.expectedHead, upload.commits, chain));
}

// ———————————————————————————————————————— 变更请求 ————————————————————————————————————————

/** 建 PR 与重开：调用者是分支所有者且有 edit（建），分支没被接替、没归档或删除，有已推送的版本（建）。 */
async function beforeOpenPull(
  { caller }: TeamPullHookContext<AdminAppStore>,
  facts: HookFacts,
  opening: Parameters<NonNullable<TeamServerExtension<AdminAppStore>['beforeOpenPull']>>[1]
): Promise<void> {
  if (opening.kind === 'reopen') {
    const task = await facts.task(branchOf(opening.pull.sourceRef));
    guarded(() => {
      assertNotSucceeded(task);
      assertOpen(task);
    });
    return;
  }
  const row = await facts.task(branchOf(opening.sourceRef));
  const task = { ...row, head: opening.sourceHead };
  const state = { members: { [caller.userId]: memberOf(caller) } };
  guarded(() => {
    editTask(state, { id: caller.userId, email: '', verified: true }, task);
    assertNotSucceeded(task);
    assertOpen(task);
    demand(task.head !== task.base, 'empty', '先推送分支的修改再创建变更请求');
  });
}

/**
 * 退回修改过的审核者此刻的成员状态：拦截项只看他们还能不能审核。没有人退回修改过时不去读。
 */
async function senderMembers(
  { members }: TeamPullHookContext<AdminAppStore>,
  { reviews }: Pick<LineageFacts, 'reviews'>
): Promise<Record<string, Member>> {
  const senders = new Set(
    reviews.filter(review => review.decision === 'request_changes').map(review => review.reviewerId)
  );
  if (senders.size === 0) return {};
  const found = await members([...senders].sort());
  return Object.fromEntries([...found.values()].map(member => [member.userId, memberOf(member)]));
}

/**
 * 一条分支连同来源链上仍拦着合并的退回修改与必须处理的讨论（`approval.ts` 的 `lineageBlockers()`，与守卫 `team-rules.ts` 的
 * `branchBlocking()` 同一份规则）。审核记录跨变更请求按写入的先后排好：同一名审核者在几条变更请求上的结论以最后写下的为准。
 */
async function lineageBlocking(
  context: TeamPullHookContext<AdminAppStore>,
  facts: LineageFacts,
  chain: readonly string[]
) {
  const { prs, reviews, threads } = facts;
  const branches = chain.slice(0, lineageLimit + 1).map(taskId => prs.filter(pr => pr.taskId === taskId));
  return lineageBlockers(await senderMembers(context, facts), branches, reviews, threads);
}

/** 一种阻塞的列表：平台的阻塞合计至多 64 KiB，超过 {@link storedListLimit} 项时只带前面的，`omitted` 写明没带上的还有几项。 */
const listed = (name: string, items: readonly TeamJsonValue[]): TeamJsonObject => ({
  [name]: items.slice(0, storedListLimit),
  ...(items.length > storedListLimit ? { omitted: items.length - storedListLimit } : {})
});

/**
 * 检查的阻塞里逐处写明的上限。平台的阻塞合计至多 64 KiB，超过即内部错误，连变更请求都读不到；写满的退回修改与讨论约占 41 KiB，这里至多再用
 * 16 KiB。注入的检查交回的文本没有长度上限，所以每段文本也截短：`text` 是记录标识与字段，`message` 是说明，按字符计。
 */
const checkListLimits = { items: 20, bytes: 16_384, text: 128, message: 200 } as const;

/** 截短到至多 `limit` 个字符，截过的以省略号结尾。 */
function shortened(text: string, limit: number): string {
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : text;
}

/** 检查的阻塞里逐处写明的几项：按原来的先后取到 {@link checkListLimits} 为止；全部几条另写在 `count`。 */
function listedChecks(checks: readonly Check[]): TeamJsonObject[] {
  const { items, bytes, text, message } = checkListLimits;
  const listed: TeamJsonObject[] = [];
  let used = 0;
  for (const check of checks.slice(0, items)) {
    const item = {
      recordId: shortened(check.recordId, text),
      field: shortened(check.field, text),
      message: shortened(check.message, message)
    };
    used += new TextEncoder().encode(JSON.stringify(item)).length;
    if (used > bytes) break;
    listed.push(item);
  }
  return listed;
}

/** 判定合并阻塞的一次调用：部署设置、钩子的上下文与 Admin 的事实。 */
interface BlockerScope {
  readonly options: AdminExtensionOptions;
  readonly context: TeamPullHookContext<AdminAppStore>;
  readonly facts: HookFacts;
}

/** 合并阻塞（见文件说明）：只交回阻塞，不抛 Admin 的拒绝。 */
async function mergeBlockers(
  { options, context, facts }: BlockerScope,
  pull: TeamPull,
  status: TeamPullStatusView
): Promise<TeamExtensionBlocker[]> {
  const taskId = branchOf(pull.sourceRef);
  const lineage = await facts.lineage(pull, status.reviews);
  const chain = lineageOf(Object.fromEntries(lineage.tasks.map(task => [task.id, task])), taskId);
  const found: TeamExtensionBlocker[] = [];
  if (lineageTooLong(chain)) found.push({ reason: 'ext:lineage', details: { limit: lineageLimit } });
  const { reviews, threads } = await lineageBlocking(context, lineage, chain);
  const sentBack = reviews.map(({ prId, reviewerId }) => ({ prId, reviewerId }));
  if (reviews.length > 0) found.push({ reason: 'ext:sent_back', details: listed('reviews', sentBack) });
  const threadIds = threads.map(thread => thread.id);
  if (threads.length > 0) found.push({ reason: 'ext:required_thread', details: listed('threads', threadIds) });
  const candidate = status.candidate;
  if (candidate !== null && status.current && candidate.findings.length === 0) {
    const checks = await adminChecksNow({ options, context, facts }, candidate);
    if (checks.length > 0)
      found.push({ reason: 'ext:checks', details: { count: checks.length, checks: listedChecks(checks) } });
  }
  return found;
}

/** 实体有一对一关联：它的外键描述里没有声明唯一，照关联种类算唯一（{@link RecordField.unique}）。 */
const hasOneToOne = (entity: EntityModel): boolean =>
  entity.fields.some(field => field.unique && !field.descriptor.unique);

/**
 * 当前预览的 Admin 检查：清单规则的结果由预览绑定的主干头与数据模式版本定，读 `candidate_meta` 里存下的。三种情形照写附表的同一份算法
 * 当场算：
 * - 同一条组合命令里刚生成、附表还没写的（一键合并在平台的一步里生成预览随即合并，X9）；
 * - 部署注入了特殊业务检查：它是部署的代码，预览生成之后可以换掉，合并之前要按此刻的重算；
 * - 清单里有一对一关联：早先的版本不查它的唯一，升级之前生成、还是当前的预览存着的「通过」不作数。
 */
async function adminChecksNow(
  { options, context: { reads, partition }, facts }: BlockerScope,
  { pullId, candidateId, schemaVersion }: TeamCandidate
): Promise<readonly Check[]> {
  const schema = await facts.schema(schemaVersion);
  const settled = options.checks === undefined && !schemaModel(schema).entities.some(hasOneToOne);
  const stored = settled ? await facts.checks(candidateId) : null;
  if (stored !== null) return stored;
  const delta = await reads.readCandidateDelta(partition, pullId, candidateId);
  return adminChecksOf(reads, partition, schema, delta, options.checks);
}

/**
 * 回避名单：分支的当前与历任所有者、版本作者。名单上的人不能批准、退回修改与撤销阻塞意见。当前预览里手动填写过取值的生成者不列进来：平台
 * 自己不让他批准与撤销，退回修改他照常可以（契约 C05 修订第 ① 项的第四类）。
 */
async function excludedReviewers(facts: HookFacts, pull: TeamPull): Promise<string[]> {
  const { ownerId, pastOwners, versionAuthors } = await facts.task(branchOf(pull.sourceRef));
  return [...new Set([ownerId, ...pastOwners, ...versionAuthors])];
}

// ———————————————————————————————————————— afterCommand ————————————————————————————————————————

/** 推送主干的根：不是 Admin 的命令，附表与收尾都不做（工作台由初始化另写）。 */
const isTrunkUpload = async (
  { reads, partition }: Pick<TeamCommandHookContext<AdminAppStore>, 'reads' | 'partition'>,
  event: TeamCommandEvent
): Promise<boolean> => event.command === 'upload' && event.input.ref === (await reads.readTrunk(partition));

/**
 * 新建变更请求的命令在写附表之前共享锁住来源分支的引用，写附表时核对分支头还是守卫读到的那个（{@link writeSideData}），不同即整笔重来。平台读
 * 来源头时不锁引用，而新的那一行提交之前别人看不到、也没有 `pull_meta` 可等：同一条分支上的推送既等不到它，也不会给它重算预览，留下的就是
 * 一条按旧的分支头送审的变更请求。取锁的先后照旧（X28）：变更请求行 → 引用 → `pull_meta`。
 *
 * @returns 这条命令新建的变更请求各自的来源分支
 */
async function holdSources(
  { app, partition }: Pick<TeamCommandHookContext<AdminAppStore>, 'app' | 'partition'>,
  before: Workspace,
  event: TeamCommandEvent
): Promise<ReadonlyMap<string, PullSource>> {
  const created = new Map<string, PullSource>();
  for (const step of stepsOf(event)) {
    if (step.command !== 'create') continue;
    const { pullId, sourceRef } = step.result;
    await app.holdBranch(partition, sourceRef);
    created.set(pullId, { ref: sourceRef, head: before.tasks[branchOf(sourceRef)].head });
  }
  return created;
}

/**
 * 平台当场重算了预览的就是推送之前读到的审核中的那一条：平台在取分支的锁之前先找它，其间换了一条时整笔重来。读过之后别的变更请求有没有变，
 * 由收尾重读之后核对（`team-finish.ts`）。
 */
function demandRegenerated(before: Workspace, event: Extract<TeamCommandEvent, { readonly command: 'upload' }>): void {
  const taskId = branchOf(event.input.ref);
  const reviewing = Object.values(before.prs).find(pr => pr.taskId === taskId && pr.status === 'review');
  if (event.regenerated?.pull.pullId !== reviewing?.id) throw new RetryCommand('PRs of the task changed');
}

/**
 * 平台的命令入口上命令写完之后：附表、新预览的历史部分，再收尾，`output` 是 Admin 的结果。守卫留下的状态与命令一定在，没有说明这条命令绕过
 * 了守卫，按内部错误处理，整笔回滚。
 */
async function finishOnPlatform(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminAppStore>,
  event: TeamCommandEvent
): Promise<TeamCommandEffects | undefined> {
  const { before, request } = context.app.scratch();
  if (before === null || request === undefined) {
    if (await isTrunkUpload(context, event)) return undefined;
    throw new Error(`the platform command ${event.command} reached afterCommand without its Admin guard`);
  }
  const { command, fingerprint, revision } = request;
  const created = await holdSources(context, before, event);
  const facts = guardedFacts(context, context.app.scratch());
  if (event.command === 'upload') demandRegenerated(before, event);
  const side = await writeSideData({ options, context, facts }, event, { revision, created });
  const input = { before, command, fingerprint, events: [event], ...side, quota: options.quota };
  return { output: await finishCommand(context, input) };
}

// ———————————————————————————————————————— mapError ————————————————————————————————————————

/** 公开商品的发布触发器（`ZA282`）给出的原因，与现行的说明。 */
const catalogMessages: Readonly<Record<string, string>> = {
  'price-range': '公开商品的售价超出范围：最多 10 位整数、2 位小数',
  'id-taken': '商品的记录标识已被别的工作台占用',
  'invalid-id': '商品的记录标识必须是规范的小写 UUID'
};

/**
 * 宿主应用的触发器在合并（以及上传、审核等平台命令）的事务里拒绝时用的 SQLSTATE：
 * `RAISE EXCEPTION '商品「%」缺少封面', name USING ERRCODE = 'ZA001', DETAIL = 'missing-cover'`。整笔命令回滚，消息原样显示给用户，
 * `DETAIL` 是给程序看的原因（可以不给）。消息由宿主写，不要放进内部细节。
 */
export const hostRefusalState = 'ZA001';

/**
 * 回滚之后的数据库错误（纯函数）：宿主应用的拒绝（{@link hostRefusalState}）与商品的发布触发器换成 Admin 的拒绝，跨工作台的商品标识冲突交给
 * 重试；别的不认。
 */
function mapError(error: unknown): ReturnType<NonNullable<TeamServerExtension<AdminAppStore>['mapError']>> {
  if (!(error instanceof Error)) return null;
  const { code, schema, table, detail } = error as Error & Record<'code' | 'schema' | 'table' | 'detail', unknown>;
  if (code === '23505' && schema === 'admin_private' && table === 'catalog_item_ids') return 'transient';
  if (code === hostRefusalState && error.message.trim())
    return adminRefusal('invalid', error.message, typeof detail === 'string' ? { reason: detail } : {});
  if (code !== 'ZA282' || typeof detail !== 'string' || !Object.hasOwn(catalogMessages, detail)) return null;
  return adminRefusal('invalid', catalogMessages[detail], { reason: detail });
}

/** {@link adminTeamRules} 与 {@link adminTeamExtension} 共用的规则；`factsOf` 是从哪里取 Admin 的事实（`team-hook-facts.ts`）。 */
const pullRules = (
  options: AdminExtensionOptions,
  factsOf: (context: TeamPullHookContext<AdminAppStore>) => HookFacts
): TeamServerExtension<AdminAppStore> => ({
  beforeOpenPull: (context, opening) => beforeOpenPull(context, factsOf(context), opening),
  pullSteward: async (context, pull) => (await factsOf(context).task(branchOf(pull.sourceRef))).ownerId,
  excludedReviewers: (context, pull) => excludedReviewers(factsOf(context), pull),
  mergeBlockers: (context, pull, status) => mergeBlockers({ options, context, facts: factsOf(context) }, pull, status),
  beforeReplay: async (context, replay) => {
    if (replay.command !== 'upload' || replay.input.ref === (await context.reads.readTrunk(context.partition))) return;
    const task = await taskOf(context.app, context.partition, branchOf(replay.input.ref));
    const state = { members: { [context.userId]: writerOf(context.userId) } };
    guarded(() => editTask(state, { id: context.userId, email: '', verified: true }, task));
  },
  mapError,
  mergeMessage: pull => mergeMessage(pull.title)
});

/**
 * 平台在自己的锁之下按 Admin 的规则判的那几项：建 PR 与重开、掌舵人、回避名单、合并阻塞、重放再确认、数据库错误与合并说明。常设扩展在它
 * 之上加守卫与收尾；接替登记里的改指来源（`pg-workspace.ts`）不带 `meta.admin`、附表自己写，只用这几项。不能挂在平台的命令入口上：谁都能
 * 直接调它，守卫不能省。
 *
 * @param options - 部署级的配额设置与部署注入的特殊业务检查
 * @returns 没有守卫、不写附表、不收尾的扩展
 */
export const adminTeamRules = (options: AdminExtensionOptions): TeamServerExtension<AdminAppStore> =>
  pullRules(options, storedFacts);

/**
 * 平台扩展点上常设的 Admin 扩展（见文件说明）。
 *
 * @param options - 部署级的配额设置与部署注入的特殊业务检查
 * @returns 交给平台命令入口的扩展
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
  return {
    ...pullRules(options, context => guardedFacts(context, context.app.scratch())),
    beforePullCommand: guardPullCommand,
    beforeUpload: context => guardUpload(options, context),
    afterCommand: (context, event) => finishOnPlatform(options, context, event)
  };
}
