import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setInvitationsEnabled } from '../invitations-switch.js';
import { registerDeviceDataOpener } from './device-data-entry.js';
import { mountSpaceUnavailable, type SpaceUnavailableReason } from './space-unavailable.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
});
afterEach(() => {
  setInvitationsEnabled(true);
  vi.unstubAllGlobals();
});

function mount(reason: SpaceUnavailableReason, online = true, extra?: HTMLElement, lead?: HTMLElement) {
  const host = document.createElement('div');
  const events = new EventTarget();
  const state = { online };
  const actions = { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() };
  const dispose = mountSpaceUnavailable(host, { reason, actions, events, extra, lead, online: () => state.online });
  const page = host.querySelector<HTMLElement>('[data-testid="space-unavailable"]')!;
  const find = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { host, page, find, actions, events, state, dispose };
}

describe('不可进入的说明页（ADMIN-US-237，D-25 改写）', () => {
  it('还不是成员（ADMIN-US-240 AC#1）：一句话写明这里是成员共享的工作台、需要由管理员邀请加入，从邀请链接加入的入口在下方；登录不会自动成为管理员，没有创建入口', () => {
    const form = document.createElement('div');
    form.dataset['testid'] = 'invitation-form';
    const { page, find } = mount('not-member', true, form);
    expect(page.dataset['reason']).toBe('not-member');
    expect(page.textContent).toContain('还不是成员');
    const onboarding = find('onboarding-not-member')!;
    expect(onboarding.textContent).toBe(
      '这里是成员共享的工作台，需要由工作台的管理员邀请加入：把收到的邀请链接粘贴到下面即可加入。登录不会自动成为管理员。'
    );
    expect(find('invitation-form')).not.toBeNull();
    expect(page.textContent).not.toContain('创建');
  });

  it('不用邀请的部署：两页都改为请管理员把账号加为成员，不提邀请', () => {
    setInvitationsEnabled(false);
    expect(mount('not-member').find('onboarding-not-member')!.textContent).toBe(
      '这里是成员共享的工作台，此账号还不在成员名单里：请联系工作台的管理员把它加为成员。登录不会自动成为管理员。'
    );
    const host = document.createElement('div');
    mountSpaceUnavailable(host, {
      reason: 'no-access',
      actions: { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() },
      left: { unpushed: 2, inputLost: false, reason: 'removed' }
    });
    expect(host.textContent).toContain('重新成为成员后，这些修改解锁、可以继续：请联系工作台的管理员。');
    expect(host.textContent).not.toContain('邀请');
  });

  it('说明页之前可以放邀请的落地卡片（ADMIN-US-245）：卡片在说明之上，粘贴框在说明之下，卸载时都清掉', () => {
    const lead = document.createElement('section');
    lead.dataset['testid'] = 'invite-card';
    const extra = document.createElement('div');
    extra.dataset['testid'] = 'invite-paste-box';
    const { host, page, dispose } = mount('not-member', true, extra, lead);
    expect([...host.children].map(child => (child as HTMLElement).dataset['testid'])).toEqual([
      'invite-card',
      'space-unavailable'
    ]);
    expect(page.lastElementChild).toBe(extra);
    dispose();
    expect(host.children).toHaveLength(0);
  });

  it('无权访问：写明已不是工作台的成员，不再给出回到空间列表的入口', () => {
    const { page, find } = mount('no-access');
    expect(page.dataset['reason']).toBe('no-access');
    expect(page.textContent).toContain('无权访问');
    expect(page.textContent).toContain('你已不是这个工作台的成员');
    expect(find('space-unavailable-to-spaces')).toBeNull();
  });

  it('被移出后的无权访问页带说明 space-left-notice（ADMIN-US-233 AC#4）：写明已不是成员、此设备保留并锁定的未推送项数、当时未保存的输入没有保留，以及重新被邀请加入后解锁', () => {
    const host = document.createElement('div');
    mountSpaceUnavailable(host, {
      reason: 'no-access',
      actions: { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() },
      events: new EventTarget(),
      left: { unpushed: 2, inputLost: true, reason: 'removed' }
    });
    const notice = host.querySelector<HTMLElement>('[data-testid="space-left-notice"]')!;
    expect(notice.dataset).toMatchObject({ reason: 'removed', unpushed: '2' });
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('你已不是工作台的成员');
    expect(notice.textContent).toContain('此设备保留并锁定了 2 项未推送的修改');
    expect(notice.textContent).toContain('表单里未保存的输入没有保留');
    expect(notice.textContent).toContain('重新被邀请加入后，这些修改解锁、可以继续');
    // 刷新之后（不是这一次被移出）：不写未保存的输入
    const again = document.createElement('div');
    mountSpaceUnavailable(again, {
      reason: 'no-access',
      actions: { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() },
      events: new EventTarget(),
      left: { unpushed: 0, inputLost: false, reason: 'removed' }
    });
    const quiet = again.querySelector<HTMLElement>('[data-testid="space-left-notice"]')!;
    expect(quiet.dataset['unpushed']).toBe('0');
    expect(quiet.textContent).not.toContain('未保存的输入');
    expect(quiet.textContent).not.toContain('保留并锁定');
    // 账号菜单没有登记「此设备上的数据」时没有那条出路
    expect(notice.querySelector('[data-testid="space-left-device-data"]')).toBeNull();
  });
  it('主动退出之后（ADMIN-US-272 AC#2）：同一张说明 data-reason="left"，写明你已退出工作台、账号仍登录与此设备保留的未推送项数，不写被移出', () => {
    const host = document.createElement('div');
    mountSpaceUnavailable(host, {
      reason: 'no-access',
      actions: { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() },
      events: new EventTarget(),
      left: { unpushed: 2, inputLost: false, reason: 'left' }
    });
    const notice = host.querySelector<HTMLElement>('[data-testid="space-left-notice"]')!;
    expect(notice.dataset).toMatchObject({ reason: 'left', unpushed: '2' });
    expect(notice.textContent).toContain('你已退出工作台，账号仍保持登录。');
    expect(notice.textContent).toContain('此设备保留并锁定了 2 项未推送的修改');
    expect(notice.textContent).not.toContain('被移出');
    expect(notice.textContent).not.toContain('未保存的输入');
  });
  it('无权访问页给出第二条出路：到「此设备上的数据」移除这份副本，点入口打开账号菜单登记的对话框（ADMIN-US-233 AC#4）', () => {
    const open = vi.fn();
    const unregister = registerDeviceDataOpener(open);
    const host = document.createElement('div');
    mountSpaceUnavailable(host, {
      reason: 'no-access',
      actions: { signIn: vi.fn(), retry: vi.fn(), reload: vi.fn() },
      events: new EventTarget(),
      left: { unpushed: 2, inputLost: false, reason: 'removed' }
    });
    const entry = host.querySelector<HTMLElement>('[data-testid="space-left-device-data"]')!;
    expect(entry.closest('[data-testid="space-left-notice"]')?.textContent).toContain(
      '到「此设备上的数据」移除这份副本'
    );
    entry.click();
    expect(open).toHaveBeenCalledOnce();
    unregister();
  });
  it('离线且此设备没有完成首次载入：写明首次进入需要联网', () => {
    const { page } = mount('offline-first-entry', false);
    expect(page.textContent).toContain('首次进入需要联网');
  });

  it('工作台副本已从此设备移除（ADMIN-US-234 AC#5、AC#6）：写明副本已移除、不自动重新载入，给出「重新载入」', () => {
    const { page, find, actions } = mount('removed');
    expect(page.dataset['reason']).toBe('removed');
    expect(page.textContent).toContain('此设备上的工作台副本已移除');
    expect(actions.reload).not.toHaveBeenCalled();
    find('space-unavailable-reload')!.click();
    expect(actions.reload).toHaveBeenCalledOnce();
  });

  it('首次载入失败：给出重试', () => {
    const { find, actions } = mount('load-failed');
    find('space-unavailable-retry')!.click();
    expect(actions.retry).toHaveBeenCalledOnce();
  });

  it('已锁定：离线时登录入口可聚焦但停用并写明需要联网，恢复联网后不刷新即可用', async () => {
    const { find, actions, events, state, dispose } = mount('locked', false);
    const signIn = find('space-unavailable-sign-in') as HTMLButtonElement;
    expect(signIn.getAttribute('aria-disabled')).toBe('true');
    expect(find('space-unavailable-offline-note')!.hidden).toBe(false);
    signIn.click();
    expect(actions.signIn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(signIn.disabled).toBe(false));
    state.online = true;
    events.dispatchEvent(new Event('online'));
    expect(signIn.getAttribute('aria-disabled')).toBe('false');
    expect(find('space-unavailable-offline-note')!.hidden).toBe(true);
    signIn.click();
    expect(actions.signIn).toHaveBeenCalledOnce();
    dispose();
  });
});
