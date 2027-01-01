import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Identity } from '../model.js';
import type { Role } from '../roles.js';
import { answerTabs } from './account-channel.js';
import { mountAccount, type AccountMenuOptions } from './account-menu.js';
import { recordStock, registerStock } from './app-local-data.testing.js';
import { setBasePath } from './base-path.js';
import { workbenchDropper } from './device-copy.js';
import { deviceDataLogout } from './device-data-entry.js';
import type { ModalDialog } from './elements.js';
import { registerWorkbenchLeaver } from './leave-workbench-entry.js';
import { press, pressDown } from './press.testing.js';
import type { AuthSession } from './session.js';
import { ShellLocationSignal, type ShellLocation } from './shell-location.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { accountHub, memoryStorage } from './team.testing.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

const RuntimeEvent = globalThis.Event;
let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('KeyboardEvent', window.KeyboardEvent);
  vi.stubGlobal('Node', window.Node);
  // 「此设备上的数据」对话框把会话存储交给 device-copy（ADMIN-US-267）
  vi.stubGlobal('sessionStorage', window.sessionStorage);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
class FakeSession extends EventTarget {
  user: Identity | null = { id: 'alice', email: 'alice@example.test', verified: true };
  online = true;
  assertCanLogout = vi.fn();
  logoutAfterCheck = vi.fn(async () => this.logout());
  logout = vi.fn(async () => {
    this.user = null;
    this.dispatchEvent(new RuntimeEvent('change'));
  });
}
function setup(
  fake = new FakeSession(),
  location = new ShellLocationSignal(),
  current = '/dashboard?tab=1#top',
  storage = { ledger: memoryStorage(), intents: memoryStorage() },
  extra: Partial<AccountMenuOptions> = {}
) {
  const host = document.createElement('span');
  document.body.append(host);
  const navigate = vi.fn();
  const dispose = mountAccount(host, {
    session: fake as unknown as AuthSession,
    location,
    navigate,
    currentUrl: () => current,
    storage,
    ...extra,
    channel: extra.channel ?? (() => undefined),
    deviceData: extra.deviceData ?? { teamDatabase: async () => (() => undefined) as never }
  });
  const details = () => host.querySelector<HTMLDetailsElement>('details[data-testid="account-menu"]');
  const item = (name: string) => [...host.querySelectorAll('button')].find(node => node.textContent === name)!;
  return { host, fake, navigate, dispose, details, item };
}

/** 看得出翻没翻译的译文：词条前面加上 EN */
const english = (key: string) => key.replace('collaboration.', 'EN ');

describe('顶栏账号菜单', () => {
  it('未登录时是「登录」：带着当前地址去登录页', () => {
    const fake = new FakeSession();
    fake.user = null;
    const { item, navigate, details } = setup(fake);
    expect(details()).toBeNull();
    item('登录').click();
    expect(navigate).toHaveBeenCalledWith('/login?redirect=%2Fdashboard%3Ftab%3D1#top');
  });
  it('按住菜单里的一项时来了刷新：点击照常到达，松开之后换上新的内容', async () => {
    const { fake, host, details, dispose } = setup();
    details()!.open = true;
    const entry = () => host.querySelector<HTMLElement>('[data-testid="account-device-data"]');
    press(entry, '此设备上的数据', () => {
      fake.online = false;
      fake.dispatchEvent(new RuntimeEvent('change'));
      expect(details()!.textContent).toContain('已登录');
    });
    // 点到了：它先收起菜单
    expect(details()!.open).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(details()!.textContent).toContain('离线');
    dispose();
  });
  it('按住菜单项时换了账号：马上换成新账号的菜单，不把这次点击落到新账号上', () => {
    const { fake, item, details, dispose } = setup();
    pressDown(() => item('退出账号'), '退出账号');
    fake.user = { id: 'bob', email: 'bob@example.test', verified: true };
    fake.dispatchEvent(new RuntimeEvent('change'));
    expect(details()!.querySelector('summary')!.title).toBe('bob@example.test');
    dispose();
  });
  it('当前地址带邀请片段时点「登录」：令牌只在登录页地址的片段里，不进查询参数（ADMIN-US-245，RV-01a2355815957495acce9fc833226e2d）', () => {
    const fake = new FakeSession();
    fake.user = null;
    const { item, navigate } = setup(fake, undefined, '/space#join=%7B%22token%22%3A%22secret%22%7D');
    item('登录').click();
    const url = navigate.mock.calls[0]![0] as string;
    expect(url.split('#')[0]).toBe('/login?redirect=%2Fspace');
    expect(url.split('#')[0]).not.toMatch(/join|secret/);
    expect(url).toContain('#join=');
  });
  it('登录后顶栏只显示头像：可访问名称与悬停提示带邮箱，邮箱只给读屏；展开后有邮箱与退出账号，没有空间清单（D-26、D-25）', () => {
    const { details, item } = setup();
    const summary = details()!.querySelector('summary')!;
    expect(summary.getAttribute('aria-label')).toBeNull();
    expect(summary.textContent).toBe('账号：Aalice@example.test');
    expect(summary.title).toBe('alice@example.test');
    expect(summary.querySelector('.avatar, [aria-hidden="true"]')?.textContent).toBe('A');
    // 头像之外的文字都只给读屏：顶栏上看得见的只有头像
    const visible = [...summary.children].filter(node => !node.classList.contains('sr-only'));
    expect(visible.map(node => node.textContent)).toEqual(['A']);
    expect(details()!.textContent).toContain('已登录');
    details()!.open = true;
    expect(details()!.querySelector('[data-testid="account-menu"] p')?.textContent).toBe('alice@example.test');
    expect(item('工作台')).toBeUndefined();
    expect(item('团队协作')).toBeUndefined();
    expect(item('退出账号')).toBeDefined();
  });
  it('宿主给出显示名（ADMIN-US-291 AC#16）：菜单里名字在前、邮箱在下，头像取名字的首字，可访问名称与悬停提示两样都有；名字变化时重绘，没有名字时只显示邮箱', () => {
    let name: string | null = '张三';
    let changed: () => void = () => undefined;
    const unsubscribe = vi.fn();
    const { details, dispose } = setup(undefined, undefined, undefined, undefined, {
      displayName: () => name,
      subscribeDisplayName: listener => {
        changed = listener;
        return unsubscribe;
      }
    });
    const summary = () => details()!.querySelector('summary')!;
    const lines = () =>
      [...details()!.querySelectorAll('[data-testid="account-menu"] p')].map(node => node.textContent);
    expect(summary().textContent).toBe('账号：张张三 · alice@example.test');
    expect(summary().title).toBe('张三 · alice@example.test');
    const visible = [...summary().children].filter(node => !node.classList.contains('sr-only'));
    expect(visible.map(node => node.textContent)).toEqual(['张']);
    /** 展开后菜单里的头像 */
    const face = () => details()!.querySelector('.size-10')!.textContent;
    expect(face()).toBe('张');
    expect(lines()).toEqual(['张三', 'alice@example.test', '已登录']);

    details()!.open = true;
    name = '李四';
    changed();
    expect(lines()).toEqual(['李四', 'alice@example.test', '已登录']);
    expect(details()!.open).toBe(true);

    for (const none of [null, '', '  ']) {
      name = none;
      changed();
      expect(lines()).toEqual(['alice@example.test', '已登录']);
      expect(summary().textContent).toBe('账号：Aalice@example.test');
      expect(face()).toBe('A');
    }
    dispose();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
  it('侧栏里直接看得见的是显示名，邮箱只给读屏；没有显示名时看得见的是邮箱（ADMIN-US-291 AC#16）', () => {
    const visible = (extra: Partial<AccountMenuOptions>) => {
      const { details, dispose } = setup(undefined, undefined, undefined, undefined, {
        placement: 'sidebar',
        ...extra
      });
      const summary = details()!.querySelector('summary')!;
      const text = [summary.querySelector('.workbench-account-name')!.textContent, summary.textContent];
      dispose();
      return text;
    };
    expect(visible({ displayName: () => '张三' })).toEqual(['张三', '账号：张张三 · alice@example.test']);
    expect(visible({})).toEqual(['alice@example.test', '账号：Aalice@example.test']);
  });
  it('显示名恰好是界面词条时也原样显示，不翻译（ADMIN-US-291 AC#16）', () => {
    const { details } = setup(undefined, undefined, undefined, undefined, {
      placement: 'sidebar',
      displayName: () => '已登录',
      translate: english
    });
    expect(details()!.querySelector('.workbench-account-name')!.textContent).toBe('已登录');
    const lines = [...details()!.querySelectorAll('[data-testid="account-menu"] p')].map(node => node.textContent);
    expect(lines).toEqual(['已登录', 'alice@example.test', 'EN 已登录']);
  });
  it('宿主给出链接（ADMIN-US-291 AC#17）：排在「此设备上的数据」之上，名字原样显示，点它收起菜单并应用内跳转；按着修饰键时交给浏览器；每次重绘重新读', () => {
    setBasePath('/admin/');
    try {
      let links = [
        { label: '我的账号', url: '/account?tab=profile' },
        { label: '退出账号', url: '/bye' }
      ];
      const fake = new FakeSession();
      const { host, details, navigate } = setup(fake, undefined, undefined, undefined, {
        links: () => links,
        translate: english
      });
      const rows = () => [...details()!.querySelectorAll('li')].map(node => node.textContent);
      const link = () => host.querySelector<HTMLAnchorElement>('[data-testid="account-link"]')!;
      expect(rows()).toEqual(['我的账号', '退出账号', 'EN 此设备上的数据', 'EN 退出账号']);
      expect(link().getAttribute('href')).toBe('/admin/account?tab=profile');

      details()!.open = true;
      const press = (init: MouseEventInit) => {
        const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init } as never);
        link().dispatchEvent(event as unknown as Event);
        return event.defaultPrevented;
      };
      expect(press({ metaKey: true })).toBe(false);
      expect(navigate).not.toHaveBeenCalled();
      expect(details()!.open).toBe(true);
      expect(press({})).toBe(true);
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/account?tab=profile');
      expect(details()!.open).toBe(false);

      links = [];
      fake.dispatchEvent(new RuntimeEvent('change'));
      expect(rows()).toEqual(['EN 此设备上的数据', 'EN 退出账号']);
    } finally {
      setBasePath('/');
    }
  });
  it('账号菜单提供此设备数据清理入口，但不再列出已下线的本机工作台库（ADMIN-US-267 AC#2）', () => {
    const { details, item, host } = setup();
    details()!.open = true;
    expect(host.querySelector('[data-testid="account-local-data"]')).toBeNull();
    expect(details()!.textContent).not.toContain('本机数据');
    expect(item('此设备上的数据')).toBeDefined();
    expect(item('退出账号')).toBeDefined();
  });
  it('离线时说明正在使用上次验证过的身份', () => {
    const fake = new FakeSession();
    fake.online = false;
    expect(setup(fake).details()!.textContent).toContain('离线 · 使用上次验证过的身份');
  });
  it('此设备有未推送修改时「退出账号」先弹确认（ADMIN-US-234 AC#1）：取消时会话不变；清理并退出才启动本机清理；先去推送记下第一条分支、到「我的修改」页，账号未退出', async () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    const ledger = new TaskLedger(storage.ledger);
    const entry = (taskId: string, unpushed: number, createdAt: number): TaskEntry => ({
      context: { userId: 'alice', teamId: 'team', appId: 'app', taskId },
      name: taskId === 'a' ? '分支甲' : '分支乙',
      nameSource: 'user',
      base: 'root',
      branchId: `task/${taskId}/1`,
      remoteHead: 'root',
      registered: true,
      createdAt,
      unpushed,
      behind: 0,
      uploads: [],
      locked: false,
      verifiedAt: 1
    });
    ledger.write(entry('a', 3, 1).context, () => entry('a', 3, 1));
    ledger.write(entry('b', 1, 2).context, () => entry('b', 1, 2));
    const { item, fake, navigate } = setup(undefined, undefined, undefined, storage);
    const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
    const press = (testid: string) => dialog()!.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!.click();
    item('退出账号').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.querySelectorAll('[data-testid="sign-out-confirm-row"]')).toHaveLength(2);
    press('sign-out-cancel');
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(fake.logout).not.toHaveBeenCalled();
    item('退出账号').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    press('sign-out-goto-push');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/my-changes'));
    expect(storage.intents.getItem('admin-collaboration-goto-push:alice')).toBe('a');
    expect(fake.logout).not.toHaveBeenCalled();
    item('退出账号').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    press('sign-out-anyway');
    await vi.waitFor(() => expect(fake.logout).toHaveBeenCalledOnce());
  });
  it('只有应用自己的本机数据里未推送的操作时也先弹退出确认：另起一行写明条数；先去推送到应用的页面（ADMIN-US-284 AC#12）', async () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    onTestFinished(registerStock());
    recordStock(storage.ledger, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    recordStock(storage.ledger, { userId: 'bob', teamId: 'team', appId: 'app' }, 5);
    const { item, fake, navigate } = setup(undefined, undefined, undefined, storage);
    const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
    item('退出账号').click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.querySelectorAll('[data-testid="sign-out-confirm-row"]')).toHaveLength(0);
    const stock = dialog()!.querySelector<HTMLElement>('[data-testid="sign-out-confirm-stock"]')!;
    expect(stock.dataset['unpushed']).toBe('2');
    expect(stock.textContent).toBe('库存：2 条未推送的盘点');
    dialog()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-goto-push"]')!.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/stock'));
    expect(storage.intents.getItem('admin-collaboration-goto-push:alice')).toBeNull();
    expect(fake.logout).not.toHaveBeenCalled();
  });
  it('浏览器已断网而全局会话的快照还停在在线：退出确认按此刻判定，写明离线、「先去推送」停用（ADMIN-US-234 AC#1）', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    const ledger = new TaskLedger(storage.ledger);
    const entry: TaskEntry = {
      context: { userId: 'alice', teamId: 'team', appId: 'app', taskId: 'a' },
      name: '分支甲',
      nameSource: 'user',
      base: 'root',
      branchId: 'task/a/1',
      remoteHead: 'root',
      registered: true,
      createdAt: 1,
      unpushed: 1,
      behind: 0,
      uploads: [],
      locked: false,
      verifiedAt: 1
    };
    ledger.write(entry.context, () => entry);
    const { item } = setup(undefined, undefined, undefined, storage);
    item('退出账号').click();
    const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.textContent).toContain('当前离线，不能推送');
    expect(dialog()!.querySelector('[data-testid="sign-out-goto-push"]')!.getAttribute('aria-disabled')).toBe('true');
  });
  it('此设备没有未推送修改：不弹退出确认，先自动清理本机数据再退出', async () => {
    const { item, fake } = setup();
    item('退出账号').click();
    await vi.waitFor(() => expect(fake.logoutAfterCheck).toHaveBeenCalledOnce());
    expect(fake.assertCanLogout).toHaveBeenCalledOnce();
    expect(fake.logout).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="sign-out-confirm"]')).toBeNull();
    expect(document.querySelector('[data-testid="device-data"]')).toBeNull();
  });
  it('会话退出失败时保留清理进度并可从退出步骤重试', async () => {
    const fake = new FakeSession();
    fake.logoutAfterCheck.mockRejectedValueOnce(new Error('认证服务退出失败'));
    const { item } = setup(fake);
    item('退出账号').click();
    const step = () => document.querySelector<HTMLElement>('[data-testid="device-data-step"][data-step="logout"]');
    await vi.waitFor(() => expect(step()?.dataset['state']).toBe('failed'));
    expect(step()?.textContent).toContain('认证服务退出失败');
    expect(fake.logoutAfterCheck).toHaveBeenCalledOnce();
    document.querySelector<HTMLButtonElement>('[data-testid="device-data-retry"]')!.click();
    await vi.waitFor(() => expect(fake.logoutAfterCheck).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector('[data-testid="device-data"]')).toBeNull());
    expect(item('登录')).toBeDefined();
  });
  it('点在菜单外或按 Esc 收起', () => {
    const { details, host } = setup();
    details()!.open = true;
    document.body.dispatchEvent(new window.Event('click', { bubbles: true }) as unknown as Event);
    expect(details()!.open).toBe(false);
    details()!.open = true;
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(details()!.open).toBe(false);
  });
  it('焦点已经 Tab 出菜单（或重绘后落在 body 上）时 Esc 仍能收起，且不把焦点从别处抢回开关', () => {
    const { details, dispose } = setup();
    const outside = document.createElement('button');
    document.body.append(outside);
    details()!.open = true;
    outside.focus();
    outside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(details()!.open).toBe(false);
    expect(document.activeElement).toBe(outside);
    details()!.open = true;
    const item = details()!.querySelector<HTMLButtonElement>('ul button')!;
    item.focus();
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(details()!.open).toBe(false);
    expect(document.activeElement).toBe(details()!.querySelector('summary'));
    dispose();
    details()?.setAttribute('open', '');
    expect(() =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    ).not.toThrow();
  });
});

describe('账号菜单与键盘焦点（ADMIN-US-291 AC#18）', () => {
  /** 菜单前后各有一个按钮的页面；`tab` 像浏览器那样在按着 Tab 的时候移动焦点，`null` 是走出页面。 */
  function page(
    storage = { ledger: memoryStorage(), intents: memoryStorage() },
    extra: Partial<AccountMenuOptions> = {},
    location?: ShellLocationSignal
  ) {
    const before = document.createElement('button');
    document.body.append(before);
    const mounted = setup(undefined, location, undefined, storage, {
      ...extra,
      links: () => [{ label: '账户详情', url: '/account' }]
    });
    const after = document.createElement('button');
    document.body.append(after);
    const press = (type: string) =>
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key: 'Tab', bubbles: true }));
    const tab = (to: HTMLElement | null) => {
      press('keydown');
      if (to) to.focus();
      else (document.activeElement as HTMLElement).blur();
      press('keyup');
    };
    const summary = () => mounted.details()!.querySelector('summary')!;
    const open = () => mounted.details()!.open;
    const expand = () => {
      mounted.details()!.open = true;
      summary().focus();
    };
    return { ...mounted, before, after, tab, summary, open, expand };
  }
  const entries = (details: HTMLDetailsElement) => [...details.querySelectorAll<HTMLElement>('ul a, ul button')];

  it('在菜单里逐项移动时保持展开；从最后一项 Tab 出去、从开关 Shift+Tab 出去、走出页面时收起，焦点留在新的位置', () => {
    const { details, before, after, tab, summary, open, expand } = page();
    expand();
    for (const entry of entries(details()!)) {
      tab(entry);
      expect(open()).toBe(true);
    }
    tab(after);
    expect(open()).toBe(false);
    expect(document.activeElement).toBe(after);

    expand();
    tab(entries(details()!)[0]);
    tab(summary());
    expect(open()).toBe(true);
    tab(before);
    expect(open()).toBe(false);

    expand();
    tab(null);
    expect(open()).toBe(false);
  });
  it('不是 Tab 键带走的焦点不收起：重绘、切到别的窗口、按下菜单项时焦点落到外层容器', () => {
    const { details, after, tab, open, expand, fake } = page();
    expand();
    tab(entries(details()!)[0]);
    entries(details()!)[0].blur();
    expect(open()).toBe(true);
    entries(details()!)[0].focus();
    fake.dispatchEvent(new RuntimeEvent('change'));
    expect(open()).toBe(true);
    entries(details()!)[0].focus();
    after.focus();
    expect(open()).toBe(true);
    // 上一次 Tab 出去时松开按键在菜单外：再展开之后不能还当成按着 Tab
    expand();
    tab(after);
    expand();
    after.focus();
    expect(open()).toBe(true);
  });
  it('「退出账号」的确认框拿走焦点时菜单保持展开；取消或按 Esc 之后收起，焦点回到开关', async () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    onTestFinished(registerStock());
    recordStock(storage.ledger, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    const { details, item, tab, summary, open, expand } = page(storage);
    const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
    const cancel = () => dialog()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-cancel"]')!;
    for (const dismiss of [() => cancel().click(), () => dialog()!.close()]) {
      expand();
      tab(item('退出账号'));
      // 回车打开：确认框拿走焦点时回车还没松开
      item('退出账号').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      item('退出账号').click();
      await vi.waitFor(() => expect(document.activeElement).toBe(cancel()));
      expect(open()).toBe(true);
      dismiss();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(summary()));
      expect(details()!.open).toBe(false);
    }
  });
  it('取消退出时只有菜单还开着才把焦点交回开关：从别处换用账号、或等待询问时已经 Tab 走开的，焦点回到原来的地方', async () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    onTestFinished(registerStock());
    recordStock(storage.ledger, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    const hub = accountHub();
    const { item, tab, after, expand } = page(storage, { channel: () => hub.open(), askWait: 20 });
    const dialog = () => document.querySelector<ModalDialog>('[data-testid="sign-out-confirm"]');
    const dismiss = async () => {
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      dialog()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-cancel"]')!.click();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(after));
    };
    after.focus();
    void deviceDataLogout()!();
    await dismiss();

    expand();
    tab(item('退出账号'));
    item('退出账号').click();
    tab(after);
    await dismiss();
  });
  it('退出被拦下时菜单重新展开写明原因，等待检查时已经 Tab 走开的也看得到（退出账号与退出工作台）', async () => {
    const hub = accountHub();
    answerTabs(hub.open(), 'tab-2', { state: () => ({ workbench: true, unsaved: true, path: '/workbench/entities' }) });
    const signal = new ShellLocationSignal();
    signal.set({
      kind: 'space',
      teamId: 'team',
      appId: 'assets',
      name: '工作台甲',
      role: 'viewer',
      permissions: [],
      loading: false,
      databaseConnected: true
    });
    const { details, item, tab, after, open, expand } = page(
      undefined,
      { channel: () => hub.open(), askWait: 20 },
      signal
    );
    let answer: (reason: string) => void = () => undefined;
    const unregister = registerWorkbenchLeaver(() => new Promise<string>(resolve => (answer = resolve)));
    for (const [name, reason, settle] of [
      ['退出账号', '/workbench/entities', () => undefined],
      ['退出工作台', '有待确认的请求', () => answer('有待确认的请求')]
    ] as const) {
      expand();
      tab(item(name));
      item(name).click();
      tab(after);
      expect(open()).toBe(false);
      settle();
      await vi.waitFor(() => expect(details()!.textContent).toContain(reason));
      expect(open()).toBe(true);
      expect(document.activeElement).toBe(after);
    }
    unregister();
  });
  it('菜单重绘时焦点原本在菜单里的回到开关，之后 Tab 走开照样收起；焦点在别处时不动', () => {
    const { details, before, after, tab, summary, open, expand, fake } = page();
    expand();
    tab(entries(details()!)[1]);
    fake.dispatchEvent(new RuntimeEvent('change'));
    expect(open()).toBe(true);
    expect(document.activeElement).toBe(summary());
    tab(before);
    expect(open()).toBe(false);
    after.focus();
    fake.dispatchEvent(new RuntimeEvent('change'));
    expect(document.activeElement).toBe(after);
  });
  it('点菜单项时菜单当场重绘，同一次点击不当作点在外面：写明的原因看得到', () => {
    const { item, open, expand, fake } = page();
    expand();
    item('退出账号').addEventListener('click', () => fake.dispatchEvent(new RuntimeEvent('change')));
    // 浏览器在派发时就定下事件经过的路径，happy-dom 到调用时才沿父节点算，这里按浏览器的来
    const click = new MouseEvent('click', { bubbles: true });
    const path: EventTarget[] = [];
    for (let node: Node | null = item('退出账号'); node; node = node.parentNode) path.push(node);
    vi.spyOn(click, 'composedPath').mockReturnValue(path);
    item('退出账号').dispatchEvent(click);
    expect(open()).toBe(true);
    document.body.click();
    expect(open()).toBe(false);
  });
  it('「此设备上的数据」的代码还没加载完时连按两次，只打开一个对话框', async () => {
    const { item } = page();
    item('此设备上的数据').click();
    item('此设备上的数据').click();
    const dialogs = () => document.querySelectorAll('[data-testid="device-data"]');
    await vi.waitFor(() => expect(dialogs().length).toBeGreaterThan(0));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(dialogs()).toHaveLength(1);
  });
  it('连按两次「退出账号」只弹一个确认框；关掉之后可以再退出', async () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    onTestFinished(registerStock());
    recordStock(storage.ledger, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    const hub = accountHub();
    const { item } = page(storage, { channel: () => hub.open(), askWait: 20 });
    const dialogs = () => document.querySelectorAll<ModalDialog>('[data-testid="sign-out-confirm"]');
    for (let round = 0; round < 2; round++) {
      item('退出账号').click();
      item('退出账号').click();
      await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(dialogs()).toHaveLength(1);
      dialogs()[0].querySelector<HTMLButtonElement>('[data-testid="sign-out-cancel"]')!.click();
      await vi.waitFor(() => expect(dialogs()).toHaveLength(0));
    }
  });
  it('卸载之后不再响应', () => {
    const { host, dispose, tab, after } = page();
    dispose();
    const leftover = document.createElement('details');
    const inner = document.createElement('button');
    leftover.append(inner);
    host.append(leftover);
    leftover.open = true;
    inner.focus();
    tab(after);
    expect(leftover.open).toBe(true);
  });
});

describe('账号菜单里的「我的角色」（ADMIN-US-241、契约 C12）', () => {
  /** 位置信号里的工作台：角色来自工作台本机库的授权快照，授权未知时为空。 */
  const workbench = (role: Role | null): ShellLocation => ({
    kind: 'space',
    teamId: 'team',
    appId: 'assets',
    name: '工作台甲',
    role,
    permissions: [],
    loading: false,
    databaseConnected: true
  });
  const roleRow = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="account-role"]');

  it('在工作台里显示我的角色，读位置信号里的授权快照；角色行在邮箱与登录状态之后，邮箱仍是菜单里第一行文字', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench('editor'));
    const { host, details } = setup(new FakeSession(), signal);
    expect(roleRow(host)?.textContent).toBe('我的角色：编辑者');
    expect(roleRow(host)?.dataset['role']).toBe('editor');
    expect(details()!.querySelector('p')?.textContent).toBe('alice@example.test');
    expect(details()!.textContent).toContain('已登录');
  });

  it('另一个标签页的表单有未保存的输入：退出被拦下并指出是哪个页面，不弹确认、不退出（ADMIN-US-234 AC#2）', async () => {
    const hub = accountHub();
    answerTabs(hub.open(), 'tab-2', { state: () => ({ workbench: true, unsaved: true, path: '/workbench/entities' }) });
    const { item, fake, details } = setup(undefined, undefined, undefined, undefined, {
      channel: () => hub.open(),
      askWait: 20
    });
    item('退出账号').click();
    await vi.waitFor(() => expect(details()?.textContent).toContain('/workbench/entities'));
    expect(details()?.textContent).toContain('有未保存的输入');
    expect(fake.logout).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="sign-out-confirm"]')).toBeNull();
  });
  it('「此设备上的数据」入口打开同一个清理对话框（ADMIN-US-234 AC#5）', async () => {
    const { host, details } = setup();
    details()!.open = true;
    host.querySelector<HTMLButtonElement>('[data-testid="account-device-data"]')!.click();
    expect(details()!.open).toBe(false);
    await vi.waitFor(() => expect(document.querySelector('[data-testid="device-data"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-testid="device-data-close"]')!.click();
  });
  it('给出移除入口时登记移除工作台副本的入口（ADMIN-US-236 重新载入本机副本经它删库），卸载时撤销', () => {
    const { dispose } = setup(undefined, undefined, undefined, undefined, {
      deviceData: { teamDatabase: async () => (() => undefined) as never }
    });
    expect(workbenchDropper()).toBeTypeOf('function');
    dispose();
    expect(workbenchDropper()).toBeUndefined();
  });
  it('打开应用时有修改保存后超过 7 天还没推送：页面顶部提示一次，写明项数与天数；选稍后之后同一本机日期内再打开不弹，次日再弹（ADMIN-US-234 AC#8）', () => {
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    const at = new Date(2026, 11, 10, 12).getTime();
    const context = { userId: 'alice', teamId: 'team', appId: 'app', taskId: 'a' };
    new TaskLedger(storage.ledger).write(context, () => ({
      context,
      name: '分支甲',
      nameSource: 'user',
      base: 'root',
      branchId: 'task/a/1',
      remoteHead: 'root',
      registered: true,
      createdAt: 1,
      unpushed: 2,
      unpushedSince: at - 8 * 86_400_000,
      behind: 0,
      uploads: [],
      locked: false,
      verifiedAt: 1
    }));
    const bar = () => document.querySelector<HTMLElement>('[data-placement="banner"] [data-testid="stale-reminder"]');
    const first = setup(undefined, undefined, undefined, storage, { now: () => at });
    expect(bar()?.textContent).toContain('有 2 项修改已在此设备上停留 8 天未推送');
    bar()!.querySelector<HTMLElement>('[data-testid="stale-reminder-later"]')!.click();
    expect(bar()).toBeNull();
    first.dispose();
    const again = setup(undefined, undefined, undefined, storage, { now: () => at + 3_600_000 });
    expect(bar()).toBeNull();
    again.dispose();
    const tomorrow = setup(undefined, undefined, undefined, storage, { now: () => at + 86_400_000 });
    expect(bar()).not.toBeNull();
    // 去推送：记下最早的那条分支、到「我的修改」页
    bar()!.querySelector<HTMLElement>('[data-testid="stale-reminder-push"]')!.click();
    expect(storage.intents.getItem('admin-collaboration-goto-push:alice')).toBe('a');
    expect(tomorrow.navigate).toHaveBeenCalledWith('/my-changes');
    expect(bar()).toBeNull();
    tomorrow.dispose();
    // 阈值配置为 30 天：停留 10 天的不提醒
    const strict = setup(undefined, undefined, undefined, storage, {
      now: () => at + 2 * 86_400_000,
      staleDays: 30
    });
    expect(bar()).toBeNull();
    strict.dispose();
  });
  it('授权快照变化时不刷新即重绘：编辑者被改为只读成员，角色行随之变化，菜单的展开状态不变', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench('editor'));
    const { host, details } = setup(new FakeSession(), signal);
    details()!.open = true;
    signal.set(workbench('viewer'));
    expect(roleRow(host)?.textContent).toBe('我的角色：只读成员');
    expect(roleRow(host)?.dataset['role']).toBe('viewer');
    expect(details()!.open).toBe(true);
    signal.set(workbench('custom'));
    expect(roleRow(host)?.textContent).toBe('我的角色：自定义');
  });

  it('授权未知（角色为空）时显示「角色未知」，不臆造角色', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench(null));
    const { host } = setup(new FakeSession(), signal);
    expect(roleRow(host)?.textContent).toBe('角色未知');
    expect(roleRow(host)?.dataset['role']).toBe('unknown');
    signal.set(workbench('admin'));
    expect(roleRow(host)?.textContent).toBe('我的角色：管理员');
  });

  it('在本机数据（不在工作台）时没有角色行；回到工作台后出现', () => {
    const signal = new ShellLocationSignal();
    const { host } = setup(new FakeSession(), signal);
    expect(roleRow(host)).toBeNull();
    signal.set(workbench('merger'));
    expect(roleRow(host)?.textContent).toBe('我的角色：合并者');
    signal.set({ kind: 'local' });
    expect(roleRow(host)).toBeNull();
  });

  it('未登录时没有角色行；卸载之后位置信号的变化不再重绘菜单', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench('editor'));
    const fake = new FakeSession();
    fake.user = null;
    const signedOut = setup(fake, signal);
    expect(roleRow(signedOut.host)).toBeNull();
    const { host, dispose } = setup(new FakeSession(), signal);
    expect(roleRow(host)?.textContent).toBe('我的角色：编辑者');
    dispose();
    expect(() => signal.set(workbench('viewer'))).not.toThrow();
    expect(host.children).toHaveLength(0);
  });
});

describe('账号菜单里的「退出工作台」（ADMIN-US-272 AC#7、AC#8）', () => {
  const workbench: ShellLocation = {
    kind: 'space',
    teamId: 'team',
    appId: 'assets',
    name: '工作台甲',
    role: 'viewer',
    permissions: [],
    loading: false,
    databaseConnected: true
  };
  const leaveItem = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-testid="workbench-leave"]');

  it('在工作台里、内核登记了退出流程时出现，排在「我的角色」之下、「退出账号」之上；不在工作台或没有登记时没有这一项', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench);
    const { host } = setup(new FakeSession(), signal);
    expect(leaveItem(host)).toBeNull();
    const unregister = registerWorkbenchLeaver(vi.fn().mockResolvedValue(null));
    const buttons = [...host.querySelectorAll('button')].map(node => node.textContent);
    expect(buttons.indexOf('退出工作台')).toBeLessThan(buttons.indexOf('退出账号'));
    expect(buttons.indexOf('退出工作台')).toBeGreaterThan(-1);
    signal.set({ kind: 'local' });
    expect(leaveItem(host)).toBeNull();
    unregister();
  });

  it('点它交给退出流程（带应用内跳转）：打开了确认框时收起菜单；被拦下时原因显示在菜单里、菜单保持展开', async () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench);
    const leaver = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('标签页「/entities」有未保存的输入：先在那里保存或取消，再退出');
    const unregister = registerWorkbenchLeaver(leaver);
    const { host, details, navigate } = setup(new FakeSession(), signal);
    details()!.open = true;
    leaveItem(host)!.click();
    await vi.waitFor(() => expect(details()!.open).toBe(false));
    expect(leaver).toHaveBeenCalledWith({ navigate });
    details()!.open = true;
    leaveItem(host)!.click();
    await vi.waitFor(() => expect(details()?.textContent).toContain('有未保存的输入：先在那里保存或取消，再退出'));
    expect(details()!.open).toBe(true);
    unregister();
  });

  it('离线时保留、可聚焦但停用，带 data-disabled-reason="offline" 并读出需要联网；点它不交给退出流程', () => {
    const signal = new ShellLocationSignal();
    signal.set(workbench);
    const leaver = vi.fn().mockResolvedValue(null);
    const unregister = registerWorkbenchLeaver(leaver);
    const fake = new FakeSession();
    fake.online = false;
    const { host } = setup(fake, signal);
    const item = leaveItem(host)!;
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.dataset['disabledReason']).toBe('offline');
    expect(host.querySelector(`[id="${item.getAttribute('aria-describedby')}"]`)?.textContent).toBe(
      '需要联网才能退出工作台'
    );
    item.click();
    expect(leaver).not.toHaveBeenCalled();
    unregister();
  });
});
