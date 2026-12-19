import { describe, expect, it } from 'vitest';
import {
  assignRoles,
  attribute,
  newLockTally,
  newOp,
  parseMix,
  percentile,
  phaseOf,
  summarize,
  type BackendSample
} from './append-lock-stats.js';

/**
 * 全库咨询锁基准（`append-lock.bench.ts`）的纯函数：采样归类、按采样把时间记到在途的操作上、分位数与汇总、角色分配。
 * 只由基准自己的 vitest 配置（`vitest.bench.config.mts`）运行，不进 `test` 与 `test-integration`。
 */
const sample = (overrides: Partial<BackendSample>): BackendSample => ({
  name: 'bench:cart:0',
  state: 'active',
  waitType: null,
  waitEvent: null,
  append: null,
  ...overrides
});

describe('采样归类', () => {
  it('排在日志锁上、等别的锁、等 IO 或轻量锁、在算、等客户端各归一类', () => {
    expect(phaseOf(sample({ waitType: 'Lock', waitEvent: 'advisory', append: false }))).toBe('appendWait');
    expect(phaseOf(sample({ waitType: 'Lock', waitEvent: 'advisory' }))).toBe('otherLock');
    expect(phaseOf(sample({ waitType: 'Lock', waitEvent: 'transactionid' }))).toBe('otherLock');
    expect(phaseOf(sample({ waitType: 'LWLock', waitEvent: 'WALWrite' }))).toBe('io');
    expect(phaseOf(sample({ waitType: 'IO', waitEvent: 'WALSync' }))).toBe('io');
    expect(phaseOf(sample({}))).toBe('cpu');
    expect(phaseOf(sample({ append: true }))).toBe('cpu');
    expect(phaseOf(sample({ state: 'idle in transaction', waitType: 'Client', waitEvent: 'ClientRead' }))).toBe(
      'client'
    );
    expect(phaseOf(sample({ state: 'idle', waitType: 'Client', waitEvent: 'ClientRead' }))).toBe('client');
  });
});

describe('按采样记时间', () => {
  const zero = { appendWait: 0, otherLock: 0, io: 0, cpu: 0, client: 0 };

  it('每一行的间隔记到那条连接在途的操作上；持有者另按所处的段记持有时间；测量窗里才计锁的占用与排队', () => {
    const cart = newOp('cart', 0);
    const order = newOp('order', 0);
    const ops = new Map([
      ['bench:cart:0', cart],
      ['bench:order:0', order]
    ]);
    const opOf = (name: string) => ops.get(name) ?? null;
    const tally = newLockTally();
    const rows = [
      sample({ append: true, state: 'idle in transaction', waitType: 'Client' }),
      sample({ name: 'bench:order:0', waitType: 'Lock', waitEvent: 'advisory', append: false }),
      sample({ name: 'bench:checkout:0', waitType: 'Lock', waitEvent: 'advisory', append: false })
    ];
    attribute(rows, 10, 2, opOf, tally);
    attribute(
      [sample({ name: 'bench:order:0', append: true, waitType: 'IO', waitEvent: 'WALSync' })],
      13,
      3,
      opOf,
      tally
    );
    attribute([sample({ name: 'bench:order:0' })], 18, 5, opOf, null);
    expect(cart.phases).toEqual({ ...zero, client: 2 });
    expect(cart.hold).toBe(2);
    expect(cart.holdPhases).toEqual({ ...zero, client: 2 });
    expect(order.phases).toEqual({ ...zero, appendWait: 2, io: 3, cpu: 5 });
    expect(order.hold).toBe(3);
    expect(order.holdPhases).toEqual({ ...zero, io: 3 });
    expect(tally).toEqual({ samples: 2, elapsed: 5, occupied: 5, queue: 4, intervals: [2, 3] });
  });

  it('操作在上一次采样之后才开始：只记它开始之后的那一段', () => {
    const op = newOp('order', 9);
    attribute([sample({ append: true })], 10, 4, () => op, null);
    expect(op.phases.cpu).toBe(1);
    expect(op.hold).toBe(1);
  });
});

describe('分位数与汇总', () => {
  it('分位数取最近秩', () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentile(values, 0.5)).toBe(50);
    expect(percentile(values, 0.95)).toBe(95);
    expect(percentile(values, 0.99)).toBe(99);
    expect(percentile([7], 0.99)).toBe(7);
  });

  it('只汇总成功的操作的耗时；失败按错误码计数；各段占比按耗时之和折算，没采到的部分另计', () => {
    const ok = (start: number, end: number, wait: number) => {
      const op = newOp('cart', start);
      op.end = end;
      op.phases.appendWait = wait;
      op.phases.cpu = (end - start - wait) / 2;
      op.hold = 1;
      op.holdPhases.cpu = 0.5;
      op.holdPhases.io = 0.25;
      op.holdPhases.client = 0.25;
      return op;
    };
    const failed = newOp('cart', 0);
    failed.end = 100;
    failed.error = '40P01';
    const summary = summarize([ok(0, 10, 4), ok(0, 30, 18), failed], 2000);
    expect(summary).toMatchObject({
      ops: 2,
      errors: 1,
      errorCodes: { '40P01': 1 },
      throughput: 1,
      latencyMs: { mean: 20, p50: 10, p95: 30, p99: 30, max: 30 },
      appendWaitMs: { mean: 11, p50: 4, p95: 18, p99: 18 },
      holdMs: { mean: 1, p95: 1 },
      holdShare: { appendWait: 0, otherLock: 0, io: 0.25, cpu: 0.5, client: 0.25 },
      share: { appendWait: 0.55, otherLock: 0, io: 0, cpu: 0.225, client: 0, unsampled: 0.225 }
    });
  });

  it('没有成功的操作时各项为 null，不当成 0', () => {
    const failed = newOp('order', 0);
    failed.end = 5;
    failed.error = 'ZA284';
    expect(summarize([failed], 1000)).toMatchObject({
      ops: 0,
      errors: 1,
      throughput: 0,
      latencyMs: null,
      holdShare: null,
      share: null
    });
    const free = newOp('publish-prep', 0);
    free.end = 3;
    expect(summarize([free], 1000)).toMatchObject({ holdMs: { mean: 0, p95: 0 }, holdShare: null });
  });
});

describe('角色分配', () => {
  it('按权重逐个分配，权重相同的先给分到少的、再按配比里的先后', () => {
    const mix = parseMix('cart:2,checkout:1,order:1');
    expect(assignRoles(1, mix)).toEqual(['cart']);
    expect(assignRoles(4, mix)).toEqual(['cart', 'checkout', 'order', 'cart']);
    const counts = (roles: readonly string[]) =>
      Object.fromEntries(mix.map(({ role }) => [role, roles.filter(name => name === role).length]));
    expect(counts(assignRoles(64, mix))).toEqual({ cart: 32, checkout: 16, order: 16 });
    expect(counts(assignRoles(8, mix))).toEqual({ cart: 4, checkout: 2, order: 2 });
  });

  it('配比写错时报错，不悄悄换成默认值', () => {
    expect(() => parseMix('cart:2,refund:1')).toThrow(/refund/);
    expect(() => parseMix('cart:0')).toThrow(/cart:0/);
  });
});
