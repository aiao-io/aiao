import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const clientInstances: MockPGliteClient[] = [];
  let failInit = false;

  class MockPGliteClient {
    readonly exec = vi.fn(async () => []);
    // last_value 声明为 string | number：PG 的 bigint 经驱动回来是字符串，
    // 本用例正是要覆盖字符串与数字两种形态
    readonly query = vi.fn(
      async (): Promise<{
        rows: { last_value: string | number; is_called: boolean }[];
        fields: unknown[];
        affectedRows: number;
      }> => ({
        rows: [{ last_value: 1, is_called: true }],
        fields: [],
        affectedRows: 0
      })
    );
    readonly describeQuery = vi.fn(async () => ({}));
    readonly transaction = vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({}));
    readonly runExclusive = vi.fn(async (fn: () => Promise<unknown>) => fn());
    readonly liveQuery = vi.fn(async () => ({}));
    readonly disconnect = vi.fn(async () => undefined);
    readonly version = vi.fn(async () => 'mock-version');
    readonly flushPendingNotifications = vi.fn(async () => false);
    readonly init = vi.fn(async () => {
      if (failInit) throw new Error('init boom');
    });
    addEventListener = vi.fn();
    removeEventListener = vi.fn();

    constructor() {
      clientInstances.push(this);
    }
  }

  return {
    clientInstances,
    MockPGliteClient,
    setFailInit(value: boolean) {
      failInit = value;
    }
  };
});

vi.mock('../PGliteClient.js', async importOriginal => ({
  // 纯函数（初始化选项解析等）沿用真实实现，只替换客户端本身。
  ...(await importOriginal<typeof import('../PGliteClient.js')>()),
  // 结构化判定与真实实现保持一致：mock 客户端只要有这对方法就算变更事件源。
  asPGliteChangeEventSource: (client: unknown) => {
    const candidate = client as { addEventListener?: unknown; removeEventListener?: unknown } | null;
    if (typeof candidate?.addEventListener !== 'function') return undefined;
    if (typeof candidate.removeEventListener !== 'function') return undefined;
    return candidate;
  },
  PGliteClient: state.MockPGliteClient,
  PGliteChangeType: { INSERT: 'INSERT', UPDATE: 'UPDATE', DELETE: 'DELETE' }
}));

import type { AiaoRx } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

describe('AiaoRxAdapterPGlite sequence residual', () => {
  afterEach(async () => {
    state.setFailInit(false);
    state.clientInstances.length = 0;
    vi.clearAllMocks();
  });

  it('returns 0 for empty sequence rows and parses string last_value', async () => {
    const adapter = new AiaoRxAdapterPGlite({ config: { dbName: 'seq-residual', entities: [] } } as unknown as AiaoRx, {
      store: 'memory'
    });
    await adapter.connect();
    const client = state.clientInstances[0]!;

    client.query.mockResolvedValueOnce({ rows: [], fields: [], affectedRows: 0 });
    await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(0);

    client.query.mockResolvedValueOnce({ rows: [{ last_value: '77', is_called: true }], fields: [], affectedRows: 1 });
    await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(77);

    client.query.mockResolvedValueOnce({ rows: [{ last_value: 88, is_called: true }], fields: [], affectedRows: 1 });
    await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(88);

    // is_called=false：last_value 尚未被 nextval 消费，最后已用 id = last_value - 1
    client.query.mockResolvedValueOnce({ rows: [{ last_value: 5, is_called: false }], fields: [], affectedRows: 1 });
    await expect(adapter.getAiaoRxChangeSequence()).resolves.toBe(4);

    await adapter.disconnect();
  });

  it('rethrows client init failures and clears client promise', async () => {
    state.setFailInit(true);
    const adapter = new AiaoRxAdapterPGlite(
      { config: { dbName: 'seq-init-fail', entities: [] } } as unknown as AiaoRx,
      {
        store: 'memory'
      }
    );
    await expect(adapter.connect()).rejects.toThrow(/init boom/);
  });
});
