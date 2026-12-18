/**
 * @fileoverview 写入带回读取（US-044）与条件写入（US-247），Storefront 计划 P6、P7—— 桩客户端，不连真栈
 *
 * @remarks
 * 服务端在 `rx_server_protocol()` 里声明 `mutationsReconcile`，适配器连接时协商出来（`supportsMergeReconcile`），同步插件才给
 * `mergeChanges` 带上 `reconcile`。适配器把这一批写入换成 `rx_mutations_reconcile`：同一个事务里先写（`conditional` 时先核对游标之后
 * 没有别的客户端的改动），再按请求读一页。回执照常按 `rx_mutations` 解析，读到的页按批读的规则校验。SQL 侧由集成用例覆盖。
 */
import { AiaoRx, compactChanges, Entity, EntityBase, PropertyType, SyncType, type IAiaoRxChange } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseConfigError, SupabaseDataError } from '../errors.js';
import { testJwt } from './realtime-test-tokens.js';

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const BUCKET = `user:${USER_A}`;
const BACKEND = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';
const ROTATED = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002';

@Entity({
  name: 'ReconcileNote',
  tableName: 'reconcile_notes',
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class ReconcileNote extends EntityBase {
  declare title: string;
}

type RpcAnswer = { data: unknown; error: { code?: string; message: string; details?: string } | null; status: number };

const ok = (data: unknown): RpcAnswer => ({ data, error: null, status: 200 });

/** 记下每一次 RPC 的桩客户端；没登记应答的函数一律按「服务端没部署」（`PGRST202`）应答 */
function createFakeClient(answers: Record<string, RpcAnswer>) {
  const calls: { name: string; params: Record<string, unknown> | undefined }[] = [];
  const channel = { on: vi.fn(), subscribe: vi.fn() };
  channel.on.mockReturnValue(channel);
  const rpc = vi.fn(async (name: string, params?: Record<string, unknown>) => {
    calls.push({ name, params });
    if (name === 'rx_check_rls') return ok([]);
    if (name === 'rx_caller_buckets') return ok([BUCKET]);
    return (
      answers[name] ?? {
        data: null,
        error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
        status: 404
      }
    );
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

const PROTOCOL = { protocol: 1, release: '0.0.30', bucketExchange: 1, pushBackendCheck: 1, mutationsReconcile: 1 };

async function connected(answers: Record<string, RpcAnswer>, protocol: Record<string, unknown> = PROTOCOL) {
  const fake = createFakeClient({ rx_server_protocol: ok(protocol), ...answers });
  const rx = new AiaoRx({
    dbName: `merge-reconcile-${crypto.randomUUID().slice(0, 12)}`,
    entities: [ReconcileNote],
    sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
  });
  const adapter = new AiaoRxAdapterSupabase(rx, {
    client: fake.client as never,
    supabaseUrl: SCOPE,
    bucketExchange: 'user',
    rlsCheck: false
  });
  await adapter.connect();
  return { adapter, fake };
}

const change: IAiaoRxChange = {
  id: 7,
  namespace: 'public',
  entity: 'ReconcileNote',
  entityId: '00000000-0000-4000-8000-000000000701',
  type: 'INSERT',
  branchId: 'main',
  patch: { id: '00000000-0000-4000-8000-000000000701', title: 'note' },
  inversePatch: null,
  clientId: 'client-a',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z')
};

const requests = [{ namespace: 'public', entity: 'ReconcileNote', bucket: BUCKET, cursor: 3 }];
const page = {
  namespace: 'public',
  entity: 'ReconcileNote',
  bucket: BUCKET,
  kind: 'changes',
  rows: [],
  hasMore: false
};
const exchange = { backendId: BACKEND, subject: USER_A, buckets: [BUCKET], pages: [page] };
const receipts = {
  upserted: [],
  updated: 0,
  deleted: 0,
  changes: 1,
  max_change_id: 501,
  change_id_mapping: [{ localId: 7, remoteId: 501 }],
  entity_results: [],
  backend_id: BACKEND
};

/** 带回读取的一批写入；`expectedBackendId` 为 `null` 时不带预期身份 */
const merge = (
  adapter: AiaoRxAdapterSupabase,
  { conditional = true, expectedBackendId = BACKEND }: { conditional?: boolean; expectedBackendId?: string | null } = {}
) =>
  adapter.mergeChanges(compactChanges([change]), 'main', [change], {
    ...(expectedBackendId === null ? {} : { expectedBackendId }),
    reconcile: { requests, limit: 100, conditional }
  });

const reconcileCalls = (fake: FakeClient) => fake.calls.filter(call => call.name === 'rx_mutations_reconcile');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('写入带回读取与条件写入的协商（US-044、US-247）', () => {
  it('服务端声明了 mutationsReconcile：连上之后支持', async () => {
    const { adapter } = await connected({});

    expect(adapter.supportsMergeReconcile).toBe(true);
  });

  it('服务端没有声明：不支持', async () => {
    const { adapter } = await connected({}, { ...PROTOCOL, mutationsReconcile: undefined });

    expect(adapter.supportsMergeReconcile).toBe(false);
  });
});

describe('待拉数按记录计的协商（US-226）', () => {
  it('服务端声明了 pullRecordCount：连上之后按记录计', async () => {
    const { adapter } = await connected({}, { ...PROTOCOL, pullRecordCount: 1 });

    expect(adapter.pullRecordCount).toBe(true);
  });

  it('旧服务端没有声明：照旧按行计，连接照常', async () => {
    const { adapter } = await connected({});

    expect(adapter.pullRecordCount).toBe(false);
  });
});

describe('mergeChanges 带回读取（US-044）、做条件写入（US-247）', () => {
  it('换成 rx_mutations_reconcile：回执照常解析，带回的那一页按批读校验后交回', async () => {
    const { adapter, fake } = await connected({
      rx_mutations_reconcile: ok({ mutations: receipts, exchange })
    });

    const result = await merge(adapter);

    expect(reconcileCalls(fake)).toHaveLength(1);
    expect(fake.calls.some(call => call.name === 'rx_mutations')).toBe(false);
    expect(reconcileCalls(fake)[0].params).toMatchObject({
      p_backend_id: BACKEND,
      p_requests: requests,
      p_limit: 100,
      p_conditional: true,
      p_changes: [expect.objectContaining({ localId: 7, clientId: 'client-a' })]
    });
    expect(result).toMatchObject({
      maxChangeId: 501,
      results: [{ localId: 7, status: 'applied', remoteId: 501 }],
      backendId: BACKEND,
      reconcile: { mismatch: false, backendId: BACKEND, buckets: [BUCKET], pages: [{ kind: 'changes', rows: [] }] }
    });
    expect(result).not.toHaveProperty('conflict');
  });

  it('条件不满足：一行没写，交回 conflict 与从游标起读的那一页', async () => {
    const { adapter } = await connected({ rx_mutations_reconcile: ok({ conflict: true, exchange }) });

    await expect(merge(adapter)).resolves.toMatchObject({
      results: [],
      backendId: BACKEND,
      conflict: true,
      reconcile: { mismatch: false, pages: [{ kind: 'changes' }] }
    });
  });

  it('远端换了身份：一行没写，只交回远端当前的身份', async () => {
    const { adapter } = await connected({ rx_mutations_reconcile: ok({ backendId: ROTATED }) });

    await expect(merge(adapter)).resolves.toEqual({ results: [], backendId: ROTATED });
  });

  it('不带条件：p_conditional 为 false', async () => {
    const { adapter, fake } = await connected({ rx_mutations_reconcile: ok({ mutations: receipts, exchange }) });

    await merge(adapter, { conditional: false });

    expect(reconcileCalls(fake)[0].params).toMatchObject({ p_conditional: false });
  });

  it.each([
    { title: '读回的页缺了', data: { mutations: receipts, exchange: { ...exchange, pages: [] } } },
    {
      title: '读回的页越界',
      data: { mutations: receipts, exchange: { ...exchange, pages: [{ ...page, bucket: 'user:x' }] } }
    },
    { title: '没写也没说冲突', data: { exchange } },
    { title: '冲突却没有读回', data: { conflict: true } }
  ])('$title：报 SupabaseDataError', async ({ data }) => {
    const { adapter } = await connected({ rx_mutations_reconcile: ok(data) });

    await expect(merge(adapter)).rejects.toBeInstanceOf(SupabaseDataError);
  });

  it('没协商出能力：报配置错误，一个写入请求都不发', async () => {
    const { adapter, fake } = await connected({}, { ...PROTOCOL, mutationsReconcile: undefined });

    await expect(merge(adapter)).rejects.toBeInstanceOf(SupabaseConfigError);
    expect(reconcileCalls(fake)).toHaveLength(0);
  });

  it('没带预期身份：报配置错误（读回的页要按身份校验）', async () => {
    const { adapter, fake } = await connected({});

    await expect(merge(adapter, { expectedBackendId: null })).rejects.toBeInstanceOf(SupabaseConfigError);
    expect(reconcileCalls(fake)).toHaveLength(0);
  });
});
