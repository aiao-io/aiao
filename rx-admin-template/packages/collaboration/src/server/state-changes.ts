import type {
  Audit,
  Comment,
  Notice,
  Policy,
  PullRequest,
  Receipt,
  Review,
  SchemaManifest,
  StoredCandidate,
  Task,
  TaskComparison,
  Thread,
  Workspace
} from '../model.js';
import { canonical } from '../records.js';
import { auditPr, auditThread } from './engine.js';

/** 一条新审计事件与它所属的 PR、讨论线程（供按 PR、按线程分页；与审计分页的筛选规则一致）。 */
export interface AuditEntry {
  event: Audit;
  prId: string | null;
  threadId: string | null;
}
/** 一条评论连同它所属的线程与 PR：写回评论表时用线程，广播失效通知时用 PR。 */
export type ThreadComment = Comment & { threadId: string; prId: string };
/** 讨论线程自身的字段（不含评论），写回线程表时用。 */
export type ThreadRow = Omit<Thread, 'comments'>;
/** 引用的一次推进：期望的旧头与新头，写回时按旧头比较交换。共享分支有根，头从不为空。 */
export interface HeadMove {
  from: string;
  to: string;
}
/** 分支的可变状态（ADMIN-US-253；待接收的移交随 ADMIN-US-254）：存在分支状态行里，登记行只追加不变。 */
export type TaskState = Pick<
  Task,
  'name' | 'ownerId' | 'archivedAt' | 'deletedAt' | 'stateRevision' | 'stateChangedAt' | 'stateChangedBy' | 'transfer'
>;
/**
 * 分支状态行上的两份审核资格名单（ADMIN-US-254）：只增不减，不按修订号比较交换——写回取库里现有名单与这里的并集，并发的两次追加都留下。
 */
export type TaskLists = Pick<Task, 'pastOwners' | 'versionAuthors'>;
/** 分支状态行的一次变化：期望的旧修订号与变化之后的状态，写回时按旧修订号比较交换。 */
export interface TaskStateMove {
  from: number;
  to: TaskState;
}
/** 新增与改动的一组行。 */
export interface RowChanges<T> {
  created: T[];
  updated: T[];
}

/**
 * 命令执行前后局部状态的差异，即写回存储时要动的全部行：引擎只改它加载过的那几行，
 * 写回因此只与本次命令涉及的内容有关，与工作区的历史长度无关。
 */
export interface WorkspaceChanges {
  /** 新的审批策略版本；没有变化时为 null。 */
  policy: Policy | null;
  /** 新登记的数据模式版本（清单只追加，治理行指向它）；没有变化时为 null。 */
  schema: SchemaManifest | null;
  /** 新建的任务（带创建时的头）。 */
  tasks: Task[];
  /** 已有任务的头推进，键为任务 ID。 */
  heads: Record<string, HeadMove>;
  /** 已有分支的可变状态变化（ADMIN-US-253），键为分支 ID；新建的分支由插入触发器写初始状态，不在这里。 */
  states: Record<string, TaskStateMove>;
  /**
   * 两份审核资格名单的增长（ADMIN-US-254），键为分支 ID，值是变化之后的完整名单：已有分支的名单变长时，以及新建分支的名单不是插入触发器
   * 写下的初值（历任所有者只有所有者本人、版本作者为空）时。
   */
  lists: Record<string, TaskLists>;
  /** 共享头的推进；没有变化时为 null。 */
  shared: HeadMove | null;
  prs: RowChanges<PullRequest>;
  /**
   * 改动过的 PR 在命令开始时（加载之后）的样子，以 PR 标识为键（ADMIN-US-290 阶段 C）：写回据它判断引擎改了哪些平台持有的字段（只许经
   * 平台改指来源），不重读平台的行——订阅只锁 `pull_meta`，平台的 PR 行此间可能被并发的命令改过。
   */
  prsBefore: Record<string, PullRequest>;
  /** 新生成的候选（候选不可变）。 */
  candidates: StoredCandidate[];
  /** 新写的接替比对（ADMIN-US-257 步骤三，只追加）。 */
  comparisons: TaskComparison[];
  /** 新增的审核记录（审核记录不可变）。 */
  reviews: Review[];
  threads: RowChanges<ThreadRow>;
  comments: RowChanges<ThreadComment>;
  /** 新增的通知与新标为已读的通知。 */
  notifications: { created: Notice[]; read: Notice[] };
  /** 新增的审计事件，按发生顺序。 */
  audit: AuditEntry[];
  /** 新增的回执。 */
  receipts: Receipt[];
  /** 修订号是否前进（命令改变了状态）。 */
  revised: boolean;
  /** 工作台用量的增量（ADMIN-US-248）：主干版本数与存储字节数；写回时累加，不覆盖并发写入的增量。 */
  usage: { versions: number; storage: number };
  /** 各成员分支用量的增量，以成员标识为键（ADMIN-US-248）；只列有变化的成员。 */
  memberUsage: Record<string, { versions: number; bytes: number }>;
}
/** 各成员分支用量的增量：只列有变化的成员（引擎只增不减）。 */
function memberUsageChanges(before: Workspace, after: Workspace): WorkspaceChanges['memberUsage'] {
  const deltas: WorkspaceChanges['memberUsage'] = {};
  for (const [id, usage] of Object.entries(after.memberUsage)) {
    const previous = Object.hasOwn(before.memberUsage, id) ? before.memberUsage[id] : { versions: 0, bytes: 0 };
    const delta = { versions: usage.versions - previous.versions, bytes: usage.bytes - previous.bytes };
    if (delta.versions || delta.bytes) deltas[id] = delta;
  }
  return deltas;
}

/** 引擎只新增、改动行，从不删除；删除说明引擎与存储约定不一致，按内部错误处理。 */
function keyed<T>(before: Readonly<Record<string, T>>, after: Readonly<Record<string, T>>, name: string) {
  const changes: RowChanges<T> = { created: [], updated: [] };
  for (const id of Object.keys(before))
    if (!Object.hasOwn(after, id)) throw new Error(`The ${name} ${id} disappeared from the workspace state`);
  for (const [id, value] of Object.entries(after)) {
    if (!Object.hasOwn(before, id)) changes.created.push(value);
    else if (canonical(before[id]) !== canonical(value)) changes.updated.push(value);
  }
  return changes;
}
/** 按 ID 对比只追加的列表。 */
function listed<T extends { id: string }>(before: readonly T[], after: readonly T[], name: string) {
  return keyed(
    Object.fromEntries(before.map(item => [item.id, item])),
    Object.fromEntries(after.map(item => [item.id, item])),
    name
  );
}
/** 不可变的行只允许新增。 */
function appended<T>(changes: RowChanges<T>, name: string): T[] {
  if (changes.updated.length) throw new Error(`Immutable ${name} rows were modified`);
  return changes.created;
}
/** 分支行里的可变状态（{@link TaskState}）。 */
const stateOf = (task: Task): TaskState => ({
  name: task.name,
  ownerId: task.ownerId,
  archivedAt: task.archivedAt,
  deletedAt: task.deletedAt,
  stateRevision: task.stateRevision,
  stateChangedAt: task.stateChangedAt,
  stateChangedBy: task.stateChangedBy,
  transfer: task.transfer
});
const listsOf = (task: Task): TaskLists => ({ pastOwners: task.pastOwners, versionAuthors: task.versionAuthors });
/** 名单只增不减：`after` 必须包含 `before` 的每一项。 */
const grows = (before: readonly string[], after: readonly string[]) => before.every(id => after.includes(id));
/** 新建分支的名单是不是插入触发器写下的初值。 */
const initialLists = (task: Task) =>
  task.versionAuthors.length === 0 && task.pastOwners.length === 1 && task.pastOwners[0] === task.ownerId;
/**
 * 已有分支只许两类变化：头的推进与可变状态的变化（ADMIN-US-253），后者的修订号必须恰好加一。起点、另存来源、接替自与原起点等登记时写定的
 * 字段变化，或状态变了修订号却没恰好加一，都说明引擎与存储约定不一致，按内部错误处理。
 */
function taskChanges(before: Workspace, after: Workspace) {
  const changes = keyed(before.tasks, after.tasks, 'task');
  const heads: Record<string, HeadMove> = {};
  const states: Record<string, TaskStateMove> = {};
  const lists: Record<string, TaskLists> = {};
  for (const task of changes.created) if (!initialLists(task)) lists[task.id] = listsOf(task);
  for (const task of changes.updated) {
    const previous = before.tasks[task.id];
    const state = stateOf(task);
    if (canonical({ ...previous, head: task.head, ...state, ...listsOf(task) }) !== canonical(task))
      throw new Error(`Only the head and the state of task ${task.id} may change`);
    if (previous.head !== task.head) heads[task.id] = { from: previous.head, to: task.head };
    if (canonical(listsOf(previous)) !== canonical(listsOf(task))) lists[task.id] = grown(previous, task);
    if (canonical(stateOf(previous)) === canonical(state)) continue;
    if (task.stateRevision !== previous.stateRevision + 1)
      throw new Error(`The state revision of task ${task.id} must grow by exactly one`);
    states[task.id] = { from: previous.stateRevision, to: state };
  }
  return { tasks: changes.created, heads, states, lists };
}
/** 已有分支的名单变化：只许变长，缩短说明引擎与存储约定不一致，按内部错误处理。 */
function grown(previous: Task, task: Task): TaskLists {
  if (!grows(previous.pastOwners, task.pastOwners) || !grows(previous.versionAuthors, task.versionAuthors))
    throw new Error(`The review lists of task ${task.id} may only grow`);
  return listsOf(task);
}
function threadChanges(before: Workspace, after: Workspace) {
  const threads: RowChanges<ThreadRow> = { created: [], updated: [] };
  const comments: RowChanges<ThreadComment> = { created: [], updated: [] };
  const rows = keyed(before.threads, after.threads, 'thread');
  for (const thread of [...rows.created, ...rows.updated]) {
    const previous = Object.hasOwn(before.threads, thread.id) ? before.threads[thread.id] : undefined;
    const { comments: list, ...row } = thread;
    if (!previous) threads.created.push(row);
    else if (canonical({ ...previous, comments: [] }) !== canonical({ ...row, comments: [] }))
      threads.updated.push(row);
    const changed = listed(previous?.comments ?? [], list, 'comment');
    comments.created.push(...changed.created.map(comment => ({ ...comment, threadId: thread.id, prId: thread.prId })));
    comments.updated.push(...changed.updated.map(comment => ({ ...comment, threadId: thread.id, prId: thread.prId })));
  }
  return { threads, comments };
}
function noticeChanges(before: Workspace, after: Workspace) {
  const changes = listed(before.notifications, after.notifications, 'notification');
  for (const notice of changes.updated) {
    const previous = before.notifications.find(item => item.id === notice.id)!;
    if (canonical({ ...previous, read: notice.read }) !== canonical(notice) || !notice.read)
      throw new Error(`Only marking notification ${notice.id} as read is supported`);
  }
  return { created: changes.created, read: changes.updated };
}

/**
 * 对比命令执行前后的局部状态，得到要写回的行。`before` 是加载完成时的副本，`after` 是引擎执行后的同一份状态。
 * 只比较加载过的行：没加载的行两边都不存在，不会被误判为删除或改动。成员行只由平台的成员与邀请命令写（ADMIN-US-290 阶段 M），引擎改了
 * 成员行说明引擎与存储约定不一致，按内部错误处理。
 */
export function stateChanges(before: Workspace, after: Workspace): WorkspaceChanges {
  const members = keyed(before.members, after.members, 'member');
  if (members.created.length || members.updated.length) throw new Error('The engine does not write member rows');
  const prs = keyed(before.prs, after.prs, 'PR');
  return {
    policy: canonical(before.policy) === canonical(after.policy) ? null : after.policy,
    schema: before.schemaVersion === after.schemaVersion ? null : after.schema,
    ...taskChanges(before, after),
    shared: before.head === after.head ? null : { from: before.head, to: after.head },
    prs,
    prsBefore: Object.fromEntries(prs.updated.map(pr => [pr.id, before.prs[pr.id]])),
    candidates: appended(keyed(before.candidates, after.candidates, 'candidate'), 'candidate'),
    comparisons: appended(keyed(before.comparisons ?? {}, after.comparisons ?? {}, 'comparison'), 'comparison'),
    reviews: appended(listed(before.reviews, after.reviews, 'review'), 'review'),
    ...threadChanges(before, after),
    notifications: noticeChanges(before, after),
    audit: appended(listed(before.audit, after.audit, 'audit'), 'audit').map(event => ({
      event,
      prId: auditPr(event, threadId =>
        Object.hasOwn(after.threads, threadId) ? after.threads[threadId].prId : undefined
      ),
      threadId: auditThread(event)
    })),
    receipts: appended(keyed(before.receipts, after.receipts, 'receipt'), 'receipt'),
    revised: before.revision !== after.revision,
    usage: {
      versions: after.usage.versions - before.usage.versions,
      storage: after.usage.storage - before.usage.storage
    },
    memberUsage: memberUsageChanges(before, after)
  };
}

/** Admin 变更请求里平台持有的与附表里的字段：两边任一变了就算这条变更请求改了（广播的 `prs` 类别）。 */
const prPrint = (pr: PullRequest) =>
  JSON.stringify([
    pr.taskId,
    pr.title,
    pr.description,
    pr.status,
    pr.revision,
    pr.candidateId,
    pr.subscribers,
    pr.autoMerge
  ]);

/**
 * 广播按哪份差异算（构建计划 C19，与现行的广播相同）：Admin 自己写的行（通知、审计、订阅者、讨论），加上平台那一步改到的行——新建与改了的
 * 变更请求、新的候选与审核、分支头与新登记的分支、主干头、策略与数据模式。
 */
export function signalOf(before: Workspace, after: Workspace, admin: WorkspaceChanges): WorkspaceChanges {
  const prs = Object.values(after.prs);
  const created = prs.filter(item => !Object.hasOwn(before.prs, item.id));
  const updated = prs.filter(
    item => Object.hasOwn(before.prs, item.id) && prPrint(before.prs[item.id]) !== prPrint(item)
  );
  const known = new Set(before.reviews.map(item => item.id));
  const tasks = Object.values(after.tasks);
  return {
    ...admin,
    policy: JSON.stringify(before.policy) === JSON.stringify(after.policy) ? null : after.policy,
    schema: before.schemaVersion === after.schemaVersion ? null : after.schema,
    tasks: tasks.filter(item => !Object.hasOwn(before.tasks, item.id)),
    heads: Object.fromEntries(
      tasks
        .filter(item => Object.hasOwn(before.tasks, item.id) && before.tasks[item.id].head !== item.head)
        .map(item => [item.id, { from: before.tasks[item.id].head, to: item.head }])
    ),
    shared: before.head === after.head ? null : { from: before.head, to: after.head },
    prs: {
      created,
      updated: [...updated, ...admin.prs.updated.filter(item => !updated.some(pr => pr.id === item.id))]
    },
    candidates: Object.values(after.candidates).filter(item => !Object.hasOwn(before.candidates, item.id)),
    reviews: after.reviews.filter(item => !known.has(item.id))
  };
}
