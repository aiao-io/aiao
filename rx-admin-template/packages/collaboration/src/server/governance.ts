import { reviewExclusion, stageAssignment } from '../approval.js';
import { applyChanges, diffRecords } from '../changes.js';
import { checkMerged, type RecordCheck } from '../checks.js';
import { withFingerprint } from '../commit.js';
import {
  demand,
  type AutoMerge,
  type AutoMergeLapse,
  type ChangeSet,
  type Check,
  type Command,
  type Environment,
  type Identity,
  type PullRequest,
  type Records,
  type Resolution,
  type Review,
  type SchemaManifest,
  type StoredCandidate,
  type Task,
  type Workspace
} from '../model.js';
import { overridesOf } from '../overrides.js';
import { canonical, maxChanges, mergeRecords, rowAt } from '../records.js';
import { assertRecordsFit, namespaceOf, recordKeys, schemaModel, systemFieldOf } from '../schema.js';
import { authorize, prFor, taskFor } from './access.js';
import { retainedApprovalBase } from './approval-retention.js';
import { notifyStageReady } from './discussion.js';
import {
  preloaded,
  type Facts,
  type MergeDeclaration,
  type MergeInputs,
  type Plan,
  type Reopen,
  type Run
} from './plan.js';
import { recordUsage } from './quota.js';
import {
  approveMergeGuards,
  approveMergeSteps,
  autoMergeGuards,
  candidateGuards,
  dismissGuards,
  mergeGuards,
  mergeMessage,
  mergeState,
  reviewEntry,
  reviewGuards
} from './team-rules.js';

/**
 * 为变更请求生成合并预览要预加载的三方输入（契约 C04）：分支的共同起点与已入库的头、此刻的主干，已解决的必须处理线程所锚定的
 * 历史预览（变更请求还没建出时没有）。`pending` 是本次请求里还没入库的来源侧单元（上传携带的新版本），其余命令为空。
 *
 * @param state - 局部状态
 * @param task - 来源分支
 * @param pr - 变更请求；送审新建时还没有，为 undefined
 * @param resolutions - 冲突选择（只有 `candidate` 命令会带）
 * @param pending - 还没入库的来源侧单元
 * @returns 三方输入的声明
 */
export function previewInputs(
  state: Workspace,
  task: Task,
  pr: PullRequest | undefined,
  resolutions: Resolution[],
  pending: readonly ChangeSet[] = []
): MergeDeclaration {
  return {
    shared: { head: state.head, root: state.root },
    base: task.base,
    source: task.head,
    pending,
    reopen: pr ? reopenTargets(state, pr) : [],
    resolutions,
    schema: state.schema,
    origin: task.originBase !== null && task.originBase !== task.base ? task.originBase : null
  };
}
/**
 * 候选与合并需要预加载的数据：合并基以来改动过的记录在 B、S、T 三处的取值与跨记录检查要用到的记录；
 * 候选另需已解决的必须处理线程所锚定的历史候选行。冲突选择里的自定义取值也参与唯一与关联检查。
 */
export function governancePlan(state: Workspace, user: Identity, command: Command): Plan | undefined {
  if (command.type === 'candidate') {
    const { pr, task } = candidateGuards(state, user, command);
    return { type: 'inputs', ...previewInputs(state, task, pr, command.resolutions) };
  }
  if (command.type === 'review') return autoMergePlan(state, command);
  if (command.type === 'approve_merge') return mergePlan(state, approveMergeGuards(state, user, command));
  if (command.type !== 'merge') return undefined;
  return mergePlan(state, mergeGuards(state, user, command).candidate);
}
/** 合并要预加载的三方输入：按合并预览记下的起点、来源与冲突选择重算（合并、批准并合并与自动合并共用）。 */
function mergePlan(state: Workspace, candidate: StoredCandidate): Plan {
  return {
    type: 'inputs',
    shared: { head: state.head, root: state.root },
    base: candidate.base,
    source: candidate.source,
    pending: [],
    reopen: [],
    resolutions: candidate.resolutions,
    schema: state.schema,
    origin: null
  };
}
/**
 * 批准时可能由服务端自动合并（ADMIN-US-263 AC#6）：变更请求开启了自动合并、这是对当前合并预览的批准时，按合并的写法预加载三方输入；
 * 执行时复核不过或条件不全就不用它。其余批准与退回修改不需要数据。
 */
function autoMergePlan(state: Workspace, command: Extract<Command, { type: 'review' }>): Plan | undefined {
  const pr = Object.hasOwn(state.prs, command.prId) ? state.prs[command.prId] : undefined;
  if (!pr?.autoMerge || command.decision !== 'approve' || command.candidateId === null) return undefined;
  if (!Object.hasOwn(state.candidates, command.candidateId)) return undefined;
  return mergePlan(state, state.candidates[command.candidateId]);
}
/** 扩展检查返回的必须是可存进候选的检查（记录、字段与文案都是文本）；不是说明部署注入的扩展有误，按内部错误处理。 */
function extensionChecks(hook: RecordCheck, schema: SchemaManifest, inputs: MergeInputs, merged: Records): Check[] {
  const changed = inputs.touched
    .filter(id => canonical(rowAt(merged, id)) !== canonical(rowAt(inputs.target, id)))
    .map(id => ({ id, before: structuredClone(rowAt(inputs.target, id)), after: structuredClone(rowAt(merged, id)) }));
  const checks = hook({ schema: structuredClone(schema), changed });
  if (!checks.every(check => [check.recordId, check.field, check.message].every(text => typeof text === 'string')))
    throw new Error('The record check extension returned malformed checks');
  return checks.map(({ recordId, field, message }) => ({ recordId, field, message }));
}
/**
 * 合并结果的检查：结构必须符合清单（自定义的整条记录也一样），再按清单定向检查改动过的与受牵连的记录，
 * 结果与检查整份合并结果相同；部署注入了特殊业务检查时，把它对改动记录的检查追加在后面。
 */
function resultChecks(schema: SchemaManifest, inputs: MergeInputs, merged: Records, hook: RecordCheck | undefined) {
  assertRecordsFit(schema, merged);
  const checks = checkMerged(schema, { ...inputs, merged });
  return hook ? [...checks, ...extensionChecks(hook, schema, inputs, merged)] : checks;
}
export function governanceCommand(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment,
  run: Run
): Record<string, unknown> | undefined {
  if (command.type === 'candidate') return makeCandidate(state, user, command, env, run);
  if (command.type === 'review') return review(state, user, command, env, run);
  if (command.type === 'dismiss') return dismiss(state, user, command, env);
  if (command.type === 'merge') return merge(state, user, command, env, run);
  if (command.type === 'approve_merge') return approveMerge(state, user, command, env, run);
  if (command.type === 'auto_merge') return autoMerge(state, user, command);
  return undefined;
}
type ApproveMerge = Extract<Command, { type: 'approve_merge' }>;
/**
 * 批准并合并（ADMIN-US-263 AC#5，C05 修订第 ④ 项、C06 补充第 ② 项）：先核对调用者此刻持有合并权（D-19：合并权在触发时核对，不被便捷入口
 * 放宽），再在同一份状态副本上依次执行批准（{@link recordReview}，含作者、阶段名单、批准的门与第四类）与合并（{@link mergeGuards} 与
 * {@link mergeCandidate}，按合并条件拒绝第一项未满足的）；任一步拒绝都抛出，引擎丢弃副本，批准也不记下。开启着的自动合并不在这里触发：
 * 合并本身就清掉它。合并人是调用者。
 *
 * @returns 合并的结果，另带这次批准的审核记录与修订号，`trigger` 为 `approve_merge`
 */
function approveMerge(state: Workspace, user: Identity, command: ApproveMerge, env: Environment, run: Run) {
  authorize(state, user, 'merge');
  const steps = approveMergeSteps(command);
  const approved = recordReview(state, user, steps.review, env);
  const { pr, candidate } = mergeGuards(state, user, steps.merge);
  return { ...mergeCandidate(state, user, pr, candidate, env, run), ...approved, trigger: 'approve_merge' };
}
/**
 * 开启或关闭「通过后自动合并」（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：调用者持有合并权，变更请求未关闭、修订号一致。开启要求变更请求在审核中、
 * 主干保护至少有一个审批阶段（无需审核时没有批准可等）、还没有开启；记下开启者、他此刻的授权代次与来源分支头。关闭可以是开启者本人或任一
 * 持有合并权的成员；别人关闭时引擎给开启者写「自动合并已失效」（`discussion.ts` 的 `notifyOutcome()`，结果里的 `by` 是开启者）。
 * 修订号加一。
 *
 * @returns 变更请求、开关、开启者与新的修订号
 */
function autoMerge(state: Workspace, user: Identity, command: Extract<Command, { type: 'auto_merge' }>) {
  const { member, pr, previous } = autoMergeGuards(state, user, command);
  pr.autoMerge =
    command.enabled ? { by: user.id, generation: member.generation, source: taskFor(state, pr.taskId).head } : null;
  pr.revision++;
  const by = previous === null ? user.id : previous.by;
  return { prId: pr.id, enabled: command.enabled, by, revision: pr.revision };
}
/**
 * 撤销阻塞意见（契约 C05）：要 manage 与 review、写理由并留审计，不产生批准。变更请求进行中，或已关闭而分支还没合并（ADMIN-US-262 AC#13：
 * 撤回不清除退回修改，已关闭的那条上同样要能撤销，`access.ts` 的 `unmergedPr()`）；被撤销的必须是这名审核者按分支仍生效、且就记在这条
 * 变更请求上的退回修改。撤销记在这条变更请求上、被撤销者名下，按分支解除他的退回修改。调用者不能在这条分支上任一条未合并的变更请求的
 * 审核资格排除名单上（ADMIN-US-263，C05 修订第 ⑥ 项）：持有 manage 与 review 的作者不能撤销自己变更请求上的阻塞意见，在当前合并预览上
 * 手动填写过取值的人也不能（第四类按请求当下各条的当前预览判定，见 {@link currentPreview}）；都以 `forbidden` 拒绝，阻塞意见与审核记录
 * 不变。按整条分支判定，因为退回修改按分支拦着合并：只看撤销所在的那一条时，把退回修改记在已撤回的那一条上、再在同一分支接着发起的那一条
 * 上手动填写取值的人，就能清掉拦着自己那份预览的意见。来源链上更晚的分支（另存、接替出的新分支）也被这条退回修改拦着，那边的第四类不在
 * 这里判定，见故事的安全评审要点（已知遗留）。这一项排在原有的核对之后，其余拒绝的先后不变。
 */
function dismiss(state: Workspace, user: Identity, command: Extract<Command, { type: 'dismiss' }>, env: Environment) {
  const pr = dismissGuards(state, user, command);
  const entry: Review = {
    id: env.id(),
    prId: pr.id,
    reviewerId: user.id,
    dismissedReviewerId: command.reviewerId,
    decision: 'dismiss',
    source: null,
    candidateId: null,
    stageId: '',
    generation: state.members[user.id].generation,
    revision: command.expectedRevision + 1,
    reason: command.reason,
    at: env.now
  };
  state.reviews.push(entry);
  return { reviewId: entry.id };
}
/** 已解决的必须处理线程所锚定的记录，按它们当时对应的候选归并；新候选里这些记录变化了线程才会重新打开。 */
function reopenTargets(state: Workspace, pr: PullRequest): Reopen[] {
  const targets = new Map<string, Reopen>();
  for (const thread of Object.values(state.threads)) {
    if (thread.prId !== pr.id || !thread.required || !thread.resolved || !thread.candidateId || !thread.recordId)
      continue;
    const candidate = state.candidates[thread.resolvedCandidateId ?? thread.candidateId];
    if (!candidate) continue;
    const target = targets.get(candidate.id) ?? { candidate, recordIds: [] };
    if (!target.recordIds.includes(thread.recordId)) target.recordIds.push(thread.recordId);
    targets.set(candidate.id, target);
  }
  return [...targets.values()];
}
/** 一次生成的合并预览：存下的预览，以及因锚定记录在新结果里变了而重新打开的必须处理讨论。 */
export interface Preview {
  candidate: StoredCandidate;
  reopenedThreads: string[];
}
/**
 * 命令结果里的合并预览摘要：标识、冲突数与检查数（界面据此即时提示，不必先读预览）、重新打开的讨论。
 *
 * @param preview - 刚生成的合并预览
 * @returns 摘要
 */
export const previewSummary = ({ candidate, reopenedThreads }: Preview) => ({
  candidateId: candidate.id,
  conflictCount: candidate.conflicts.length,
  checkCount: candidate.checks.length,
  reopenedThreads
});
/**
 * 生成并存下一份合并预览（契约 C04，ADMIN-US-262）：在预加载的三方输入上按冲突选择做三方合并、检查最终结果、只存结果相对主干头的
 * 字段级变更，再按新结果重新打开锚定记录变了的已解决必须处理讨论；变更请求随之指向这份预览。预览记下此刻的分支头、主干头、
 * 策略与数据模式修订，生成者是调用者。有冲突或检查不通过不算失败，照常存下，批准与合并由 {@link checkedCandidate} 拦下；
 * 改动超过单个版本的变更数上限时 `limit`。`candidate`、送审、上传与重新打开四处共用它；变更请求的修订号由调用的命令推进，
 * 一条命令只加一。
 *
 * @param state - 局部状态（引擎的副本）
 * @param user - 调用者，记为预览的生成者
 * @param pr - 变更请求
 * @param resolutions - 冲突选择；送审、上传与重新打开都不带，上一份预览里的选择不沿用
 * @param env - 当前时间与标识生成器
 * @param run - 预加载的三方输入与历史预览行
 * @returns 新预览与重新打开的讨论
 */
export function generatePreview(
  state: Workspace,
  user: Identity,
  pr: PullRequest,
  resolutions: Resolution[],
  env: Environment,
  run: Run
): Preview {
  const task = taskFor(state, pr.taskId);
  const inputs = mergeInputs(run.facts);
  // 三方合并只在改动过的记录上进行：其余记录三方相同，结果就是 T
  const merged = mergeRecords(inputs.base, inputs.source, inputs.target, resolutions, systemFieldOf(state.schema));
  const checks = resultChecks(state.schema, inputs, merged.records, run.checks);
  // 只存最终结果相对目标版本 T 的字段级变更；整份记录在读取时由 T 加变更推导。
  // 合并提交的单元就是这些变更，与客户端上传的提交同受单个提交的变更数上限，超限的合并提交别的设备无法按同一规则导入
  const changes = diffRecords(inputs.target, merged.records, namespaceOf(state.schema));
  demand(changes.length <= maxChanges, 'limit', '单个版本最多包含 10000 项变更');
  const candidate: StoredCandidate = {
    id: env.id(),
    prId: pr.id,
    base: task.base,
    source: task.head,
    target: state.head,
    schemaVersion: state.schemaVersion,
    policyVersion: state.policy.version,
    resolutions: structuredClone(resolutions),
    conflicts: merged.conflicts,
    checks,
    actorId: user.id,
    at: env.now,
    changes,
    overrides:
      inputs.trace ?
        overridesOf({ ...inputs.trace, base: inputs.base, head: inputs.source, system: systemFieldOf(state.schema) })
      : []
  };
  const previous = pr.candidateId ? state.candidates[pr.candidateId] : undefined;
  const approvalBaseId = retainedApprovalBase(
    state.policy.keepApprovals === true && state.policy.stages.length > 0,
    previous,
    candidate
  );
  if (approvalBaseId) candidate.approvalBaseId = approvalBaseId;
  state.candidates[candidate.id] = candidate;
  pr.candidateId = candidate.id;
  return { candidate, reopenedThreads: reopenThreads(state, pr, inputs, merged.records, run.facts) };
}
/**
 * 重新打开锚定记录在新结果里变了的已解决必须处理讨论，返回它们的标识。锚定的记录没改动时，新结果里的取值就是 T 的（已按需预读）；
 * 比较的是讨论解决时对应的那份预览里的取值。
 */
function reopenThreads(
  state: Workspace,
  pr: PullRequest,
  inputs: MergeInputs,
  records: Records,
  facts: Facts
): string[] {
  const touched = new Set(inputs.touched);
  const resultRow = (recordId: string) =>
    touched.has(recordId) ? rowAt(records, recordId) : rowAt(inputs.related, recordId);
  const reopened: string[] = [];
  for (const thread of Object.values(state.threads).filter(
    value => value.prId === pr.id && value.required && value.resolved && value.candidateId && value.recordId
  )) {
    const original = rowAt(facts.previous[thread.resolvedCandidateId ?? thread.candidateId!] ?? {}, thread.recordId!);
    const current = resultRow(thread.recordId!);
    const before = thread.field ? original?.fields[thread.field] : original;
    const after = thread.field ? current?.fields[thread.field] : current;
    if (canonical(before) === canonical(after)) continue;
    thread.resolved = false;
    thread.revision++;
    reopened.push(thread.id);
  }
  return reopened;
}
function makeCandidate(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'candidate' }>,
  env: Environment,
  run: Run
) {
  const { pr, refresh } = candidateGuards(state, user, command);
  const { candidate, reopenedThreads } = generatePreview(state, user, pr, command.resolutions, env, run);
  // 只有审核权的成员刷新：结果有冲突时不产生新预览，留给分支所有者处理（命令在引擎的副本上执行，拒绝即什么都不存）
  demand(!refresh || !candidate.conflicts.length, 'conflict', '还有未解决的冲突');
  pr.revision++;
  return { candidateId: candidate.id, revision: pr.revision, reopenedThreads };
}
/** 取出预加载的合并输入：找不到可信共同起点时拒绝；仓储没有按声明预加载说明与引擎不同步，按内部错误处理。 */
function mergeInputs(facts: Facts): MergeInputs {
  const inputs = preloaded(facts.inputs, 'merge inputs');
  demand(inputs !== null, 'ancestry', '找不到可信共同起点');
  return inputs;
}
/**
 * 批准或退回修改（契约 C05；ADMIN-US-263 起审核者不选阶段，批准由服务端归入阶段，C05 修订第 ② 项）。依次核对：审核权 → 变更请求打开且
 * 待审核 → 来源版本与本人的审核修订号 → 不是作者 → 列在某个审批阶段里（没有阶段时不限，`listedInStages()`）。批准另经
 * {@link approvalGate}；退回修改不绑定阶段，带预览时核对它是当前的，要写原因。审核行的 `stage_id` 写空串（归入是推导，不写在行上）。
 * 批准写入后若使前置阶段完成，给后续阶段里还能批准的成员写「后续阶段可以审核了」（`discussion.ts` 的 `notifyStageReady()`）。
 * 同一条变更请求上的审核按变更请求行锁串行（`scope.ts`），归入只取决于审核记录的先后，两人同时批准时按提交顺序归入。
 * 批准写入之后，变更请求开启了自动合并时由 {@link autoMergeAfter} 复核并在同一事务里合并（ADMIN-US-263 AC#6）。
 */
function review(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'review' }>,
  env: Environment,
  run: Run
) {
  const recorded = recordReview(state, user, command, env);
  if (command.decision !== 'approve') return recorded;
  return { ...recorded, ...autoMergeAfter(state, user, prFor(state, command.prId), env, run) };
}
/**
 * 写下一条批准或退回修改（{@link review} 与批准并合并共用），校验见 {@link review}；不触发自动合并。
 *
 * @returns 审核记录与本人新的审核修订号
 */
function recordReview(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'review' }>,
  env: Environment
) {
  const guarded = reviewGuards(state, user, command);
  const entry = reviewEntry(guarded, user, command, env);
  state.reviews.push(entry);
  const { approval } = guarded;
  if (approval !== null) notifyStageReady(state, user.id, guarded.pr, approval.candidate, approval.before, env);
  return { reviewId: entry.id, revision: entry.revision };
}
/**
 * 服务端合成的压缩合并版本（平台交换记录，ADMIN-US-275、契约 C12「压缩合并」）：种类 `normal`，唯一的父是事务内读到的
 * 主干头，不以来源分支的头为父，分支上的版本因此不进入主干的祖先链；作者是合并人，消息 `Merge <变更请求标题>`。
 * 单元就是候选存储的变更——合并结果相对主干头（目标版本 T）的增量；整次合并是一笔原子写，全部单元共用 `unitId`
 * （取版本 ID，生产环境是 UUIDv7），`transactionId` 为 null，来源 `local`。平台要求 `normal` 至少一个单元，候选没有改动的合并
 * 在 {@link mergeGuards} 里就被拒绝。版本行另记候选标识（不在交换记录里），服务端与界面按它认出主干上的合并版本
 * （`derive.ts` 的 `onTrunk()`）；升级前写下的双父 `merge` 版本保持原样，照旧按种类认出。
 * 内容指纹用平台的 `computeCommitExchangeRecordFingerprint()` 计算。
 */
function mergeCommit(
  state: Workspace,
  user: Identity,
  pr: PullRequest,
  candidate: StoredCandidate,
  head: string,
  env: Environment
) {
  return withFingerprint({
    commitId: head,
    parentIds: [state.head],
    kind: 'normal',
    message: mergeMessage(pr.title),
    authorId: user.id,
    createdAt: new Date(env.now).toISOString(),
    units: candidate.changes.map(change => ({
      ...structuredClone(change),
      unitId: head,
      transactionId: null,
      origin: 'local' as const
    }))
  });
}
function merge(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'merge' }>,
  env: Environment,
  run: Run
) {
  const { pr, candidate } = mergeGuards(state, user, command);
  return mergeCandidate(state, user, pr, candidate, env, run);
}
/**
 * 自动合并在批准到位时的复核（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：开启者仍是有效成员、持有查看与合并权、授权代次与开启时相同——任何针对
 * 他的成员命令都会让代次变化，所以改回合并者也不恢复；来源分支头与开启时相同。复核通过时为 null，否则是失效的原因。
 */
function autoMergeLapse(state: Workspace, pr: PullRequest, flag: AutoMerge): AutoMergeLapse | null {
  const member = Object.hasOwn(state.members, flag.by) ? state.members[flag.by] : undefined;
  const entitled =
    member !== undefined &&
    member.active &&
    member.generation === flag.generation &&
    member.permissions.includes('read') &&
    member.permissions.includes('merge');
  if (!entitled) return 'permission';
  return taskFor(state, pr.taskId).head === flag.source ? null : 'source-updated';
}
/**
 * 批准写入之后的自动合并（ADMIN-US-263 AC#6）：变更请求没有开启时什么都不做。复核不过（{@link autoMergeLapse}）则只记批准、不合并，清掉标记，
 * 结果带 `autoMergeLapsed`（引擎据此给开启者与作者写「自动合并已失效」）。复核通过且合并条件全部满足（{@link mergeState}，与手动合并同一份
 * 规则）时，在同一事务里以开启者的身份合并（{@link mergeCandidate}：主干版本的作者与合并人都是开启者），结果带 `autoMerged`；条件不全时
 * 标记留着、什么都不做——自动合并只在批准时触发，之后别的命令让条件凑齐也不触发。
 *
 * @returns 要并进批准结果的一项
 */
function autoMergeAfter(state: Workspace, user: Identity, pr: PullRequest, env: Environment, run: Run) {
  const flag = pr.autoMerge;
  if (flag === null) return {};
  const lapse = autoMergeLapse(state, pr, flag);
  if (lapse !== null) {
    pr.autoMerge = null;
    return { autoMergeLapsed: { prId: pr.id, by: flag.by, reason: lapse } };
  }
  const { candidate, conditions } = mergeState(state, pr);
  if (candidate === null || conditions.some(condition => condition.state !== 'met')) return {};
  const enabler: Identity = { id: flag.by, email: state.members[flag.by].email, verified: true };
  return { autoMerged: { ...mergeCandidate(state, enabler, pr, candidate, env, run), trigger: 'auto_merge' } };
}
/**
 * 写明计入的批准最初针对哪份预览，以及合并时采用的预览（引擎与`team-command-extension.ts` 的命令扩展共用）。
 *
 * @param state - 合并时的局部状态（审核记录与历史预览基准已读进来）
 * @param pr - 变更请求
 * @param candidate - 合并采用的预览
 * @returns 每条计入的批准：审核标识、它最初针对的预览与合并采用的预览
 */
export function approvalPreviews(state: Workspace, pr: PullRequest, candidate: StoredCandidate) {
  const assignment = stageAssignment(
    state.policy,
    state.members,
    state.reviews,
    pr,
    candidate,
    reviewExclusion(pr, candidate, taskFor(state, pr.taskId)),
    state.approvalBases ?? state.candidates
  );
  const latest = new Map<string, Review>();
  for (const review of state.reviews)
    if (review.prId === pr.id && review.decision !== 'dismiss') latest.set(review.reviewerId, review);
  return [...assignment.assigned.keys()].map(id => {
    const review = latest.get(id)!;
    return { reviewId: review.id, originalCandidateId: review.candidateId, mergedCandidateId: candidate.id };
  });
}

/**
 * 把已核对过的合并预览合进主干（合并、批准并合并与自动合并共用）：服务端重算并核对预览，再压缩合并（{@link landPreview}）。结果带这条变更请求
 * 上的审核记录与合并人。
 */
function mergeCandidate(
  state: Workspace,
  user: Identity,
  pr: PullRequest,
  candidate: StoredCandidate,
  env: Environment,
  run: Run
) {
  const inputs = mergeInputs(run.facts);
  const target = inputs.target;
  // 服务端重算并核对候选：重新得到的结果与候选存储的变更应用到 T 之后必须完全一致，不能在事务里换用新的冲突值。
  // 两边都只含改动过的记录，其余记录三方相同、都等于 T
  const result = mergeRecords(inputs.base, inputs.source, target, candidate.resolutions, systemFieldOf(state.schema));
  const final = applyChanges(structuredClone(target), candidate.changes);
  demand(
    !result.conflicts.length &&
      !resultChecks(state.schema, inputs, result.records, run.checks).length &&
      canonical(result.records) === canonical(final),
    'checks',
    '合并预览与重新检查的结果不一致'
  );
  // 结果带合并人（ADMIN-US-263 AC#8）：「已合并」通知写明合并人；批准并合并与自动合并的合并人按各自的规则取（步骤四）
  return {
    ...landPreview(state, user, pr, candidate, target, env, run),
    approvals: state.reviews.filter(r => r.prId === pr.id).map(r => r.id),
    ...(state.policy.keepApprovals && { approvalPreviews: approvalPreviews(state, pr, candidate) }),
    mergedBy: user.id
  };
}
/**
 * 把合并预览写进主干（压缩合并，ADMIN-US-275、契约 C12「压缩合并」）：主干上写一个版本（唯一的父是事务内读到的主干头，作者是合并人，
 * 说明「Merge 〈变更请求标题〉」），共享记录、键索引与逐记录变更日志随之更新，变更请求改为已合并。变更请求的合并与一键合并到主干
 * （ADMIN-US-262 步骤四）共用；调用前合并预览已核对过（当前、没有冲突、检查通过）。
 *
 * @param state - 局部状态（引擎的副本）
 * @param user - 合并人
 * @param pr - 变更请求
 * @param candidate - 要写进主干的合并预览
 * @param target - 预读的主干一侧（只含改动过的记录）
 * @param env - 当前时间与标识生成器
 * @param run - 预读的数据与要落到存储的效果
 * @returns 结果即审计详情：新的主干头、变更请求、来源分支、合并时的来源头、合并预览与此刻的策略（含修订号）
 */
export function landPreview(
  state: Workspace,
  user: Identity,
  pr: PullRequest,
  candidate: StoredCandidate,
  target: Records,
  env: Environment,
  run: Run
) {
  const final = applyChanges(structuredClone(target), candidate.changes);
  const head = env.id();
  const changedIds = [...new Set(candidate.changes.map(change => change.entityId))];
  const changes = changedIds.map(id => ({ id, before: rowAt(target, id) ?? null, after: rowAt(final, id) ?? null }));
  // 逐记录的前后值只进变更日志（admin_changes），命令结果、回执与审计详情不再带它们
  run.effects.log = { head, records: structuredClone(changes) };
  const record = mergeCommit(state, user, pr, candidate, head, env);
  run.effects.commits.push({ record, candidateId: candidate.id });
  // 主干版本数加一、存储加上合并版本的字节数（ADMIN-US-248）；合并不判定配额，用量可以略超 100%
  recordUsage(state, [record], null);
  const upsert = Object.fromEntries(changes.filter(change => change.after).map(change => [change.id, change.after!]));
  run.effects.shared = {
    upsert,
    remove: changes.filter(change => !change.after).map(change => change.id),
    // 键索引随共享记录在同一事务里更新：唯一与关联检查按键查询，不扫全表
    keys: Object.entries(upsert).flatMap(([recordId, row]) =>
      recordKeys(state.schema, row).map(key => ({ ...key, recordId }))
    )
  };
  state.head = head;
  pr.status = 'merged';
  pr.revision++;
  // 合并之后自动合并不再有意义（ADMIN-US-263）：手动合并、批准并合并与自动合并都清掉标记
  pr.autoMerge = null;
  // 结果即审计详情：来源分支、合并时的来源头与合并预览，历史与审计经它们追溯分支上的版本（ADMIN-US-275 AC#2）
  return {
    head,
    prId: pr.id,
    taskId: pr.taskId,
    candidateId: candidate.id,
    source: candidate.source,
    policy: structuredClone(state.policy)
  };
}
/** 冲突与检查不通过的详情里最多列出的处数：总数另给。 */
const listedIssues = 100;
/**
 * 一处冲突或不通过的检查在哪（ADMIN-US-262 AC#11：提示用记录显示名与字段标签写明）：记录、实体与记录显示名（实体标题字段在分支、
 * 主干、起点或受牵连记录里的取值，依次取第一处有这条记录的；取不到时为 null），界面再按字段标签显示字段。
 */
function locate(state: Workspace, inputs: MergeInputs, recordId: string) {
  const row = [inputs.source, inputs.target, inputs.base, inputs.related]
    .map(records => rowAt(records, recordId))
    .find(value => value !== undefined);
  const titleField = row ? schemaModel(state.schema).entity(row.entity)?.title : undefined;
  const title = row && titleField !== undefined ? row.fields[titleField] : undefined;
  return { entity: row?.entity ?? null, title: typeof title === 'string' ? title : null };
}
/**
 * 一键合并到主干的合并部分（ADMIN-US-262 步骤四，契约 C12）：用送审同一个函数生成合并预览并检查；有同字段冲突即 `conflict`（详情写明
 * 冲突在哪，至多 {@link listedIssues} 处，另给总数），检查不通过即 `checks`（逐条写明在哪与说明），改动超限即 `limit`，分支上的修改
 * 已全在主干上（预览没有改动）即 `empty`；都满足时写主干
 * （{@link landPreview}），同一事务里刚生成的预览不再重算。任一条不满足都在引擎的副本上抛出，分支、主干与变更请求都不变。
 *
 * @param state - 局部状态（引擎的副本）
 * @param user - 合并人
 * @param pr - 刚建出的变更请求
 * @param env - 当前时间与标识生成器
 * @param run - 预读的三方输入与要落到存储的效果
 * @returns 结果即审计详情（见 {@link landPreview}）
 */
export function mergeIntoMain(state: Workspace, user: Identity, pr: PullRequest, env: Environment, run: Run) {
  const { candidate } = generatePreview(state, user, pr, [], env, run);
  const inputs = mergeInputs(run.facts);
  demand(!candidate.conflicts.length, 'conflict', '与主干有同字段冲突：先更新分支，再合并到主干', {
    conflictCount: candidate.conflicts.length,
    conflicts: candidate.conflicts
      .slice(0, listedIssues)
      .map(({ recordId, field }) => ({ recordId, field, ...locate(state, inputs, recordId) }))
  });
  demand(!candidate.checks.length, 'checks', '合并之后有检查不通过：修改后再推送，或先更新分支', {
    checkCount: candidate.checks.length,
    checks: candidate.checks
      .slice(0, listedIssues)
      .map(check => ({ ...check, ...locate(state, inputs, check.recordId) }))
  });
  // 平台的 normal 版本至少一个单元：分支上的修改已全在主干上时没有可写的版本
  demand(candidate.changes.length > 0, 'empty', '分支上的修改已全部在主干上，没有可合并的修改');
  return landPreview(state, user, pr, candidate, inputs.target, env, run);
}
