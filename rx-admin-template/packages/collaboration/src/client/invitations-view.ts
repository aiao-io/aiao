/**
 * 「邀请记录」页（侧栏「设置」组，`/invitations`，只有成员管理者可见）：每份邀请的邮箱、角色、状态与有效期，可重发与撤销
 * （ADMIN-US-245）。
 *
 * @remarks
 * 角色取自邀请的权限集合（`roles.ts` 的同一份常量）：升级前发出的自定义组合邀请在有效期内照常可接受，显示为「自定义」，重发时须改选一个
 * 角色。状态是待接受、已过期、已接受、已撤销与已拒绝；已拒绝的邀请可以重发。待接受的邀请在对方已是成员时加标注（对方是在这份邀请之前
 * 加入的，这份邀请已经没有用，可以撤销），不再提供重发——服务端不给现有成员发邀请。明文链接只在创建或重发之后的结果框里出现一次，
 * 这里不能再次显示旧链接。
 */
import type { InvitationSummary } from '../model.js';
import { protectionOf } from '../protection.js';
import { canGrant, inviteRoleChoice, roleIds, roleLabel, rolePresets, type RoleId } from '../roles.js';
import type { CollaborationController } from './controller.js';
import {
  alert,
  badge,
  button,
  element,
  modal,
  modalActions,
  section,
  select,
  userElement,
  type BadgeTone,
  type Perform
} from './elements.js';
import { dateTime } from './format.js';
import { invitationRole } from './invitation-role.js';
import { createInvitation, offlineInviteReason, showInvitation, stopOffline } from './invite-view.js';
import { tx } from './translate.js';

/** 一份邀请此刻的状态：待接受（未过期）、已过期、已接受、已撤销、已拒绝。 */
type InvitationState = 'pending' | 'expired' | 'accepted' | 'revoked' | 'declined';

/** 邀请的状态与徽标：待接受的邀请过了有效期就是已过期。 */
function invitationState(invitation: InvitationSummary): { state: InvitationState; label: string; tone: BadgeTone } {
  if (invitation.state === 'accepted') return { state: 'accepted', label: '已接受', tone: 'success' };
  if (invitation.state === 'revoked') return { state: 'revoked', label: '已撤销', tone: 'neutral' };
  if (invitation.state === 'declined') return { state: 'declined', label: '已拒绝', tone: 'warning' };
  if (invitation.expiresAt < Date.now()) return { state: 'expired', label: '已过期', tone: 'warning' };
  return { state: 'pending', label: '待接受', tone: 'info' };
}

const normalized = (email: string) => email.trim().toLowerCase();

/**
 * 「邀请记录」页的内容；还没有邀请时写明没有记录。
 *
 * @param controller - 协作控制器（邀请取自它的快照）
 * @param perform - 执行命令并处理失败
 * @returns 页面内容
 */
export function invitationsView(controller: CollaborationController, perform: Perform): HTMLElement {
  const data = controller.snapshot!;
  const offline = !controller.online;
  const view = section('邀请记录', {
    icon: 'link',
    description: '每份邀请的角色与状态；明文链接只在创建或重发之后显示一次，这里不能再次显示'
  });
  view.dataset['testid'] = 'invitations-page';
  if (!data.invitations.length) {
    view.append(alert('还没有邀请记录', 'info'));
    return view;
  }
  const note = element('p', offlineInviteReason, 'text-sm text-warning');
  note.id = 'invitations-offline-note';
  note.dataset['testid'] = 'invitations-offline-note';
  note.hidden = !offline;
  view.append(note);
  const held = data.members.find(member => member.id === controller.user?.id)?.permissions ?? [];
  const members = new Set(data.members.map(member => normalized(member.email)));
  const frame = element('div', '', 'overflow-x-auto rounded-box border border-base-300');
  const table = element('table', '', 'table table-sm');
  const head = element('thead');
  const header = element('tr');
  ['邮箱', '角色', '状态', '有效期至', '操作'].forEach(label => header.append(element('th', label)));
  head.append(header);
  const body = element('tbody');
  /** 重发：用选定的角色重新签发，原邀请的旧链接随之失效；结果框与创建时同一个。 */
  const resend = (invitation: InvitationSummary, role: RoleId) =>
    perform(async () => {
      const outcome = await createInvitation(controller, {
        id: invitation.id,
        expectedVersion: invitation.version,
        email: invitation.email,
        permissions: rolePresets[role]
      });
      showInvitation(outcome, {
        email: invitation.email,
        role,
        workbench: data.name,
        inviter: controller.user?.email ?? ''
      });
    });
  /** 自定义组合的邀请重发时须改选一个角色：对话框里选，默认是主干保护给出的默认角色。 */
  const chooseRole = (invitation: InvitationSummary) => {
    const { dialog, box, close } = modal('重发邀请：选择角色', {
      icon: 'send',
      description: '这份邀请是升级前发出的自定义权限组合，重发时须改选一个角色'
    });
    dialog.dataset['testid'] = 'invitation-role-dialog';
    const choice = inviteRoleChoice(held, protectionOf(data.policy.stages));
    const picked = select(
      '角色',
      roleIds.map(id => ({ value: id, label: tx(roleLabel(id)), disabled: !canGrant(held, rolePresets[id]) })),
      choice.role
    );
    picked.control.dataset['testid'] = 'invitation-role-select';
    const send = button(
      '重发邀请',
      async () => {
        close();
        await resend(invitation, picked.control.value as RoleId);
      },
      false,
      { tone: 'primary', icon: 'send' }
    );
    send.dataset['testid'] = 'invitation-role-confirm';
    box.append(picked.wrapper, modalActions(button('取消', close, false, { tone: 'ghost' }), send));
    dialog.showModal();
  };
  for (const invitation of data.invitations) {
    const status = invitationState(invitation);
    const role = invitationRole(invitation.permissions);
    const memberAlready = members.has(normalized(invitation.email));
    const row = element('tr');
    row.dataset['invitationId'] = invitation.id;
    row.dataset['role'] = role.role;
    row.dataset['state'] = status.state;
    if (memberAlready && status.state === 'pending') row.dataset['memberAlready'] = 'true';
    const who = element('td', '', 'break-all');
    who.append(userElement('span', invitation.email, 'font-medium'));
    if (memberAlready && status.state === 'pending') {
      const already = element('p', '对方已是成员，可以撤销这份邀请', 'text-xs text-warning');
      already.dataset['testid'] = 'invitation-member-note';
      who.append(already);
    }
    const roleCell = element('td');
    const roleBadge = badge(role.label, 'ghost', true);
    if (role.custom) roleBadge.title = role.custom;
    roleCell.append(roleBadge);
    const statusCell = element('td');
    statusCell.append(badge(status.label, status.tone));
    const actions = element('td');
    const bar = element('div', '', 'flex flex-wrap gap-1');
    // 对方已是成员时服务端不再给他发邀请：不提供重发，只留撤销
    if (status.state !== 'accepted' && !memberAlready) {
      const send = button(
        '重发邀请',
        async () => {
          if (offline) return;
          if (role.role === 'custom') chooseRole(invitation);
          else await resend(invitation, role.role);
        },
        false,
        { size: 'xs', icon: 'send' }
      );
      send.dataset['testid'] = 'invitation-resend';
      if (offline) stopOffline(send, note);
      bar.append(send);
    }
    if (invitation.state === 'pending') {
      const revoke = button(
        '撤销邀请',
        async () => {
          if (offline) return;
          await perform(() =>
            controller.run({ type: 'revoke_invite', id: invitation.id, expectedVersion: invitation.version })
          );
        },
        false,
        { tone: 'ghost', size: 'xs', icon: 'x' }
      );
      revoke.dataset['testid'] = 'invitation-revoke';
      if (offline) stopOffline(revoke, note);
      bar.append(revoke);
    }
    actions.append(bar);
    row.append(
      who,
      roleCell,
      statusCell,
      element('td', dateTime(invitation.expiresAt), 'whitespace-nowrap text-xs'),
      actions
    );
    body.append(row);
  }
  table.append(head, body);
  frame.append(table);
  view.append(frame);
  return view;
}
