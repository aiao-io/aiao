import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cartRejectionNotice, operationRejectionNotice, rejectedProductName } from './notices';
import type { OperationRecord } from './operation-queue';

const productA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const op = (overrides: Partial<OperationRecord>): OperationRecord => ({
  id: 'op',
  kind: 'checkout',
  state: 'rejected',
  orderId: 'order',
  key: 'key',
  initiator: 'user',
  queuedAt: 1,
  lines: [{ productId: productA, name: '甲', unitPrice: 10, quantity: 1 }],
  reason: null,
  reasonText: null,
  productId: null,
  limit: null,
  number: null,
  ...overrides
});

/** 用户端自己不依赖协作包，从产品根的依赖里找它。 */
const collaboration = dirname(
  createRequire(join(import.meta.dirname, '../../../../../package.json')).resolve('@aiao/rx-collaboration/package.json')
);
/** 协作包的迁移：购物车的上限由里面的触发器拒绝。 */
const migrations = join(collaboration, 'supabase/migrations');
/** 不会按记录退回用户端的一条：写同步日志时才报，整批推送失败，走的是推送失败的提示。 */
const wholePush = 'cart deletes of missing rows are limited to % per minute';

/** 迁移里带上限值的购物车拒绝消息（`RAISE EXCEPTION 'cart … % …'`），去重。 */
function cartLimitMessages(): string[] {
  const sql = readdirSync(migrations)
    .filter(name => name.endsWith('.sql'))
    .map(name => readFileSync(join(migrations, name), 'utf8'))
    .join('\n');
  const found = [...sql.matchAll(/RAISE EXCEPTION '(cart [^'%]*%[^']*)'/g)].map(match => match[1]);
  return [...new Set(found)].filter(message => message !== wholePush).sort();
}

describe('被拒时的一句提示（ADMIN-US-285 AC#7、AC#18，ADMIN-US-286）', () => {
  it('购物车上限按服务端的消息原文认出是哪一种、取出上限值', () => {
    expect(
      cartRejectionNotice({ code: '42501', reason: 'denied', message: 'cart can hold at most 50 items' }, '甲')
    ).toEqual({ key: 'notice.cart.rows', params: { name: '甲', limit: 50 } });
    expect(
      cartRejectionNotice({ code: '42501', reason: 'denied', message: 'cart quantity must be between 1 and 999' }, '甲')
    ).toEqual({ key: 'notice.cart.quantity', params: { name: '甲', limit: 999 } });
    expect(
      cartRejectionNotice(
        { code: '42501', reason: 'denied', message: 'cart writes are limited to 60 per minute' },
        null
      )
    ).toEqual({ key: 'notice.cart.rate', params: { name: '', limit: 60 } });
  });

  it('服务端迁移里每一条带上限值的拒绝消息都认得出是哪一种：迁移改了消息原文，这里就对不上', () => {
    const recognised = cartLimitMessages().map(message => [
      message,
      cartRejectionNotice({ code: '42501', reason: 'denied', message: message.replaceAll('%', '7') }, '甲')
    ]);
    expect(recognised).toEqual([
      ['cart can hold at most % items', { key: 'notice.cart.rows', params: { name: '甲', limit: 7 } }],
      ['cart quantity must be between 1 and %', { key: 'notice.cart.quantity', params: { name: '甲', limit: 7 } }],
      ['cart writes are limited to % per minute', { key: 'notice.cart.rate', params: { name: '甲', limit: 7 } }]
    ]);
  });

  it('行级策略的拒绝与行已不存在各有一句', () => {
    expect(
      cartRejectionNotice(
        { code: '42501', reason: 'denied', message: 'new row violates row-level security policy' },
        '甲'
      ).key
    ).toBe('notice.cart.denied');
    expect(cartRejectionNotice({ code: 'RX001', reason: 'gone', message: 'row is gone' }, '甲').key).toBe(
      'notice.cart.gone'
    );
  });

  it('下单被拒：价格已变与已下架指出是哪一件；改为内部与删除是同一句', () => {
    expect(operationRejectionNotice(op({ reason: 'price_changed', productId: productA }), '甲')).toEqual({
      key: 'notice.checkout.priceChanged',
      params: { name: '甲' }
    });
    expect(operationRejectionNotice(op({ reason: 'unavailable', productId: productA }), '甲')).toEqual({
      key: 'notice.checkout.unavailable',
      params: { name: '甲' }
    });
  });

  it('两种下单上限按服务端的原因分开，上限值取服务端给的数（待处理上限设成 24 也不会被当成 24 小时的那一种）', () => {
    expect(
      operationRejectionNotice(
        op({
          reason: 'limit-pending',
          reasonText: '待处理的订单至多 24 张，请等之前的订单处理之后再下单',
          limit: 24
        }),
        null
      )
    ).toEqual({ key: 'notice.checkout.limitPending', params: { limit: 24 } });
    expect(
      operationRejectionNotice(op({ reason: 'limit-daily', reasonText: '最近 24 小时至多下单 20 次', limit: 20 }), null)
    ).toEqual({ key: 'notice.checkout.limitDaily', params: { limit: 20 } });
  });

  it('取消被拒：订单已在处理、没有这张订单；身份不对两种操作同一句', () => {
    expect(operationRejectionNotice(op({ kind: 'cancel', reason: 'state' }), null).key).toBe('notice.cancel.state');
    expect(operationRejectionNotice(op({ kind: 'cancel', reason: 'not_found' }), null).key).toBe(
      'notice.cancel.notFound'
    );
    expect(operationRejectionNotice(op({ kind: 'cancel', reason: 'initiator' }), null).key).toBe(
      'notice.operation.identity'
    );
    expect(operationRejectionNotice(op({ reason: 'unauthenticated' }), null).key).toBe('notice.operation.identity');
    expect(operationRejectionNotice(op({ reason: 'invalid' }), null).key).toBe('notice.checkout.invalid');
  });

  it('被拒的商品名先取结算时的快照，再取这台设备上见过的', () => {
    expect(rejectedProductName(op({ productId: productA }), new Map())).toBe('甲');
    const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    expect(rejectedProductName(op({ productId: other }), new Map([[other, '乙']]))).toBe('乙');
    expect(rejectedProductName(op({ productId: null }), new Map())).toBeNull();
  });
});
