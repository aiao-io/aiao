/**
 * @fileoverview 平台扩展点上常设的 Admin 扩展（ADMIN-US-290 阶段 C，构建计划 C3、§5、T12）。
 *
 * 只认钩子的上下文与平台的事件，不依赖哪一次请求，阶段 E2 原样挂到平台的命令入口上（`teamCommitHandler` 的 `extension`）。Admin 的规则
 * 在平台的同一个事务、同一把锁之下成立：
 * - `beforeUpload`：F5 第 1～9 步依次（所有者、终态、登记、分支头，再配额，再版本链），都在任何写入之前；
 * - `reviewInbox`：「待我审核」照契约 C07 与 ADMIN-US-265（阶段 E2 的平台后续 P11，D-52 第 1 项）；
 * - `beforeOpenPull`、`pullSteward`、`excludedReviewers`、`mergeBlockers`、`beforeReplay`：建 PR 与重开、掌舵人是分支的当前所有者、
 *   历任所有者与版本作者回避、按分支与来源链延续的退回修改与必须处理的讨论、来源链过长、平台查不出而 Admin 查得出的检查；
 * - `afterCommand`：写 Admin 的附表（`pull_meta`、`candidate_meta`——新预览的覆盖标注与特殊业务检查在这里按平台的数据现算，重新打开的讨论记进
 *   `memo` 留给命令的收尾——、`review_meta`）、分支登记、用量与合并的变更日志；只有审核权的成员
 *   刷新出有冲突的预览、并发写入越过配额时整笔拒绝；
 * - `mapError`：公开商品的发布触发器（`ZA282`）与跨工作台的商品标识冲突；`mergeMessage`：`Merge <标题>`。
 *
 * 规则都调 `team-rules.ts`（引擎与命令扩展的守卫预检用的同一份）。拒绝经 `team-errors.ts` 的 `adminRefusal()` 带 Admin 的错误码、说明与
 * 详情交出。
 */
import {
  teamApprovalStagesOf,
  type TeamCandidate,
  type TeamExtensionBlocker,
  type TeamPull,
  type TeamRecordKey
} from '@aiao/rx-plugin-team';
import {
  type TeamCommandEvent,
  type TeamCommandHookContext,
  type TeamCommitPartition,
  type TeamCommitUploadCommand,
  type TeamHookReads,
  type TeamJsonObject,
  type TeamMemberState,
  type TeamPullHookContext,
  type TeamPullStatusView,
  type TeamRecord,
  type TeamRecordDelta,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { lineageBlockers, lineageLimit, lineageOf, lineageTooLong, type BlockingReview } from '../approval.js';
import { applyChanges, revertChanges } from '../changes.js';
import { checkMerged, type RecordCheck } from '../checks.js';
import {
  CollaborationError,
  demand,
  permissions,
  type ChangeSet,
  type Check,
  type Commit,
  type CommitMeta,
  type DataRow,
  type Member,
  type PullRequest,
  type QuotaSettings,
  type Records,
  type SchemaManifest,
  type Value
} from '../model.js';
import type { OverrideMark } from '../overrides.js';
import { isMissing, schemaModel, uniqueKey, type EntityModel, type RecordField } from '../schema.js';
import { editTask } from './access.js';
import { commitBytes, quotaGuard } from './quota.js';
import type { AdminAppStore, TeamTaskRow } from './team-app-store.js';
import { adminRefusal, extensionAdminCodes, type ExtensionAdminCode } from './team-errors.js';
import { candidatesOf, stepsOf, type TeamCandidateMade, type TeamStepEvent } from './team-events.js';
import { overridesOfCandidate, reopenedThreadsOf, type EarlierPreview } from './team-history.js';
import { adminChangesOf, adminConflictOf, adminRecordsOf, adminResolutionOf } from './team-keys.js';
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
import { teamValueTypeOf } from './team-schema.js';

/** {@link adminTeamExtension} 的选项。 */
export interface AdminExtensionOptions {
  /** 部署级的配额设置（`config.ts` 的 `quotaSettings()`） */
  readonly quota: QuotaSettings;
  /**
   * 部署注入的特殊业务检查（`checks.ts` 的 {@link RecordCheck}，默认没有）：对每份新预览改动过的记录追加在清单规则之后，任何一条都会
   * 让预览不能批准与合并（与引擎的 `generatePreview()` 同一口径）。
   */
  readonly checks?: RecordCheck;
}

/** `memo` 里重新打开的讨论的键：{@link adminTeamExtension} 的 `afterCommand` 记下 `Map<变更请求标识, 讨论标识[]>`，命令的收尾写进讨论行。 */
export const reopenedThreadsKey = 'admin:reopened-threads';

/** 分支的引用前缀：Admin 的分支都是 `tasks/<分支>`。 */
const branchPrefix = 'tasks/';
/** 沿来源分支往回走、读主干合并记录时至多的步数（平台读任务链的同一个上限）。 */
const chainLimit = 10_000;

const isAdminCode = (code: string): code is ExtensionAdminCode =>
  (extensionAdminCodes as readonly string[]).includes(code);

/** Admin 规则的拒绝换成扩展的拒绝（`ext:<Admin 错误码>`，说明与详情原样）；别的错误原样抛出。 */
function refusalOf(error: unknown): never {
  if (!(error instanceof CollaborationError)) throw error;
  if (!isAdminCode(error.code))
    throw new Error(`Admin rule refused with ${error.code}, which an extension cannot carry`);
  throw adminRefusal(error.code, error.message, error.details as TeamJsonObject);
}

/** 跑一段 Admin 规则，拒绝换成扩展的拒绝。 */
function guarded<T>(rule: () => T): T {
  try {
    return rule();
  } catch (error) {
    return refusalOf(error);
  }
}

/** 引用对应的分支标识；不是 Admin 的分支即「请求字段不合法」。 */
function branchOf(ref: string): string {
  if (!ref.startsWith(branchPrefix)) refusalOf(new CollaborationError('invalid', '请求字段不合法'));
  return ref.slice(branchPrefix.length);
}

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

/** 上传里的登记信息（`meta.register`）：分支名、起点与原起点；不带为 `null`，形状不对即「请求字段不合法」。 */
function registrationOf(meta: TeamJsonObject | undefined) {
  const register = meta?.['register'];
  if (register === undefined || register === null) return null;
  const record = register as Record<string, unknown>;
  const valid =
    typeof register === 'object' &&
    !Array.isArray(register) &&
    typeof record['name'] === 'string' &&
    record['name'].trim().length > 0 &&
    typeof record['base'] === 'string' &&
    (record['originBase'] === undefined || record['originBase'] === null || typeof record['originBase'] === 'string');
  if (!valid) refusalOf(new CollaborationError('invalid', '请求字段不合法'));
  return {
    name: record['name'] as string,
    base: record['base'] as string,
    originBase: (record['originBase'] ?? null) as string | null
  };
}

/** 平台的上传翻成 Admin 的上传命令（守卫读它）。没有预期头也没有登记信息时，空的预期头不等于任何分支头，守卫按预期头不对回答。 */
function adminUploadOf(command: TeamCommitUploadCommand) {
  const register = registrationOf(command.meta);
  return {
    type: 'upload' as const,
    operationId: command.operationId,
    taskId: branchOf(command.ref),
    expectedHead: command.expectedHead ?? register?.base ?? '',
    commits: command.commits.map(serializeCommitExchangeRecord) as Commit[],
    register
  };
}
type AdminUpload = ReturnType<typeof adminUploadOf>;

/**
 * 首次登记的两项（扩展的 `beforeUpload` 与命令扩展的守卫预检共用）：起点在主干第一父链上（读得到它所在的主干序号），原起点（有时）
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
  const seqOf = async (commitId: string) => {
    const chain = await reads.readTaskChain(partition, commitId, 0);
    return chain.kind === 'mainline' && chain.base === commitId ? chain.seq : null;
  };
  const base = await seqOf(register.base);
  const originBase = register.originBase ?? null;
  const origin = originBase === null ? null : await seqOf(originBase);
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

/** 一批变更单元改到的记录位置（去重）。 */
function touchedKeys(units: readonly TeamRecordKey[]): TeamRecordKey[] {
  const keys = new Map(units.map(unit => [JSON.stringify([unit.namespace, unit.entity, unit.entityId]), unit]));
  return [...keys.values()].map(({ namespace, entity, entityId }) => ({ namespace, entity, entityId }));
}

/**
 * 版本链核对要的已有数据（`acceptedChain()` 的 `ChainFacts`）：命令里已存在的版本；起点沿第一父链到共同起点（主干上的版本）的路径；
 * 新版本改到的记录在起点时的内容——主干头的内容按共同起点之后的合并倒回去，再接上任务分支自己的版本。找不到可信共同起点时内容为 null，
 * 其中碰到已经压缩合并进主干的版本（从已合并的分支另存而来）另记 `carriesMerged`。
 */
async function chainFacts(
  reads: TeamHookReads,
  partition: TeamCommitPartition,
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
  const keys = touchedKeys(commits.flatMap(commit => commit.units));
  const trunk: Records = adminRecordsOf(await reads.readRecords(partition, keys));
  const merges = await reads.readMainlineAfter(partition, chain.seq);
  const ids = new Set(keys.map(key => key.entityId));
  // 平台存下的单元都经过 Admin 的解析与核对，取值只有 JSON 标量
  const relevant = (units: readonly TeamRecordKey[]) =>
    units.filter(unit => ids.has(unit.entityId)) as unknown as readonly ChangeSet[];
  for (const merge of [...merges].reverse()) revertChanges(trunk, relevant(merge.units));
  for (const commit of chain.commits) applyChanges(trunk, relevant(commit.units));
  return { existing, path, content: trunk, carriesMerged: false };
}

/**
 * Admin 形状的检查（`checks.ts` 的 `checkMerged()`，加上部署注入的特殊业务检查）：改动过的记录取候选结果，跨记录的检查经平台分两轮读主干
 * （同阶段 C 之前的 `merge-inputs.ts`）：
 * 1. 改动过的记录取值涉及的唯一键（持有者读整行，都是受牵连的记录）与关联目标，引用了改动记录的记录（也是受牵连的记录）；
 * 2. 受牵连的记录自己的唯一键（只要持有者）与关联目标——`checkMerged()` 连同它们一起检查，缺了哪个都是内部错误。
 *
 * @param options - 部署注入的特殊业务检查（不给即没有）
 * @param reads - 平台的只读读取
 * @param partition - 分区
 * @param schema - 候选生成时的数据模式
 * @param delta - 候选的结果相对主干头的增量
 * @returns 检查，与它们涉及的记录所在的位置（实体）
 */
export async function adminChecksOf(
  options: Pick<AdminExtensionOptions, 'checks'>,
  reads: TeamHookReads,
  partition: TeamCommitPartition,
  schema: SchemaManifest,
  delta: TeamRecordDelta
): Promise<AdminChecks> {
  const model = schemaModel(schema);
  const places = new Map<string, TeamRecordKey>();
  const place = ({ namespace, entity, entityId }: TeamRecordKey) =>
    places.set(entityId, { namespace, entity, entityId });
  const after = [...delta.inserts, ...delta.updates.map(update => update.after)];
  const merged = adminRecordsOf(after);
  const touched = new Set([...after, ...delta.deletes].map(record => record.entityId));
  for (const record of [...after, ...delta.deletes]) place(record);
  const related: Records = {};
  const known = new Set(touched);
  const suspects = new Set<string>();
  const holders: Record<string, string[]> = {};
  const relate = (records: readonly TeamRecord[], suspect: boolean) => {
    for (const record of records.filter(item => !touched.has(item.entityId))) {
      Object.assign(related, adminRecordsOf([record]));
      place(record);
      known.add(record.entityId);
      if (suspect) suspects.add(record.entityId);
    }
  };
  /** 唯一键在主干里的持有者；`suspect` 时持有者整行读进来、算受牵连的记录。读过的键不再读。 */
  const loadHolders = async (entity: EntityModel, field: RecordField, value: Value, suspect: boolean) => {
    const key = uniqueKey(entity.entity, field, value);
    if (Object.hasOwn(holders, key)) return;
    const found = await reads.findRecords(partition, entity, field.name, [value], teamValueTypeOf(field));
    holders[key] = found.map(record => record.entityId).sort();
    if (suspect) relate(found, true);
  };
  /** 一行要的跨记录数据：唯一键的持有者与关联目标（读过的、改动过的不再读）。 */
  const preload = async (row: DataRow, suspect: boolean) => {
    const entity = model.entity(row.entity);
    for (const field of entity?.fields ?? []) {
      const value = row.fields[field.name];
      if (entity === undefined || isMissing(value)) continue;
      if (field.descriptor.unique) await loadHolders(entity, field, value, suspect);
      const target = field.target === undefined ? undefined : model.entity(field.target);
      if (target === undefined || typeof value !== 'string' || known.has(value)) continue;
      known.add(value);
      relate(
        await reads.readRecords(partition, [{ namespace: target.namespace, entity: target.entity, entityId: value }]),
        false
      );
    }
  };
  for (const row of Object.values(merged)) await preload(row, true);
  const changedEntities = new Set([...after, ...delta.deletes].map(record => record.entity));
  for (const entity of model.entities)
    for (const field of entity.fields.filter(item => item.target !== undefined && changedEntities.has(item.target)))
      relate(await reads.findRecords(partition, entity, field.name, [...touched]), true);
  // 第二轮：受牵连的记录自己的唯一键与关联目标
  for (const id of [...suspects]) await preload(related[id], false);
  const checks = checkMerged(schema, {
    touched: [...touched].sort(),
    merged,
    related,
    known: [...known],
    suspects: [...suspects],
    holders
  });
  const extra = options.checks === undefined ? [] : extensionChecks(options.checks, schema, delta);
  return { checks: [...checks, ...extra], places };
}

/** {@link adminChecksOf} 的结果：检查，与它们涉及的记录所在的位置（实体）。 */
export interface AdminChecks {
  readonly checks: Check[];
  readonly places: ReadonlyMap<string, TeamRecordKey>;
}

/**
 * 部署注入的特殊业务检查对这份预览改动过的记录的检查（`governance.ts` 的 `extensionChecks()` 同一口径）：按记录标识排序的前后整行；
 * 交回的不是可存进预览的检查（记录、字段与文案都是文本）说明部署注入的扩展有误，按内部错误处理。
 */
function extensionChecks(hook: RecordCheck, schema: SchemaManifest, delta: TeamRecordDelta): Check[] {
  const rowOf = (record: TeamRecord) => adminRecordsOf([record])[record.entityId];
  const changed = [
    ...delta.inserts.map(record => ({ id: record.entityId, before: undefined, after: rowOf(record) })),
    ...delta.updates.map(({ before, after }) => ({ id: after.entityId, before: rowOf(before), after: rowOf(after) })),
    ...delta.deletes.map(record => ({ id: record.entityId, before: rowOf(record), after: undefined }))
  ].sort((a, b) =>
    a.id < b.id ? -1
    : a.id > b.id ? 1
    : 0
  );
  const checks = hook({ schema: structuredClone(schema), changed });
  if (!checks.every(check => [check.recordId, check.field, check.message].every(text => typeof text === 'string')))
    throw new Error('The record check extension returned malformed checks');
  return checks.map(({ recordId, field, message }) => ({ recordId, field, message }));
}

/** 工作台的 Admin 行；没有初始化即内部错误。 */
async function workbenchOf(app: AdminAppStore, partition: TeamCommitPartition) {
  const row = await app.workbench(partition);
  if (row === null) throw new Error(`workbench ${partition.teamId}/${partition.appId} has no Admin row`);
  return row;
}

/** 工作台当前版本的 Admin 清单；`schema_meta` 缺了即内部错误。 */
async function schemaOf(
  app: AdminAppStore,
  reads: TeamHookReads,
  partition: TeamCommitPartition
): Promise<SchemaManifest> {
  const workbench = await reads.readWorkbench(partition);
  if (workbench === null) throw new Error(`partition ${partition.teamId}/${partition.appId} has no workbench`);
  const schema = await app.schema(partition, workbench.schema.version);
  if (schema === null) throw new Error(`schema_meta v${workbench.schema.version} is missing`);
  return schema;
}

/** 分支登记行；没有即内部错误（PR 的来源都已登记）。 */
async function taskOf(app: AdminAppStore, partition: TeamCommitPartition, taskId: string): Promise<TeamTaskRow> {
  const [task] = await app.tasks(partition, [taskId]);
  if (task === undefined) throw new Error(`branch ${taskId} is not registered`);
  return task;
}

/** 上传的守卫、配额与版本链，按 F5 的先后（见文件说明）。 */
async function beforeUpload(
  options: AdminExtensionOptions,
  context: Parameters<NonNullable<TeamServerExtension<AdminAppStore>['beforeUpload']>>[0]
): Promise<void> {
  const { app, reads, partition, userId, command, current, trunk } = context;
  // 主干只收空的根（平台的 protected_ref 已判过），Admin 的初始化另写它；这里不再拦
  if (command.ref === trunk) return;
  const upload = adminUploadOf(command);
  const [row] = await app.tasks(partition, [upload.taskId]);
  if (row !== undefined && current === null) throw new Error(`branch ${upload.taskId} is registered without a ref`);
  const tasks = row === undefined || current === null ? {} : { [row.id]: { ...row, head: current.head } };
  const state = { members: { [userId]: writerOf(userId) }, tasks, prs: {} };
  const user = { id: userId, email: '', verified: true };
  const facts = row === undefined ? await registrationFacts(reads, partition, upload) : {};
  guarded(() => {
    const task = uploadTaskGuards(state, user, upload);
    if (task === undefined) registrationGuards(upload, facts);
    // 已合并（压缩合并过）的分支由平台的 source_merged 先拒，名下的变更请求这里不用读
    else uploadHeadGuards(state, task, upload);
  });
  await uploadChainRules(options, { app, reads, partition, userId }, upload);
}

/** {@link uploadChainRules} 读写的范围：Admin 存储、平台的读取、分区与上传者。 */
export interface UploadRuleScope {
  readonly app: AdminAppStore;
  readonly reads: TeamHookReads;
  readonly partition: TeamCommitPartition;
  readonly userId: string;
}

/**
 * 上传的配额与版本链（F5 第 8、9 步，扩展的 `beforeUpload` 里跑）：先按命令里还不存在的版本判配额，再核对
 * 版本链（普通版本、父链、同一 ID 换内容、作者、只能接管本分支路径上的版本、清单与前像）。只读、什么都不写；拒绝是扩展的拒绝
 * （`ext:<Admin 错误码>`）。
 *
 * @param options - 部署级的配额设置
 * @param scope - 见 {@link UploadRuleScope}
 * @param upload - 预期的分支头（首次推送是声明的起点）与版本链
 */
async function uploadChainRules(
  options: AdminExtensionOptions,
  scope: UploadRuleScope,
  upload: { readonly expectedHead: string; readonly commits: Commit[] }
): Promise<void> {
  const { app, reads, partition, userId } = scope;
  const user = { id: userId, email: '', verified: true };
  const chain = await chainFacts(reads, partition, upload.expectedHead, upload.commits);
  const fresh = upload.commits.filter(commit => !chain.existing.has(commit.commitId));
  const workbench = await workbenchOf(app, partition);
  const usage = {
    quota: workbench.quota,
    usage: workbench.usage,
    memberUsage: { [userId]: await app.memberUsage(partition, userId) }
  };
  guarded(() => quotaGuard(usage, userId, fresh, options.quota));
  const schema = await schemaOf(app, reads, partition);
  guarded(() => acceptedChain({ schema }, user, upload.expectedHead, upload.commits, chain));
}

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
  const reviews: BlockingReview[] = [];
  for (const id of chain) {
    const prs: Pick<PullRequest, 'id' | 'status'>[] = [];
    for (const pullId of await app.pullIdsOf(partition, `${branchPrefix}${id}`)) {
      const pull = await reads.readPull(partition, pullId);
      if (pull === null) throw new Error(`pull ${pullId} vanished`);
      prs.push({ id: pull.pullId, status: statusOf(pull) });
      for (const review of await reads.readReviews(partition, pullId))
        reviews.push({
          prId: pullId,
          reviewerId: review.reviewerId,
          decision: review.verdict,
          ...(review.dismissedReviewerId === null ? {} : { dismissedReviewerId: review.dismissedReviewerId })
        });
    }
    branches.push(prs);
  }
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
  const blocking = await lineageBlocking(context, rows, taskId);
  if (blocking.reviews.length > 0)
    found.push({
      reason: 'ext:sent_back',
      details: { reviews: blocking.reviews.map(review => ({ prId: review.prId, reviewerId: review.reviewerId })) }
    });
  if (blocking.threads.length > 0)
    found.push({ reason: 'ext:required_thread', details: { threads: blocking.threads.map(thread => thread.id) } });
  const candidate = status.candidate;
  // 预览已有平台的发现（冲突）时平台自会拦下，Admin 的检查不算（也省掉这次读，或一次候选预览的现算）
  if (candidate !== null && status.current && candidate.findings.length === 0) {
    const checks = await adminChecksOfCurrent(options, context, pull, candidate);
    if (checks.length > 0) found.push({ reason: 'ext:checks', details: { count: checks.length } });
  }
  return found;
}

/**
 * 当前预览的 Admin 检查：读 `candidate_meta`；同一条组合命令里刚生成、附表还没写的（一键合并在平台的一步里生成预览随即合并）按平台的候选预览
 * （同一个事务里就是这份预览的结果增量）现算。
 */
async function adminChecksOfCurrent(
  options: AdminExtensionOptions,
  context: TeamPullHookContext<AdminAppStore>,
  pull: TeamPull,
  candidate: TeamCandidate
): Promise<readonly Check[]> {
  const { app, reads, partition } = context;
  const meta = (await app.candidateMeta(partition, [candidate.candidateId]))[candidate.candidateId];
  if (meta !== undefined) return meta.checks;
  const preview = await reads.readCandidatePreview(partition, pull.sourceRef, candidate.resolutions);
  if (preview.digest !== candidate.digest)
    throw new Error(`the preview of ${pull.sourceRef} no longer matches candidate ${candidate.candidateId}`);
  const schema = await schemaOf(app, reads, partition);
  return (await adminChecksOf(options, reads, partition, schema, preview.delta)).checks;
}

/** 回避名单（作者之外）：分支的当前与历任所有者、版本作者，以及当前候选里手动填写过取值的生成者（契约 C05 第 ①、⑥ 项）。 */
function excludedOf(task: TeamTaskRow, candidate: TeamCandidate | null): string[] {
  const manual =
    candidate !== null && candidate.resolutions.some(resolution => resolution.choice === 'custom') ?
      [candidate.createdBy]
    : [];
  return [...new Set([task.ownerId, ...task.pastOwners, ...task.versionAuthors, ...manual])];
}

/** 回避名单：见 {@link excludedOf}。 */
async function excludedReviewers(
  context: TeamPullHookContext<AdminAppStore>,
  pull: TeamPull,
  candidate: TeamCandidate | null
): Promise<string[]> {
  const { app, partition } = context;
  return excludedOf(await taskOf(app, partition, branchOf(pull.sourceRef)), candidate);
}

/**
 * 调用者在这个变更请求上最近一次不是撤销的结论是否仍针对当前内容（契约 C07）：没有结论，不算；批准针对的是当前预览（Admin 的
 * `pull_meta.candidate_id`），不算；退回修改审核时的来源头（`review_meta.source`）就是来源分支此刻的头，不算。
 */
async function concludedOnCurrent(
  context: TeamPullHookContext<AdminAppStore>,
  pull: TeamPull,
  candidateId: string | null
): Promise<boolean> {
  const { app, reads, partition, userId } = context;
  const reviews = await reads.readReviews(partition, pull.pullId);
  const latest = reviews.findLast(review => review.reviewerId === userId && review.verdict !== 'dismiss');
  if (latest === undefined) return false;
  if (latest.verdict === 'approve') return latest.candidateId === candidateId;
  const meta = (await app.reviewMeta(partition, pull.pullId))[String(latest.seq)];
  if (meta === undefined) throw new Error(`review_meta of ${pull.pullId}#${latest.seq} is missing`);
  return meta.source === (await reads.readHead(partition, pull.sourceRef));
}

/**
 * 待我审核（契约 C07、ADMIN-US-265，阶段 E2 的平台后续 P11）：打开着、不是草稿、不是我发起的变更请求，且满足其一：空间有审批阶段时，
 * 我持有 review、不在回避名单上（作者之外见 {@link excludedOf}）、至少在一个阶段合格，并且我最近一次结论不再针对当前内容
 * （{@link concludedOnCurrent}）；空间是直接推送（零个阶段）时，我持有 merge。预览是否因主干前进而过期不影响：过期的预览仍在收件箱里
 * （平台自己的口径在这时会把它们拿掉）。只用 PR 自带的字段、权限与附表筛，不求平台的逐个推导（合并阻塞最重）：
 * 没有资格的成员一个 PR 也不读，有资格的只读各个 PR 的审核记录与预览。
 */
async function reviewInbox(context: TeamPullHookContext<AdminAppStore>, pulls: readonly TeamPull[]): Promise<string[]> {
  const { app, partition, caller, workbench } = context;
  const stages = teamApprovalStagesOf(workbench.policy);
  const direct = stages.length === 0;
  if (!caller.permissions.includes(direct ? 'merge' : 'review')) return [];
  const candidates = pulls.filter(
    pull => pull.state === 'open' && pull.draft !== true && pull.authorId !== caller.userId
  );
  if (direct) return candidates.map(({ pullId }) => pullId);
  if (!stages.some(stage => stage.reviewers.length === 0 || stage.reviewers.includes(caller.userId))) return [];
  const metas = await app.pullMeta(
    partition,
    candidates.map(({ pullId }) => pullId)
  );
  const tasks = await app.tasks(partition, [...new Set(candidates.map(({ sourceRef }) => branchOf(sourceRef)))]);
  // 合并预览是 Admin 的 `pull_meta.candidate_id` 指着的那份（契约 C05 第 ⑥ 项）：没有（来源推送之后还没重新生成，关闭、转草稿与
  // 改目标都清空它）就没有，平台那边留着的旧候选不算；一次读齐
  const previewIds = [...new Set(Object.values(metas).flatMap(({ candidateId }) => candidateId ?? []))];
  const previews = new Map(
    (await context.reads.readCandidates(partition, previewIds)).map(preview => [preview.candidateId, preview] as const)
  );
  const found: string[] = [];
  for (const pull of candidates) {
    const task = tasks.find(row => row.id === branchOf(pull.sourceRef));
    if (task === undefined) throw new Error(`branch ${branchOf(pull.sourceRef)} is not registered`);
    if (!Object.hasOwn(metas, pull.pullId)) throw new Error(`pull_meta of ${pull.pullId} is missing`);
    const { candidateId } = metas[pull.pullId];
    const preview = candidateId === null ? null : (previews.get(candidateId) ?? null);
    if (candidateId !== null && preview === null) throw new Error(`candidate ${candidateId} is missing`);
    if (excludedOf(task, preview).includes(caller.userId)) continue;
    if (!(await concludedOnCurrent(context, pull, candidateId))) found.push(pull.pullId);
  }
  return found;
}

// ———————————————————————————————————————— afterCommand ————————————————————————————————————————

/** 一条事件里写附表时的簿记：这条事件里新建的 PR（修订号从 0 起，只有合并再加一）与已加过一的 PR。 */
interface EventBooks {
  readonly created: Set<string>;
  readonly bumped: Set<string>;
}

/** 改一行 `pull_meta`：按需加一（同一条事件里至多一次；这条事件新建的 PR 只有合并才加），按需换当前预览。 */
async function touchPull(
  context: TeamCommandHookContext<AdminAppStore>,
  books: EventBooks,
  pullId: string,
  change: { readonly bump: 'merge' | 'step'; readonly candidateId?: string | null }
): Promise<void> {
  const { app, partition } = context;
  // 先锁行再读（C6）：并发的订阅提交之后，按新的订阅者写回
  const meta = (await app.lockPullMeta(partition, [pullId]))[pullId];
  if (meta === undefined) throw new Error(`pull ${pullId} has no pull_meta`);
  const skip = books.bumped.has(pullId) || (change.bump === 'step' && books.created.has(pullId));
  if (!skip) books.bumped.add(pullId);
  await app.putPullMeta(partition, pullId, {
    revision: skip ? meta.revision : meta.revision + 1,
    candidateId: change.candidateId === undefined ? meta.candidateId : change.candidateId,
    subscribers: meta.subscribers
  });
}

/**
 * 新预览要读历史才算得出的部分（ADMIN-US-290 阶段 E2，T25）：接替过的分支「覆盖了主干的更新」的标注，与锚定的记录变了而要重新打开的已解决必须
 * 处理讨论（记进 `memo`，见 {@link reopenedThreadsKey}），都按平台的候选、增量与主干的合并记录算（`team-history.ts`）。
 */
async function historyOf(
  context: TeamCommandHookContext<AdminAppStore>,
  made: TeamCandidateMade,
  task: TeamTaskRow,
  schema: SchemaManifest
): Promise<readonly OverrideMark[]> {
  const { app, reads, partition, memo } = context;
  const threads = await app.threads(partition, [made.pullId]);
  const history = { reads, partition };
  const anchors = threads.flatMap(thread => {
    const id = thread.resolvedCandidateId ?? thread.candidateId;
    return thread.required && thread.resolved && id !== null && thread.recordId !== null ? [id] : [];
  });
  const ids = [...new Set(anchors)];
  const candidates = await reads.readCandidates(partition, ids);
  const metas = await app.candidateMeta(partition, ids);
  const earlier = new Map<string, EarlierPreview>();
  for (const candidate of candidates) {
    if (!Object.hasOwn(metas, candidate.candidateId)) continue;
    earlier.set(candidate.candidateId, { candidate, changes: metas[candidate.candidateId].changes });
  }
  const reopened = await reopenedThreadsOf(history, made, threads, earlier);
  const known = (memo.get(reopenedThreadsKey) ?? new Map<string, string[]>()) as Map<string, string[]>;
  known.set(made.pullId, reopened);
  memo.set(reopenedThreadsKey, known);
  return overridesOfCandidate(history, made.candidate, task, schema);
}

/** 新候选的 `candidate_meta`：Admin 形状的选择、冲突、变更与检查，接替过的分支另带覆盖标注（见 {@link historyOf}）。 */
async function candidateMetaOf(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminAppStore>,
  made: TeamCandidateMade
): Promise<void> {
  const { app, reads, partition } = context;
  const pull = await reads.readPull(partition, made.pullId);
  if (pull === null) throw new Error(`pull ${made.pullId} vanished`);
  const task = await taskOf(app, partition, branchOf(pull.sourceRef));
  const schema = await schemaOf(app, reads, partition);
  const overrides = await historyOf(context, made, task, schema);
  await app.putCandidateMeta(partition, made.candidate.candidateId, {
    pullId: made.pullId,
    resolutions: made.candidate.resolutions.map(adminResolutionOf),
    conflicts: made.candidate.conflicts.map(adminConflictOf),
    checks: (await adminChecksOf(options, reads, partition, schema, made.delta)).checks,
    changes: adminChangesOf(made.delta),
    overrides: [...overrides]
  });
}

/** 上传之后：首次推送登记分支、版本作者、用量（并发越线即拒）与分支名下各条 PR 的 `pull_meta`。 */
async function afterUpload(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminAppStore>,
  books: EventBooks,
  step: Extract<TeamStepEvent, { readonly command: 'upload' }>
): Promise<void> {
  const { app, reads, partition, userId } = context;
  if (step.input.ref === (await reads.readTrunk(partition))) return;
  const upload = adminUploadOf(step.input);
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
      versionAuthors: [],
      transfer: null
    });
  await app.addVersionAuthor(partition, upload.taskId, userId);
  const bytes = step.fresh.reduce((sum, commit) => sum + commitBytes(commit), 0);
  const workbench = await workbenchOf(app, partition);
  const usage = {
    quota: workbench.quota,
    usage: workbench.usage,
    memberUsage: { [userId]: await app.memberUsage(partition, userId) }
  };
  const limits = guarded(() => quotaGuard(usage, userId, step.fresh, options.quota));
  // 权威的一次：按上限条件累加，并发的写入先提交、越线时整笔拒绝（同现行写回的条件累加）
  const missed = await app.addUsage(
    partition,
    { versions: 0, storage: bytes },
    { userId, versions: step.fresh.length, bytes },
    limits
  );
  if (missed !== null) refusalOf(new CollaborationError('limit', '超过工作台的配额', { ...missed }));
  const regenerated = step.regenerated;
  const pullIds = await app.pullIdsOf(partition, step.input.ref);
  // 分支名下各条 PR 的 `pull_meta` 一次按标识升序锁齐（与别的整批取锁同一顺序，不互等）
  await app.lockPullMeta(partition, pullIds);
  for (const pullId of pullIds)
    await touchPull(context, books, pullId, {
      bump: 'step',
      candidateId: regenerated?.pull.pullId === pullId ? regenerated.candidate.candidateId : null
    });
}

/** 合并之后：变更日志、主干版本数与存储、`pull_meta` 加一。 */
async function afterMerge(
  context: TeamCommandHookContext<AdminAppStore>,
  books: EventBooks,
  step: Extract<TeamStepEvent, { readonly command: 'merge' }>
): Promise<void> {
  const { app, reads, partition } = context;
  const head = step.result.mergeCommitId;
  const row = (record: TeamRecord | undefined) =>
    record === undefined ? null : adminRecordsOf([record])[record.entityId];
  const { inserts, updates, deletes } = step.delta;
  const records = [
    ...inserts.map(record => ({ id: record.entityId, before: null, after: row(record) })),
    ...updates.map(({ before, after }) => ({ id: after.entityId, before: row(before), after: row(after) })),
    ...deletes.map(record => ({ id: record.entityId, before: row(record), after: null }))
  ].sort((a, b) =>
    a.id < b.id ? -1
    : a.id > b.id ? 1
    : 0
  );
  await app.appendChanges(partition, { head, records });
  const [commit] = await reads.readCommitRecords(partition, [head]);
  if (commit === undefined) throw new Error(`merge commit ${head} vanished`);
  await app.addUsage(partition, { versions: 1, storage: commitBytes(commit) }, null);
  await touchPull(context, books, step.before.pullId, { bump: 'merge' });
}

/** 只有审核权的成员刷新出有冲突的预览：整笔拒绝，留给分支所有者处理（构建计划 F4）。 */
async function refreshGuard(
  context: TeamCommandHookContext<AdminAppStore>,
  step: Extract<TeamStepEvent, { readonly command: 'candidate' }>
) {
  const { app, partition, caller } = context;
  if (caller === null || step.result.conflicts.length === 0) return;
  const task = await taskOf(app, partition, branchOf(step.before.sourceRef));
  const manages =
    (task.ownerId === caller.userId && caller.permissions.includes('edit')) || caller.permissions.includes('merge');
  if (!manages) refusalOf(new CollaborationError('conflict', '还有未解决的冲突'));
}

/** 一个单步的附表。 */
async function afterStep(
  options: AdminExtensionOptions,
  context: TeamCommandHookContext<AdminAppStore>,
  books: EventBooks,
  event: TeamCommandEvent,
  step: TeamStepEvent
): Promise<void> {
  const { app, reads, partition } = context;
  switch (step.command) {
    case 'upload':
      return afterUpload(options, context, books, step);
    case 'create':
      books.created.add(step.result.pullId);
      return app.putPullMeta(partition, step.result.pullId, {
        revision: 0,
        candidateId: null,
        subscribers: [step.result.authorId]
      });
    case 'candidate':
      if (event.command === 'candidate') await refreshGuard(context, step);
      return touchPull(context, books, step.before.pullId, { bump: 'step', candidateId: step.result.candidateId });
    case 'merge':
      return afterMerge(context, books, step);
    case 'close':
    case 'reopen':
    case 'draft':
    case 'retarget':
      return touchPull(context, books, step.before.pullId, { bump: 'step', candidateId: null });
    case 'edit':
    case 'auto_merge':
      return touchPull(context, books, step.before.pullId, { bump: 'step' });
    case 'review': {
      const dismiss = step.input.verdict === 'dismiss';
      await app.putReviewMeta(partition, step.pull.pullId, step.result.seq, {
        id: app.newId(),
        source: dismiss ? null : await reads.readHead(partition, step.pull.sourceRef),
        revision: step.input.expectedRevision + 1,
        stageId: ''
      });
      return;
    }
    case 'policy':
    case 'schema':
      return;
    default:
      return unknownStep(step);
  }
}

/** 新的单步种类：编译期报出来。 */
function unknownStep(step: never): never {
  throw new Error(`unknown team step ${JSON.stringify(step)}`);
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
 * @param options - 部署级的配额设置
 * @returns 交给平台命令入口的扩展（阶段 E2，命令扩展 `team-command-extension.ts` 在它外面再包一层）
 *
 * @example
 * ```ts
 * const extension = adminTeamExtension({ quota: quotaSettings(env) });
 * const handler = teamCommitHandler({ database, verifier, origins, extension, regenerateOnPush: true });
 * ```
 */
export function adminTeamExtension(options: AdminExtensionOptions): TeamServerExtension<AdminAppStore> {
  return {
    beforeUpload: context => beforeUpload(options, context),
    beforeOpenPull,
    pullSteward: async (context, pull) =>
      (await taskOf(context.app, context.partition, branchOf(pull.sourceRef))).ownerId,
    excludedReviewers,
    reviewInbox,
    mergeBlockers: (context, pull, status) => mergeBlockers(options, context, pull, status),
    beforeReplay: async (context, replay) => {
      if (replay.command !== 'upload' || replay.input.ref === (await context.reads.readTrunk(context.partition)))
        return;
      const task = await taskOf(context.app, context.partition, branchOf(replay.input.ref));
      const state = { members: { [context.userId]: writerOf(context.userId) } };
      guarded(() => editTask(state, { id: context.userId, email: '', verified: true }, task));
    },
    afterCommand: async (context, event) => {
      const books: EventBooks = { created: new Set(), bumped: new Set() };
      for (const step of stepsOf(event)) await afterStep(options, context, books, event, step);
      for (const made of candidatesOf(event)) await candidateMetaOf(options, context, made);
    },
    mapError,
    mergeMessage: pull => mergeMessage(pull.title)
  };
}
