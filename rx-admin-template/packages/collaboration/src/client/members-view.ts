/**
 * 「成员与权限」页（侧栏「设置」组，`/members`，只有成员管理者可见，ADMIN-US-241）：成员表每人一行，一个角色下拉
 * （五个角色各带一句说明）加「自定义…」里的六项权限；改角色与移除成员之前先确认，确认框写明后果。
 *
 * @remarks
 * 做不了的操作保留入口并写明原因（超出自己权限的角色、权限比自己多的成员、最后一名六项俱全的管理员、离线）：用 `aria-disabled`
 * 保留焦点，`aria-describedby` 指向原因，点击与改值都不起作用。判断用 `roles.ts` 的同一组纯函数，与服务端对每条 `member` 命令的
 * 校验一致，界面只是提前停用，不是安全边界。行内的选择只改本行草稿，点「保存」才发命令；草稿跟着控制器存放，挂载方整块重绘之后还在，
 * 另一名管理员先改了同一成员（`stale`）时不覆盖，重读成员表、保留草稿并提示。
 */
import {
  CollaborationError,
  demand,
  permissions,
  type Member,
  type Permission,
  type WorkspaceSummary
} from '../model.js';
import type { OwnedWork } from '../reader.js';
import {
  canAdjustMember,
  canGrant,
  dropsLastFullMember,
  roleDescription,
  roleIds,
  roleLabel,
  roleOf,
  rolePresets,
  type Role,
  type RoleId
} from '../roles.js';
import type { CollaborationController } from './controller.js';
import {
  alert,
  avatar,
  badge,
  button,
  checkControl,
  element,
  modal,
  modalActions,
  section,
  select,
  selectFocusKey,
  userElement,
  withUserContent,
  type ModalDialog,
  type Perform
} from './elements.js';
import { memberEffects, type MemberOutcome, type StageEffect } from './member-effects.js';
import { workbenchPath } from './space-directory.js';
import { tx } from './translate.js';

/** 六项权限的显示名（中文原文，经协作词条目录翻译）：成员页的自定义折叠区与邀请页、邀请记录共用。 */
export const permissionLabels: Record<Permission, string> = {
  read: '查看',
  edit: '编辑',
  comment: '评论',
  review: '审核',
  merge: '合并权',
  manage: '成员管理'
};

/** 「成员与权限」页的可选项。 */
export interface MembersViewOptions {
  /** 应用内跳转：确认框里「去调整审批阶段」去主干保护页；不给时没有这个入口。 */
  readonly navigate?: (path: string) => void;
}

/** 离线时整页停用的原因。 */
const offlineReason = '离线时不能修改成员与权限，联网后可用';
/** 成员的权限比操作者多：不能调整，也不能移除（契约 C08）。 */
const morePowerReason = '不能调整权限比自己多的成员';
/** 要授予的权限超出操作者自己的。 */
const grantReason = '不能授予自己没有的权限';
/** 这个选择会让工作台失去最后一名六项俱全的有效成员，界面上给出出路。 */
const lastAdminAdvice = '工作台里至少要保留一名管理员（六项权限俱全），要先把另一名成员设为管理员';
/** 与服务端同一句：选项文字里带的原因。 */
const lastAdminReason = '工作台里至少要保留一名管理员（六项权限俱全）';

/** 一行里还没保存的选择：角色（含自定义）与对应的权限集合。 */
interface Draft {
  role: Role;
  permissions: Permission[];
}
/** 一行的界面状态：草稿、自定义折叠区是否展开、保存时是否遇到了并发。 */
interface RowState {
  draft: Draft | null;
  open: boolean;
  conflict: boolean;
}
const stores = new WeakMap<CollaborationController, { scope: string; rows: Map<string, RowState> }>();

/**
 * 取各行的界面状态。换账号或工作台时重建；不在成员名单里的成员（已被移出）不留草稿。
 * 状态跟着控制器存放：挂载方在控制器变化后整块重绘，没保存的选择因此还在。
 */
function rowStates(controller: CollaborationController, data: WorkspaceSummary): Map<string, RowState> {
  const scope = JSON.stringify([controller.user?.id, controller.workspace?.teamId, controller.workspace?.appId]);
  const kept = stores.get(controller);
  const store = kept?.scope === scope ? kept : { scope, rows: new Map<string, RowState>() };
  stores.set(controller, store);
  const present = new Set(data.members.map(member => member.id));
  for (const id of [...store.rows.keys()]) if (!present.has(id)) store.rows.delete(id);
  return store.rows;
}

/** 本页一次渲染用到的上下文。 */
interface Context {
  readonly controller: CollaborationController;
  readonly perform: Perform;
  readonly options: MembersViewOptions;
  readonly data: WorkspaceSummary;
  /** 操作者持有的权限（成员名单里没有他时什么都不持有） */
  readonly actor: readonly Permission[];
  readonly states: Map<string, RowState>;
}

/** 一行此刻的事实：显示的角色、草稿、各控件停用的原因。 */
interface Facts {
  readonly self: boolean;
  /** 服务端记着的角色 */
  readonly saved: Role;
  /** 下拉里显示的角色（草稿优先） */
  readonly shown: Role;
  /** 显示的权限集合（草稿优先） */
  readonly held: readonly Permission[];
  /** 草稿与服务端的权限不同：可以保存 */
  readonly dirty: boolean;
  /** 整行（下拉、自定义勾选、保存与移除）停用的原因 */
  readonly lock: string | null;
  /** 移除停用的原因（自己那行没有移除） */
  readonly removal: string | null;
  /** 保存停用的原因（只在有改动时看） */
  readonly saving: string | null;
}

const sameSet = (a: readonly Permission[], b: readonly Permission[]) =>
  a.length === b.length && a.every(permission => b.includes(permission));
/** 按六项权限的顺序排列，并保证带查看权（有效成员必须有）。 */
const ordered = (held: readonly Permission[]): Permission[] =>
  permissions.filter(permission => permission === 'read' || held.includes(permission));
const roleName = (role: Role) => tx(roleLabel(role));

/** 成员此刻的界面状态；草稿与服务端完全一致时作废。 */
function stateOf(ctx: Context, member: Member): RowState {
  const state = ctx.states.get(member.id) ?? { draft: null, open: false, conflict: false };
  ctx.states.set(member.id, state);
  const draft = state.draft;
  if (draft && draft.role === roleOf(member.permissions) && sameSet(draft.permissions, member.permissions))
    state.draft = null;
  return state;
}

/** 整行停用的原因，按「离线 → 权限比自己多 → 最后一名管理员」的顺序，只取第一个；没有则为空。 */
function lockReason(ctx: Context, member: Member, self: boolean): string | null {
  if (!ctx.controller.online) return offlineReason;
  if (!canAdjustMember(ctx.actor, member.active ? member.permissions : [])) return morePowerReason;
  // 自己是唯一六项俱全的成员时，降为任何不俱全的角色（只读成员最少）都会让工作台失去他
  const leaving = { userId: member.id, active: true, permissions: rolePresets.viewer };
  return self && dropsLastFullMember(ctx.data.members, leaving) ? lastAdminAdvice : null;
}

/** 移除停用的原因：整行停用，或者移除他会让工作台失去最后一名六项俱全的成员；自己那行没有移除。 */
function removalReason(ctx: Context, member: Member, self: boolean, lock: string | null): string | null {
  if (self) return null;
  if (lock) return lock;
  const removed = { userId: member.id, active: false, permissions: [] };
  return dropsLastFullMember(ctx.data.members, removed) ? lastAdminAdvice : null;
}

/** 保存停用的原因：整行停用，或者草稿里的权限授予不了、会让工作台失去最后一名六项俱全的成员；没有改动时不看。 */
function savingReason(
  ctx: Context,
  member: Member,
  lock: string | null,
  held: readonly Permission[],
  dirty: boolean
): string | null {
  if (lock || !dirty) return lock;
  if (!canGrant(ctx.actor, held)) return grantReason;
  const saved = { userId: member.id, active: true, permissions: held };
  return dropsLastFullMember(ctx.data.members, saved) ? lastAdminAdvice : null;
}

/** 算一行的事实：显示的角色与权限（草稿优先）、有没有改动，以及各控件停用的原因。 */
function factsOf(ctx: Context, member: Member, state: RowState): Facts {
  const self = member.id === ctx.controller.user?.id;
  const draft = state.draft;
  const held = draft ? draft.permissions : member.permissions;
  const dirty = !!draft && !sameSet(draft.permissions, member.permissions);
  const lock = lockReason(ctx, member, self);
  return {
    self,
    saved: roleOf(member.permissions),
    shown: draft ? draft.role : roleOf(member.permissions),
    held,
    dirty,
    lock,
    removal: removalReason(ctx, member, self, lock),
    saving: savingReason(ctx, member, lock, held, dirty)
  };
}

/** 一行里停用的控件指向的原因文字：同一句只写一次，控件的 `aria-describedby` 指向它。 */
class Reasons {
  readonly #texts: string[] = [];
  constructor(private readonly owner: string) {}

  /** 登记一条原因，返回原因节点的标识。 */
  id(reason: string): string {
    if (!this.#texts.includes(reason)) this.#texts.push(reason);
    return `member-reason-${this.owner}-${this.#texts.indexOf(reason)}`;
  }

  /** 全部原因的节点。 */
  notes(): HTMLElement[] {
    return this.#texts.map((reason, index) => {
      const note = element('p', reason, 'text-xs text-base-content/70');
      note.id = `member-reason-${this.owner}-${index}`;
      note.dataset['testid'] = 'member-reason';
      return note;
    });
  }
}

/** 停用但保留焦点：读屏经 `aria-describedby` 读出原因，悬停显示原因；点击与改值由调用方拦下。 */
function markInert(node: HTMLElement, reason: string, reasons: Reasons): void {
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reasons.id(reason));
  node.title = tx(reason);
  node.classList.add('opacity-60', 'cursor-not-allowed');
}

/**
 * 「成员与权限」页的内容。
 *
 * @param controller - 协作控制器（成员列表取自它的快照；没有快照即离线冷启动，页面写明需要联网）
 * @param perform - 执行命令并处理失败
 * @param options - 可选项
 * @returns 页面内容
 */
export function membersView(
  controller: CollaborationController,
  perform: Perform,
  options: MembersViewOptions = {}
): HTMLElement {
  const view = section('成员与权限', {
    icon: 'users',
    description: '给每名成员选一个角色，保存前会写明这次改动的后果；移除成员会立即撤销他在工作台的全部权限'
  });
  const data = controller.snapshot;
  if (!data) {
    const note = alert('成员与权限需要联网，联网后自动载入名单', 'info');
    note.dataset['testid'] = 'members-offline';
    view.append(note);
    return view;
  }
  const ctx: Context = {
    controller,
    perform,
    options,
    data,
    actor: data.members.find(member => member.id === controller.user?.id)?.permissions ?? [],
    states: rowStates(controller, data)
  };
  const frame = element('div', '', 'overflow-x-auto rounded-box border border-base-300');
  const table = element('table', '', 'table table-sm');
  const head = element('thead');
  const header = element('tr');
  header.append(element('th', '成员'), element('th', '角色'), element('th', '操作', 'text-end'));
  head.append(header);
  const body = element('tbody');
  for (const member of data.members) body.append(memberRow(ctx, member));
  table.append(head, body);
  frame.append(table);
  view.append(frame);
  return view;
}

/** 一行：成员、角色（下拉与自定义折叠区）与操作。行内的选择只改本行草稿，只重绘这一行。 */
function memberRow(ctx: Context, member: Member): HTMLTableRowElement {
  const row = element('tr');
  row.dataset['testid'] = 'member-row';
  row.dataset['memberId'] = member.id;
  row.dataset['role'] = roleOf(member.permissions);
  const draw = (): void => {
    const state = stateOf(ctx, member);
    const facts = factsOf(ctx, member, state);
    const reasons = new Reasons(member.id);
    const role = roleCell(ctx, member, state, facts, reasons, redraw);
    const actions = actionCell(ctx, member, facts, reasons);
    role.firstElementChild?.append(...reasons.notes());
    row.replaceChildren(identityCell(ctx, member), role, actions);
  };
  /** 重绘这一行，焦点原来在行内的控件上时还给同一个控件。 */
  const redraw = (): void => {
    const active = document.activeElement;
    const selector = active && row.contains(active) ? keptSelector(active) : null;
    draw();
    if (selector) row.querySelector<HTMLElement>(selector)?.focus();
  };
  draw();
  return row;
}

/**
 * 重绘一行之后找回焦点控件的选择器。角色下拉按触发按钮上的焦点键找（{@link selectFocusKey}）：键盘选定的那一刻焦点在触发按钮或展开的
 * 列表里的一项上，两者都没有 `data-testid`（它在下拉根元素上），ui-sdk 的 id 每次新建都换。其余控件按 `data-testid`，权限复选框再加权限。
 */
function keptSelector(active: Element): string | null {
  const key = selectFocusKey(active);
  if (key) return `[data-focus-key="${CSS.escape(key)}"]`;
  const testid = active.getAttribute('data-testid');
  if (!testid) return null;
  const permission = active.getAttribute('data-permission');
  return `[data-testid="${testid}"]${permission ? `[data-permission="${permission}"]` : ''}`;
}

function identityCell(ctx: Context, member: Member): HTMLTableCellElement {
  const cell = element('td');
  const name = element('div', '', 'flex items-center gap-2');
  name.append(avatar(member.email, 'sm'), userElement('span', member.email, 'break-all font-medium'));
  if (member.id === ctx.controller.user?.id) name.append(badge('你', 'ghost'));
  cell.append(name);
  return cell;
}

/** 选项文字：角色名加一句说明；不可选时再带原因（停用的选项仍列在下拉里）。 */
function optionLabel(role: RoleId, reason: string | null): string {
  const text = tx('{v0}：{v1}', { v0: roleName(role), v1: tx(roleDescription(role)) });
  return reason ? tx('{v0}（{v1}）', { v0: text, v1: tx(reason) }) : text;
}

/** 某个角色对这名成员是否可选：授予不了，或者会让工作台失去最后一名六项俱全的成员。 */
function roleReason(ctx: Context, member: Member, role: RoleId): string | null {
  if (!canGrant(ctx.actor, rolePresets[role])) return grantReason;
  const drops = dropsLastFullMember(ctx.data.members, {
    userId: member.id,
    active: true,
    permissions: rolePresets[role]
  });
  return drops ? lastAdminReason : null;
}

function roleCell(
  ctx: Context,
  member: Member,
  state: RowState,
  facts: Facts,
  reasons: Reasons,
  redraw: () => void
): HTMLTableCellElement {
  const cell = element('td');
  const stack = element('div', '', 'flex min-w-56 flex-col gap-2');
  const choices = [
    ...roleIds.map(role => {
      const reason = role === facts.saved ? null : roleReason(ctx, member, role);
      return { value: role, label: optionLabel(role, reason), disabled: reason !== null };
    }),
    { value: 'custom', label: tx(facts.saved === 'custom' ? '自定义' : '自定义…') }
  ];
  const { control, trigger, caption } = select(tx('{v0} 的角色', { v0: member.email }), choices, facts.shown, {
    locked: facts.lock !== null
  });
  // 这一行的草稿由本页自己保存：不交给表单草稿（它按控件位置记值，重绘后会把别人改过的角色盖回去）
  delete control.dataset['formKey'];
  control.dataset['testid'] = 'member-role';
  // 重绘（本行或整页）之后据它把焦点交给新下拉的触发按钮：ui-sdk 每次新建都换 id，标签随语言变，只认成员标识
  trigger.dataset['focusKey'] = `member-role:${member.id}`;
  // 标签只作可访问名称（表格列头已说明这一列）
  caption.className = 'sr-only';
  // 锁定的下拉保留焦点、弹层打不开、取值改不了；原因经 aria-describedby 与悬停提示给出
  if (facts.lock) markInert(trigger, facts.lock, reasons);
  control.addEventListener('change', () => {
    chooseRole(member, state, control.value as Role);
    redraw();
  });
  stack.append(control);
  if (facts.shown === 'custom') stack.append(customArea(ctx, member, state, facts, redraw));
  if (state.conflict) stack.append(conflictNote(state));
  cell.append(stack);
  return cell;
}

/** 下拉里选了一个角色：预设角色的权限取自角色常量；「自定义…」从上一份自定义的选择（没有则成员当前的权限）起步并展开折叠区。 */
function chooseRole(member: Member, state: RowState, role: Role): void {
  state.conflict = false;
  if (role !== 'custom') {
    state.draft = { role, permissions: [...rolePresets[role]] };
    return;
  }
  const kept = state.draft?.role === 'custom' ? state.draft.permissions : member.permissions;
  state.draft = { role: 'custom', permissions: ordered(kept) };
  state.open = true;
}

/** 「自定义…」的折叠区：六项权限的勾选，查看恒为勾选且不能取消；自己没有的权限不能勾选。 */
function customArea(
  ctx: Context,
  member: Member,
  state: RowState,
  facts: Facts,
  redraw: () => void
): HTMLDetailsElement {
  const details = element('details', '', 'rounded-box border border-base-300 bg-base-200/40 px-3 py-2');
  details.dataset['testid'] = 'member-custom';
  details.open = state.open;
  details.addEventListener('toggle', () => {
    state.open = details.open;
  });
  const list = element('div', '', 'mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3');
  for (const permission of permissions) {
    const wrapper = element('label', '', 'inline-flex cursor-pointer items-center gap-2 text-sm');
    const check = checkControl(facts.held.includes(permission));
    check.dataset['testid'] = 'member-permission';
    check.dataset['permission'] = permission;
    check.setAttribute(
      'aria-label',
      tx('{v0} 的权限：{v1}', { v0: member.email, v1: tx(permissionLabels[permission]) })
    );
    const blocked =
      permission === 'read' ? '查看权限必须保留'
      : canGrant(ctx.actor, [permission]) ? null
      : grantReason;
    check.disabled = facts.lock !== null || blocked !== null;
    if (blocked) check.title = tx(blocked);
    check.addEventListener('change', () => {
      const next = check.checked ? [...facts.held, permission] : facts.held.filter(item => item !== permission);
      state.draft = { role: 'custom', permissions: ordered(next) };
      state.conflict = false;
      redraw();
    });
    wrapper.append(check, element('span', permissionLabels[permission]));
    list.append(wrapper);
  }
  const summary = element('summary', '自定义权限', 'cursor-pointer text-sm font-medium');
  // 浏览器把 toggle 排成异步任务：点开之后、toggle 到达之前若有一次重绘，重绘会按旧状态把折叠区收起。
  // 摘要的点击（鼠标与键盘激活都经过它）在默认动作切换之前同步记下切换后的状态；toggle 照旧同步程序化的开合
  summary.addEventListener('click', () => {
    state.open = !details.open;
  });
  details.append(summary, list);
  return details;
}

/** 另一名管理员先改了这名成员：说明这一行显示的是最新角色，操作没有生效。 */
function conflictNote(state: RowState): HTMLElement {
  const note = element(
    'p',
    state.draft ?
      '已被其他管理员修改，显示的是最新角色，你的操作没有生效；你的选择还在，核对后可以重新保存'
    : '已被其他管理员修改，显示的是最新角色，你的操作没有生效',
    'text-xs text-warning-content bg-warning/20 rounded-field px-2 py-1'
  );
  note.setAttribute('role', 'status');
  note.dataset['testid'] = 'member-stale';
  return note;
}

function actionCell(ctx: Context, member: Member, facts: Facts, reasons: Reasons): HTMLTableCellElement {
  const cell = element('td');
  const bar = element('div', '', 'flex justify-end gap-1');
  const submit = button('保存', () => (facts.saving ? undefined : confirmChange(ctx, member, facts)), !facts.dirty, {
    tone: 'primary',
    size: 'xs'
  });
  submit.dataset['testid'] = 'member-save';
  if (facts.dirty && facts.saving) {
    markInert(submit, facts.saving, reasons);
    submit.classList.add('btn-disabled', 'pointer-events-auto');
  }
  bar.append(submit);
  if (!facts.self) {
    const remove = button(
      '移除成员',
      () => (facts.removal ? undefined : ctx.perform(() => startRemoval(ctx, member))),
      false,
      { tone: 'ghost', size: 'xs', icon: 'trash-2' }
    );
    remove.dataset['testid'] = 'member-remove';
    if (facts.removal) {
      markInert(remove, facts.removal, reasons);
      remove.classList.add('btn-disabled', 'pointer-events-auto');
    }
    bar.append(remove);
  }
  cell.append(bar);
  return cell;
}

/** 一条后果：确认框里的一行，`data-effect` 标明哪一类。 */
function effectLine(kind: string, content: HTMLElement): HTMLLIElement {
  const item = element('li');
  item.dataset['testid'] = 'member-confirm-effect';
  item.dataset['effect'] = kind;
  item.append(content);
  return item;
}

/** 他今天计入合格审核者的阶段：写明阶段名、他是不是指定审核人与改后的人数；人数不足时另写并给出调整入口。 */
function stageLine(member: Member, stage: StageEffect, removal: boolean, adjust: (() => void) | null): HTMLLIElement {
  const line =
    stage.designated ?
      withUserContent(
        removal ?
          '{v0} 是阶段「{v1}」的指定审核人，移除后该阶段还剩 {v2} 名合格审核者'
        : '{v0} 是阶段「{v1}」的指定审核人，改后该阶段还剩 {v2} 名合格审核者',
        { v0: member.email, v1: stage.stageName, v2: stage.remaining },
        ['v0', 'v1']
      )
    : withUserContent(
        removal ?
          '阶段「{v0}」不限审核人，移除后该阶段还剩 {v1} 名合格审核者'
        : '阶段「{v0}」不限审核人，改后该阶段还剩 {v1} 名合格审核者',
        { v0: stage.stageName, v1: stage.remaining },
        ['v0']
      );
  const item = effectLine('stage', line);
  if (!stage.short) return item;
  item.append(
    document.createTextNode(' '),
    element('span', tx('该阶段需要 {v0} 人批准，将没有足够的人能批准', { v0: stage.minimum }), '', true)
  );
  if (adjust) {
    const link = button('去调整审批阶段', adjust, false, { tone: 'ghost', size: 'xs' });
    link.dataset['testid'] = 'member-confirm-protection';
    item.append(document.createTextNode(' '), link);
  }
  return item;
}

/** 移除时的最后一行：名下进行中的分支与变更请求不会自动处置。 */
function ownedLine(work: OwnedWork): HTMLLIElement {
  const text =
    work.branches + work.requests === 0 ?
      tx('名下没有进行中的分支与变更请求')
    : tx(
        '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: work.branches, v1: work.requests }
      );
  return effectLine('owned', element('span', text, '', true));
}

/** 确认框里的后果：改角色与移除共用，各行的条件见 {@link memberEffects}。 */
function effectLines(
  ctx: Context,
  member: Member,
  next: MemberOutcome,
  work: OwnedWork | null,
  close: () => void
): HTMLLIElement[] {
  const removal = !next.active;
  const found = memberEffects(ctx.data, ctx.controller.user?.id, member, next);
  const lines: HTMLLIElement[] = [];
  const who = { v0: member.email };
  if (found.noEdit)
    lines.push(
      effectLine(
        'no-edit',
        withUserContent(
          removal ?
            '{v0} 设备上未推送的修改不会上传，锁定保留在那台设备上'
          : '{v0} 将不能编辑与推送；对方设备上未推送的修改会保留',
          who,
          ['v0']
        )
      )
    );
  if (found.approvals)
    lines.push(
      effectLine(
        'approvals',
        withUserContent(
          removal ? '{v0} 已有的批准会失效' : '{v0} 已有的批准会失效；之后改回原角色，原来的批准也不会恢复',
          who,
          ['v0']
        )
      )
    );
  const navigate = ctx.options.navigate;
  const adjust =
    navigate ?
      () => {
        close();
        navigate(workbenchPath('protection'));
      }
    : null;
  for (const stage of found.stages) lines.push(stageLine(member, stage, removal, adjust));
  if (found.selfManage) lines.push(effectLine('self-manage', element('span', '保存后你将不能再管理成员与主干保护')));
  if (work) lines.push(ownedLine(work));
  return lines;
}

/** 确认框：写明这次改动（改角色或移除）与它的后果；确认才发命令。 */
function openConfirmation(ctx: Context, member: Member, next: MemberOutcome, work: OwnedWork | null): void {
  const removal = !next.active;
  // 同一时刻只留一个确认框：连点保存不叠出第二个
  for (const stale of document.querySelectorAll<ModalDialog>('ui-dialog[data-testid="member-confirm"]')) stale.close();
  const { dialog, box, close } = modal(removal ? '移除成员' : '修改角色', { icon: removal ? 'trash-2' : 'users' });
  dialog.dataset['testid'] = 'member-confirm';
  const summary = element('p', '', 'text-sm');
  summary.append(
    removal ?
      withUserContent('{v0} 将失去工作台的全部权限，账号仍可登录', { v0: member.email }, ['v0'])
    : withUserContent(
        '{v0} 的角色将从「{v1}」改为「{v2}」',
        { v0: member.email, v1: roleName(roleOf(member.permissions)), v2: roleName(roleOf(next.permissions)) },
        ['v0']
      )
  );
  box.append(summary);
  if (!removal && roleOf(next.permissions) === 'custom')
    box.append(
      element(
        'p',
        tx('新的权限：{v0}', { v0: next.permissions.map(item => tx(permissionLabels[item])).join(tx('、')) }),
        'text-sm text-base-content/70',
        true
      )
    );
  const lines = effectLines(ctx, member, next, work, close);
  if (lines.length) {
    const list = element('ul', '', 'list-disc space-y-2 ps-5 text-sm');
    list.append(...lines);
    box.append(list);
  }
  const cancel = button('取消', close, false, { tone: 'ghost' });
  cancel.dataset['testid'] = 'member-confirm-cancel';
  const confirm = button(
    removal ? '确认移除' : '确认修改',
    () => {
      close();
      return ctx.perform(() => saveMember(ctx, member, next));
    },
    false,
    removal ? { tone: 'danger', icon: 'trash-2' } : { tone: 'primary' }
  );
  confirm.dataset['testid'] = 'member-confirm-submit';
  box.append(modalActions(cancel, confirm));
  dialog.showModal();
}

/** 点「保存」：按当前的草稿打开改角色的确认框。 */
function confirmChange(ctx: Context, member: Member, facts: Facts): void {
  openConfirmation(ctx, member, { active: true, permissions: ordered(facts.held) }, null);
}

/** 点「移除成员」：先现读他名下进行中的分支与变更请求数（窗口外的会漏，不用团队页里的列表），再打开确认框。 */
async function startRemoval(ctx: Context, member: Member): Promise<void> {
  const workspace = ctx.controller.workspace;
  demand(workspace, 'locked', '先进入工作台');
  const work = await ctx.controller.reader.ownedWork(workspace, member.id);
  openConfirmation(ctx, member, { active: false, permissions: [] }, work);
}

/**
 * 发 `member` 命令。成功后草稿作废；另一名管理员先改了同一成员（`stale`）时不覆盖：重读成员表，保留用户刚才的选择作为草稿，
 * 这一行显示最新角色并提示。其余失败原样抛出，交给执行入口提示。
 */
async function saveMember(ctx: Context, member: Member, next: MemberOutcome): Promise<void> {
  const state = ctx.states.get(member.id);
  try {
    await ctx.controller.run({
      type: 'member',
      userId: member.id,
      permissions: [...next.permissions],
      active: next.active,
      expectedGeneration: member.generation
    });
  } catch (error) {
    if (!(error instanceof CollaborationError) || error.code !== 'stale') throw error;
    if (state) state.conflict = true;
    else ctx.states.set(member.id, { draft: null, open: false, conflict: true });
    await ctx.controller.refresh(true);
    return;
  }
  ctx.states.delete(member.id);
}
