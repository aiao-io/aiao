import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { computed, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { createStorefrontI18n } from '../i18n/storefront-i18n';
import { cartView, type CartRow, type CatalogProduct } from '../model/cart-view';
import type { CheckoutLine } from '../model/entities';
import { Storefront } from '../storefront';
import { CartSection } from './cart-section';

const product = (id: string, name: string, price: number): CatalogProduct => ({ id, name, category: '灯具', price });
const row = (productId: string, quantity: number, at: number): CartRow => ({
  id: `row-${productId}`,
  productId,
  quantity,
  createdAt: new Date(at)
});

/** 只留购物车区用到的成员：数据由用例给，动作记下调用。 */
function fakeStore(options: {
  rows: CartRow[];
  products: CatalogProduct[];
  pending?: Map<string, CheckoutLine>;
  names?: Map<string, string>;
}) {
  const products = signal(options.products);
  const store = {
    account: signal({ id: 'u', email: 'u@example.test' }),
    sync: signal({ running: false, offline: false, unreachable: false, lastSuccessAt: 1 }),
    cartKeyMissing: signal(false),
    products,
    cart: computed(() =>
      cartView(
        options.rows,
        new Map(products().map(item => [item.id, item])),
        options.pending ?? new Map(),
        true,
        options.names ?? new Map()
      )
    ),
    setQuantity: vi.fn(async () => undefined),
    removeLine: vi.fn(async () => undefined),
    checkout: vi.fn(async () => undefined)
  };
  return store;
}

async function render(store: ReturnType<typeof fakeStore>, locale = 'zh-CN') {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideI18n(createStorefrontI18n(undefined, locale)),
      { provide: Storefront, useValue: store }
    ]
  });
  const fixture = TestBed.createComponent(CartSection);
  await fixture.whenStable();
  return fixture;
}

const lines = (element: HTMLElement) => [...element.querySelectorAll<HTMLElement>('[data-testid="cart-line"]')];
const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('购物车区的呈现（ADMIN-US-285 AC#5、ADMIN-US-286 AC#15）', () => {
  it('单价、小计与合计取当前售价，两位小数', async () => {
    const store = fakeStore({ rows: [row('a', 2, 1)], products: [product('a', '甲', 12.5)] });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    expect(text(element.querySelector('[data-testid="cart-line-price"]'))).toContain('12.50');
    expect(text(element.querySelector('[data-testid="cart-line-subtotal"]'))).toBe('25.00');
    expect(text(element.querySelector('[data-testid="cart-total"]'))).toBe('25.00');
    store.products.set([product('a', '甲', 9.9)]);
    await fixture.whenStable();
    expect(text(element.querySelector('[data-testid="cart-total"]'))).toBe('19.80');
  });

  it('已下架的行：写明已下架与商品名，不计入合计，数量不能改、可以移除', async () => {
    const store = fakeStore({
      rows: [row('a', 2, 1), row('b', 1, 2)],
      products: [product('b', '乙', 5)],
      names: new Map([['a', '甲']])
    });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    const [gone] = lines(element);
    expect(gone.dataset['state']).toBe('unpublished');
    expect(text(gone.querySelector('[data-testid="cart-line-name"]'))).toBe('甲');
    expect(text(gone.querySelector('[data-testid="cart-line-unpublished"]'))).toBe('已下架');
    expect(text(gone.querySelector('[data-testid="cart-line-subtotal"]'))).toBe('');
    expect(gone.querySelector<HTMLInputElement>('[data-testid="cart-quantity"]')?.disabled).toBe(true);
    expect(gone.querySelector<HTMLButtonElement>('[data-testid="cart-increase"]')?.disabled).toBe(true);
    const remove = gone.querySelector<HTMLButtonElement>('[data-testid="cart-remove"]');
    expect(remove?.disabled).toBe(false);
    remove?.click();
    expect(store.removeLine).toHaveBeenCalledWith('row-a');
    expect(text(element.querySelector('[data-testid="cart-total"]'))).toBe('5.00');
  });

  it('在提交中的订单里的行：标出来、不计入合计、不能改也不能移除', async () => {
    const store = fakeStore({
      rows: [row('a', 2, 1), row('b', 1, 2)],
      products: [product('a', '甲', 10), product('b', '乙', 5)],
      pending: new Map([['a', { productId: 'a', name: '甲', unitPrice: 10, quantity: 2 }]])
    });
    const fixture = await render(store);
    const [pending] = lines(fixture.nativeElement as HTMLElement);
    expect(text(pending.querySelector('[data-testid="cart-line-pending"]'))).toBe('在待提交的订单里');
    expect(pending.querySelector<HTMLButtonElement>('[data-testid="cart-remove"]')?.disabled).toBe(true);
    expect(pending.querySelector<HTMLInputElement>('[data-testid="cart-quantity"]')?.disabled).toBe(true);
    expect(text((fixture.nativeElement as HTMLElement).querySelector('[data-testid="cart-total"]'))).toBe('5.00');
  });

  it('只有已下架的行时不能结算；结算按确认框里的当前公开明细提交', async () => {
    const onlyGone = fakeStore({ rows: [row('a', 1, 1)], products: [] });
    const blocked = await render(onlyGone);
    expect(
      (blocked.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="checkout"]')?.disabled
    ).toBe(true);
    TestBed.resetTestingModule();
    const store = fakeStore({ rows: [row('a', 2, 1)], products: [product('a', '甲', 10)] });
    const fixture = await render(store);
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('[data-testid="checkout"]')?.click();
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[data-testid="checkout-confirm"]')?.click();
    await fixture.whenStable();
    expect(store.checkout).toHaveBeenCalledWith([{ productId: 'a', name: '甲', unitPrice: 10, quantity: 2 }]);
  });

  it('改数量：1～999 之间的整数才生效，其余回到原来的数量', async () => {
    const store = fakeStore({ rows: [row('a', 2, 1)], products: [product('a', '甲', 10)] });
    const fixture = await render(store);
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '[data-testid="cart-quantity"]'
    );
    if (!input) throw new Error('quantity input missing');
    input.value = '0';
    input.dispatchEvent(new Event('change'));
    expect(input.value).toBe('2');
    input.value = '5';
    input.dispatchEvent(new Event('change'));
    expect(store.setQuantity).toHaveBeenCalledWith('row-a', 5);
  });

  it('英文界面：同样的状态写成英文', async () => {
    const store = fakeStore({ rows: [row('a', 1, 1)], products: [], names: new Map([['a', 'Lamp']]) });
    const fixture = await render(store, 'en-US');
    const element = fixture.nativeElement as HTMLElement;
    expect(text(element.querySelector('[data-testid="cart-line-unpublished"]'))).toBe('No longer available');
    expect(text(element.querySelector('h2'))).toBe('Cart');
  });
});
