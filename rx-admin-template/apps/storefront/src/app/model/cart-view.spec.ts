import { describe, expect, it } from 'vitest';
import { cartView, type CartRow, type CatalogProduct } from './cart-view';
import type { CheckoutLine } from './entities';

const product = (id: string, name: string, price: number): CatalogProduct => ({ id, name, category: '灯具', price });
const row = (productId: string, quantity: number, at: number): CartRow => ({
  id: `row-${productId}`,
  productId,
  quantity,
  createdAt: new Date(at)
});
const catalog = (...items: CatalogProduct[]) => new Map(items.map(item => [item.id, item]));

describe('购物车区的内容（ADMIN-US-285 AC#5、ADMIN-US-286 AC#15）', () => {
  it('名称与单价取自公开商品，小计与合计按当前售价、按分计算', () => {
    const view = cartView(
      [row('a', 3, 1), row('b', 1, 2)],
      catalog(product('a', '甲', 0.1), product('b', '乙', 0.2)),
      new Map(),
      true
    );
    expect(view.lines.map(line => [line.name, line.unitPrice, line.subtotal, line.state])).toEqual([
      ['甲', 0.1, 0.3, 'available'],
      ['乙', 0.2, 0.2, 'available']
    ]);
    expect(view.total).toBe(0.5);
    expect(view.checkout).toEqual([
      { productId: 'a', name: '甲', unitPrice: 0.1, quantity: 3 },
      { productId: 'b', name: '乙', unitPrice: 0.2, quantity: 1 }
    ]);
  });

  it('改价之后单价与合计随公开商品变成新价', () => {
    const rows = [row('a', 2, 1)];
    expect(cartView(rows, catalog(product('a', '甲', 10)), new Map(), true).total).toBe(20);
    expect(cartView(rows, catalog(product('a', '甲', 12.5)), new Map(), true).total).toBe(25);
  });

  it('撤下的商品标为已下架：不计入合计、不进结算，名称取这台设备上见过的', () => {
    const view = cartView(
      [row('a', 2, 1), row('b', 1, 2)],
      catalog(product('b', '乙', 5)),
      new Map(),
      true,
      new Map([['a', '甲']])
    );
    expect(view.lines[0]).toMatchObject({ productId: 'a', state: 'unpublished', name: '甲', subtotal: null });
    expect(view.total).toBe(5);
    expect(view.checkout.map(line => line.productId)).toEqual(['b']);
  });

  it('从没同步到公开商品时不断定已下架：标为未知、不计入合计', () => {
    const view = cartView([row('a', 1, 1)], new Map(), new Map(), false);
    expect(view.lines[0]).toMatchObject({ state: 'unknown', name: null, unitPrice: null });
    expect(view.total).toBe(0);
    expect(view.checkout).toEqual([]);
  });

  it('进了还在提交中的订单的商品：标出来、不计入合计、不进结算，显示结算时的快照', () => {
    const pending: CheckoutLine = { productId: 'a', name: '甲', unitPrice: 9, quantity: 2 };
    const view = cartView(
      [row('a', 2, 1), row('b', 1, 2)],
      catalog(product('a', '甲', 10), product('b', '乙', 5)),
      new Map([['a', pending]]),
      true
    );
    expect(view.lines[0]).toMatchObject({ state: 'pending-order', name: '甲', unitPrice: 9, subtotal: null });
    expect(view.total).toBe(5);
    expect(view.checkout.map(line => line.productId)).toEqual(['b']);
  });

  it('各行按加入的先后排列', () => {
    const view = cartView(
      [row('late', 1, 30), row('early', 1, 10), row('middle', 1, 20)],
      catalog(product('late', 'L', 1), product('early', 'E', 1), product('middle', 'M', 1)),
      new Map(),
      true
    );
    expect(view.lines.map(line => line.productId)).toEqual(['early', 'middle', 'late']);
  });
});
