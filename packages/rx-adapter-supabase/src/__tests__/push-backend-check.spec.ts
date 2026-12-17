/**
 * @fileoverview 写入在同一个事务里核对远端身份（US-245）—— 桩客户端，不连真栈
 *
 * @remarks
 * 服务端在 `rx_server_protocol()` 里声明 `pushBackendCheck`，适配器连接时协商出来，同步插件才给 `mergeChanges` 带上
 * `expectedBackendId`，适配器把它换成 `rx_mutations` 的 `p_backend_id`。服务端比对不上时抛 `RX005`（`DETAIL` 是远端当前身份），
 * 适配器交回 `{ results: [], backendId }`；比对上了回执带 `backend_id`。SQL 侧由回归用例 `push-backend-check` 覆盖。
 */
import { AiaoRx, compactChanges, Entity, EntityBase, PropertyType, SyncType, type IAiaoRxChange } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseConfigError, SupabaseDataError } from '../errors.js';
import { testJwt } from './realtime-test-tokens.js';

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const BACKEND = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';
const ROTATED = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002';

@Entity({
  name: 'CheckNote',
  tableName: 'check_notes',
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class CheckNote extends EntityBase {
  declare title: string;
}

type RpcAnswer = { data: unknown; error: { code?: string; message: string; details?: string } | null; status: number };
type RpcScript = RpcAnswer | Error;

const ok = (data: unknown): RpcAnswer => ({ data, error: null, status: 200 });

/** 记下每一次 RPC 的桩客户端；没登记应答的函数一律按「服务端没部署」（`PGRST202`）应答 */
function createFakeClient(answers: Record<string, RpcScript | RpcScript[]>) {
  const calls: { name: string; params: Record<string, unknown> | undefined }[] = [];
  const served = new Map<string, number>();
  const channel = { on: vi.fn(), subscribe: vi.fn() };
  channel.on.mockReturnValue(channel);
  const rpc = vi.fn(async (name: string, params?: Record<string, unknown>) => {
    calls.push({ name, params });
    if (name === 'rx_check_rls') {
      const tables = (params?.['p_tables'] as { schema: string; table: string }[] | undefined) ?? [];
      return ok(tables.map(table => ({ ...table, exists: true, rlsEnabled: true, relationKind: 'table' })));
    }
    if (name === 'rx_caller_buckets') return ok(['public']);
    const script = answers[name];
    if (script === undefined) {
      return {
        data: null,
        error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
        status: 404
      };
    }
    const sequence = Array.isArray(script) ? script : [script];
    const index = served.get(name) ?? 0;
    served.set(name, index + 1);
    const answer = sequence[Math.min(index, sequence.length - 1)];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const client = {
    rpc,
    from: vi.fn((table: string) => {
      throw new Error(`unexpected table access: ${table}`);
    }),
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => undefined),
    realtime: {
      setAuth: vi.fn(async () => undefined),
      accessTokenValue: testJwt({ role: 'authenticated', sub: USER_A })
    },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) }
  };
  return { client, calls };
}

type FakeClient = ReturnType<typeof createFakeClient>;

function createAdapter(fake: FakeClient): AiaoRxAdapterSupabase {
  const rx = new AiaoRx({
    dbName: `push-check-${crypto.randomUUID().slice(0, 12)}`,
    entities: [CheckNote],
    sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
  });
  return new AiaoRxAdapterSupabase(rx, { client: fake.client as never, supabaseUrl: SCOPE });
}

const change: IAiaoRxChange = {
  id: 7,
  namespace: 'public',
  entity: 'CheckNote',
  entityId: '00000000-0000-4000-8000-000000000701',
  type: 'INSERT',
  branchId: 'main',
  patch: { id: '00000000-0000-4000-8000-000000000701', title: 'note' },
  inversePatch: null,
  clientId: 'client-a',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z')
};

const applied = (extra: Record<string, unknown> = {}): RpcAnswer =>
  ok({
    upserted: [],
    updated: 0,
    deleted: 0,
    changes: 1,
    max_change_id: 501,
    change_id_mapping: [{ localId: 7, remoteId: 501 }],
    entity_results: [],
    ...extra
  });

const merge = (adapter: AiaoRxAdapterSupabase, expectedBackendId?: string) =>
  adapter.mergeChanges(
    compactChanges([change]),
    'main',
    [change],
    expectedBackendId === undefined ? undefined : { expectedBackendId }
  );

const mutationCalls = (fake: FakeClient) => fake.calls.filter(call => call.name === 'rx_mutations');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('写入核对远端身份的协商（US-245）', () => {
  it('服务端声明了 pushBackendCheck：连上之后支持', async () => {
    const fake = createFakeClient({ rx_server_protocol: ok({ protocol: 1, release: '0.0.30', pushBackendCheck: 1 }) });
    const adapter = createAdapter(fake);

    expect(adapter.supportsExpectedBackendId).toBe(false);
    await adapter.connect();

    expect(adapter.supportsExpectedBackendId).toBe(true);
  });

  it('服务端没有声明、或探针没答上来：不支持', async () => {
    const legacy = createFakeClient({ rx_server_protocol: ok({ protocol: 1, release: '0.0.30', bucketExchange: 1 }) });
    const offline = createFakeClient({ rx_server_protocol: new TypeError('Failed to fetch') });
    const adapters = [createAdapter(legacy), createAdapter(offline)];

    for (const adapter of adapters) await adapter.connect();

    expect(adapters.map(adapter => adapter.supportsExpectedBackendId)).toEqual([false, false]);
  });
});

describe('mergeChanges 带上预期的远端身份（US-245）', () => {
  async function connected(mutations: RpcScript | RpcScript[], pushBackendCheck = 1) {
    const fake = createFakeClient({
      rx_server_protocol: ok({ protocol: 1, release: '0.0.30', pushBackendCheck }),
      rx_mutations: mutations
    });
    const adapter = createAdapter(fake);
    await adapter.connect();
    return { adapter, fake };
  }

  it('换成 p_backend_id 发给 rx_mutations，回执里的身份原样交回', async () => {
    const { adapter, fake } = await connected(applied({ backend_id: BACKEND }));

    const result = await merge(adapter, BACKEND);

    expect(mutationCalls(fake)).toHaveLength(1);
    expect(mutationCalls(fake)[0].params).toMatchObject({ p_backend_id: BACKEND, p_receipts: true });
    expect(result).toEqual({
      maxChangeId: 501,
      results: [{ localId: 7, status: 'applied', remoteId: 501 }],
      backendId: BACKEND
    });
  });

  it('远端换了身份（RX005）：交回远端当前身份与空回执，不当作写入失败重试', async () => {
    const { adapter, fake } = await connected({
      data: null,
      error: { code: 'RX005', message: 'rx: the remote backend is not the expected one', details: ROTATED },
      status: 400
    });

    await expect(merge(adapter, BACKEND)).resolves.toEqual({ results: [], backendId: ROTATED });
    expect(mutationCalls(fake)).toHaveLength(1);
  });

  it('不带预期身份：请求与从前逐字相同，回执不带身份', async () => {
    const { adapter, fake } = await connected(applied());

    const result = await merge(adapter);

    expect(mutationCalls(fake)[0].params).not.toHaveProperty('p_backend_id');
    expect(result).not.toHaveProperty('backendId');
  });

  it('回执里的身份缺了或对不上：按响应形状错误报 SupabaseDataError', async () => {
    const missing = await connected(applied());
    const foreign = await connected(applied({ backend_id: ROTATED }));

    await expect(merge(missing.adapter, BACKEND)).rejects.toBeInstanceOf(SupabaseDataError);
    await expect(merge(foreign.adapter, BACKEND)).rejects.toBeInstanceOf(SupabaseDataError);
  });

  it('RX005 却没给出远端当前身份：报 SupabaseDataError', async () => {
    const { adapter } = await connected({
      data: null,
      error: { code: 'RX005', message: 'rx: the remote backend is not the expected one' },
      status: 400
    });

    await expect(merge(adapter, BACKEND)).rejects.toBeInstanceOf(SupabaseDataError);
  });

  it('没协商出能力却收到预期身份：报配置错误，一个请求都不发', async () => {
    const { adapter, fake } = await connected(applied(), 0);

    await expect(merge(adapter, BACKEND)).rejects.toBeInstanceOf(SupabaseConfigError);
    expect(mutationCalls(fake)).toHaveLength(0);
  });

  it('连上之后服务端退回旧 SQL（PGRST202）：报配置错误，提示重连', async () => {
    const { adapter } = await connected({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.rx_mutations(p_backend_id, ...)' },
      status: 404
    });

    const pushing = merge(adapter, BACKEND);

    await expect(pushing).rejects.toBeInstanceOf(SupabaseConfigError);
    await expect(pushing).rejects.toThrow('p_backend_id');
  });
});
