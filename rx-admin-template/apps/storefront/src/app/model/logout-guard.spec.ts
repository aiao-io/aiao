import { describe, expect, it } from 'vitest';
import { logoutLoss } from './logout-guard';
import type { OperationRecord } from './operation-queue';

const op = (kind: OperationRecord['kind'], state: OperationRecord['state'], orderId = 'o'): OperationRecord => ({
  id: `${kind}-${state}-${orderId}`,
  kind,
  state,
  orderId,
  key: 'k',
  initiator: 'u',
  queuedAt: 1,
  lines: [],
  reason: null,
  reasonText: null,
  productId: null,
  limit: null,
  number: null
});

const none: ReadonlySet<string> = new Set();

describe('退出之前的确认（ADMIN-US-285 AC#9、ADMIN-US-286 AC#23）', () => {
  it('什么都没有丢的：不用确认', () => {
    expect(logoutLoss(0, [], none)).toBeNull();
    expect(logoutLoss(0, [op('checkout', 'applied'), op('cancel', 'rejected')], none)).toBeNull();
  });

  it('有同步不上去的购物车修改：写明有几项', () => {
    expect(logoutLoss(3, [], none)).toEqual({ cartChanges: 3, checkouts: 0, cancels: 0 });
  });

  it('没能读出还没同步上去的购物车修改（数目未知）：照样要确认，不当成没有', () => {
    expect(logoutLoss(null, [], none)).toEqual({ cartChanges: null, checkouts: 0, cancels: 0 });
    expect(logoutLoss(null, [op('checkout', 'queued')], none)).toEqual({ cartChanges: null, checkouts: 1, cancels: 0 });
  });

  it('有待提交的下单与取消（含提交到一半的）：各写明几项', () => {
    expect(
      logoutLoss(
        0,
        [op('checkout', 'queued'), op('checkout', 'sending'), op('cancel', 'queued'), op('cancel', 'applied')],
        none
      )
    ).toEqual({ cartChanges: 0, checkouts: 2, cancels: 1 });
  });

  it('结算已在服务端生效、只是回执丢了（订单副本已拉回来）：不算待提交，不说会丢失（ADMIN-US-286 AC#9）', () => {
    const placed = new Set(['placed']);
    expect(logoutLoss(0, [op('checkout', 'queued', 'placed')], placed)).toBeNull();
    expect(
      logoutLoss(
        0,
        [op('checkout', 'queued', 'placed'), op('checkout', 'queued', 'other'), op('cancel', 'queued', 'placed')],
        placed
      )
    ).toEqual({ cartChanges: 0, checkouts: 1, cancels: 1 });
  });
});
