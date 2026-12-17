import { describe, expect, it, vi } from 'vitest';
import {
  CommandUnreachableError,
  committedCheckout,
  settleApplied,
  submitOutcomeOf,
  submitQueued,
  type CommandResult,
  type CommandTransport,
  type OperationPatch,
  type OperationRecord,
  type OperationStore
} from './operation-queue';

const user = '11111111-1111-4111-8111-111111111111';
const productA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function operation(id: string, overrides: Partial<OperationRecord> = {}): OperationRecord {
  return {
    id,
    kind: 'checkout',
    state: 'queued',
    orderId: `order-${id}`,
    key: `key-${id}`,
    initiator: user,
    queuedAt: Number(id.replace(/\D/g, '') || 0),
    lines: [{ productId: productA, name: '甲', unitPrice: 10, quantity: 2 }],
    reason: null,
    reasonText: null,
    productId: null,
    limit: null,
    number: null,
    ...overrides
  };
}

/** 内存里的存放处，记下每一次状态变化，用来核对状态机走过的路径。 */
function memoryStore(initial: OperationRecord[]) {
  const records = new Map(initial.map(item => [item.id, item]));
  const transitions: [string, OperationPatch][] = [];
  const store: OperationStore = {
    list: async () => [...records.values()].sort((a, b) => a.queuedAt - b.queuedAt),
    update: async (id, patch) => {
      transitions.push([id, patch]);
      const current = records.get(id);
      if (current) records.set(id, { ...current, ...patch });
    },
    remove: async id => void records.delete(id)
  };
  return { store, records, transitions };
}

const applied = (number = 'S20261213-000001'): CommandResult => ({
  data: { status: 'applied', orderId: 'x', number, amount: 20 },
  error: null
});
const rejected = (details: string, hint: string, product = '', limit?: number): CommandResult => ({
  data: null,
  error: {
    code: 'ZA286',
    details,
    hint,
    message: `storefront operation rejected: ${details} product=${product}${limit === undefined ? '' : ` limit=${limit}`}`
  }
});

describe('待提交的下单与取消（ADMIN-US-286 AC#15、AC#21～AC#23）', () => {
  it('结果归类：生效带订单号；ZA286 与 42501 是被拒（原因、商品与说明）；其余是没拿到裁决', () => {
    expect(submitOutcomeOf(applied('S1'))).toEqual({ kind: 'applied', number: 'S1' });
    expect(submitOutcomeOf(rejected('price_changed', '甲 的价格已变', productA))).toEqual({
      kind: 'rejected',
      reason: 'price_changed',
      productId: productA,
      text: '甲 的价格已变',
      limit: null
    });
    // 到上限：上限值取消息里的 `limit=<n>`，不解析给人看的说明（说明里的「24 小时」不会被当成上限值）
    expect(submitOutcomeOf(rejected('limit-daily', '最近 24 小时至多下单 3 次', '', 3))).toEqual({
      kind: 'rejected',
      reason: 'limit-daily',
      productId: null,
      text: '最近 24 小时至多下单 3 次',
      limit: 3
    });
    expect(
      submitOutcomeOf({
        data: null,
        error: { code: '42501', details: 'initiator', message: 'initiator is not the caller' }
      })
    ).toMatchObject({ kind: 'rejected', reason: 'initiator', productId: null });
    expect(submitOutcomeOf({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } })).toEqual({
      kind: 'transport'
    });
    expect(submitOutcomeOf({ data: null, error: { code: 'PGRST301', message: 'JWT expired' } })).toEqual({
      kind: 'transport'
    });
  });

  it('按记下的顺序提交：queued → sending → applied，下单带订单标识、发起人与页面上的单价', async () => {
    const { store, records, transitions } = memoryStore([operation('op2'), operation('op1')]);
    const transport: CommandTransport = {
      placeOrder: vi.fn(async () => applied()),
      cancelOrder: vi.fn(async () => applied())
    };
    expect(await submitQueued(store, transport)).toEqual(['op1', 'op2']);
    expect(transport.placeOrder).toHaveBeenNthCalledWith(1, {
      id: 'order-op1',
      initiator: user,
      items: [{ productId: productA, quantity: 2, unitPrice: 10 }]
    });
    expect(transitions).toEqual([
      ['op1', { state: 'sending' }],
      ['op1', { state: 'applied', number: 'S20261213-000001' }],
      ['op2', { state: 'sending' }],
      ['op2', { state: 'applied', number: 'S20261213-000001' }]
    ]);
    expect(records.get('op1')?.state).toBe('applied');
  });

  it('取消带幂等键与订单标识', async () => {
    const { store } = memoryStore([operation('op1', { kind: 'cancel', lines: [] })]);
    const transport: CommandTransport = {
      placeOrder: vi.fn(async () => applied()),
      cancelOrder: vi.fn(async () => ({ data: { status: 'applied' }, error: null }))
    };
    await submitQueued(store, transport);
    expect(transport.cancelOrder).toHaveBeenCalledWith({ key: 'key-op1', initiator: user, orderId: 'order-op1' });
    expect(transport.placeOrder).not.toHaveBeenCalled();
  });

  it('被拒：记下原因、说明与商品，不再重试；后面的照常提交', async () => {
    const { store, records } = memoryStore([operation('op1'), operation('op2')]);
    const transport: CommandTransport = {
      placeOrder: vi
        .fn<CommandTransport['placeOrder']>()
        .mockResolvedValueOnce(rejected('price_changed', '甲 的价格已变', productA))
        .mockResolvedValueOnce(applied()),
      cancelOrder: vi.fn()
    };
    expect(await submitQueued(store, transport)).toEqual(['op2']);
    expect(records.get('op1')).toMatchObject({
      state: 'rejected',
      reason: 'price_changed',
      reasonText: '甲 的价格已变',
      productId: productA,
      limit: null
    });
    await submitQueued(store, transport);
    expect(transport.placeOrder).toHaveBeenCalledTimes(2);
  });

  it('没拿到裁决：这一条回到排队、后面的不提交，抛错让自动同步稍后重试；重试时顺序不乱', async () => {
    const { store, records } = memoryStore([operation('op1'), operation('op2')]);
    const placeOrder = vi
      .fn<CommandTransport['placeOrder']>()
      .mockResolvedValueOnce({ data: null, error: { code: '', message: 'Failed to fetch' } })
      .mockResolvedValue(applied());
    const transport: CommandTransport = { placeOrder, cancelOrder: vi.fn() };
    await expect(submitQueued(store, transport)).rejects.toBeInstanceOf(CommandUnreachableError);
    expect(records.get('op1')?.state).toBe('queued');
    expect(records.get('op2')?.state).toBe('queued');
    expect(placeOrder).toHaveBeenCalledTimes(1);
    expect(await submitQueued(store, transport)).toEqual(['op1', 'op2']);
    expect(placeOrder.mock.calls.map(([order]) => order.id)).toEqual(['order-op1', 'order-op1', 'order-op2']);
  });

  it('请求本身抛错（例如中断）也按没拿到裁决处理', async () => {
    const { store, records } = memoryStore([operation('op1')]);
    const transport: CommandTransport = {
      placeOrder: vi.fn(async () => Promise.reject(new DOMException('aborted', 'AbortError'))),
      cancelOrder: vi.fn()
    };
    await expect(submitQueued(store, transport)).rejects.toBeInstanceOf(CommandUnreachableError);
    expect(records.get('op1')?.state).toBe('queued');
  });

  it('上一轮停在 sending 的（页面在提交途中关掉）照样重提：同一个订单标识，服务端只生效一次', async () => {
    const { store, records } = memoryStore([operation('op1', { state: 'sending' })]);
    const transport: CommandTransport = { placeOrder: vi.fn(async () => applied('S9')), cancelOrder: vi.fn() };
    await submitQueued(store, transport);
    expect(transport.placeOrder).toHaveBeenCalledWith(expect.objectContaining({ id: 'order-op1' }));
    expect(records.get('op1')).toMatchObject({ state: 'applied', number: 'S9' });
  });

  it('已生效与已被拒的不再提交；拉取之后清掉已生效的', async () => {
    const { store, records } = memoryStore([
      operation('op1', { state: 'applied' }),
      operation('op2', { state: 'rejected', reason: 'unavailable' })
    ]);
    const transport: CommandTransport = { placeOrder: vi.fn(), cancelOrder: vi.fn() };
    expect(await submitQueued(store, transport)).toEqual([]);
    expect(transport.placeOrder).not.toHaveBeenCalled();
    await settleApplied(store, ['op1']);
    expect([...records.keys()]).toEqual(['op2']);
  });

  it('回执丢了的结算（ADMIN-US-286 AC#9）：服务端已生效、订单副本已拉回来的那条不再算待提交；取消与别的结算照旧', () => {
    const placed = new Set(['order-op1', 'order-op3']);
    expect(committedCheckout(operation('op1'), placed)).toBe(true);
    expect(committedCheckout(operation('op1', { state: 'sending' }), placed)).toBe(true);
    // 订单副本还没拉回来：仍是待提交
    expect(committedCheckout(operation('op2'), placed)).toBe(false);
    // 取消本来就指向已有的订单
    expect(committedCheckout(operation('op3', { kind: 'cancel' }), placed)).toBe(false);
    // 已生效与被拒的不是待提交的
    expect(committedCheckout(operation('op1', { state: 'applied' }), placed)).toBe(false);
    expect(committedCheckout(operation('op1', { state: 'rejected' }), placed)).toBe(false);
  });
});
