import { lineageLimit, lineageOf, lineageTooLong } from '../approval.js';
import { applyChanges } from '../changes.js';
import {
  auditOverrideLimit,
  demand,
  type Commit,
  type Environment,
  type Identity,
  type OverridePlace,
  type Records,
  type Task,
  type TaskComparison,
  type Workspace
} from '../model.js';
import { compareSummary, compareUpdate, overridesOf, type OverrideMark } from '../overrides.js';
import { rowAt } from '../records.js';
import { recordNameParts, schemaModel, systemFieldOf } from '../schema.js';
import type { AdminCommand } from '../team-commands/families.js';
import { authorize, branchMerged, editTask, expected, forkTask, taskFor } from './access.js';
import { notifySucceeded } from './discussion.js';
import { preloaded, type Plan, type Run } from './plan.js';
import { assertQuota, recordUsage } from './quota.js';
import { acceptedChain, assertNotSucceeded, assertOpen, ongoing } from './team-rules.js';
import { isTransferCommand, transferCommand } from './transfer.js';

type Fork = Extract<AdminCommand, { type: 'fork' }>;
type Succeed = Extract<AdminCommand, { type: 'succeed' }>;
/** 改名、归档、恢复与删除已登记的分支（ADMIN-US-253）。 */
type StateCommand = Extract<AdminCommand, { type: 'rename_task' | 'archive_task' | 'restore_task' | 'delete_task' }>;
const stateCommands: readonly AdminCommand['type'][] = ['rename_task', 'archive_task', 'restore_task', 'delete_task'];
const isStateCommand = (command: AdminCommand): command is StateCommand => stateCommands.includes(command.type);
/**
 * 新登记的分支的初始状态（ADMIN-US-253）：没有归档、没有删除、修订号 0、从未变化。PostgreSQL 上状态行由分支表的插入触发器以同样的初值写入
 * （迁移 `202612050253_branch_states.sql`），内存存储随分支行一起存下。
 */
const initialState: Readonly<
  Pick<Task, 'archivedAt' | 'deletedAt' | 'stateRevision' | 'stateChangedAt' | 'stateChangedBy' | 'transfer'>
> = { archivedAt: null, deletedAt: null, stateRevision: 0, stateChangedAt: null, stateChangedBy: null, transfer: null };
/**
 * 新登记的分支的两份审核资格名单（ADMIN-US-254）：历任所有者是所有者本人，版本作者先为空、由接受的版本链补上。PostgreSQL 上插入触发器以
 * 同样的初值写入状态行，另有的作者由写回按名单的并集补上。
 */
const initialLists = (ownerId: string, authors: readonly string[] = []) => ({
  pastOwners: [ownerId],
  versionAuthors: [...new Set(authors)]
});
/** 版本链里的作者（去重，按先后）。 */
const authorsOf = (commits: readonly Commit[]) => [
  ...new Set(commits.flatMap(commit => (commit.authorId === null ? [] : [commit.authorId])))
];

/** 分支是否已合并，见 `access.ts` 的 {@link branchMerged}。 */
const merged = (state: Workspace, task: Task) => branchMerged(state, task.id);
/** 版本链里的版本标识与改动到的记录（排好序）：另存分叉与接替登记都只按这些记录推导父内容。 */
function chainScope(commits: readonly Commit[]) {
  const ids = commits.map(commit => commit.commitId);
  const touched = [...new Set(commits.flatMap(commit => commit.units.map(unit => unit.entityId)))].sort();
  return { ids, touched };
}

/**
 * 另存分叉与接替登记需要预加载的数据：命令里已存在的提交、新提交改动到的记录在起点时的内容（只按这些记录推导）；分叉另需原任务头到共同起点
 * 的路径；接替登记的起点是新起点，另要核对它在主干上、不早于被接替分支的起点（ADMIN-US-256）。其余任务命令不需要。
 */
export function taskPlan(state: Workspace, user: Identity, command: AdminCommand): Plan | undefined {
  const shared = { head: state.head, root: state.root };
  if (command.type === 'succeed') {
    const original = succeedGuards(state, user, command);
    const { ids, touched } = chainScope(command.commits);
    return {
      type: 'succeed',
      ids,
      content: { shared, base: command.base, head: command.base, touched },
      base: command.base,
      since: original.base,
      previousHead: original.head,
      origin: original.originBase ?? original.base
    };
  }
  if (command.type !== 'fork') return undefined;
  const task = taskFor(state, command.taskId);
  forkTask(state, user, task);
  const { ids, touched } = chainScope(command.commits);
  const chain = command.commits.map(commit => ({ id: commit.commitId, parent: commit.parentIds[0] ?? null }));
  return { type: 'fork', ids, chain, content: { shared, base: task.base, head: task.head, touched } };
}

export function taskCommand(
  state: Workspace,
  user: Identity,
  command: AdminCommand,
  env: Environment,
  run: Run
): Record<string, unknown> | undefined {
  if (command.type === 'task') {
    authorize(state, user, 'edit');
    expected(state.head, command.expectedHead);
    demand(!state.tasks[command.id], 'exists', '分支标识已存在');
    state.tasks[command.id] = {
      id: command.id,
      name: command.name,
      ownerId: user.id,
      base: state.head,
      head: state.head,
      originTaskId: null,
      succeededFrom: null,
      originBase: null,
      ...initialState,
      ...initialLists(user.id)
    };
    return { taskId: command.id, head: state.head };
  }
  if (isStateCommand(command)) return branchState(state, user, command, env);
  if (isTransferCommand(command)) return transferCommand(state, user, command, env);
  if (command.type === 'fork') return fork(state, user, command, run);
  if (command.type === 'succeed') return succeed(state, user, command, env, run);
  return undefined;
}
/**
 * 另存为新分支（C03）：已被接替的分支照样可以另存（ADMIN-US-256 AC#4 的出路之一），已归档、已删除的分支同样可以（ADMIN-US-253 AC#16 的
 * 出路）。另存不是接替：新分支不继承接替关系（接替自为 null，「被谁接替」只在读取时现算，不随原分支带过来），也不继承原分支的状态（取初始
 * 状态）；起点与原起点沿用原分支的——新分支上的版本接在原分支的版本链上，原起点仍是这段内容第一次更新之前的起点。
 */
function fork(state: Workspace, user: Identity, command: Fork, run: Run) {
  const original = taskFor(state, command.taskId);
  forkTask(state, user, original);
  demand(!state.tasks[command.id], 'exists', '分支标识已存在');
  // 分叉起点必须落在原任务头到共同起点（含）之间
  demand(preloaded(run.facts.path, 'fork path').has(command.expectedHead), 'ancestry', '无法确认分叉起点');
  const head = acceptWithinQuota(state, user, command.expectedHead, command.commits, run);
  state.tasks[command.id] = {
    id: command.id,
    name: command.name,
    ownerId: user.id,
    base: original.base,
    head,
    originTaskId: original.id,
    succeededFrom: null,
    originBase: original.originBase,
    ...initialState,
    // 另存出来的分支带着原分支的版本：版本作者并入原分支的名单（ADMIN-US-254）
    ...initialLists(user.id, [...original.versionAuthors, ...authorsOf(command.commits)])
  };
  return { taskId: command.id, head };
}
/**
 * 接替登记的校验（ADMIN-US-256，契约 C09），规划与执行共用，全部按事务内读到的状态：调用者是被接替分支的所有者且有 edit（forbidden，
 * 管理员不例外）；新分支标识没被占用（exists：换幂等键重发同一新分支标识落在这里，重试必须沿用幂等键）；被接替分支的头就是预期头
 * （diverged，带回云端头）；被接替分支没有合并（state）、没有被接替过（state，带接替分支）；名下有进行中的变更请求时照常接替，变更请求
 * 改指接替分支（ADMIN-US-257 步骤二）；接替分支的来源链没有超过深度上限（limit：接替分支比被接替分支多一层来源，超过
 * `lineageLimit` 层的分支合并与一键合并都以 `limit` 拒绝，不登记一条永远无法合并的分支；默认做法，待产品确认）。已归档、已删除的分支
 * 同样以 state 拒绝（ADMIN-US-253）。来源链由加载按深度上限预读（`scope.ts`）。
 *
 * @returns 被接替的分支
 */
function succeedGuards(state: Workspace, user: Identity, command: Succeed): Task {
  const original = taskFor(state, command.taskId);
  editTask(state, user, original);
  demand(!state.tasks[command.id], 'exists', '分支标识已存在');
  demand(original.head === command.expectedHead, 'diverged', '此分支已分叉，请另存为新分支', {
    remoteHead: original.head
  });
  demand(!merged(state, original), 'state', '此分支已合并，请新建分支');
  assertNotSucceeded(original);
  assertOpen(original);
  demand(
    !lineageTooLong([command.id, ...lineageOf(state.tasks, original.id)]),
    'limit',
    '来源链已达 100 层上限，不能再更新：更新后的分支将无法合并',
    { limit: lineageLimit }
  );
  return original;
}
/**
 * 接替登记（ADMIN-US-256）：新起点在主干的第一父链上、且不早于被接替分支的起点（ancestry）；版本链不空时走 {@link acceptChain} 的全部校验
 * （普通版本、单父且第一个接在新起点上、作者是调用者、已存在的版本不能接管、前像核对），为空时接替分支的头就是新起点（不产生空版本）。
 * 插入接替分支的登记行与引用：名称与所有者取被接替分支的，接替自写被接替分支，原起点取被接替分支的原起点、没有则取它的起点；被接替分支的
 * 行与引用都不动（「被谁接替」只在读取时现算）。结果带新旧分支与新旧起点，引擎写下的审计因此自足。ADMIN-US-248 交付后在
 * {@link acceptChain} 之前接配额判定。
 *
 * 被接替分支有进行中的变更请求时（至多一条，ADMIN-US-257 步骤二）：同一事务里把它改指接替分支、修订号加一、当前合并预览清空、开着的自动合并清掉，批准因此一律不再计入、需要重新生成合并预览；退回修改与必须处理的讨论按变更请求保留。订阅者与给过结论的审核者
 * 各收到一条通知（操作者本人除外）。结果另带改指的变更请求（没有时为 null），审计按它归到这条变更请求名下。
 */
function succeed(state: Workspace, user: Identity, command: Succeed, env: Environment, run: Run) {
  const original = succeedGuards(state, user, command);
  demand(run.facts.onMain === true, 'ancestry', '新起点不在主干的历史上');
  demand(run.facts.descends === true, 'ancestry', '新起点早于分支原来的起点');
  const head =
    command.commits.length ? acceptWithinQuota(state, user, command.base, command.commits, run) : command.base;
  const originBase = original.originBase ?? original.base;
  state.tasks[command.id] = {
    id: command.id,
    name: original.name,
    ownerId: original.ownerId,
    base: command.base,
    head,
    originTaskId: null,
    succeededFrom: original.id,
    originBase,
    ...initialState,
    // 审核资格名单并入接替分支（ADMIN-US-257 步骤一，C05 修订第 ① 项）：重放出的版本只记在接替者名下，原分支的历任所有者与版本作者
    // 靠这一步带过来；连续接替时逐次并入，名单覆盖整条接替链
    pastOwners: [...new Set([...original.pastOwners, original.ownerId])],
    versionAuthors: [...new Set([...original.versionAuthors, ...authorsOf(command.commits)])]
  };
  const pr = Object.values(state.prs).find(item => item.taskId === original.id && ongoing(item));
  if (pr) {
    pr.taskId = command.id;
    pr.revision++;
    pr.candidateId = null;
    // 开着的「通过后自动合并」随改指清掉（同推送；阶段 C 起改指经平台的 retargetTeamPull，它同样清掉，ADMIN-US-290 构建计划 §4.5）
    pr.autoMerge = null;
    notifySucceeded(state, user.id, pr, env);
  }
  const trace = traceSuccession(state, user, command, original, pr?.id ?? null, run, env);
  return {
    taskId: command.id,
    head,
    succeededFrom: original.id,
    base: command.base,
    previousBase: original.base,
    originBase,
    prId: pr?.id ?? null,
    overrides: trace?.comparison.overrides ?? 0,
    mismatches: trace ? mismatchCount(trace.comparison) : 0,
    overridden: trace?.places ?? []
  };
}
/** 「与更新前相比」三类不一致的总处数。 */
const mismatchCount = (comparison: TaskComparison) =>
  comparison.counts.added + comparison.counts.missing + comparison.counts.changed;
/**
 * 一处覆盖在审计里的位置（ADMIN-US-259 AC#2）：记录与字段，加上写入时的记录名称两部分，取接替分支头的那一行，记录被删除时取起点的。
 */
function placeOf(state: Workspace, mark: OverrideMark, rows: readonly Records[]): OverridePlace {
  // 覆盖标注的记录取自起点与接替分支头的并集，两份内容都在 rows 里，找不到说明计算输入已损坏
  const row = rows.map(records => rowAt(records, mark.recordId)).find(item => item !== undefined);
  if (!row) throw new Error(`override mark without a row: ${mark.recordId}`);
  const name = recordNameParts(schemaModel(state.schema).entity(mark.entity), row);
  return { recordId: mark.recordId, entity: mark.entity, field: mark.field, ...name };
}
/**
 * 接替的留痕（ADMIN-US-257 步骤三）：服务端按自己存下的版本算出接替分支覆盖了主干的更新的处数（`overrides.ts` 的 `overridesOf()`，起算点是
 * 原起点）与「与更新前相比」的三类不一致（`compareUpdate()`），写一行只追加的比对；客户端不提交任何比对结果（命令里没有这些字段）。
 * 接替分支头的内容是新起点时的内容加上本次的版本。留痕输入读不到（被接替分支的头不经过它的起点）时不写，返回 null。
 */
function traceSuccession(
  state: Workspace,
  user: Identity,
  command: Succeed,
  original: Task,
  prId: string | null,
  run: Run,
  env: Environment
): { comparison: TaskComparison; places: OverridePlace[] } | null {
  const facts = preloaded(run.facts.comparison, 'succession trace');
  if (!facts) return null;
  const system = systemFieldOf(state.schema);
  const after = applyChanges(
    structuredClone(facts.target),
    command.commits.flatMap(commit => commit.units)
  );
  const marks = facts.trace ? overridesOf({ ...facts.trace, base: facts.target, head: after, system }) : [];
  const rows = [after, facts.target];
  const places = marks.slice(0, auditOverrideLimit).map(mark => placeOf(state, mark, rows));
  const overrides = marks.length;
  const comparison: TaskComparison = {
    taskId: command.id,
    fromId: original.id,
    prId,
    previousBase: original.base,
    base: command.base,
    overrides,
    ...compareSummary(compareUpdate({ base: facts.base, source: facts.source, target: facts.target, after, system })),
    actorId: user.id,
    at: env.now
  };
  state.comparisons = { ...state.comparisons, [command.id]: comparison };
  return { comparison, places };
}
/**
 * 改名、归档、恢复与删除（ADMIN-US-253，契约 C09「状态与转换」）。判定顺序固定，非所有者因此总是先得到 forbidden（AC#12 与契约矩阵），
 * 不会因为分支的状态或修订号先得到 state、stale：
 * 1. 分支存在（not_found），调用者是分支的当前所有者且有编辑权（forbidden，管理员与失去编辑权的所有者都不例外）；
 * 2. 已删除（删除不能撤销）、已合并、已被接替（带接替分支）的分支只读留档（state）；
 * 3. 状态修订号就是预期的（stale，带回当前修订号）：两台设备同时改，只有先到的生效；
 * 4. 各命令自己的前置（{@link transition}）。
 * 通过后写入新状态，修订号加一并记下操作者与时间；结果带变更前后的名称与归档状态，引擎写下的审计因此自足（不另建变更日志）。
 * 加载先锁分支引用、再读名下的变更请求（`scope.ts`），「归档与删除时没有进行中的变更请求」不会被并发的建变更请求、送审与重开打破。
 */
function branchState(state: Workspace, user: Identity, command: StateCommand, env: Environment) {
  const task = taskFor(state, command.taskId);
  editTask(state, user, task);
  demand(task.deletedAt === null, 'state', '此分支已删除');
  demand(!merged(state, task), 'state', '已合并的分支只读留档，不能改名、归档、恢复或删除');
  assertNotSucceeded(task);
  expected(task.stateRevision, command.expectedRevision);
  const before = { name: task.name, archived: task.archivedAt !== null };
  transition(state, task, command, env.now);
  task.stateRevision++;
  task.stateChangedAt = env.now;
  task.stateChangedBy = user.id;
  return {
    taskId: task.id,
    revision: task.stateRevision,
    before,
    after: { name: task.name, archived: task.archivedAt !== null, deleted: task.deletedAt !== null }
  };
}
/**
 * 四条命令各自的前置与改动（C09 的转换表）：改名不能对已归档的分支（先恢复），名称去掉首尾空白后存下；恢复只对已归档的分支有效；归档要求
 * 还没归档；归档与删除都要求名下没有进行中的变更请求（审核中的，或升级前遗留、未送审的——归档后上传与重开都被拒，它将既不能送审也无从
 * 处理），出路是先撤回；已归档的分支可以直接删除。
 */
function transition(state: Workspace, task: Task, command: StateCommand, now: number): void {
  if (command.type === 'rename_task') {
    demand(task.archivedAt === null, 'state', '此分支已归档，先恢复再改名');
    task.name = command.name.trim();
    return;
  }
  if (command.type === 'restore_task') {
    demand(task.archivedAt !== null, 'state', '此分支没有归档');
    task.archivedAt = null;
    return;
  }
  if (command.type === 'archive_task') demand(task.archivedAt === null, 'state', '此分支已归档');
  demand(
    !Object.values(state.prs).some(pr => pr.taskId === task.id && ongoing(pr)),
    'state',
    '分支有进行中的变更请求：先撤回变更请求'
  );
  if (command.type === 'archive_task') task.archivedAt = now;
  else task.deletedAt = now;
}
/**
 * 写入新版本的两处（另存为新分支、接替登记）共用：先按配额判定这次真正新增的版本（ADMIN-US-248，`quota.ts` 的 `assertQuota()`：
 * 存储、写入者的分支用量、主干版本数，超限整笔以 `limit` 拒绝），再接受版本链（{@link acceptChain}），最后记下用量。重发已接受的版本
 * 不重复计。
 */
function acceptWithinQuota(
  state: Workspace,
  user: Identity,
  start: string,
  commits: readonly Commit[],
  run: Run
): string {
  const known = preloaded(run.facts.existing, 'existing commits');
  const fresh = commits.filter(commit => !known.has(commit.commitId));
  assertQuota(state, user.id, fresh, run.quota, run.effects);
  const head = acceptChain(state, user, start, commits, run);
  recordUsage(state, fresh, user.id);
  return head;
}
/**
 * 接受一条提交链（平台交换记录，`parseCommits()` 已按平台规则判过批次形状、服务端已复算过内容指纹）：
 * 每个提交都必须是普通提交（`normal`），唯一的父接上前一个（第一个接上 `start`，即任务头或分叉起点）。
 * 已存在的提交只做指纹相等与归属校验，不重复写入，归属以预加载的路径为准——同 ID 同指纹即同一个提交，幂等；
 * 同 ID 不同内容拒绝。新提交的作者必须是当前用户；单元必须符合当前的数据模式清单（实体、命名空间、记录字段与系统字段），
 * 并且能按顺序应用到父内容上：新增的记录原来不存在，修改与删除的记录原来存在且 `inversePatch` 与原值一致
 * （按落库形态核对，见 `applyVerified`），任一项不符整批以 `invalid` 拒绝、不写入。
 * 父内容只含新提交改动到的记录，由仓储按任务分叉以来的变更推导，成本与历史长度无关。
 * 新 ID 的提交不可能成环（此前没有任何提交引用它），所以不需要沿祖先链回溯环检测。
 */
function acceptChain(state: Workspace, user: Identity, start: string, commits: readonly Commit[], run: Run): string {
  const { head, fresh } = acceptedChain(state, user, start, commits, {
    existing: preloaded(run.facts.existing, 'existing commits'),
    path: preloaded(run.facts.path, 'commit ancestry'),
    content: preloaded(run.facts.content, 'parent content'),
    carriesMerged: false
  });
  for (const commit of fresh) run.effects.commits.push({ record: structuredClone(commit), candidateId: null });
  return head;
}
