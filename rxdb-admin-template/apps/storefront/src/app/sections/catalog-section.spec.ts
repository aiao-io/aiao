import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { createStorefrontI18n } from '../i18n/storefront-i18n';
import type { CatalogProduct } from '../model/cart-view';
import type { AddToCartResult, StorefrontPhase } from '../storefront';
import { Storefront } from '../storefront';
import type { AutoSyncStatus } from '../sync/auto-sync';
import { CatalogSection } from './catalog-section';

const lamp: CatalogProduct = { id: 'a', name: '台灯', category: '灯具', price: 12.5 };
const bulb: CatalogProduct = { id: 'b', name: '灯泡', category: '配件', price: 3 };

/** 只留商品区用到的成员：数据由用例给，动作记下调用。 */
function fakeStore(
  options: {
    phase?: StorefrontPhase;
    catalogReady?: boolean;
    syncedAt?: number | null;
    sync?: Partial<AutoSyncStatus>;
    products?: CatalogProduct[];
    inCheckout?: string[];
    added?: AddToCartResult;
  } = {}
) {
  return {
    phase: signal<StorefrontPhase>(options.phase ?? 'ready'),
    catalogReady: signal(options.catalogReady ?? true),
    catalogSyncedAt: signal(options.syncedAt === undefined ? 1 : options.syncedAt),
    sync: signal<AutoSyncStatus>({
      running: false,
      offline: false,
      unreachable: false,
      lastSuccessAt: 1,
      ...options.sync
    }),
    products: signal(options.products ?? []),
    checkoutProducts: signal<ReadonlySet<string>>(new Set(options.inCheckout ?? [])),
    loginPrompt: signal<'closed' | 'open' | 'add-to-cart'>('closed'),
    addToCart: vi.fn<(productId: string) => Promise<AddToCartResult>>(async () => options.added ?? 'added')
  };
}

async function render(store: ReturnType<typeof fakeStore>, locale = 'zh-CN') {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideI18n(createStorefrontI18n(undefined, locale)),
      { provide: Storefront, useValue: store }
    ]
  });
  const fixture = TestBed.createComponent(CatalogSection);
  await fixture.whenStable();
  return fixture;
}

const byTestId = (element: HTMLElement, id: string) => element.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/** 商品区当前显示的是哪一种状态（只会有一种）。 */
const shownStates = (element: HTMLElement) =>
  ['catalog-loading', 'catalog-first-open', 'catalog-error', 'catalog-empty', 'catalog-no-match', 'catalog-table']
    .filter(id => byTestId(element, id))
    .map(id => id.replace('catalog-', ''));

describe('商品区的状态（ADMIN-US-283 AC#1、AC#4、AC#5、AC#7）', () => {
  it.each([
    ['启动中', { phase: 'starting' as const, syncedAt: null }, 'loading'],
    ['部署没配好', { phase: 'misconfigured' as const }, 'error'],
    ['首次打开读不到公开配置', { phase: 'first-open-offline' as const, syncedAt: null }, 'first-open'],
    ['可用、从没同步过、在线：第一轮还在进行', { syncedAt: null }, 'loading'],
    ['可用、从没同步过、离线', { syncedAt: null, sync: { offline: true } }, 'first-open'],
    ['可用、从没同步过、连不上', { syncedAt: null, sync: { unreachable: true } }, 'first-open'],
    ['同步过、没有公开商品', { products: [] }, 'empty'],
    ['同步过、有商品', { products: [lamp, bulb] }, 'table'],
    ['离线时照样列出上次同步到的商品', { products: [lamp], sync: { offline: true } }, 'table']
  ])('%s', async (_name, options, expected) => {
    const fixture = await render(fakeStore(options));
    expect(shownStates(fixture.nativeElement as HTMLElement)).toEqual([expected]);
  });

  it('回访时等本机首个结果，不闪载入或空态；账号还在确认时可以浏览、不能加购', async () => {
    const store = fakeStore({ phase: 'starting', catalogReady: false });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    expect(shownStates(element)).toEqual([]);
    store.products.set([lamp]);
    store.catalogReady.set(true);
    await fixture.whenStable();
    expect(shownStates(element)).toEqual(['table']);
    const button = element.querySelector<HTMLButtonElement>('[data-testid="add-to-cart"]')!;
    expect(button.disabled).toBe(true);
    button.click();
    expect(store.addToCart).not.toHaveBeenCalled();
    store.phase.set('ready');
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
  });

  it('会话先就绪也要等本机查询返回，空结果才显示空态', async () => {
    const store = fakeStore({ catalogReady: false });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    expect(shownStates(element)).toEqual([]);
    store.catalogReady.set(true);
    await fixture.whenStable();
    expect(shownStates(element)).toEqual(['empty']);
  });

  it('首次打开需要联网与出错写明原因，不显示半截数据', async () => {
    const first = await render(fakeStore({ phase: 'first-open-offline', syncedAt: null, products: [lamp] }));
    const element = first.nativeElement as HTMLElement;
    expect(text(byTestId(element, 'catalog-first-open'))).toBe('首次打开需要联网：连上网络之后商品会自动出现');
    expect(element.querySelectorAll('[data-testid="catalog-row"]')).toHaveLength(0);
    TestBed.resetTestingModule();
    const broken = await render(fakeStore({ phase: 'misconfigured' }));
    expect(byTestId(broken.nativeElement as HTMLElement, 'catalog-error')?.getAttribute('role')).toBe('alert');
  });

  it('列表：名称、分类与两位小数的售价；按名称筛选（不分大小写），筛不出时写明关键字', async () => {
    const store = fakeStore({ products: [lamp, bulb, { id: 'c', name: 'LED Strip', category: '灯具', price: 20 }] });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    const rows = [...element.querySelectorAll<HTMLElement>('[data-testid="catalog-row"]')];
    expect(
      rows.map(row => [row.dataset['productId'], text(row.querySelector('[data-testid="catalog-price"]'))])
    ).toEqual([
      ['a', '12.50'],
      ['b', '3.00'],
      ['c', '20.00']
    ]);
    expect(text(rows[0].querySelector('[data-testid="catalog-category"]'))).toBe('灯具');
    const filter = byTestId(element, 'catalog-filter') as HTMLInputElement;
    filter.value = ' led ';
    filter.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(text(element.querySelector('[data-testid="catalog-name"]'))).toBe('LED Strip');
    filter.value = '沙发';
    filter.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(shownStates(element)).toEqual(['no-match']);
    expect(text(byTestId(element, 'catalog-no-match'))).toBe('没有名称包含「沙发」的商品');
  });

  it('加入购物车：没登录时打开登录框并写明要先登录（ADMIN-US-285 AC#1）', async () => {
    const store = fakeStore({ products: [lamp], added: 'sign-in' });
    const fixture = await render(store);
    byTestId(fixture.nativeElement as HTMLElement, 'add-to-cart')?.click();
    await vi.waitFor(() => expect(store.loginPrompt()).toBe('add-to-cart'));
    expect(store.addToCart).toHaveBeenCalledWith('a');
  });

  it('进了还在提交中的订单的商品：「加入购物车」停用，别的商品照常（ADMIN-US-286 AC#15）', async () => {
    const store = fakeStore({ products: [lamp, bulb], inCheckout: ['a'] });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    const button = (id: string) =>
      element.querySelector<HTMLButtonElement>(`[data-product-id="${id}"] [data-testid="add-to-cart"]`);
    expect(button('a')?.disabled).toBe(true);
    expect(button('b')?.disabled).toBe(false);
    store.checkoutProducts.set(new Set());
    await fixture.whenStable();
    expect(button('a')?.disabled).toBe(false);
  });

  it.each(['zh-CN', 'en-US'])(
    '「加入购物车」的可访问名称含按钮上看得见的文字（WCAG 2.5.3 名称含标签，axe label-content-name-mismatch）：%s',
    async locale => {
      const fixture = await render(fakeStore({ products: [lamp] }), locale);
      const button = byTestId(fixture.nativeElement as HTMLElement, 'add-to-cart');
      expect(text(button)).not.toBe('');
      expect(button?.getAttribute('aria-label')).toContain(text(button));
      expect(button?.getAttribute('aria-label')).toContain(lamp.name);
    }
  );

  it('英文界面：同样的状态写成英文', async () => {
    const fixture = await render(fakeStore({ products: [] }), 'en-US');
    const element = fixture.nativeElement as HTMLElement;
    expect(text(byTestId(element, 'catalog-empty'))).toBe('No public products yet');
    expect(text(element.querySelector('h2'))).toBe('Products');
  });
});
