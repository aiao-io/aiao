import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPageSlot, pageStatusSlot } from './page-slot.js';
import { ShellLocationSignal } from './shell-location.js';
import {
  mountBranchSlot,
  mountNotificationsSlot,
  mountPresenceSlot,
  mountStatusSlot,
  mountSyncSlot,
  type SyncSlotModule,
  type SyncSlotOptions
} from './sync-slot.js';

const space = {
  kind: 'space' as const,
  teamId: 't',
  appId: 'a',
  name: '工作台',
  role: null,
  permissions: [],
  loading: false,
  databaseConnected: true
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
beforeEach(() => vi.stubGlobal('document', new Window().document));
afterEach(() => vi.unstubAllGlobals());

function setup(mount: typeof mountSyncSlot = mountSyncSlot, extra: SyncSlotOptions = {}) {
  const signal = new ShellLocationSignal();
  const unmountGroup = vi.fn();
  const unmountChip = vi.fn();
  const unmountStatus = vi.fn();
  const unmountBell = vi.fn();
  const unmountPresence = vi.fn();
  const controller = {};
  const module: SyncSlotModule = {
    mountSyncGroup: vi.fn(() => unmountGroup),
    mountPresence: vi.fn(() => unmountPresence),
    mountBranchChip: vi.fn(() => unmountChip),
    mountSyncStatus: vi.fn(() => unmountStatus),
    mountNotifications: vi.fn(() => unmountBell),
    defaultSyncWorkbench: vi.fn(() => ({ controller: () => controller }) as never)
  };
  const load = vi.fn(async () => module);
  const host = document.createElement('div') as unknown as HTMLElement;
  const navigate = vi.fn();
  const dispose = mount(host, { signal, load, navigate, ...extra });
  return {
    signal,
    module,
    load,
    navigate,
    unmountGroup,
    unmountChip,
    unmountStatus,
    unmountBell,
    unmountPresence,
    controller,
    host,
    dispose
  };
}

describe('同步部件的槽位（ADMIN-US-227；ADMIN-US-249 候选阶段 D：分支与状态进底部状态栏）', () => {
  it('本机数据时不导入主入口、不挂部件', async () => {
    const { load } = setup();
    await flush();
    expect(load).not.toHaveBeenCalled();
  });

  it('同步槽位只挂同步组：工作台载入后挂上，位置变化不重复挂，回到本机数据时卸载', async () => {
    const { signal, load, module, navigate, unmountGroup, host } = setup();
    signal.set(space);
    await flush();
    expect(load).toHaveBeenCalledOnce();
    expect(module.mountSyncGroup).toHaveBeenCalledOnce();
    expect(module.mountPresence).not.toHaveBeenCalled();
    expect(module.mountNotifications).not.toHaveBeenCalled();
    expect(module.mountBranchChip).not.toHaveBeenCalled();
    const [groupHost, options] = vi.mocked(module.mountSyncGroup).mock.calls[0]!;
    expect(host.firstElementChild!.contains(groupHost)).toBe(true);
    expect(options.navigate).toBe(navigate);
    signal.set({ ...space, role: 'editor' });
    await flush();
    expect(module.mountSyncGroup).toHaveBeenCalledOnce();
    signal.set({ kind: 'local' });
    expect(unmountGroup).toHaveBeenCalledOnce();
    expect(host.children).toHaveLength(0);
  });

  it('在线成员槽位（ADMIN-US-265 AC#5）：只在工作台里挂上，取内核持有的控制器；回到本机数据时卸载', async () => {
    const presence = setup(mountPresenceSlot);
    await flush();
    expect(presence.load).not.toHaveBeenCalled();
    presence.signal.set(space);
    await flush();
    expect(presence.module.mountPresence).toHaveBeenCalledOnce();
    expect(presence.module.mountSyncGroup).not.toHaveBeenCalled();
    const [presenceHost, options] = vi.mocked(presence.module.mountPresence).mock.calls[0]!;
    expect(presence.host.firstElementChild!.contains(presenceHost)).toBe(true);
    expect(options.controller).toBe(presence.controller);
    presence.signal.set({ kind: 'local' });
    expect(presence.unmountPresence).toHaveBeenCalledOnce();
    expect(presence.host.children).toHaveLength(0);
  });

  it('状态栏左侧槽位挂分支芯片，右侧槽位挂状态标识与上次检查时间；同样只在工作台里', async () => {
    const branch = setup(mountBranchSlot);
    const status = setup(mountStatusSlot);
    for (const slot of [branch, status]) slot.signal.set(space);
    await flush();
    expect(branch.module.mountBranchChip).toHaveBeenCalledOnce();
    // 分支菜单里的主动作（ADMIN-US-262）打开变更请求页要用应用的导航
    expect(vi.mocked(branch.module.mountBranchChip).mock.calls[0]![1].navigate).toBe(branch.navigate);
    expect(branch.module.mountSyncGroup).not.toHaveBeenCalled();
    expect(status.module.mountSyncStatus).toHaveBeenCalledOnce();
    expect(status.module.mountBranchChip).not.toHaveBeenCalled();
    for (const slot of [branch, status]) slot.signal.set({ kind: 'local' });
    expect(branch.unmountChip).toHaveBeenCalledOnce();
    expect(status.unmountStatus).toHaveBeenCalledOnce();
  });

  it('状态栏右侧的连接点排在状态标识之前、并排在同一个扩展位里，随副本开关变色，离开工作台后移除（2026-12-10 拍板：连接点从左侧移来）', async () => {
    const { signal, host, module, dispose } = setup(mountStatusSlot);
    const dot = () => host.querySelector<HTMLElement>('[data-testid="database-connection-status"]');
    expect(dot()).toBeNull();
    signal.set({ ...space, loading: true, databaseConnected: false });
    expect(dot()?.classList.contains('status-error')).toBe(true);
    expect(dot()?.title).toBe('数据库未连接');
    expect(module.mountSyncStatus).not.toHaveBeenCalled();
    signal.set(space);
    await flush();
    expect(dot()?.classList.contains('status-success')).toBe(true);
    expect(dot()?.title).toBe('数据库已连接');
    expect(dot()?.getAttribute('aria-label')).toBe('数据库已连接');
    const [first, second] = [...host.children];
    expect(first).toBe(dot());
    expect(second?.contains(vi.mocked(module.mountSyncStatus).mock.calls[0]![0])).toBe(true);
    signal.set({ ...space, databaseConnected: false });
    expect(dot()?.title).toBe('数据库未连接');
    signal.set({ kind: 'local' });
    expect(dot()).toBeNull();
    signal.set(space);
    dispose();
    expect(host.childElementCount).toBe(0);
  });

  it('状态栏左侧的分支槽位只挂分支芯片，不再带连接点', async () => {
    const { signal, host, module } = setup(mountBranchSlot);
    const dot = () => host.querySelector('[data-testid="database-connection-status"]');
    signal.set({ ...space, loading: true, databaseConnected: false });
    expect(dot()).toBeNull();
    signal.set(space);
    await flush();
    expect(module.mountBranchChip).toHaveBeenCalledOnce();
    expect(dot()).toBeNull();
  });

  it('首次载入期间（载入中）不挂；导入回来时位置已变就不挂', async () => {
    const { signal, module } = setup();
    signal.set({ ...space, loading: true });
    await flush();
    expect(module.mountSyncGroup).not.toHaveBeenCalled();
    signal.set(space);
    signal.set({ kind: 'local' });
    await flush();
    expect(module.mountSyncGroup).not.toHaveBeenCalled();
  });

  it('卸载槽位时卸载部件，之后位置变化不再挂', async () => {
    const { signal, module, unmountGroup, dispose } = setup();
    signal.set(space);
    await flush();
    dispose();
    expect(unmountGroup).toHaveBeenCalledOnce();
    signal.set({ kind: 'local' });
    signal.set(space);
    await flush();
    expect(module.mountSyncGroup).toHaveBeenCalledOnce();
  });

  it('通知铃铛槽位（ADMIN-US-265）：只在工作台里挂上，取内核持有的控制器并跟随它的变化；回到本机数据时卸载', async () => {
    const bell = setup(mountNotificationsSlot);
    const controller = {};
    const subscribe = vi.fn(() => () => undefined);
    vi.mocked(bell.module.defaultSyncWorkbench).mockReturnValue({ controller: () => controller, subscribe } as never);
    await flush();
    expect(bell.module.mountNotifications).not.toHaveBeenCalled();
    bell.signal.set(space);
    await flush();
    expect(bell.module.mountNotifications).toHaveBeenCalledOnce();
    expect(bell.module.mountSyncGroup).not.toHaveBeenCalled();
    const options = vi.mocked(bell.module.mountNotifications).mock.calls[0][1];
    expect(options.workbench.controller()).toBe(controller);
    expect(options.navigate).toBe(bell.navigate);
    options.workbench.subscribe(() => undefined);
    expect(subscribe).toHaveBeenCalledOnce();
    bell.signal.set({ kind: 'local' });
    expect(bell.unmountBell).toHaveBeenCalledOnce();
  });
});

describe('当前页面状态栏插槽', () => {
  it('允许先提供内容再挂载，上一页卸载不会清掉下一页', () => {
    const slot = createPageSlot();
    const first = document.createElement('span');
    const second = document.createElement('span');
    const releaseFirst = slot.show(first);
    const host = document.createElement('div');
    const detach = slot.attach(host);
    expect(host.firstChild).toBe(first);
    const releaseSecond = slot.show(second);
    releaseFirst();
    expect(host.firstChild).toBe(second);
    detach();
    expect(host.childElementCount).toBe(0);
    const next = document.createElement('div');
    slot.attach(next);
    expect(next.firstChild).toBe(second);
    releaseSecond();
    expect(next.childElementCount).toBe(0);
  });

  it('当前页状态显示在工作台底栏右侧，卸载页面后保留连接状态', async () => {
    const { signal, host, dispose } = setup(mountStatusSlot);
    const node = document.createElement('span');
    const release = pageStatusSlot.show(node);
    signal.set(space);
    await flush();
    expect(host.contains(node)).toBe(true);
    release();
    expect(host.contains(node)).toBe(false);
    expect(host.querySelector('[data-testid="database-connection-status"]')).not.toBeNull();
    dispose();
  });
});
