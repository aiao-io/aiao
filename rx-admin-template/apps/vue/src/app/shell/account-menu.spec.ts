import { appLocalData, type AccountMenuOptions } from '@aiao/rx-collaboration/auth';
import type { I18n } from '@aiao/rx-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { createOrderDatabase } from '../rx/order-database';
import { createTeamDatabase } from '../rx/team-database';
import AccountMenu from './account-menu.vue';

const mocks = vi.hoisted(() => ({
  shell: { i18n: undefined as unknown as I18n, navigate: vi.fn<(url: string) => void>() },
  dispose: vi.fn<() => void>(),
  mount: vi.fn<(host: HTMLElement, options: AccountMenuOptions) => () => void>()
}));

vi.mock('@aiao/rx-collaboration/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rx-collaboration/auth')>()),
  mountAccount: mocks.mount
}));
vi.mock('./workbench-shell', () => ({ workbenchShell: mocks.shell }));

/** 取最近一次挂载收到的宿主元素与选项。 */
function lastMount(): { host: HTMLElement; options: AccountMenuOptions } {
  const call = mocks.mount.mock.lastCall;
  if (!call) throw new Error('账号菜单尚未挂载');
  return { host: call[0], options: call[1] };
}

describe('顶栏的账号菜单（ADMIN-US-237 AC#12）', () => {
  let container: HTMLElement;
  let app: App | undefined;

  /** 挂载账号菜单；`sidebar` 为侧栏模式。 */
  async function mountMenu(sidebar = false): Promise<void> {
    app = createApp({ render: () => h(AccountMenu, { sidebar }) });
    app.mount(container);
    await nextTick();
  }

  beforeEach(() => {
    container = document.body.appendChild(document.createElement('div'));
    mocks.shell.i18n = createWorkbenchI18n();
    mocks.shell.navigate.mockReset();
    mocks.mount.mockReset().mockReturnValue(mocks.dispose);
    mocks.dispose.mockReset();
  });
  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
    mocks.shell.i18n.destroy();
  });

  it('本机工作台库已下线（ADMIN-US-267）：「此设备上的数据」只给工作台库的移除入口，没有本机数据的入口', async () => {
    await mountMenu();
    const { options } = lastMount();
    expect(Object.keys(options)).not.toContain('localDataPath');
    // 订单库（ADMIN-US-284 AC#12）由本模块登记成应用自己的本机数据，与工作台副本一起移除：两个工厂都按需加载，交出的就是本应用的工厂
    expect(Object.keys(options.deviceData ?? {})).toEqual(['teamDatabase']);
    expect(await options.deviceData!.teamDatabase!()).toBe(createTeamDatabase);
    const [orders] = appLocalData();
    expect(orders.key).toBe('orders');
    expect(await orders.database!()).toBe(createOrderDatabase);
  });

  it('侧栏模式：placement 是 sidebar，触发器带侧栏样式', async () => {
    await mountMenu(true);
    expect(lastMount().options.placement).toBe('sidebar');
    expect(lastMount().host.classList.contains('workbench-account-trigger')).toBe(true);
  });

  it('顶栏模式（缺省）：placement 是 header，触发器没有侧栏样式', async () => {
    await mountMenu();
    expect(lastMount().options.placement).toBe('header');
    expect(lastMount().host.classList.contains('workbench-account-trigger')).toBe(false);
  });

  it('跳转经外壳，当前地址取浏览器的路径、查询与片段', async () => {
    await mountMenu();
    const { options } = lastMount();
    options.navigate('/login?redirect=%2F');
    expect(mocks.shell.navigate).toHaveBeenCalledWith('/login?redirect=%2F');
    expect(options.currentUrl()).toBe(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  });

  it('卸载时释放菜单', async () => {
    await mountMenu();
    app!.unmount();
    app = undefined;
    expect(mocks.dispose).toHaveBeenCalledTimes(1);
  });
});
