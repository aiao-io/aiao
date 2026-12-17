import { describe, expect, it } from 'vitest';
import type { OperationRecord } from './operation-queue';
import { ordersView, pendingCheckoutLines, type OrderReplica } from './orders-view';

const replica = (id: string, status: OrderReplica['status'], at: number): OrderReplica => ({
  id,
  number: `S-${id}`,
  amount: 20,
  status,
  note: status === 'confirmed' ? '明天发货' : null,
  items: [{ name: '甲', unitPrice: 10, quantity: 2 }],
  placedAt: new Date(at)
});
const op = (id: string, overrides: Partial<OperationRecord>): OperationRecord => ({
  id,
  kind: 'checkout',
  state: 'queued',
  orderId: `order-${id}`,
  key: `key-${id}`,
  initiator: 'user',
  queuedAt: 100,
  lines: [
    { productId: 'a', name: '甲', unitPrice: 0.1, quantity: 3 },
    { productId: 'b', name: '乙', unitPrice: 0.2, quantity: 1 }
  ],
  reason: null,
  reasonText: null,
  productId: null,
  limit: null,
  number: null,
  ...overrides
});

describe('「我的订单」区（ADMIN-US-286 AC#15）', () => {
  it('订单副本按下单时间从新到旧，带订单号、明细、合计、状态与处理备注；只有待处理的能取消', () => {
    const view = ordersView([replica('old', 'confirmed', 10), replica('new', 'pending', 20)], []);
    expect(view.map(order => [order.number, order.status, order.note, order.canCancel])).toEqual([
      ['S-new', 'pending', null, true],
      ['S-old', 'confirmed', '明天发货', false]
    ]);
  });

  it('待提交的下单叠在上面：标为待提交，明细与合计按结算时的快照', () => {
    const [queued] = ordersView([replica('r', 'pending', 10)], [op('x', {})]);
    expect(queued).toMatchObject({ id: 'order-x', number: null, status: 'queued', amount: 0.5, canCancel: false });
    expect(queued.lines).toEqual([
      { name: '甲', unitPrice: 0.1, quantity: 3 },
      { name: '乙', unitPrice: 0.2, quantity: 1 }
    ]);
  });

  it('已生效、副本还没拉回来的下单：带上订单号，仍显示；副本到了就只显示副本', () => {
    const applied = op('x', { state: 'applied', number: 'S-x' });
    expect(ordersView([], [applied])[0]).toMatchObject({ number: 'S-x', status: 'queued' });
    const arrived = ordersView([replica('order-x', 'pending', 10)], [applied]);
    expect(arrived).toHaveLength(1);
    expect(arrived[0]).toMatchObject({ status: 'pending', number: 'S-order-x' });
  });

  it('排着取消的订单标为取消待提交，不能再取消；被拒的操作不叠加', () => {
    const view = ordersView(
      [replica('p', 'pending', 10)],
      [op('c', { kind: 'cancel', orderId: 'p', lines: [] }), op('r', { state: 'rejected', reason: 'price_changed' })]
    );
    expect(view).toHaveLength(1);
    expect(view[0]).toMatchObject({ cancelQueued: true, canCancel: false });
  });

  it('进了还在提交中（含已生效、副本未到）的订单的商品；被拒的不算', () => {
    const lines = pendingCheckoutLines([
      op('q', {}),
      op('s', { state: 'applied', lines: [{ productId: 'c', name: '丙', unitPrice: 1, quantity: 1 }] }),
      op('r', { state: 'rejected', lines: [{ productId: 'd', name: '丁', unitPrice: 1, quantity: 1 }] }),
      op('k', { kind: 'cancel', lines: [] })
    ]);
    expect([...lines.keys()].sort()).toEqual(['a', 'b', 'c']);
  });
});
