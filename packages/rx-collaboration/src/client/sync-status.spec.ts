import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncActivity } from './activity-log.js';
import { mountSyncStatus, syncStatusFacts, syncStatusText } from './sync-status.js';
import type { SyncWorkbenchState } from './sync-workbench.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

/** 只含状态部件读到的键的内核替身。 */
function source(initial: Partial<SyncWorkbenchState>, activity: readonly SyncActivity[] = []) {
  const listeners = new Set<() => void>();
  let state = { running: null, session: 'active', online: true, checkedAt: null, ...initial } as SyncWorkbenchState;
  return {
    relogin: vi.fn(),
    activity: () => activity,
    get state() {
      return state;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: Partial<SyncWorkbenchState>) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    }
  };
}

describe('底部状态栏的同步状态（ADMIN-US-227；ADMIN-US-249 AC#26）', () => {
  it('状态标识按优先级表取一个：会话已过期 → 离线 → 同步中 → 在线（ADMIN-US-232）', () => {
    expect(syncStatusText({ running: 'pull', session: 'active', online: true })).toBe('同步中');
    expect(syncStatusText({ running: null, session: 'expired', online: false })).toBe('会话已过期');
    expect(syncStatusText({ running: 'push', session: 'expired', online: false })).toBe('会话已过期');
    expect(syncStatusText({ running: null, session: 'active', online: false })).toBe('离线');
    expect(syncStatusText({ running: 'pull', session: 'active', online: false })).toBe('离线');
    expect(syncStatusText({ running: null, session: 'active', online: true })).toBe('在线');
  });

  it('其余同时成立的事实进读屏描述，不替换文字：会话已过期且离线写明重新登录需要先联网；同步中写明推送还是拉取', () => {
    expect(syncStatusFacts({ running: null, session: 'expired', online: false })).toEqual([
      '当前离线，重新登录需要先联网'
    ]);
    expect(syncStatusFacts({ running: 'push', session: 'active', online: true })).toEqual(['正在推送']);
    expect(syncStatusFacts({ running: 'pull', session: 'active', online: true })).toEqual(['正在拉取']);
    expect(syncStatusFacts({ running: null, session: 'active', online: true })).toEqual([]);
  });

  it('会话已过期（AC#6）：文字是「会话已过期」，读屏描述写明离线、需要先联网；「重新登录」保留、可聚焦，离线时 aria-disabled 并读出原因、点击不执行；联网后点它清除本机会话', () => {
    const host = document.createElement('div') as unknown as HTMLElement;
    document.body.append(host);
    const workbench = source({ session: 'expired', online: false });
    mountSyncStatus(host, { workbench });
    const status = host.querySelector<HTMLElement>('[data-testid="sync-status"]')!;
    expect(status.textContent).toBe('会话已过期');
    expect(status.textContent).not.toMatch(/\d/);
    const description = host.querySelector(`#${status.getAttribute('aria-describedby')}`)!;
    expect(description.textContent).toBe('当前离线，重新登录需要先联网');
    const relogin = host.querySelector<HTMLButtonElement>('[data-testid="sync-relogin"]')!;
    expect(relogin.disabled).toBe(false);
    expect(relogin.getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector(`#${relogin.getAttribute('aria-describedby')}`)?.textContent).toBe(
      '需要先联网才能重新登录'
    );
    relogin.focus();
    relogin.click();
    expect(workbench.relogin).not.toHaveBeenCalled();
    // 重绘后焦点仍在「重新登录」上
    workbench.set({ checkedAt: Date.now() });
    expect(document.activeElement?.getAttribute('data-testid')).toBe('sync-relogin');
    workbench.set({ online: true });
    expect(host.querySelector('[data-testid="sync-relogin"]')).not.toBeNull();
    host.querySelector<HTMLButtonElement>('[data-testid="sync-relogin"]')!.click();
    expect(workbench.relogin).toHaveBeenCalledOnce();
    workbench.set({ session: 'active' });
    expect(host.querySelector('[data-testid="sync-relogin"]')).toBeNull();
  });

  it('有修改长期未推送（ADMIN-US-234 AC#8）：状态文字不变，读屏描述带上同一条提醒', () => {
    const host = document.createElement('div') as unknown as HTMLElement;
    const workbench = { ...source({}), stale: { count: 3, days: 9, taskId: 'a' } };
    mountSyncStatus(host, { workbench });
    const status = host.querySelector<HTMLElement>('[data-testid="sync-status"]')!;
    expect(status.textContent).toBe('在线');
    const described = host.querySelector(`[id="${status.getAttribute('aria-describedby')}"]`);
    expect(described?.textContent).toContain('有 3 项修改已在此设备上停留 9 天未推送');
  });

  it('状态标识是 role="status"，跟随内核不刷新即变；检查过之后上次检查时间不常驻，悬停状态标识才显示（悬停提示），读屏文字与时间戳仍在；卸载后清空', () => {
    const host = document.createElement('div') as unknown as HTMLElement;
    const workbench = source({});
    const dispose = mountSyncStatus(host, { workbench });
    const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
    expect(q('sync-status')!.getAttribute('role')).toBe('status');
    expect(q('sync-status')!.textContent).toBe('在线');
    // 还没检查过：没有悬停提示，也没有上次检查时间
    expect(q('sync-checked-at')).toBeNull();
    expect(q('sync-status-group')!.title).toBe('');
    const at = Date.now() - 60_000;
    workbench.set({ online: false, checkedAt: at });
    expect(q('sync-status')!.textContent).toBe('离线');
    // 悬停提示在状态标识的容器上，状态标识自己的文字与可访问名称不被它改写
    expect(q('sync-status-group')!.contains(q('sync-status'))).toBe(true);
    expect(q('sync-status-group')!.title).toContain('上次检查：');
    expect(q('sync-status')!.title).toBe('');
    expect(q('sync-status')!.textContent).toBe('离线');
    // 读屏文字仍在、不占状态栏的位置（sr-only），时间戳属性照旧供用例核对
    expect(q('sync-checked-at')!.textContent).toBe(q('sync-status-group')!.title);
    expect(q('sync-checked-at')!.classList.contains('sr-only')).toBe(true);
    expect(q('sync-checked-at')!.dataset['checkedAt']).toBe(new Date(at).toISOString());
    dispose();
    expect(host.childElementCount).toBe(0);
    workbench.set({ online: true });
    expect(host.childElementCount).toBe(0);
  });

  it('悬停提示在悬停的那一刻按当时的时间重算「多久以前」：内核长时间没有状态变化（没有重绘）也不显示过期的时间', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
      const host = document.createElement('div') as unknown as HTMLElement;
      const workbench = source({ checkedAt: Date.now() - 60_000 });
      const dispose = mountSyncStatus(host, { workbench });
      const group = host.querySelector<HTMLElement>('[data-testid="sync-status-group"]')!;
      const before = group.title;
      expect(before).toContain('上次检查：');
      // 半小时过去了，没有任何状态变化；没悬停时提示不动
      vi.setSystemTime(new Date('2026-12-10T08:30:00Z'));
      expect(group.title).toBe(before);
      group.dispatchEvent(new window.Event('pointerenter') as unknown as Event);
      expect(group.title).toContain('上次检查：');
      expect(group.title).not.toBe(before);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });
  describe('推拉记录入口（最近活动，2026-12-11 用户拍板从历史页签移到状态栏）', () => {
    const entries: SyncActivity[] = [
      {
        at: Date.UTC(2026, 11, 2, 9, 5),
        command: 'push',
        kind: 'failure',
        count: 3,
        branch: '调整报价',
        message: '推送没有完成：服务暂时不可用'
      },
      {
        at: Date.UTC(2026, 11, 2, 9, 0),
        command: 'pull',
        kind: 'success',
        count: 2,
        branch: '',
        message: '已拉取 2 个主干版本'
      }
    ];

    it('状态栏有「推拉记录」按钮，点开是只读对话框：按最新在前列出每一轮，失败写明原因；关闭后对话框移除', () => {
      const host = document.createElement('div') as unknown as HTMLElement;
      document.body.append(host);
      mountSyncStatus(host, { workbench: source({}, entries) });
      const open = host.querySelector<HTMLButtonElement>('[data-testid="sync-activity-open"]')!;
      expect(open.getAttribute('aria-haspopup')).toBe('dialog');
      expect(document.querySelector('[data-testid="sync-activity-dialog"]')).toBeNull();
      open.click();
      const dialog = document.querySelector<HTMLElement>('[data-testid="sync-activity-dialog"]')!;
      const rows = [...dialog.querySelectorAll<HTMLElement>('[data-testid="my-changes-activity-row"]')];
      expect(rows.map(row => [row.dataset['command'], row.dataset['kind']])).toEqual([
        ['push', 'failure'],
        ['pull', 'success']
      ]);
      expect(rows[0].textContent).toContain('3 条记录');
      expect(rows[0].textContent).toContain('服务暂时不可用');
      expect(rows[1].textContent).toContain('主干');
      document.querySelector<HTMLElement & { close(): void }>('ui-dialog')!.close();
      expect(document.querySelector('ui-dialog')).toBeNull();
    });

    it('还没有记录：对话框写明「还没有推送、拉取或检查更新的记录」', () => {
      const host = document.createElement('div') as unknown as HTMLElement;
      document.body.append(host);
      mountSyncStatus(host, { workbench: source({}) });
      host.querySelector<HTMLButtonElement>('[data-testid="sync-activity-open"]')!.click();
      expect(document.querySelector('[data-testid="sync-activity-dialog"]')?.textContent).toContain(
        '还没有推送、拉取或检查更新的记录'
      );
    });

    it('状态随一轮开始与结束变化时「推拉记录」与「重新登录」仍是原来的元素：按下与松开之间的发布不吞掉点击', () => {
      const host = document.createElement('div') as unknown as HTMLElement;
      document.body.append(host);
      const workbench = source({ session: 'expired' }, entries);
      mountSyncStatus(host, { workbench });
      const q = (testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
      const open = q('sync-activity-open');
      const relogin = q('sync-relogin');
      const group = q('sync-status-group');
      if (!open || !relogin) throw new Error('没有「推拉记录」或「重新登录」');
      workbench.set({ running: 'check' });
      workbench.set({ running: null, checkedAt: Date.now(), online: false });
      expect(q('sync-activity-open')).toBe(open);
      expect(q('sync-relogin')).toBe(relogin);
      expect(q('sync-status-group')).toBe(group);
      expect(relogin.getAttribute('aria-disabled')).toBe('true');
      workbench.set({ online: true });
      expect(relogin.hasAttribute('aria-disabled')).toBe(false);
      expect(relogin.hasAttribute('aria-describedby')).toBe(false);
      expect(relogin.title).toBe('');
      // 按下之后一轮开始（状态文字变成「同步中」），松开时仍落在同一个按钮上
      open.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }) as unknown as Event);
      workbench.set({ running: 'pull' });
      expect(q('sync-activity-open')).toBe(open);
      open.click();
      expect(document.querySelectorAll('[data-testid="sync-activity-dialog"]')).toHaveLength(1);
      document.querySelector<HTMLElement & { close(): void }>('ui-dialog')?.close();
    });

    it('内核没有记录能力时不显示入口', () => {
      const host = document.createElement('div') as unknown as HTMLElement;
      const workbench = source({});
      Reflect.deleteProperty(workbench, 'activity');
      mountSyncStatus(host, { workbench });
      expect(host.querySelector('[data-testid="sync-activity-open"]')).toBeNull();
    });
  });
});
