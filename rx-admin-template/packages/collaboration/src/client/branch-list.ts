/**
 * 分支页的行（ADMIN-US-253 步骤一）：本机记录里仅在此设备的分支与团队页里我名下的已登记分支合成两个分区的行，各带状态、计数与行内动作的
 * 可用性。纯函数，不读任何全局状态；数据来源与命令都在 `branch-management.ts`，画法在 `branches-view.ts`（一行里的各列在 `branch-cells.ts`）。
 *
 * @remarks
 * 状态按 C09 现算，不单独存一列：本机记录里有、云端没有登记的是「仅在此设备」；已被接替（ADMIN-US-256）、名下有已合并的变更请求、带归档
 * 标记的都进「已归档」分区，状态依次是 `succeeded`、`merged`、`archived`；其余按待审核的变更请求分「审核中」与「已推送」（升级前遗留、
 * 未送审的变更请求不改变已推送，只让归档与删除停用）。排序两个分区同一规则：仅在此设备的在前、按建分支时间新的在上，已登记的按登记先后
 * 新的在上。
 *
 * 团队分支（ADMIN-US-254）：同事名下已推送、审核中的分支进「团队分支」分区，只读，带所有者与待接收的移交；同事的已归档、已合并、已被接替的
 * 分支只在「已归档」分区切到「全部成员」时列出。待接收的移交在行上标出：我发起、待对方接收的为 `outgoing`，待我接收的为 `incoming`。
 *
 * 新建变更请求（D-33，照 GitHub 的 New pull request）：「我的分支」里已登记、已推送的行带 `newRequest`——模式（送审，无需审核时请求合并）、
 * 升级前未送审的那一条与停用原因，判定与「我的修改」页、分支菜单的主动作同一张表（`new-request.ts` 的 `newRequestOf()`）；其余的行没有。
 */
import type { Member, PullRequest, Task } from '../model.js';
import type { BranchOverview } from '../reader.js';
import { previousOwnerOf, transferState } from '../transfer.js';
import { newRequestOf, type NewRequestEntry, type NewRequestFacts } from './new-request.js';
import { tx } from './translate.js';

/** 一行的状态（`branch-row` 的 `data-branch-state`）：沿用芯片的取值，新增 `archived`。 */
export type BranchRowState = 'local' | 'pushed' | 'in-review' | 'merged' | 'succeeded' | 'archived';

/** 行所在的分区：「我的分支」「已归档」与「团队分支」（ADMIN-US-254）；同事的已归档分支为 `team-archived`。 */
export type BranchPartition = 'mine' | 'archived' | 'team' | 'team-archived';

/** 四个管理动作：各对应功能权限表的一行（`rename-branch` 等）。 */
export type BranchManageAction = 'rename' | 'archive' | 'restore' | 'delete';

/** 移交的四个动作（ADMIN-US-254）：发起、撤回、接收与拒绝，各对应功能权限表的一行（`transfer-branch` 等）。 */
export type BranchTransferAction = 'transfer' | 'transfer-cancel' | 'transfer-accept' | 'transfer-decline';

/** 行内动作（`branch-row-<动作>`）：切换、四个管理动作、查看改动与移交的四个动作。 */
export type BranchRowAction = 'switch' | BranchManageAction | 'changes' | BranchTransferAction;

/** 行上待接收的移交（`data-transfer-pending`）：我发起、待对方接收的，或待我接收的。 */
export type TransferPending = 'outgoing' | 'incoming';

/** 一个行内动作与它此刻停用的原因（中文原文，写明原因与出路）；可用时为 null。 */
export interface BranchRowEntry {
  readonly action: BranchRowAction;
  readonly blocked: string | null;
}

/** 分支页的一行。 */
export interface BranchRow {
  /** 分支的云端标识 */
  readonly id: string;
  /** 名称（用户内容） */
  readonly name: string;
  readonly state: BranchRowState;
  readonly partition: BranchPartition;
  /** 当前所在的分支 */
  readonly current: boolean;
  /** 已在云端登记：管理动作走服务端命令；否则只在本机 */
  readonly registered: boolean;
  /** 此设备上未推送的修改项数 */
  readonly unpushed: number;
  /** 领先的版本数：仅在此设备的分支没有；概览还没读到时为 null */
  readonly ahead: number | null;
  /** 落后的主干版本数：仅在此设备的取本机记录；已登记的取概览，还没读到时为 null */
  readonly behind: number | null;
  /** 最近推送（概览的云端分支头时间）；没有时为 null */
  readonly pushedAt: string | null;
  /** 名下最近一条变更请求（概览，按团队页跟上新建与状态变化，见 `requestOf()`）；没有或还没读到时为 null */
  readonly request: BranchOverview['request'];
  /** 名下有升级前遗留、未送审的变更请求（关联的变更请求一列写明「未送审」） */
  readonly unsubmitted: boolean;
  /**
   * 「新建变更请求」入口（D-33，照 GitHub 的 New pull request，放在变更请求一列）：只有「我的分支」里已登记、已推送的行按
   * {@link newRequestOf} 现算；仅在此设备的分支、团队分支，以及已归档、已合并、已被接替的行没有（null），有审核中的变更请求时同样没有
   * （那一列写它的状态）。没有推送过版本、离线时入口保留、停用，`blocked` 写明原因与出路
   */
  readonly newRequest: NewRequestEntry | null;
  /** 状态修订号（服务端命令的 `expectedRevision`）；仅在此设备的为 0 */
  readonly revision: number;
  /** 所有者（`data-owner-id`）：仅在此设备的是我 */
  readonly ownerId: string;
  /** 待接收的移交（ADMIN-US-254）；没有、或已作废时为 null */
  readonly transferPending: TransferPending | null;
  /** 待接收移交的接收方；没有时为 null */
  readonly transferTo: string | null;
  /** 移交自谁（ADMIN-US-254 AC#4）：我接收移交得到的分支的上一任所有者；不是移交来的、同事的分支为 null */
  readonly transferredFrom: string | null;
  /** 此设备有没有这条分支：仅在此设备的总是有；已登记的看本机记录，没有的标「未取回」，切过去时先取回云端版本 */
  readonly fetched: boolean;
  /** 行内动作，按显示顺序；不出现的动作不在其中 */
  readonly actions: readonly BranchRowEntry[];
}

/** 本机记录里一条仅在此设备的分支。 */
export interface LocalBranchFact {
  readonly id: string;
  readonly name: string;
  /** 建分支时间（毫秒） */
  readonly createdAt: number;
  readonly unpushed: number;
  /** 本机记录的落后数（ADMIN-US-230 在拉取落地时累加） */
  readonly behind: number;
  /** 本机归档时间（毫秒）；没有归档为 null */
  readonly archivedAt: number | null;
  /** 本机删除了、平台分支因有子分支还留着（AC#5）：不再列出 */
  readonly deleted?: boolean;
}

/** 合成行要用到的现场。 */
export interface BranchListFacts {
  /** 我 */
  readonly userId: string;
  /** 本机记录里仅在此设备、已命名的分支 */
  readonly local: readonly LocalBranchFact[];
  /** 团队页里的分支（按登记先后） */
  readonly tasks: readonly Task[];
  /** 这一次会话读到的团队分支（ADMIN-US-254，按登记先后，不落盘）；还没读到过为 null */
  readonly team: readonly Task[] | null;
  /** 团队页里的变更请求，按写入顺序（判定审核中、已合并与进行中的变更请求，变更请求一列跟上新建与状态变化） */
  readonly prs: readonly Pick<PullRequest, 'id' | 'taskId' | 'status' | 'title'>[];
  /** 「新建变更请求」要的现场（`newRequestFacts()`）；还没有团队页、没有登录时为 null，行上都没有这个入口 */
  readonly newRequest: NewRequestFacts | null;
  /** 已登记分支的概览（`admin_branch_overview`） */
  readonly overview: ReadonlyMap<string, BranchOverview>;
  /** 已登记分支在此设备上的未推送项数（本机记录；离开时记下的数） */
  readonly unpushed: ReadonlyMap<string, number>;
  /** 此设备上有本机记录的已登记分支（没有的标「未取回」） */
  readonly fetched: ReadonlySet<string>;
  /** 当前所在的分支；在主干上时为 null */
  readonly current: string | null;
  /** 当前分支此刻的未推送项数（内核现算，与 ↑N 同口径）；不给时取本机记录 */
  readonly currentUnpushed?: number;
  readonly online: boolean;
  /** 功能权限表判为可用的管理动作（无权时隐藏） */
  readonly manage: ReadonlySet<BranchManageAction>;
  /** 功能权限表判为可用的移交动作（ADMIN-US-254，无权时隐藏）：`transfer` 发起、`transfer-cancel` 撤回、`transfer-accept` 接收与拒绝 */
  readonly transfer: ReadonlySet<'transfer' | 'transfer-cancel' | 'transfer-accept'>;
  /** 持有成员管理权（管理员可以替同事移交，ADMIN-US-254） */
  readonly manager: boolean;
  /** 有效成员，以成员标识为键（判定待接收的移交是否作废） */
  readonly members: Readonly<Record<string, Member>>;
}

/** 停用原因（中文原文，显示前经 `tx()`）。 */
export const branchBlocks = {
  current: '这是当前所在的分支：先切到别的分支',
  request: '这条分支有进行中的变更请求：先撤回变更请求',
  offline: '需要联网：恢复联网后可用'
} as const;

/** 移交在每种状态下能不能发起（C09：已登记、未删除、未合并、未被接替；已归档的可以）。 */
const transferable: ReadonlySet<BranchRowState> = new Set(['pushed', 'in-review', 'archived']);

/** 已登记分支的状态：已被接替、已合并、已归档进「已归档」分区，其余按待审核的变更请求。 */
function registeredState(task: Task, prs: BranchListFacts['prs']): BranchRowState {
  const own = prs.filter(pr => pr.taskId === task.id);
  if (task.succeededBy) return 'succeeded';
  if (own.some(pr => pr.status === 'merged')) return 'merged';
  if (task.archivedAt) return 'archived';
  return own.some(pr => pr.status === 'review') ? 'in-review' : 'pushed';
}

/** 每种状态下出现的行内动作（技术笔记的转换表）。 */
const actionTable: Readonly<Record<BranchRowState, readonly BranchRowAction[]>> = {
  local: ['switch', 'rename', 'archive', 'delete'],
  pushed: ['switch', 'rename', 'archive', 'delete', 'changes'],
  'in-review': ['switch', 'rename', 'archive', 'delete', 'changes'],
  archived: ['restore', 'delete', 'changes'],
  merged: ['changes'],
  succeeded: ['changes']
};

/** 一行的现场：判定动作要用的几样。 */
interface RowFacts {
  readonly state: BranchRowState;
  readonly registered: boolean;
  readonly current: boolean;
  readonly requestOpen: boolean;
}

const manageActions: ReadonlySet<BranchRowAction> = new Set(['rename', 'archive', 'restore', 'delete']);
const transferActions: ReadonlySet<BranchRowAction> = new Set([
  'transfer',
  'transfer-cancel',
  'transfer-accept',
  'transfer-decline'
]);

/** 一个动作此刻停用的原因：当前分支不能归档与删除；已登记分支的管理动作要联网；有进行中的变更请求时不能归档与删除。 */
function blockOf(action: BranchRowAction, row: RowFacts, online: boolean): string | null {
  const closing = action === 'archive' || action === 'delete';
  if (closing && row.current) return branchBlocks.current;
  if ((manageActions.has(action) || transferActions.has(action)) && row.registered && !online)
    return branchBlocks.offline;
  return closing && row.requestOpen ? branchBlocks.request : null;
}

/**
 * 一行的行内动作：转换表里的、管理动作要功能权限表放行、当前分支没有切换；仅在此设备的分支没有查看改动（云端没有它的版本可读，已归档的
 * 也一样），已登记的分支（我的与同事的）在只读面板里看。
 */
function actionsOf(row: RowFacts, facts: BranchListFacts): BranchRowEntry[] {
  return actionTable[row.state]
    .filter(action => !manageActions.has(action) || facts.manage.has(action as BranchManageAction))
    .filter(action => !(action === 'changes' && !row.registered))
    .filter(action => !(action === 'switch' && row.current))
    .map(action => ({ action, blocked: blockOf(action, row, facts.online) }));
}

/** 此设备上的未推送项数：当前分支取内核现算的数。 */
function unpushedOf(id: string, recorded: number, facts: BranchListFacts): number {
  return id === facts.current && facts.currentUnpushed !== undefined ? facts.currentUnpushed : recorded;
}

function localRow(entry: LocalBranchFact, facts: BranchListFacts): BranchRow {
  const state: BranchRowState = entry.archivedAt === null ? 'local' : 'archived';
  const current = entry.id === facts.current;
  return {
    id: entry.id,
    name: entry.name,
    state,
    partition: state === 'local' ? 'mine' : 'archived',
    current,
    registered: false,
    unpushed: unpushedOf(entry.id, entry.unpushed, facts),
    ahead: null,
    behind: entry.behind,
    pushedAt: null,
    request: null,
    unsubmitted: false,
    newRequest: null,
    revision: 0,
    ownerId: facts.userId,
    transferPending: null,
    transferTo: null,
    transferredFrom: null,
    fetched: true,
    actions: actionsOf({ state, registered: false, current, requestOpen: false }, facts)
  };
}

/** 分支此刻待接收的移交，按我是发起一侧还是接收一侧（作废的不算）。 */
function pendingOf(task: Task, facts: BranchListFacts): { pending: TransferPending | null; to: string | null } {
  const merged = facts.prs.some(pr => pr.taskId === task.id && pr.status === 'merged');
  const found = transferState(task, facts.members, merged);
  if (found.state !== 'pending') return { pending: null, to: null };
  return { pending: found.transfer.toId === facts.userId ? 'incoming' : 'outgoing', to: found.transfer.toId };
}

/**
 * 移交的行内动作（ADMIN-US-254）：待我接收时有接收与拒绝；有待接收的移交时，发起人、所有者与管理员有撤回；没有时，所有者与管理员在可以
 * 移交的状态下有发起。功能权限表不放行的不出现；已登记分支的移交要联网。
 */
function transferEntries(task: Task, state: BranchRowState, facts: BranchListFacts): BranchRowEntry[] {
  const { pending } = pendingOf(task, facts);
  const owner = task.ownerId === facts.userId;
  const byMe = task.transfer?.byId === facts.userId;
  const allowed = (action: 'transfer' | 'transfer-cancel' | 'transfer-accept') => facts.transfer.has(action);
  let actions: BranchTransferAction[] = [];
  if (pending === 'incoming' && allowed('transfer-accept')) actions = ['transfer-accept', 'transfer-decline'];
  else if (pending === 'outgoing' && (owner || byMe || facts.manager) && allowed('transfer-cancel'))
    actions = ['transfer-cancel'];
  else if (pending === null && transferable.has(state) && (owner || facts.manager) && allowed('transfer'))
    actions = ['transfer'];
  return actions.map(action => ({ action, blocked: facts.online ? null : branchBlocks.offline }));
}

/**
 * 变更请求一列的那一条：概览（`admin_branch_overview`）给的是读取那一刻名下最近的一条（按写入顺序），团队页的变更请求是实时的、也按写入
 * 顺序。概览读到之后才新建的（D-33：在分支页新建、回到分支页时概览还没重读）与概览里那条后来的状态都以团队页为准：概览里没有、或概览里
 * 那条在团队页里时，取团队页里这条分支最新的一条；概览里那条已不在团队页的窗口里时照旧用概览的。
 */
function requestOf(taskId: string, facts: BranchListFacts): BranchRow['request'] {
  const known = facts.overview.get(taskId)?.request ?? null;
  const own = facts.prs.filter(pr => pr.taskId === taskId);
  const latest = own.at(-1);
  if (!latest || (known && !own.some(pr => pr.id === known.id))) return known;
  return { id: latest.id, title: latest.title, status: latest.status };
}

/**
 * 「新建变更请求」入口（D-33）：只有「我的分支」里已推送的行（状态 `pushed`）才现算；审核中、已合并、已被接替与已归档的行没有，
 * 仅在此设备的分支与团队分支不经这里。没有团队页或没有登录（`facts.newRequest` 为 null）时没有。
 */
function newRequestEntry(task: Task, state: BranchRowState, facts: BranchListFacts): NewRequestEntry | null {
  return state === 'pushed' && facts.newRequest ? newRequestOf(task, facts.newRequest) : null;
}

function registeredRow(task: Task, facts: BranchListFacts): BranchRow {
  const state = registeredState(task, facts.prs);
  const own = facts.prs.filter(pr => pr.taskId === task.id);
  const unsubmitted = own.some(pr => pr.status === 'draft');
  const requestOpen = unsubmitted || own.some(pr => pr.status === 'review');
  const current = task.id === facts.current;
  const overview = facts.overview.get(task.id);
  return {
    id: task.id,
    name: task.name,
    state,
    partition: state === 'pushed' || state === 'in-review' ? 'mine' : 'archived',
    current,
    registered: true,
    unpushed: unpushedOf(task.id, facts.unpushed.get(task.id) ?? 0, facts),
    ahead: overview?.ahead ?? null,
    behind: overview?.behind ?? null,
    pushedAt: overview?.pushedAt ?? null,
    request: requestOf(task.id, facts),
    unsubmitted,
    newRequest: newRequestEntry(task, state, facts),
    revision: task.stateRevision,
    ownerId: task.ownerId,
    transferPending: pendingOf(task, facts).pending,
    transferTo: pendingOf(task, facts).to,
    transferredFrom: previousOwnerOf(task, facts.userId) ?? null,
    fetched: facts.fetched.has(task.id),
    actions: [
      ...actionsOf({ state, registered: true, current, requestOpen }, facts),
      ...transferEntries(task, state, facts)
    ]
  };
}

/**
 * 同事的一条分支（ADMIN-US-254 AC#1）：只读——查看改动，加上移交的动作（待我接收时接收与拒绝；管理员替同事发起或撤回）。没有切换、改名、
 * 归档、恢复与删除。进行中的进「团队分支」，已归档、已合并与已被接替的进「已归档」的「全部成员」筛选。
 */
function teamRow(task: Task, facts: BranchListFacts): BranchRow {
  const state = registeredState(task, facts.prs);
  const overview = facts.overview.get(task.id);
  const { pending, to } = pendingOf(task, facts);
  const open = state === 'pushed' || state === 'in-review';
  return {
    id: task.id,
    name: task.name,
    state,
    partition: open ? 'team' : 'team-archived',
    current: false,
    registered: true,
    unpushed: 0,
    ahead: overview?.ahead ?? null,
    behind: overview?.behind ?? null,
    pushedAt: overview?.pushedAt ?? null,
    request: requestOf(task.id, facts),
    unsubmitted: facts.prs.some(pr => pr.taskId === task.id && pr.status === 'draft'),
    newRequest: null,
    revision: task.stateRevision,
    ownerId: task.ownerId,
    transferPending: pending,
    transferTo: to,
    transferredFrom: null,
    fetched: false,
    actions: [{ action: 'changes', blocked: null }, ...transferEntries(task, state, facts)]
  };
}

/**
 * 分支页两个分区的行。
 *
 * @param facts - 本机记录、团队页、概览与此刻的现场
 * @returns 「我的分支」与「已归档」两个分区的行，各按排序规则
 */
export function branchRows(facts: BranchListFacts): BranchRows {
  const local = facts.local
    .filter(entry => !entry.deleted)
    .toSorted((a, b) => b.createdAt - a.createdAt)
    .map(entry => localRow(entry, facts));
  const registered = facts.tasks
    .filter(task => task.ownerId === facts.userId && !task.deletedAt)
    .toReversed()
    .map(task => registeredRow(task, facts));
  const rows = [...local, ...registered];
  // 同事的分支（ADMIN-US-254）：团队页里同事名下、未删除的，连同这一次会话读到的团队分支，按登记先后新的在上
  const known = new Set(registered.map(row => row.id));
  const team = [...facts.tasks, ...(facts.team ?? [])]
    .filter(task => task.ownerId !== facts.userId && !task.deletedAt && !known.has(task.id))
    .filter((task, index, all) => all.findIndex(other => other.id === task.id) === index)
    .toReversed()
    .map(task => teamRow(task, facts));
  return {
    mine: rows.filter(row => row.partition === 'mine'),
    archived: rows.filter(row => row.partition === 'archived'),
    team: team.filter(row => row.partition === 'team'),
    teamArchived: team.filter(row => row.partition === 'team-archived')
  };
}

/** 分支页的四组行：「我的分支」「已归档」（我的）、「团队分支」与同事的已归档分支（ADMIN-US-254）。 */
export interface BranchRows {
  readonly mine: BranchRow[];
  readonly archived: BranchRow[];
  readonly team: BranchRow[];
  readonly teamArchived: BranchRow[];
}

/** 计数封顶的写法（AC#6）：超过 100 时显示「100+」。 */
const cap = 100;

/**
 * 页面上显示的计数。
 *
 * @param count - 版本数（读取函数最多数到 101）
 * @returns 不超过 100 时原样，超过时为「100+」
 */
export function countText(count: number): string {
  return count > cap ? `${cap}+` : String(count);
}

/**
 * 落后数的可访问名称（AC#1、AC#6）：带单位，超过 100 时写「超过 100 个」。
 *
 * @param count - 落后的主干版本数
 * @returns 已翻译的说法
 */
export function behindLabel(count: number): string {
  return count > cap ? tx('落后超过 100 个主干版本') : tx('落后 {v0} 个主干版本', { v0: count });
}

/**
 * 领先数的可访问名称：带单位，超过 100 时写「超过 100 个」。
 *
 * @param count - 领先的版本数
 * @returns 已翻译的说法
 */
export function aheadLabel(count: number): string {
  return count > cap ? tx('领先超过 100 个版本') : tx('领先 {v0} 个版本', { v0: count });
}

/** 细条占满半边时的版本数：再多也一样长（有上限）。 */
const barCap = 20;

/** 有版本数时细条最短的占比（百分比）：一两个版本也要一眼看得见。 */
const barFloor = 15;

/**
 * 落后与领先细条的长度（GitHub 分支页的双向细条）：占半边的百分比，随版本数成比例增长，到 20 个版本占满；没有版本时没有细条，有
 * 版本时至少占 15%。
 *
 * @param count - 落后的主干版本数或领先的版本数
 * @returns 0 到 100 的百分比（整数）
 */
export function divergenceWidth(count: number): number {
  if (count <= 0) return 0;
  return Math.max(barFloor, Math.round((Math.min(count, barCap) / barCap) * 100));
}
