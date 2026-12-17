/**
 * 邀请的落地卡片与粘贴框（ADMIN-US-245）：受邀人打开邀请链接，在「还不是成员」页（已是成员时在落地页面的内容区上方）上看到
 * 是哪个工作台、谁邀请的、会得到什么角色、有效期，再点「加入」或「拒绝」。
 *
 * @remarks
 * 卡片的状态判定只信预览函数的返回，裁决只信命令：卡片据预览显示可加入、已是成员、已过期、已拒绝、已失效、无效或不属于当前邮箱，
 * 只有可加入与已是成员两种显示工作台名；点加入或拒绝后命令被拒，卡片重读一次预览换成对应呈现，不按错误消息拼文案。
 * 明文令牌只在地址片段、本模块的内存与加入或拒绝命令的请求体里，不写任何本机存储：结果不确定时（回执丢了）按成员投影或预览
 * 核对，核对不出时写明结果未确认并给出「重试」，重试用内存里的原幂等键与令牌，服务端按幂等返回原结果。
 * 卡片是协作包的一份原生 DOM，三端同一份；各状态的 `data-state` 与按钮的 `data-testid` 是三端对称的契约。
 */
import { CollaborationError, type InvitationPreview } from '../model.js';
import { button, element, iconTile, userElement, withUserContent } from './elements.js';
import { dateTime } from './format.js';
import type { IconName } from './icons.js';
import {
  carriesInvitation,
  invitationFragment,
  parseInvitationLink,
  type InvitationTicket
} from './invitation-link.js';
import { invitationRole } from './invitation-role.js';
import { tx } from './translate.js';

/** 卡片的状态：读取中，预览给出的呈现（可加入、已是成员、已过期、已拒绝、已失效、无效或不属于当前邮箱），以及离线与结果未确认。 */
export type InvitationCardState =
  'loading' | 'joinable' | 'member' | 'expired' | 'declined' | 'voided' | 'invalid' | 'offline' | 'uncertain';

/** 卡片要用到的动作，由挂载方提供；每个动作都不写本机存储。 */
export interface InvitationCardActions {
  /** 读邀请预览（令牌摘要由挂载方求，明文令牌不进请求地址）；身份不满足时为 null。 */
  readonly preview: (ticket: InvitationTicket) => Promise<InvitationPreview | null>;
  /** 用邀请加入工作台：成功即已进入工作台；`operationId` 是这一次尝试的幂等键，重试时沿用。 */
  readonly join: (ticket: InvitationTicket, operationId: string) => Promise<void>;
  /** 拒绝邀请；幂等键同上。 */
  readonly decline: (ticket: InvitationTicket, operationId: string) => Promise<void>;
  /** 重读成员投影核对加入是否已生效（结果不确定时）：已是有效成员即进入工作台并返回 true。 */
  readonly joined: (ticket: InvitationTicket) => Promise<boolean>;
  /** 进入工作台（已是成员时，只导航、不发加入命令）。 */
  readonly enter: () => void;
  /** 换用其他账号：退出当前账号，回到带着邀请片段的登录页。 */
  readonly switchAccount: () => Promise<void>;
  /** 离开卡片（加入、拒绝或关闭之后）：去掉地址里的邀请片段。 */
  readonly leave: () => void;
  /** 当前是否联网。 */
  readonly online: () => boolean;
  /** `online` / `offline` 事件的来源，默认 `window`；联网后离线的卡片不用刷新即读到内容。 */
  readonly events?: EventTarget;
  /** 卡片的内容变了（状态、按钮），挂载方据此重排页面。 */
  readonly changed?: () => void;
}

/** 一张落地卡片。 */
export interface InvitationCard {
  /** 卡片元素：没有邀请时隐藏，始终是同一个元素，挂载方只管放进页面。 */
  readonly node: HTMLElement;
  /** 打开一个邀请链接（页面地址带着邀请，或粘贴框解析成功）；格式不对的链接显示为无效。 */
  readonly open: (link: string) => void;
  /** 卡片此刻有没有邀请要显示。 */
  readonly visible: () => boolean;
  /** 当前的状态；没有邀请时为 null。 */
  readonly state: () => InvitationCardState | null;
  /** 去掉监听。 */
  readonly dispose: () => void;
}

/** 结果不确定的错误码：回执可能丢了，命令可能已经生效。 */
const uncertainCodes = ['uncertain', 'unavailable', 'internal', 'network'];
const isUncertain = (error: unknown): boolean =>
  error instanceof CollaborationError ? uncertainCodes.includes(error.code) : true;

/** 一次还没有定论的尝试：哪条命令（或预览读取）与它的幂等键。 */
interface Attempt {
  readonly kind: 'join' | 'decline' | 'preview';
  readonly operationId: string;
}
type Presentable = Extract<InvitationPreview, { status: 'joinable' | 'member' }>;

/**
 * 挂载落地卡片：没有邀请时隐藏，等页面地址带着邀请（挂载方在登录之后调 {@link InvitationCard.open}）或粘贴框打开。
 *
 * @param actions - 预览、加入、拒绝与离开卡片的动作
 * @returns 卡片
 */
export function mountInvitationCard(actions: InvitationCardActions): InvitationCard {
  const node = element('section', '', 'rounded-box border border-base-300 bg-base-100 p-4 text-start sm:p-5');
  node.dataset['testid'] = 'invite-card';
  node.hidden = true;
  node.setAttribute('aria-live', 'polite');
  node.setAttribute('aria-labelledby', 'invite-card-title');
  const events = actions.events ?? window;
  let ticket: InvitationTicket | null = null;
  let current: InvitationCardState | null = null;
  let preview: InvitationPreview | null = null;
  let attempt: Attempt | undefined;
  let confirming = false;
  /** 每次读取与命令递增：晚到的旧结果（换了链接、重试过）不改卡片。 */
  let sequence = 0;
  let disposed = false;

  const show = (state: InvitationCardState | null) => {
    current = state;
    node.hidden = state === null;
    node.dataset['state'] = state ?? '';
    node.setAttribute('aria-busy', String(state === 'loading'));
    node.replaceChildren(...(state ? content(state) : []));
    actions.changed?.();
  };
  /** 收起卡片并忘掉这份邀请（令牌随之离开内存）。 */
  const dismiss = () => {
    sequence++;
    ticket = null;
    preview = null;
    attempt = undefined;
    confirming = false;
    show(null);
  };
  /** 读预览并按它的状态呈现；失败时离线显示「需要联网」，在线显示结果未确认（可重试）。 */
  async function load(): Promise<void> {
    if (!ticket) return;
    const mine = ++sequence;
    if (!actions.online()) {
      show('offline');
      return;
    }
    show('loading');
    try {
      const result = await actions.preview(ticket);
      if (mine !== sequence || disposed) return;
      preview = result;
      show(result ? result.status : 'invalid');
    } catch {
      if (mine !== sequence || disposed) return;
      attempt = { kind: 'preview', operationId: '' };
      show(actions.online() ? 'uncertain' : 'offline');
    }
  }
  /** 重读预览并按它换呈现（命令被拒之后，不按错误消息拼文案）。 */
  const refresh = async () => {
    attempt = undefined;
    await load();
  };
  async function run(kind: 'join' | 'decline'): Promise<void> {
    if (!ticket) return;
    const mine = ++sequence;
    // 重试沿用上一次的幂等键：服务端按它返回原结果，成员关系至多一条、拒绝只生效一次
    const operationId = attempt?.kind === kind ? attempt.operationId : crypto.randomUUID();
    attempt = { kind, operationId };
    confirming = false;
    try {
      await (kind === 'join' ? actions.join(ticket, operationId) : actions.decline(ticket, operationId));
    } catch (error) {
      if (mine !== sequence || disposed) return;
      if (isUncertain(error)) await reconcile(kind);
      else await refresh();
      return;
    }
    if (mine !== sequence || disposed) return;
    if (kind === 'join') dismiss();
    else declined();
  }
  /** 拒绝已生效：卡片换成已拒绝，地址里的邀请片段去掉，仍停在「还不是成员」页。 */
  function declined(): void {
    attempt = undefined;
    preview = { status: 'declined' };
    actions.leave();
    show('declined');
  }
  /**
   * 结果不确定时的核对，不预读回执（加入与拒绝的调用者还不是成员，读不到回执）：加入重读成员投影，自己已是有效成员即已加入；
   * 拒绝重读预览，状态为已拒绝即已生效。核对不出时写明结果未确认并给出「重试」。
   */
  async function reconcile(kind: 'join' | 'decline'): Promise<void> {
    if (!ticket) return;
    const mine = ++sequence;
    try {
      if (kind === 'join' && (await actions.joined(ticket))) {
        if (mine === sequence && !disposed) dismiss();
        return;
      }
      if (kind === 'decline' && (await actions.preview(ticket))?.status === 'declined') {
        if (mine === sequence && !disposed) declined();
        return;
      }
    } catch {
      // 核对本身失败：与核对不出同样处理
    }
    if (mine === sequence && !disposed) show('uncertain');
  }
  const retry = () => (attempt && attempt.kind !== 'preview' ? run(attempt.kind) : refresh());

  const open = (value: string) => {
    sequence++;
    attempt = undefined;
    confirming = false;
    preview = null;
    try {
      ticket = parseInvitationLink(value);
    } catch {
      ticket = null;
      show('invalid');
      return;
    }
    void load();
  };

  /** 标题与说明：每种状态的卡片都有一句标题，说明是它的补充。 */
  function frame(name: IconName, title: HTMLElement | string, text?: string): HTMLElement[] {
    const heading = element('div', '', 'flex items-start gap-3');
    const label = typeof title === 'string' ? element('h2', title, 'text-base font-semibold') : title;
    label.id = 'invite-card-title';
    const body = element('div', '', 'min-w-0 space-y-1');
    body.append(label);
    if (text) body.append(element('p', text, 'text-sm text-base-content/70'));
    heading.append(iconTile(name), body);
    return [heading];
  }
  /** 带用户内容（工作台名）的标题。 */
  function titled(template: string, workbench: string): HTMLElement {
    const heading = element('h2', '', 'text-base font-semibold', true);
    heading.append(withUserContent(template, { v0: workbench }, 'v0'));
    return heading;
  }
  /** 没有加入入口的呈现：一句标题加说明，另有「关闭」。 */
  const settled = (name: IconName, title: string, text: string) => [...frame(name, title, text), ...closer()];
  function content(state: InvitationCardState): HTMLElement[] {
    switch (state) {
      case 'loading':
        return frame('clock', '正在查看邀请…');
      case 'joinable':
        return joinable(preview as Extract<InvitationPreview, { status: 'joinable' }>);
      case 'member':
        return member(preview as Extract<InvitationPreview, { status: 'member' }>);
      case 'expired':
        return settled('clock', '这份邀请已过期，请管理员重发邀请', '过期的邀请不能加入，也不能拒绝。');
      case 'declined':
        return settled('circle-x', '这份邀请已被拒绝，如需加入请管理员重发邀请', '拒绝之后不会成为工作台的成员。');
      case 'voided':
        return settled('circle-x', '这份邀请已失效，请管理员重新邀请', '失效的邀请不能加入，也不能拒绝。');
      case 'invalid':
        return invalid();
      case 'offline':
        return frame('cloud-off', '查看邀请需要联网', '联网后会自动显示这份邀请，不会消耗它。');
      case 'uncertain':
        return uncertain();
    }
  }
  /** 「关闭」：去掉地址里的邀请片段，卡片收起。 */
  function closer(): HTMLElement[] {
    const bar = element('div', '', 'mt-3 flex flex-wrap gap-2');
    const control = button(
      '关闭',
      () => {
        actions.leave();
        dismiss();
      },
      false,
      { tone: 'ghost' }
    );
    control.dataset['testid'] = 'invite-close';
    bar.append(control);
    return [bar];
  }
  /** 邀请的内容：邀请人、角色与它的一句说明、有效期（已是成员时写这份邀请的角色）。 */
  function rows(result: Presentable): HTMLElement {
    const role = invitationRole(result.permissions);
    const list = element('dl', '', 'mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]');
    const add = (name: string, value: HTMLElement) => {
      const detail = element('dd', '', 'min-w-0 break-words');
      detail.append(value);
      list.append(element('dt', name, 'text-base-content/70'), detail);
    };
    if (result.status === 'joinable') add('邀请人', userElement('span', result.inviter));
    const named = element('span', '', '', true);
    named.dataset['testid'] = 'invite-role-name';
    named.append(element('strong', role.label, 'font-medium', true));
    const explanation = role.description ?? role.custom;
    if (explanation) named.append(document.createTextNode(`：${explanation}`));
    add(result.status === 'joinable' ? '角色' : '这份邀请的角色', named);
    if (result.status === 'joinable') add('有效期至', element('span', dateTime(result.expiresAt), '', true));
    return list;
  }
  function joinable(result: Extract<InvitationPreview, { status: 'joinable' }>): HTMLElement[] {
    const bar = element('div', '', 'mt-4 flex flex-wrap items-center gap-2');
    if (confirming) {
      bar.append(element('p', '拒绝后这份邀请作废，需要管理员重发才能再加入。', 'w-full text-sm'));
      const confirm = button('确认拒绝', () => run('decline'), false, { tone: 'danger', icon: 'x' });
      confirm.dataset['testid'] = 'invite-decline-confirm';
      const cancel = button(
        '取消',
        () => {
          confirming = false;
          show('joinable');
        },
        false,
        { tone: 'ghost' }
      );
      bar.append(confirm, cancel);
      queueMicrotask(() => confirm.focus());
    } else {
      const join = button('加入', () => run('join'), false, { tone: 'primary', icon: 'check' });
      join.dataset['testid'] = 'invite-join';
      const decline = button(
        '拒绝',
        () => {
          confirming = true;
          show('joinable');
        },
        false,
        { icon: 'x' }
      );
      decline.dataset['testid'] = 'invite-decline';
      bar.append(join, decline);
    }
    return [...frame('user-plus', titled('邀请你加入工作台「{v0}」', result.workbench)), rows(result), bar];
  }
  function member(result: Extract<InvitationPreview, { status: 'member' }>): HTMLElement[] {
    const held = invitationRole(result.currentPermissions);
    const parts = frame(
      'circle-check',
      titled('你已是工作台「{v0}」的成员', result.workbench),
      tx('当前角色：{v0}。这份邀请不会改变你的角色。', { v0: held.label })
    );
    const bar = element('div', '', 'mt-4 flex flex-wrap gap-2');
    const enter = button(
      '进入工作台',
      () => {
        actions.leave();
        dismiss();
        actions.enter();
      },
      false,
      { tone: 'primary', icon: 'arrow-right' }
    );
    enter.dataset['testid'] = 'invite-enter-workbench';
    bar.append(enter);
    return [...parts, rows(result), bar];
  }
  /** 邀请无效或不属于当前登录的邮箱：不显示任何工作台信息，给两条出路。 */
  function invalid(): HTMLElement[] {
    const parts = frame(
      'circle-x',
      '这份邀请无效，或不属于当前登录的邮箱',
      '可以换用受邀的邮箱登录，或向发来链接的人索取最新的邀请链接。'
    );
    const bar = element('div', '', 'mt-4 flex flex-wrap gap-2');
    const switcher = button('换用其他账号', () => actions.switchAccount(), false, { tone: 'primary', icon: 'log-in' });
    switcher.dataset['testid'] = 'invite-switch-account';
    bar.append(switcher);
    return [...parts, bar, ...closer()];
  }
  function uncertain(): HTMLElement[] {
    const text =
      attempt?.kind === 'join' ? '没能确认是否已加入工作台，请重试；重试不会重复加入。'
      : attempt?.kind === 'decline' ? '没能确认是否已拒绝这份邀请，请重试；重试只会拒绝一次。'
      : '暂时读不到这份邀请，请重试。';
    const parts = frame('triangle-alert', '结果未确认', text);
    const bar = element('div', '', 'mt-4 flex flex-wrap gap-2');
    const again = button('重试', () => retry(), false, { tone: 'primary', icon: 'refresh-cw' });
    again.dataset['testid'] = 'invite-retry';
    bar.append(again);
    return [...parts, bar];
  }

  // 联网后离线的卡片不用刷新即读到内容；离线时正在读取的卡片改成需要联网
  const online = () => {
    if (current === 'offline') void load();
  };
  const offline = () => {
    if (current !== 'loading') return;
    sequence++;
    show('offline');
  };
  events.addEventListener('online', online);
  events.addEventListener('offline', offline);
  return {
    node,
    open,
    visible: () => current !== null,
    state: () => current,
    dispose: () => {
      disposed = true;
      events.removeEventListener('online', online);
      events.removeEventListener('offline', offline);
      node.replaceChildren();
    }
  };
}

/** 粘贴框要用到的动作。 */
export interface InvitationPasteActions {
  /** 解析成功的邀请链接：打开卡片并把地址换成 `/#join=…`。 */
  readonly open: (link: string) => void;
}

/**
 * 「还不是成员」页上的粘贴框（`invite-paste`）：粘贴工作台管理员发来的邀请链接，解析成功就打开同一张落地卡片，
 * 不再另有「接受邀请」按钮——加入与拒绝都在卡片上。链接不进表单草稿与本机存储，打开之后输入框清空。
 *
 * @param actions - 打开卡片的动作
 * @returns 粘贴框
 */
export function invitationPasteBox(actions: InvitationPasteActions): HTMLElement {
  const box = element('div', '', 'space-y-2 text-start');
  const field = element('label', '', 'flex min-w-0 flex-1 flex-col gap-1.5 text-sm');
  field.append(element('span', '邀请链接', 'font-medium'));
  const control = element('input', '', 'input input-sm w-full text-sm');
  control.type = 'text';
  control.autocomplete = 'off';
  control.setAttribute('aria-label', tx('邀请链接'));
  control.placeholder = tx('粘贴工作台管理员发来的邀请链接');
  control.dataset['testid'] = 'invite-paste';
  field.append(control);
  const problem = element('p', '邀请链接格式错误', 'text-sm text-error');
  problem.setAttribute('role', 'alert');
  problem.hidden = true;
  /** 解析成功就打开卡片并清空输入（链接里的令牌不在输入框里久留）；`complain` 为 true 时格式不对给出提示。 */
  const submit = (complain: boolean) => {
    const value = control.value.trim();
    if (!value) return;
    if (!carriesInvitation(value)) {
      problem.hidden = !complain;
      return;
    }
    problem.hidden = true;
    control.value = '';
    actions.open(value);
  };
  control.addEventListener('input', () => submit(false));
  control.addEventListener('change', () => submit(true));
  const open = button('查看邀请', () => submit(true), false, { icon: 'link' });
  open.dataset['testid'] = 'invite-paste-open';
  const row = element('div', '', 'flex flex-col gap-2 sm:flex-row sm:items-end');
  row.append(field, open);
  box.append(row, problem);
  return box;
}

/**
 * 把粘贴框里的链接带到当前地址：只换地址片段，路径与查询不动，也不动路由器的状态（`history.state` 原样保留）。
 * 换账号登录、刷新之后回到的就是同一张卡片。
 *
 * @param link - 邀请链接
 */
export function showInvitationInAddress(link: string): void {
  const fragment = invitationFragment(link);
  if (fragment === null) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}${fragment}`);
}

/** 去掉当前地址里的邀请片段（加入、拒绝或关闭卡片之后）：令牌不再留在地址栏与历史记录里。 */
export function leaveInvitationInAddress(): void {
  if (!carriesInvitation(location.href)) return;
  history.replaceState(history.state, '', `${location.pathname}${location.search}`);
}
