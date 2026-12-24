import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationSummary, Member, Permission, WorkspaceSummary } from '../model.js';
import { rolePresets } from '../roles.js';
import type { CollaborationController } from './controller.js';
import type { Perform, SelectControl } from './elements.js';
import { invitationsView } from './invitations-view.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './ui-sdk-dom.testing.js';

/**
 * 「邀请记录」页（ADMIN-US-245）：按角色显示、五种状态（含已拒绝，可重发）、对方已是成员的待接受行加标注并只留撤销、
 * 自定义组合的邀请重发时改选角色、离线停用并写明原因；记录里没有任何链接与令牌。
 */
beforeEach(async () => {
  const window = new Window({ url: 'https://app.example/' });
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('location', window.location);
  vi.stubGlobal('Event', window.Event);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const day = 86_400_000;
const strict: Perform = async work => {
  await work();
};
const invitation = (
  id: string,
  email: string,
  state: InvitationSummary['state'],
  overrides: Partial<InvitationSummary> = {}
): InvitationSummary => ({
  id,
  email,
  permissions: [...rolePresets.editor],
  inviterId: 'alice',
  version: 1,
  expiresAt: Date.now() + day,
  state,
  acceptedBy: null,
  ...overrides
});
const member = (id: string, permissions: readonly Permission[]): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...permissions],
  generation: 1,
  active: true
});

function setup(invitations: InvitationSummary[], options: { online?: boolean; held?: readonly Permission[] } = {}) {
  const snapshot = {
    teamId: 'team',
    appId: 'assets',
    name: '资产工作台',
    members: [member('alice', options.held ?? rolePresets.admin), member('carol', rolePresets.editor)],
    invitations,
    policy: { version: 2, stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }] }
  } as unknown as WorkspaceSummary;
  const controller = {
    user: { id: 'alice', email: 'alice@example.test', verified: true },
    online: options.online ?? true,
    snapshot,
    // 撤销与重发经平台的 RPC（ADMIN-US-290 阶段 M）：重发的令牌由平台生成
    revokeInvitation: vi.fn<(id: string, expectedVersion: number) => Promise<void>>(async () => undefined),
    inviteMember: vi.fn<
      (target: Parameters<CollaborationController['inviteMember']>[0]) => Promise<{
        invitationId: string;
        version: number;
        token: string;
      }>
    >(async target => ({ invitationId: target.id, version: target.expectedVersion + 1, token: 'e'.repeat(64) })),
    refresh: vi.fn(async () => undefined)
  };
  const view = invitationsView(controller as unknown as CollaborationController, strict);
  document.body.append(view);
  const rows = () => [...view.querySelectorAll<HTMLTableRowElement>('tr[data-invitation-id]')];
  const row = (id: string) => rows().find(item => item.dataset['invitationId'] === id)!;
  const actions = (item: Element) => [...item.querySelectorAll('button')].map(node => node.textContent);
  const click = (item: Element, testid: string) =>
    item.querySelector<HTMLElement>(`[data-testid="${testid}"]`)!.click();
  return { view, controller, rows, row, actions, click };
}

describe('邀请记录按角色显示（AC#1）', () => {
  it('每行有邮箱、角色、状态与有效期，行上带 data-role 与 data-state；五个预设角色与「自定义」都有名字', () => {
    const { view, rows } = setup([
      invitation('i1', 'a@example.test', 'pending', { permissions: [...rolePresets.reviewer] }),
      invitation('i2', 'b@example.test', 'pending', { permissions: [...rolePresets.admin] }),
      invitation('i3', 'c@example.test', 'pending', { permissions: ['read', 'edit', 'review', 'comment'] })
    ]);
    expect(view.dataset['testid']).toBe('invitations-page');
    expect(rows().map(row => [row.dataset['role'], row.dataset['state']])).toEqual([
      ['reviewer', 'pending'],
      ['admin', 'pending'],
      ['custom', 'pending']
    ]);
    expect(rows().map(row => row.querySelector('td:nth-child(2)')?.textContent)).toEqual([
      '审核者',
      '管理员',
      '自定义'
    ]);
    // 自定义组合在徽标的悬停提示里列出权限
    expect(rows()[2].querySelector('td:nth-child(2) span')?.getAttribute('title')).toBe('查看、编辑、审核、评论');
  });

  it('不显示任何链接与令牌：邀请记录不能再次显示旧链接', () => {
    const { view } = setup([invitation('i1', 'a@example.test', 'pending')]);
    expect(view.innerHTML).not.toContain('#join=');
    expect(view.querySelector('input')).toBeNull();
    expect(view.textContent).toContain('明文链接只在创建或重发之后显示一次');
  });

  it('表的外框可以用键盘停上去左右滚动（ADMIN-US-291 AC#23）', () => {
    const { view } = setup([invitation('i1', 'a@example.test', 'pending')]);
    const frame = view.querySelector<HTMLElement>('[data-testid="table-frame-invitations"]')!;
    expect([frame.tabIndex, frame.getAttribute('aria-label')]).toEqual([0, '邀请记录']);
  });

  it('还没有邀请时写明没有记录', () => {
    expect(setup([]).view.textContent).toContain('还没有邀请记录');
  });
});

describe('五种状态与可用的操作（AC#3）', () => {
  it('已接受、待接受、已过期、已撤销、已拒绝：未接受的可以重发，待接受的可以撤销（已过期也算待接受），已拒绝可重发', () => {
    const { rows, actions } = setup([
      invitation('i1', 'a@example.test', 'accepted'),
      invitation('i2', 'b@example.test', 'pending'),
      invitation('i3', 'c@example.test', 'pending', { expiresAt: Date.now() - day }),
      invitation('i4', 'd@example.test', 'revoked'),
      invitation('i5', 'e@example.test', 'declined')
    ]);
    expect(rows().map(row => row.querySelector('td:nth-child(3)')?.textContent)).toEqual([
      '已接受',
      '待接受',
      '已过期',
      '已撤销',
      '已拒绝'
    ]);
    expect(rows().map(row => row.dataset['state'])).toEqual(['accepted', 'pending', 'expired', 'revoked', 'declined']);
    expect(rows().map(actions)).toEqual([
      [],
      ['重发邀请', '撤销邀请'],
      ['重发邀请', '撤销邀请'],
      ['重发邀请'],
      ['重发邀请']
    ]);
  });

  it('撤销：按行上的标识与版本经平台撤销', async () => {
    const { controller, row, click } = setup([invitation('i2', 'b@example.test', 'pending', { version: 3 })]);
    click(row('i2'), 'invitation-revoke');
    await vi.waitFor(() => expect(controller.revokeInvitation).toHaveBeenCalledWith('i2', 3));
    expect(controller.inviteMember).not.toHaveBeenCalled();
  });

  it('重发已拒绝的邀请：沿用标识与版本、同一个邮箱与角色，结果框给出新链接（旧链接随之失效）', async () => {
    const { controller, row, click } = setup([
      invitation('i5', 'e@example.test', 'declined', { version: 2, permissions: [...rolePresets.merger] })
    ]);
    click(row('i5'), 'invitation-resend');
    await vi.waitFor(() => expect(document.querySelector('[data-testid="invite-result"]')).not.toBeNull());
    expect(controller.inviteMember).toHaveBeenCalledTimes(1);
    expect(controller.inviteMember.mock.calls[0][0]).toMatchObject({
      id: 'i5',
      email: 'e@example.test',
      permissions: rolePresets.merger,
      expectedVersion: 2
    });
    const link = document.querySelector<HTMLInputElement>('[data-testid="invite-link"]')!;
    expect(link.value).toContain('#join=');
    expect(decodeURIComponent(link.value)).toContain('e'.repeat(64));
    expect(document.querySelector<HTMLTextAreaElement>('[data-testid="invite-text"]')!.value).toContain('合并者');
  });
});

describe('对方已是成员的待接受邀请（AC#10）', () => {
  it('待接受的行标注「对方已是成员」，只留撤销；已过期、已撤销的行不标注', () => {
    const { row, actions } = setup([
      invitation('i1', 'carol@example.test', 'pending', { permissions: [...rolePresets.merger] }),
      invitation('i2', 'carol@example.test', 'pending', { expiresAt: Date.now() - day }),
      invitation('i3', 'dave@example.test', 'pending')
    ]);
    expect(row('i1').dataset['memberAlready']).toBe('true');
    expect(row('i1').textContent).toContain('对方已是成员，可以撤销这份邀请');
    expect(actions(row('i1'))).toEqual(['撤销邀请']);
    expect(row('i2').dataset['memberAlready']).toBeUndefined();
    expect(row('i2').textContent).not.toContain('对方已是成员');
    expect(actions(row('i2'))).toEqual(['撤销邀请']);
    expect(actions(row('i3'))).toEqual(['重发邀请', '撤销邀请']);
  });

  it('邮箱的大小写不影响判断', () => {
    const { row } = setup([invitation('i1', 'CAROL@Example.test', 'pending')]);
    expect(row('i1').dataset['memberAlready']).toBe('true');
  });
});

describe('自定义组合的邀请重发时须改选角色（AC#1）', () => {
  it('升级前发出的自定义组合：点重发先选角色，默认是主干保护给出的默认角色；选定后按这个角色重发', async () => {
    const { controller, row, click } = setup([
      invitation('i1', 'a@example.test', 'pending', { permissions: ['read', 'edit', 'review', 'comment'] })
    ]);
    click(row('i1'), 'invitation-resend');
    const dialog = document.querySelector<HTMLElement>('[data-testid="invitation-role-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(controller.inviteMember).not.toHaveBeenCalled();
    const select = dialog.querySelector<SelectControl>('[data-testid="invitation-role-select"]')!;
    expect(select.value).toBe('editor');
    select.value = 'reviewer';
    dialog.querySelector<HTMLElement>('[data-testid="invitation-role-confirm"]')!.click();
    await vi.waitFor(() => expect(controller.inviteMember).toHaveBeenCalledTimes(1));
    expect(controller.inviteMember.mock.calls[0][0]).toMatchObject({
      id: 'i1',
      permissions: rolePresets.reviewer,
      expectedVersion: 1
    });
  });

  it('选角色的下拉里邀请人授不了的角色停用', () => {
    const { row, click } = setup(
      [invitation('i1', 'a@example.test', 'pending', { permissions: ['read', 'edit', 'review', 'comment'] })],
      { held: ['read', 'edit', 'comment', 'review', 'manage'] }
    );
    click(row('i1'), 'invitation-resend');
    const options = selectOptions(document.querySelector('[data-testid="invitation-role-select"]')!).map(option => [
      option.value,
      option.disabled
    ]);
    expect(options).toEqual([
      ['admin', true],
      ['merger', true],
      ['editor', false],
      ['reviewer', false],
      ['viewer', false]
    ]);
  });
});

describe('离线停用并写明原因（AC#15）', () => {
  it('重发与撤销入口保留、可聚焦（aria-disabled），写明需要联网；点击不发请求', () => {
    const { view, controller, row, click, actions } = setup(
      [invitation('i1', 'a@example.test', 'pending'), invitation('i2', 'b@example.test', 'declined')],
      { online: false }
    );
    const note = view.querySelector<HTMLElement>('[data-testid="invitations-offline-note"]')!;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('离线时不能创建、重发与撤销邀请，联网后可用');
    expect(actions(row('i1'))).toEqual(['重发邀请', '撤销邀请']);
    for (const button of view.querySelectorAll<HTMLButtonElement>('tbody button')) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-describedby')).toBe(note.id);
    }
    click(row('i1'), 'invitation-resend');
    click(row('i1'), 'invitation-revoke');
    click(row('i2'), 'invitation-resend');
    expect(controller.inviteMember).not.toHaveBeenCalled();
    expect(controller.revokeInvitation).not.toHaveBeenCalled();
    expect(document.querySelector('ui-dialog')).toBeNull();
  });

  it('在线时说明隐藏、入口可用', () => {
    const { view } = setup([invitation('i1', 'a@example.test', 'pending')]);
    expect(view.querySelector<HTMLElement>('[data-testid="invitations-offline-note"]')!.hidden).toBe(true);
    expect(view.querySelector('tbody button')?.getAttribute('aria-disabled')).toBeNull();
  });
});
