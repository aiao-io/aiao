import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noticeKinds, type Notice, type NoticeKind, type WorkspaceSummary } from '../model.js';
import { roleIds, rolePresets } from '../roles.js';
import { spaceFeatureState, type SpaceFeatureKey } from '../space-features.js';
import type { CollaborationController, ReviewInbox } from './controller.js';
import { mountNotifications, noticeDestination, shownNotices } from './notification-bell.js';
import { press, pressDown } from './press.testing.js';
import { useTranslation } from './translate.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('CSS', { escape: (value: string) => value });
});
afterEach(() => {
  useTranslation(undefined);
  vi.unstubAllGlobals();
});

const base = { userId: 'me', candidateId: null, at: Date.UTC(2026, 0, 1), threadId: null } as const;
/** 每个类别一条最小的通知（详情按类别给齐，行渲染要读）。 */
function sample(kind: NoticeKind, id: string = kind, read = false): Notice {
  const details: Record<NoticeKind, Record<string, unknown>> = {
    'change-request': {},
    'review-requested': {},
    'merge-requested': {},
    'new-version': {},
    'stage-ready': { actorId: 'yi', stageId: 's' },
    mentioned: { actorId: 'yi' },
    returned: { actorId: 'yi' },
    merged: { mergedBy: 'yi' },
    'auto-merge-lapsed': { reason: 'withdrawn', actorId: 'yi' },
    'quota-near-limit': { item: 'versions', used: 80, quota: 100 },
    'invite-declined': { invitationId: 'inv' },
    protection: { actorId: 'yi', from: 'none', to: 'review', policyVersion: 2 },
    'role-changed': { actorId: 'yi', from: 'viewer', to: 'reviewer', permissions: ['read', 'review'] },
    'member-left': { userId: 'gone', email: 'gone@example.test', branches: 1, requests: 1 },
    'branch-transfer-offered': { taskId: 't', fromId: 'yi', toId: 'me', byId: 'yi', offeredAt: 1 },
    'branch-transferred': { taskId: 't', fromId: 'me', toId: 'yi', byId: 'me', offeredAt: 1 },
    'branch-transfer-declined': { taskId: 't', fromId: 'me', toId: 'yi', byId: 'me', offeredAt: 1 }
  };
  const prKinds: readonly NoticeKind[] = [
    'change-request',
    'review-requested',
    'merge-requested',
    'new-version',
    'stage-ready',
    'mentioned',
    'returned',
    'merged',
    'auto-merge-lapsed'
  ];
  return {
    ...base,
    id,
    kind,
    read,
    prId: prKinds.includes(kind) ? 'pr-1' : null,
    threadId: kind === 'mentioned' ? 'th-1' : null,
    details: details[kind]
  } as Notice;
}
const featureOf = (permissions: readonly string[]) => (key: SpaceFeatureKey) =>
  spaceFeatureState(key, { status: 'known', permissions });

type Stub = CollaborationController & { run: ReturnType<typeof vi.fn>; loadPr: ReturnType<typeof vi.fn> };
function stub(notices: Notice[], overrides: Partial<Record<string, unknown>> = {}): Stub {
  const target = new EventTarget() as Stub;
  const snapshot = {
    members: [
      { id: 'me', email: 'me@example.test', permissions: ['read'], generation: 1, active: true },
      { id: 'yi', email: 'yi@example.test', permissions: ['read'], generation: 1, active: true }
    ],
    prs: [{ id: 'pr-1', title: '改价格', status: 'review', taskId: 't' }],
    tasks: [],
    invitations: [],
    notifications: [...notices],
    unread: notices.filter(item => !item.read).length,
    earlier: { notices: false }
  } as unknown as WorkspaceSummary;
  Object.assign(target, {
    user: { id: 'me', email: 'me@example.test', verified: true },
    snapshot,
    heldNotices: new Set<string>(),
    online: true,
    readAt: Date.UTC(2026, 0, 2, 3, 4),
    reviewInbox: null,
    feature: featureOf(rolePresets.reviewer),
    run: vi.fn(async (command: { id: string }) => {
      const found = target.snapshot!.notifications.find(item => item.id === command.id);
      if (found) found.read = true;
      target.snapshot!.unread -= 1;
      target.dispatchEvent(new Event('change'));
      return {};
    }),
    loadPr: vi.fn(async () => undefined),
    failure: vi.fn(async () => undefined),
    ...overrides
  });
  return target;
}
function mount(controller: CollaborationController) {
  const host = document.createElement('div');
  document.body.append(host);
  const navigate = vi.fn();
  const listeners = new Set<() => void>();
  const unmount = mountNotifications(host, {
    workbench: {
      controller: () => controller,
      subscribe: listener => (listeners.add(listener), () => listeners.delete(listener))
    },
    navigate
  });
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
  const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
  const bell = () => q<HTMLButtonElement>('[data-testid="shell-notifications"]')!;
  const filter = (key: string) => q<HTMLButtonElement>(`[data-testid="notification-filter"][data-filter="${key}"]`)!;
  /** 内核发布一次（同步工作台的任何变化都会通知） */
  const publish = () => {
    for (const listener of [...listeners]) listener();
  };
  return { host, navigate, unmount, q, all, bell, filter, publish };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('类别登记表的去向（ADMIN-US-265 技术笔记「去向的规则」）', () => {
  it.each(roleIds.flatMap(role => noticeKinds.map(kind => [role, kind] as const)))(
    '%s 收到 %s：去向是判为可用的页面、展开详情或留在行内，不会是无权访问页',
    (role, kind) => {
      const feature = featureOf(rolePresets[role]);
      const target = noticeDestination({ feature }, sample(kind));
      if (target.kind !== 'navigate') return expect(['detail', 'stay']).toContain(target.kind);
      const segment = target.path.split(/[/?]/)[1];
      const keys: Record<string, SpaceFeatureKey> = {
        pull: 'browse-changes',
        protection: 'protection',
        usage: 'usage',
        invitations: 'invitations'
      };
      expect(feature(keys[segment]).state).toBe('available');
    }
  );
  it('角色变更一律展开详情；主干保护变更持有 manage 时去「主干保护」页，否则展开详情；被提及带讨论标识', () => {
    expect(noticeDestination({ feature: featureOf(rolePresets.admin) }, sample('role-changed'))).toEqual({
      kind: 'detail'
    });
    expect(noticeDestination({ feature: featureOf(rolePresets.admin) }, sample('protection'))).toEqual({
      kind: 'navigate',
      path: '/protection'
    });
    expect(noticeDestination({ feature: featureOf(rolePresets.editor) }, sample('protection'))).toEqual({
      kind: 'detail'
    });
    expect(noticeDestination({ feature: featureOf(rolePresets.viewer) }, sample('mentioned'))).toEqual({
      kind: 'navigate',
      path: '/pull/pr-1?thread=th-1'
    });
    expect(noticeDestination({ feature: featureOf(rolePresets.viewer) }, sample('branch-transfer-offered'))).toEqual({
      kind: 'stay'
    });
  });
  it('「需要处理」承接的通知不进铃铛，也不计未读（AC#8）；没有团队页时为 null', () => {
    const controller = stub([sample('mentioned', 'a'), sample('merged', 'b'), sample('returned', 'c', true)]);
    controller.heldNotices = new Set(['b']);
    const shown = shownNotices(controller)!;
    expect(shown.unread).toBe(1);
    expect(shown.notices.map(item => item.id)).toEqual(['c', 'a']);
    expect(shownNotices({ snapshot: null, heldNotices: new Set() })).toBeNull();
  });
});

describe('顶栏通知铃铛（ADMIN-US-265 AC#1、AC#7）', () => {
  it('徽标是未读数；面板新的在上，「未读」筛选的行数等于徽标数；点角色变更：标为已读、在面板里展开调整人与原新角色、不跳转', async () => {
    const controller = stub([
      sample('mentioned', 'm'),
      sample('review-requested', 'r'),
      sample('merged', 'old', true),
      sample('role-changed', 'role')
    ]);
    const view = mount(controller);
    expect(view.bell().dataset['unread']).toBe('3');
    expect(view.bell().getAttribute('aria-expanded')).toBe('false');
    view.bell().click();
    expect(view.q('[data-testid="notification-panel"]')).not.toBeNull();
    expect(view.all('[data-testid="notification-row"]').map(row => row.dataset['noticeId'])).toEqual([
      'role',
      'old',
      'r',
      'm'
    ]);
    view.filter('unread').click();
    expect(view.filter('unread').getAttribute('aria-pressed')).toBe('true');
    expect(view.all('[data-testid="notification-row"]')).toHaveLength(3);
    view.q<HTMLButtonElement>('[data-notice-id="role"]')!.click();
    await settle();
    expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'role' });
    expect(view.navigate).not.toHaveBeenCalled();
    expect(view.bell().dataset['unread']).toBe('2');
    view.filter('all').click();
    const detail = view.q('[data-testid="notification-detail"]')!;
    expect(detail.dataset['noticeId']).toBe('role');
    expect(detail.textContent).toContain('yi@example.test');
    expect(detail.textContent).toContain('只读成员');
    expect(detail.textContent).toContain('审核者');
  });
  it('点被提及：标为已读并跳到那条变更请求、带讨论标识，面板收起；未读数变化经读屏区域读出', async () => {
    const controller = stub([sample('mentioned', 'm'), sample('review-requested', 'r')]);
    const view = mount(controller);
    view.bell().click();
    view.q<HTMLButtonElement>('[data-notice-id="m"]')!.click();
    await settle();
    expect(controller.run).toHaveBeenCalledWith({ type: 'read_notice', id: 'm' });
    expect(view.navigate).toHaveBeenCalledWith('/pull/pr-1?thread=th-1');
    expect(view.q('[data-testid="notification-panel"]')).toBeNull();
    expect(view.q('[data-testid="notification-live"]')!.textContent).toBe('1 条未读通知');
  });
  it('Esc 收起面板、焦点回到铃铛；点在面板外收起，点筛选不收起', () => {
    const view = mount(stub([sample('mentioned', 'm')]));
    view.bell().click();
    view.filter('unread').click();
    expect(view.q('[data-testid="notification-panel"]')).not.toBeNull();
    document.body.click();
    expect(view.q('[data-testid="notification-panel"]')).toBeNull();
    view.bell().click();
    view.host.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as unknown as Event);
    expect(view.q('[data-testid="notification-panel"]')).toBeNull();
    expect(document.activeElement).toBe(view.bell());
  });
  it('离线：显示上次读到的列表并写明读取时间；点开照常到达去向，但不标为已读（AC#7）', async () => {
    const controller = stub([sample('mentioned', 'm')], { online: false });
    const view = mount(controller);
    view.bell().click();
    expect(view.q('[data-testid="notification-panel"]')!.textContent).toContain('离线：显示的是');
    view.q<HTMLButtonElement>('[data-notice-id="m"]')!.click();
    await settle();
    expect(controller.run).not.toHaveBeenCalled();
    expect(view.navigate).toHaveBeenCalledWith('/pull/pr-1?thread=th-1');
  });
  it('离线冷启动（没有团队页）：铃铛不显示数字，面板写明联网后显示通知', () => {
    const view = mount(stub([], { snapshot: null }));
    expect(view.bell().dataset['unread']).toBe('');
    expect(view.bell().querySelector('.badge')).toBeNull();
    view.bell().click();
    expect(view.q('[data-testid="notification-panel"]')!.textContent).toContain('联网后显示通知');
  });
  it('「待我审核」列出服务端读取函数返回的变更请求，点一条到达它；离线时写明读取时间', () => {
    const inbox: ReviewInbox = { ids: ['pr-1', 'pr-far'], readAt: Date.UTC(2026, 0, 3) };
    const controller = stub([], { reviewInbox: inbox, online: false });
    const view = mount(controller);
    view.bell().click();
    view.filter('review').click();
    const rows = view.all('[data-testid="notification-review-row"]');
    expect(rows.map(row => row.dataset['prId'])).toEqual(['pr-far', 'pr-1']);
    expect(rows[1].textContent).toContain('改价格');
    expect(view.q('[data-testid="notification-panel"]')!.textContent).toContain('读取于');
    rows[1].click();
    expect(view.navigate).toHaveBeenCalledWith('/pull/pr-1');
  });
  it('按住面板里的一条通知时来了新通知：照常到达去向；铃铛上的未读数不等松开，面板松开之后换上新的', async () => {
    const controller = stub([sample('change-request', 'n1')]);
    const { bell, all, navigate, publish, unmount } = mount(controller);
    bell().click();
    const row = () => all('[data-testid="notification-row"]').at(-1);
    press(row, '通知', () => {
      controller.snapshot!.notifications.push(sample('change-request', 'n2'));
      controller.snapshot!.unread = 2;
      publish();
      expect(bell().dataset['unread']).toBe('2');
      expect(all('[data-testid="notification-row"]')).toHaveLength(1);
    });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    await settle();
    bell().click();
    expect(all('[data-testid="notification-row"]')).toHaveLength(2);
    unmount();
  });

  it('按住面板里的内容时换了账号：马上换成新账号的通知，不等松开', () => {
    const first = stub([sample('change-request', 'n1')]);
    const second = stub([]);
    let current = first;
    let changed: () => void = () => undefined;
    const host = document.createElement('div');
    document.body.append(host);
    const unmount = mountNotifications(host, {
      workbench: {
        controller: () => current,
        subscribe: listener => {
          changed = listener;
          return () => undefined;
        }
      }
    });
    host.querySelector<HTMLElement>('[data-testid="shell-notifications"]')!.click();
    const row = () => host.querySelector<HTMLElement>('[data-testid="notification-row"]');
    pressDown(row, '通知');
    current = second;
    changed();
    expect(row()).toBeNull();
    unmount();
  });

  it('内核与控制器的发布不重建铃铛：仍是原来的按钮，未读数就地更新；按下与松开之间的发布不吞掉点击', async () => {
    const controller = stub([sample('mentioned', 'm'), sample('review-requested', 'r')]);
    const view = mount(controller);
    const bell = view.bell();
    view.publish();
    controller.dispatchEvent(new Event('change'));
    expect(view.bell()).toBe(bell);
    // 另一个标签页标了已读：未读数与名称就地更新
    await controller.run({ type: 'read_notice', id: 'm' });
    expect(view.bell()).toBe(bell);
    expect(bell.dataset['unread']).toBe('1');
    expect(bell.getAttribute('aria-label')).toBe('通知（1 条未读）');
    expect(bell.querySelector('.badge')?.textContent).toBe('1');
    bell.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }) as unknown as Event);
    view.publish();
    expect(view.bell()).toBe(bell);
    bell.click();
    expect(view.q('[data-testid="notification-panel"]')).not.toBeNull();
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    bell.click();
    expect(view.q('[data-testid="notification-panel"]')).toBeNull();
    expect(view.bell()).toBe(bell);
    expect(bell.getAttribute('aria-expanded')).toBe('false');
  });
  it('卸载后不再随控制器重绘', () => {
    const controller = stub([sample('mentioned', 'm')]);
    const view = mount(controller);
    view.unmount();
    controller.dispatchEvent(new Event('change'));
    expect(view.host.childElementCount).toBe(0);
  });
});
