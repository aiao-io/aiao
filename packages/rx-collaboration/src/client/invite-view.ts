/**
 * 「邀请成员」页（侧栏「设置」组，`/invite`，只有成员管理者可见）：为一个邮箱选一个角色，创建一次性邀请链接；创建好之后在结果框里
 * 显示链接，提供「复制链接」与「复制邀请文案」（ADMIN-US-245）。
 *
 * @remarks
 * 邀请只接受五个预设角色，默认角色随主干保护给出（无需审核为合并者，需要审核与多级审批为编辑者，可改）；超出邀请人自己权限的角色
 * 不可选并写明原因，判断用 `roles.ts` 的 {@link canGrant}，与服务端 `invite()` 是同一个函数；默认角色本身授不了时按
 * {@link inviteRoleChoice} 的退选规则预选并写明为什么改选。给已是有效成员的邮箱发邀请在表单内被拦下，指向「成员与权限」里那一行，
 * 不发请求。ADMIN-US-290 阶段 M 起邀请经平台的 `rx_team_invite`：令牌由平台生成，只在这一次的应答里出现，平台只存它的摘要，明文令牌
 * 只出现在发给对方的链接里（地址片段）与这个页面的内存里，不写待确认记录。结果不确定时重读邀请记录核对：版本已前进即已生效，链接拿不回来
 * （令牌没有收到），只能重发；核对不出时给出「重试」，重试带同一个预期版本，上一次其实已生效时平台以版本已变化拒绝，不会多出一份。
 */
import { CollaborationError, type Permission } from '../model.js';
import { protectionOf, type ProtectionLevel } from '../protection.js';
import { canGrant, inviteRoleChoice, roleDescription, roleIds, roleLabel, rolePresets, type RoleId } from '../roles.js';
import { siteHref } from './base-path.js';
import type { CollaborationController } from './controller.js';
import {
  alert,
  button,
  element,
  input,
  modal,
  modalActions,
  section,
  select,
  textarea,
  type Perform
} from './elements.js';
import { dateTime } from './format.js';
import { createInvitationLink } from './invitation-link.js';
import { tx } from './translate.js';

/**
 * 邀请有效期。服务端要求到期时间晚于它的此刻、且不超过它的此刻加 7 天，到期时间却只能按本机时钟算：
 * 少算一小时，给本机时钟偏快留出余量，免得时钟稍快的管理员每次创建或重发邀请都被拒。
 */
const invitationLifetime = 7 * 86_400_000 - 3_600_000;

/** 六项权限的「权」字写法（原因里写「你没有合并权」）。 */
const rightNames: Readonly<Record<Permission, string>> = {
  read: '查看权',
  edit: '编辑权',
  comment: '评论权',
  review: '审核权',
  merge: '合并权',
  manage: '成员管理权'
};
/** 主干保护三档的档名。 */
const levelNames: Readonly<Record<ProtectionLevel, string>> = {
  none: '无需审核',
  review: '需要审核',
  staged: '多级审批'
};
/** 离线时邀请的创建、重发与撤销都停用的原因（邀请记录页同一句）。 */
export const offlineInviteReason = '离线时不能创建、重发与撤销邀请，联网后可用';

/** 创建或重发的邀请：受邀邮箱、角色的权限集合；重发时带上原邀请的标识与版本。 */
export interface InviteTarget {
  readonly email: string;
  readonly permissions: readonly Permission[];
  readonly id?: string;
  readonly expectedVersion?: number;
}

/** 一次创建或重发的结果。 */
export type InviteOutcome =
  | {
      /** 已创建：明文链接只在这一次结果里（令牌不再保存在任何地方） */
      readonly kind: 'created';
      readonly link: string;
      readonly expiresAt: number;
    }
  | {
      /** 已生效，但链接没能拿回来（应答丢了、之后核对出已生效）：令牌无法再显示，只能「重发」生成新链接 */
      readonly kind: 'applied';
    }
  | {
      /** 没能确认结果：重试带同一个预期版本，上一次其实已生效时平台以版本已变化拒绝，不会多出一份 */
      readonly kind: 'uncertain';
      readonly retry: () => Promise<InviteOutcome>;
    };

/** 结果不确定的错误码：应答可能丢了，命令可能已经生效。 */
const isUncertain = (error: unknown): boolean =>
  error instanceof CollaborationError && ['uncertain', 'unavailable', 'internal', 'network'].includes(error.code);
/**
 * 用户点「重试」时上一次其实已生效：平台按预期版本拒绝（`stale`），这时同样按读回核对。适配层自己的自动重发遇到同样的拒绝时已经交回
 * `unavailable`（`team-members.ts`），走 {@link isUncertain}。
 */
const isRetriedStale = (error: unknown, retried: boolean): boolean =>
  retried && error instanceof CollaborationError && error.code === 'stale';

/**
 * 创建（或重发）邀请：令牌由平台生成、只在这一次的应答里，到期时间与邀请标识只存在这次调用的内存里，不写本机存储。
 * 结果不确定时重读邀请记录核对：版本已变即已生效，此时链接无法再显示（`applied`）；核对不出给出 `uncertain` 与重试函数，重试带同一个
 * 预期版本（重试被以版本已变化拒绝即上一次已生效，同样按读回核对）。其余失败（权限、已是成员、格式）原样抛出，由调用方显示原因。
 *
 * @param controller - 协作控制器
 * @param target - 受邀邮箱与授予的权限；重发时带上原邀请的标识与版本
 * @returns 结果
 */
export function createInvitation(controller: CollaborationController, target: InviteTarget): Promise<InviteOutcome> {
  const data = controller.snapshot!;
  const id = target.id ?? crypto.randomUUID();
  const expectedVersion = target.expectedVersion ?? 0;
  const expiresAt = Date.now() + invitationLifetime;
  let attempts = 0;
  const send = async (): Promise<InviteOutcome> => {
    const retried = attempts++ > 0;
    let token: string;
    try {
      ({ token } = await controller.inviteMember({
        id,
        email: target.email,
        permissions: [...target.permissions],
        expiresAt,
        expectedVersion
      }));
    } catch (error) {
      if (!isUncertain(error) && !isRetriedStale(error, retried)) throw error;
      return reconcile();
    }
    // 受邀人还不是成员：链接是站点根加邀请片段，地址里没有工作台标识；登录后由守卫带到「还不是成员」页并带出这条邀请（ADMIN-US-237）
    const link = createInvitationLink(new URL(siteHref('/'), location.origin).href, {
      teamId: data.teamId,
      appId: data.appId,
      id,
      token
    });
    return { kind: 'created', link, expiresAt };
  };
  const uncertain: InviteOutcome = { kind: 'uncertain', retry: send };
  /** 重读邀请记录：这份邀请的版本已经前进就是命令已生效。 */
  const reconcile = async (): Promise<InviteOutcome> => {
    try {
      await controller.refresh(true);
    } catch {
      return uncertain;
    }
    const row = controller.snapshot?.invitations.find(item => item.id === id);
    return row && row.version > expectedVersion ? { kind: 'applied' } : uncertain;
  };
  return send();
}

/** 邀请文案要用到的内容。 */
export interface InvitationText {
  readonly inviter: string;
  readonly workbench: string;
  readonly role: RoleId;
  readonly link: string;
  readonly expiresAt: number;
  readonly email: string;
}

/**
 * 「复制邀请文案」的内容：按当前界面语言由词条生成，含邀请人、工作台名、角色名、链接、有效期与须用受邀邮箱登录；
 * 令牌只出现在链接的片段里。
 *
 * @param details - 邀请的内容
 * @returns 可以直接发给对方的文字
 */
export function invitationText(details: InvitationText): string {
  return tx(
    '{v0} 邀请你加入工作台「{v1}」，角色是{v2}。\n打开链接查看并加入：{v3}\n链接在 {v4} 前有效，须用受邀邮箱登录（{v5}）。',
    {
      v0: details.inviter,
      v1: details.workbench,
      v2: tx(roleLabel(details.role)),
      v3: details.link,
      v4: dateTime(details.expiresAt),
      v5: details.email
    }
  );
}

/** 结果框里的邀请内容（文案用）。 */
export interface InvitationContext {
  readonly email: string;
  readonly role: RoleId;
  readonly workbench: string;
  readonly inviter: string;
}

/**
 * 结果框：创建（或重发）之后显示链接并提供「复制链接」与「复制邀请文案」；链接没能拿回来时写明请到邀请记录里「重发」；
 * 结果没能确认时给出「重试」。明文链接只在这一次结果里出现，邀请记录不能再次显示旧链接。
 * 剪贴板不可用时选中文本并提示手动复制。
 *
 * @param outcome - 创建的结果
 * @param context - 邀请的内容
 */
export function showInvitation(outcome: InviteOutcome, context: InvitationContext): void {
  if (outcome.kind === 'created') return showLink(outcome, context);
  const uncertain = outcome.kind === 'uncertain';
  const { dialog, box, close } = modal(uncertain ? '结果未确认' : '邀请已生效', {
    icon: uncertain ? 'triangle-alert' : 'user-plus',
    description:
      uncertain ? '没能确认邀请是否已创建，请重试；重试不会重复创建。' : (
        '邀请已经创建，但链接没能显示出来。请在「邀请记录」里点「重发邀请」生成新链接。'
      )
  });
  dialog.dataset['testid'] = 'invite-result';
  dialog.dataset['state'] = outcome.kind;
  const feedback = element('div', '', 'empty:hidden');
  const actions = [button('完成', close, false, { tone: uncertain ? 'ghost' : 'primary' })];
  if (uncertain) {
    const again = button(
      '重试',
      async () => {
        try {
          const next = await outcome.retry();
          close();
          showInvitation(next, context);
        } catch (error) {
          feedback.replaceChildren(alert(error instanceof Error ? error.message : '操作失败', 'error'));
        }
      },
      false,
      { tone: 'primary', icon: 'refresh-cw' }
    );
    again.dataset['testid'] = 'invite-retry';
    actions.unshift(again);
  }
  box.append(feedback, modalActions(...actions.reverse()));
  dialog.showModal();
}

/** 创建好的结果框：链接、邀请文案与两个复制按钮。 */
function showLink(outcome: Extract<InviteOutcome, { kind: 'created' }>, context: InvitationContext): void {
  const { dialog, box, close } = modal('邀请已创建', {
    icon: 'user-plus',
    description: tx(
      '把链接发给 {v0}；对方用受邀邮箱登录后，在落地卡片上加入或拒绝。链接 7 天内有效，关闭这个对话框后不能再显示。',
      {
        v0: context.email
      }
    )
  });
  dialog.dataset['testid'] = 'invite-result';
  dialog.dataset['state'] = 'created';
  const link = input('邀请链接（发送给目标邮箱用户）', outcome.link, 'text', { size: 'md' });
  link.control.readOnly = true;
  link.control.classList.add('font-mono');
  link.control.dataset['testid'] = 'invite-link';
  // 链接与文案里的令牌只在这个对话框里，不进表单草稿（重绘之间的内存草稿同样不留）
  delete link.control.dataset['formKey'];
  const text = textarea('邀请文案', invitationText({ ...context, link: outcome.link, expiresAt: outcome.expiresAt }));
  text.control.readOnly = true;
  text.control.rows = 4;
  text.control.dataset['testid'] = 'invite-text';
  delete text.control.dataset['formKey'];
  const feedback = element('div', '', 'empty:hidden');
  /** 复制：剪贴板不可用时选中文本，提示手动复制。 */
  const copy = (control: HTMLInputElement | HTMLTextAreaElement) => async () => {
    try {
      await navigator.clipboard.writeText(control.value);
      feedback.replaceChildren(alert('已复制到剪贴板', 'success'));
    } catch {
      control.select();
      feedback.replaceChildren(alert('浏览器不允许直接复制，已选中文字，请手动复制', 'warning'));
    }
  };
  const copyLink = button('复制链接', copy(link.control), false, { icon: 'copy' });
  copyLink.dataset['testid'] = 'invite-copy-link';
  const copyText = button('复制邀请文案', copy(text.control), false, { icon: 'copy' });
  copyText.dataset['testid'] = 'invite-copy-text';
  box.append(
    link.wrapper,
    text.wrapper,
    feedback,
    modalActions(copyText, copyLink, button('完成', close, false, { tone: 'primary' }))
  );
  dialog.showModal();
}

/**
 * 离线时停用的入口：保留并可聚焦（`aria-disabled`），读屏读出原因；点击什么都不做（由调用方的动作自己判断）。
 *
 * @param control - 入口按钮
 * @param note - 写明原因的元素（要有 id）
 */
export function stopOffline(control: HTMLElement, note: HTMLElement): void {
  control.setAttribute('aria-disabled', 'true');
  control.setAttribute('aria-describedby', note.id);
  control.classList.add('btn-disabled');
  control.dataset['disabledReason'] = 'offline';
}

/** 「邀请成员」页的可选项。 */
export interface InviteViewOptions {
  /** 邮箱已是成员时，前往「成员与权限」里那一行（挂载方导航并把焦点放到那一行）；不给时没有这个入口。 */
  readonly showMember?: (userId: string) => void;
  /**
   * 入口参数：从「审核一屏」缺人说明里的「邀请审核者」进入时，渲染后把焦点放在角色下拉上；从侧栏进入时不移焦点。
   * 它只决定焦点，角色下拉的默认值与可选范围照常，不因入口不同而改变。
   */
  readonly focusRole?: boolean;
}

/** 被拦下的「邮箱已是成员」：记在控制器名下，页面整块重绘之后仍显示，改了邮箱才清掉。 */
const blocked = new WeakMap<CollaborationController, { memberId: string; email: string }>();
const normalized = (email: string) => email.trim().toLowerCase();

/**
 * 「邀请成员」页的内容。
 *
 * @param controller - 协作控制器
 * @param perform - 执行命令并处理失败
 * @param options - 前往成员表的入口与焦点参数
 * @returns 页面内容
 */
export function inviteView(
  controller: CollaborationController,
  perform: Perform,
  options: InviteViewOptions = {}
): HTMLElement {
  const data = controller.snapshot!;
  const held = data.members.find(member => member.id === controller.user?.id)?.permissions ?? [];
  const level = protectionOf(data.policy.stages);
  const choice = inviteRoleChoice(held, level);
  const offline = !controller.online;
  const view = section('邀请成员', {
    icon: 'user-plus',
    description: '为一个邮箱选一个角色并创建一次性邀请链接（7 天内有效）；对方用受邀邮箱登录后，在落地卡片上加入或拒绝'
  });
  view.dataset['testid'] = 'invite-page';

  const email = input('邀请邮箱', '', 'email', { placeholder: 'name@company.com' });
  email.control.dataset['testid'] = 'invite-email';
  const grantable = (id: RoleId) => canGrant(held, rolePresets[id]);
  const role = select(
    '角色',
    roleIds.map(id => ({ value: id, label: tx(roleLabel(id)), disabled: !grantable(id) })),
    choice.role
  );
  role.control.dataset['testid'] = 'invite-role';

  // 五个角色各带一句说明；超出自己权限的写明原因
  const roles = element('ul', '', 'space-y-1 text-sm');
  roles.dataset['testid'] = 'invite-role-list';
  for (const id of roleIds) {
    const item = element('li', '', 'flex flex-wrap gap-x-2');
    item.dataset['role'] = id;
    item.dataset['grantable'] = String(grantable(id));
    item.append(
      element('strong', roleLabel(id), 'font-medium'),
      element('span', roleDescription(id), 'text-base-content/70')
    );
    if (!grantable(id)) {
      const lacking = rolePresets[id].filter(permission => !held.includes(permission));
      item.append(
        element(
          'span',
          tx('不能授予自己没有的权限：{v0}', {
            v0: lacking.map(permission => tx(rightNames[permission])).join(tx('、'))
          }),
          'text-warning',
          true
        )
      );
    }
    roles.append(item);
  }
  // 默认角色随主干保护；默认角色本身授不了时说明为什么改选了它
  const missing = rolePresets[choice.defaultRole].find(permission => !held.includes(permission));
  const defaultNote = element(
    'p',
    choice.role === choice.defaultRole || !missing ?
      tx('默认角色是{v0}（主干保护为「{v1}」），可以改选', {
        v0: tx(roleLabel(choice.defaultRole)),
        v1: tx(levelNames[level])
      })
    : tx('默认角色是{v0}（主干保护为「{v1}」），你没有{v2}，所以改为{v3}', {
        v0: tx(roleLabel(choice.defaultRole)),
        v1: tx(levelNames[level]),
        v2: tx(rightNames[missing]),
        v3: tx(roleLabel(choice.role))
      }),
    'text-sm text-base-content/70',
    true
  );
  defaultNote.dataset['testid'] = 'invite-role-default';
  defaultNote.dataset['defaultRole'] = choice.defaultRole;
  defaultNote.dataset['preselected'] = choice.role;

  const offlineNote = element('p', offlineInviteReason, 'text-sm text-warning');
  offlineNote.id = 'invite-offline-note';
  offlineNote.dataset['testid'] = 'invite-offline-note';
  offlineNote.hidden = !offline;
  // 邮箱已是成员：同一句说明与前往成员表那一行的入口，不发请求
  const notice = element('div', '', 'empty:hidden');
  notice.setAttribute('role', 'alert');
  const showBlocked = (memberId: string) => {
    const body = element('div', '', 'flex flex-wrap items-center gap-3');
    body.append(element('span', '对方已是工作台成员，要改角色请在「成员与权限」页调整'));
    if (options.showMember) {
      const go = button('前往成员表里的这一行', () => options.showMember?.(memberId), false, { size: 'xs' });
      go.dataset['testid'] = 'invite-goto-member';
      body.append(go);
    }
    const inner = alert(body, 'warning');
    inner.dataset['testid'] = 'invite-exists';
    notice.replaceChildren(inner);
  };
  const earlier = blocked.get(controller);
  const stale = earlier && !data.members.some(member => member.id === earlier.memberId);
  if (stale) blocked.delete(controller);
  else if (earlier) showBlocked(earlier.memberId);
  email.control.addEventListener('input', () => {
    if (!blocked.has(controller) || normalized(email.control.value) === blocked.get(controller)?.email) return;
    blocked.delete(controller);
    notice.replaceChildren();
  });

  const create = button(
    '创建邀请链接',
    async () => {
      if (offline) return;
      notice.replaceChildren();
      blocked.delete(controller);
      const target = normalized(email.control.value);
      const existing = data.members.find(member => normalized(member.email) === target);
      if (existing) {
        blocked.set(controller, { memberId: existing.id, email: target });
        showBlocked(existing.id);
        return;
      }
      const chosen = role.control.value as RoleId;
      await perform(async () => {
        const outcome = await createInvitation(controller, {
          email: email.control.value,
          permissions: rolePresets[chosen]
        });
        showInvitation(outcome, {
          email: email.control.value.trim(),
          role: chosen,
          workbench: data.name,
          inviter: controller.user?.email ?? ''
        });
      });
    },
    false,
    { tone: 'primary', icon: 'link' }
  );
  create.dataset['testid'] = 'invite-create';
  if (offline) stopOffline(create, offlineNote);

  const form = element('div', '', 'grid gap-4 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]');
  const roleBox = element('div', '', 'space-y-2');
  roleBox.append(role.wrapper, defaultNote, roles);
  form.append(email.wrapper, roleBox);
  view.append(form, notice, offlineNote, create);
  if (options.focusRole) queueMicrotask(() => role.trigger.focus());
  return view;
}
