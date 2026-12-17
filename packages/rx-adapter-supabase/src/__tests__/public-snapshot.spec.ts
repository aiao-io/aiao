/**
 * @fileoverview 公开分区按版本共享快照（US-248，Storefront 计划 P8）—— 桩客户端，不连真栈
 *
 * @remarks
 * 应用给访客库的适配器一个 `publicSnapshot`：版本清单（每个实体在公开分区的日志水位）与按版本取的快照，通常是能被 CDN 与浏览器
 * 缓存的两个地址。批读公开分区时先看清单：本机已读到清单的水位就交回空页、不发请求；本机还没有快照就取清单版本的共享快照；
 * 本机落后于清单、或清单的远端身份不是本机绑定的那一个时照常批读。清单与快照的错误照样报出来，不换路径掩盖。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseDataError } from '../errors.js';
import type { SupabasePublicSnapshotSource } from '../supabase.interface.js';
import { testJwt } from './realtime-test-tokens.js';

const SCOPE = 'https://project-a.supabase.co';
const BACKEND = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';
const ROTATED = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002';
const KEY = 'public:SharedItem';

@Entity({
  name: 'SharedItem',
  tableName: 'shared_items',
  sync: { type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class SharedItem extends EntityBase {
  declare title: string;
}

const ok = (data: unknown) => ({ data, error: null, status: 200 });

/** 桩客户端：只答协议探针、分区与批读；不给令牌时是没有会话的访客 */
function createFakeClient(exchange: unknown, accessToken: string | null) {
  const channel = { on: vi.fn(), subscribe: vi.fn() };
  channel.on.mockReturnValue(channel);
  const rpc = vi.fn(async (name: string) => {
    if (name === 'rx_server_protocol') return ok({ protocol: 1, release: '0.0.30', bucketExchange: 1 });
    if (name === 'rx_caller_buckets') return ok(['public', 'user:test-user']);
    if (name === 'rx_sync_exchange') return ok(exchange);
    return { data: null, error: { code: 'PGRST202', message: `missing ${name}` }, status: 404 };
  });
  return {
    rpc,
    from: vi.fn((table: string) => {
      throw new Error(`unexpected table access: ${table}`);
    }),
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => undefined),
    realtime: { setAuth: vi.fn(async () => undefined), accessTokenValue: accessToken },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) }
  };
}

/** 快照页的行是实体行（与批读的快照同形），不是日志行 */
const row = { id: 'item-1', title: 'lamp', rx_bucket: 'public' };
const snapshotPage = { kind: 'snapshot', point: 10, rows: [row], hasMore: false };
const scope = { namespace: 'public', entity: 'SharedItem', bucket: 'public' };

function source(
  versions: Record<string, number> = { [KEY]: 10 },
  backendId = BACKEND
): SupabasePublicSnapshotSource & {
  manifest: ReturnType<typeof vi.fn>;
  snapshot: ReturnType<typeof vi.fn>;
} {
  return {
    manifest: vi.fn(async () => ({ backendId, versions })),
    snapshot: vi.fn(async () => ({ backendId, version: 10, page: snapshotPage }))
  };
}

async function visitor(
  publicSnapshot: SupabasePublicSnapshotSource | undefined,
  exchange: unknown = {},
  accessToken: string | null = null
) {
  const client = createFakeClient(exchange, accessToken);
  const rx = new AiaoRx({
    dbName: `public-snapshot-${crypto.randomUUID().slice(0, 12)}`,
    entities: [SharedItem],
    sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }
  });
  const adapter = new AiaoRxAdapterSupabase(rx, {
    client: client as never,
    supabaseUrl: SCOPE,
    bucketExchange: 'public',
    rlsCheck: false,
    ...(publicSnapshot ? { publicSnapshot } : {})
  });
  await adapter.connect();
  const exchanges = () => client.rpc.mock.calls.filter(([name]) => name === 'rx_sync_exchange');
  return { adapter, exchanges };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('公开分区按版本共享快照（US-248）', () => {
  it('本机已读到清单的水位：交回空页，不发批读', async () => {
    const shared = source();
    const { adapter, exchanges } = await visitor(shared);

    const result = await adapter.readBucketPages(BACKEND, [{ ...scope, cursor: 10 }], 1000);

    expect(result).toMatchObject({
      mismatch: false,
      buckets: ['public'],
      pages: [{ kind: 'changes', rows: [], hasMore: false }]
    });
    expect(exchanges()).toHaveLength(0);
    expect(shared.snapshot).not.toHaveBeenCalled();
  });

  it('本机还没有快照：按清单的版本取共享快照，按批读的规则校验后交回，不发批读', async () => {
    const shared = source();
    const { adapter, exchanges } = await visitor(shared);

    const result = await adapter.readBucketPages(BACKEND, [{ ...scope, cursor: null }], 1000);

    expect(shared.snapshot).toHaveBeenCalledWith({
      namespace: 'public',
      entity: 'SharedItem',
      version: 10,
      backendId: BACKEND,
      limit: 1000
    });
    expect(result).toMatchObject({ mismatch: false, pages: [{ kind: 'snapshot', point: 10, hasMore: false }] });
    expect(exchanges()).toHaveLength(0);
  });

  it.each([
    { title: '本机落后于清单', cursor: 5, shared: source() },
    { title: '清单没有这个实体', cursor: 10, shared: source({ 'public:Other': 10 }) },
    { title: '清单的远端身份不是本机绑定的那一个', cursor: 10, shared: source(undefined, ROTATED) }
  ])('$title：照常批读', async ({ cursor, shared }) => {
    const exchange = {
      backendId: BACKEND,
      subject: null,
      buckets: ['public'],
      pages: [{ ...scope, kind: 'changes', rows: [], hasMore: false }]
    };
    const { adapter, exchanges } = await visitor(shared, exchange);

    await adapter.readBucketPages(BACKEND, [{ ...scope, cursor }], 1000);

    expect(exchanges()).toHaveLength(1);
  });

  it('登录的调用者：共享快照是匿名视图，照常批读、不看清单', async () => {
    const shared = source();
    const exchange = {
      backendId: BACKEND,
      subject: 'test-user',
      buckets: ['public', 'user:test-user'],
      pages: [{ ...scope, kind: 'changes', rows: [], hasMore: false }]
    };
    const signedIn = testJwt({ role: 'authenticated', sub: 'test-user' });
    const { adapter, exchanges } = await visitor(shared, exchange, signedIn);

    const result = await adapter.readBucketPages(BACKEND, [{ ...scope, cursor: 10 }], 1000);

    expect(result).toMatchObject({ mismatch: false, buckets: ['public', 'user:test-user'] });
    expect(exchanges()).toHaveLength(1);
    expect(shared.manifest).not.toHaveBeenCalled();
  });

  it('没有配置共享快照：照常批读', async () => {
    const exchange = {
      backendId: BACKEND,
      subject: null,
      buckets: ['public'],
      pages: [{ ...scope, kind: 'changes', rows: [], hasMore: false }]
    };
    const { adapter, exchanges } = await visitor(undefined, exchange);

    await adapter.readBucketPages(BACKEND, [{ ...scope, cursor: 10 }], 1000);

    expect(exchanges()).toHaveLength(1);
  });

  it('快照形状不对或身份不符：报 SupabaseDataError，不换路径掩盖', async () => {
    const broken = source();
    broken.snapshot.mockResolvedValueOnce({ backendId: BACKEND, version: 10, page: { ...snapshotPage, rows: [null] } });
    const foreign = source();
    foreign.snapshot.mockResolvedValueOnce({ backendId: ROTATED, version: 10, page: snapshotPage });

    for (const shared of [broken, foreign]) {
      const { adapter, exchanges } = await visitor(shared);
      await expect(adapter.readBucketPages(BACKEND, [{ ...scope, cursor: null }], 1000)).rejects.toBeInstanceOf(
        SupabaseDataError
      );
      expect(exchanges()).toHaveLength(0);
    }
  });

  it.each([
    { title: '版本是负数', manifest: { backendId: BACKEND, versions: { [KEY]: -1 } } },
    { title: '版本不是整数', manifest: { backendId: BACKEND, versions: { [KEY]: 1.5 } } },
    { title: '版本不是数字', manifest: { backendId: BACKEND, versions: { [KEY]: '10' } } },
    { title: '没有远端身份', manifest: { versions: { [KEY]: 10 } } },
    { title: '没有版本表', manifest: { backendId: BACKEND } }
  ])('清单形状不对（$title）：报 SupabaseDataError，不当成「没有变化」，也不发批读', async ({ manifest }) => {
    const shared = source();
    shared.manifest.mockResolvedValueOnce(manifest as never);
    const { adapter, exchanges } = await visitor(shared);

    await expect(adapter.readBucketPages(BACKEND, [{ ...scope, cursor: 10 }], 1000)).rejects.toBeInstanceOf(
      SupabaseDataError
    );
    expect(exchanges()).toHaveLength(0);
  });

  it('清单取不到：错误原样报出来', async () => {
    const shared = source();
    shared.manifest.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { adapter, exchanges } = await visitor(shared);

    await expect(adapter.readBucketPages(BACKEND, [{ ...scope, cursor: 10 }], 1000)).rejects.toThrow('Failed to fetch');
    expect(exchanges()).toHaveLength(0);
  });
});
