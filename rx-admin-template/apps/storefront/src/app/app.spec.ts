import type { I18n } from '@aiao/rx-i18n';
import { provideI18n } from '@aiao/rx-i18n-angular';
import { CUSTOM_ELEMENTS_SCHEMA, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { createStorefrontI18n } from './i18n/storefront-i18n';
import { Storefront, type StorefrontNotice, type StorefrontPhase } from './storefront';
import type { AutoSyncStatus } from './sync/auto-sync';

/** 内容时间：2026-12-13 09:30（本地时区）。 */
const CONTENT_TIME = new Date(2026, 11, 13, 9, 30).getTime();

/** 只留页面骨架用到的成员。 */
function fakeStore(
  options: {
    phase?: StorefrontPhase;
    sync?: Partial<AutoSyncStatus>;
    syncedAt?: number | null;
    notices?: StorefrontNotice[];
  } = {}
) {
  return {
    phase: signal<StorefrontPhase>(options.phase ?? 'ready'),
    sync: signal<AutoSyncStatus>({
      running: false,
      offline: false,
      unreachable: false,
      lastSuccessAt: 1,
      ...options.sync
    }),
    catalogSyncedAt: signal(options.syncedAt === undefined ? CONTENT_TIME : options.syncedAt),
    notices: signal(options.notices ?? []),
    start: vi.fn(async () => undefined),
    destroy: vi.fn(),
    dismiss: vi.fn(async () => undefined)
  };
}

let i18n: I18n | undefined;

afterEach(() => {
  i18n?.destroy();
  i18n = undefined;
});

/** 只渲染页面骨架（状态行与提示）：商品、购物车、订单与账号菜单各有自己的单测。 */
async function render(store: ReturnType<typeof fakeStore>, locale = 'zh-CN') {
  i18n = createStorefrontI18n(undefined, locale);
  TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection(), provideI18n(i18n), { provide: Storefront, useValue: store }]
  });
  TestBed.overrideComponent(App, { set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  return { fixture, element: fixture.nativeElement as HTMLElement, runtime: i18n };
}

const byTestId = (element: HTMLElement, id: string) => element.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const contentTime = (runtime: I18n) =>
  runtime.formatDate(new Date(CONTENT_TIME), { dateStyle: 'medium', timeStyle: 'short' });

describe('页面顶部的状态行（ADMIN-US-283 AC#4、AC#6、AC#7，契约 C14「用户端」）', () => {
  it('启动时开始自动同步，卸载时释放', async () => {
    const store = fakeStore();
    const { fixture } = await render(store);
    expect(store.start).toHaveBeenCalledTimes(1);
    fixture.destroy();
    expect(store.destroy).toHaveBeenCalledTimes(1);
  });

  it('在线且正常：不显示任何同步状态', async () => {
    const { element } = await render(fakeStore());
    expect(byTestId(element, 'status-offline')).toBeNull();
    expect(byTestId(element, 'status-unreachable')).toBeNull();
  });

  it('离线：写明离线与内容的时间（按界面语言格式化），不显示出错', async () => {
    const { element, runtime } = await render(fakeStore({ sync: { offline: true } }));
    const line = byTestId(element, 'status-offline');
    expect(text(line)).toBe(`离线：显示的是 ${contentTime(runtime)} 的内容`);
    expect(text(line)).toContain('2026');
    expect(line?.getAttribute('role')).toBe('status');
    expect(byTestId(element, 'status-unreachable')).toBeNull();
  });

  it('离线且这台设备上从没同步过：只写离线，不编造内容时间', async () => {
    const { element } = await render(fakeStore({ sync: { offline: true }, syncedAt: null }));
    expect(text(byTestId(element, 'status-offline'))).toBe('离线');
  });

  it('在线却连不上：写明暂时连不上、会自动重试；离线优先于连不上', async () => {
    const store = fakeStore({ sync: { unreachable: true } });
    const { fixture, element } = await render(store);
    expect(text(byTestId(element, 'status-unreachable'))).toBe('暂时连不上，会自动重试');
    store.sync.update(status => ({ ...status, offline: true }));
    await fixture.whenStable();
    expect(byTestId(element, 'status-unreachable')).toBeNull();
    expect(byTestId(element, 'status-offline')).not.toBeNull();
    store.sync.set({ running: false, offline: false, unreachable: false, lastSuccessAt: 2 });
    await fixture.whenStable();
    expect(byTestId(element, 'status-offline')).toBeNull();
  });

  it('还没就绪（启动中、首次打开需要联网、部署没配好）：状态行不显示，由商品区写明', async () => {
    for (const phase of ['starting', 'first-open-offline', 'misconfigured'] as const) {
      const { element } = await render(fakeStore({ phase, sync: { offline: true, unreachable: true } }));
      expect(byTestId(element, 'status-offline')).toBeNull();
      expect(byTestId(element, 'status-unreachable')).toBeNull();
      TestBed.resetTestingModule();
      i18n?.destroy();
    }
    i18n = undefined;
  });

  it('英文界面：离线行与内容时间写成英文', async () => {
    const { element, runtime } = await render(fakeStore({ sync: { offline: true } }), 'en-US');
    expect(text(byTestId(element, 'status-offline'))).toBe(`Offline: showing content from ${contentTime(runtime)}`);
  });
});

describe('页面上的提示', () => {
  it('列出提示（可以关掉），关掉交给页面模型', async () => {
    const notice: StorefrontNotice = { id: 'notice:1', notice: { key: 'logout.failed' } };
    const store = fakeStore({ notices: [notice] });
    const { element } = await render(store);
    expect(text(byTestId(element, 'notice-text'))).toBe('退出没有完成。如果还开着其他商城标签页，请关闭后重试。');
    expect(byTestId(element, 'notice')?.getAttribute('role')).toBe('alert');
    // role=alert 不能放在列表项上（axe aria-allowed-role）：提示与它的容器都不是列表
    expect(byTestId(element, 'notice')?.tagName).toBe('DIV');
    expect(byTestId(element, 'notices')?.tagName).toBe('DIV');
    byTestId(element, 'notice-dismiss')?.click();
    expect(store.dismiss).toHaveBeenCalledWith(notice);
  });
});
