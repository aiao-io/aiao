/**
 * @fileoverview 连接时的服务端协议探针（0.0.30 落盘名改名）—— 桩客户端，不连真栈
 *
 * @remarks
 * 0.0.30 把参考 SQL 的表、函数、频道从旧名 `rxdb_*` 改成了 `rx_*`，不留服务端兼容别名：服务端先升级，客户端后升级。
 * 新客户端连到还停在 0.0.29 及更早参考 SQL 的服务端时，每个 RPC 都是 PostgREST 的 `PGRST202` 原文，看不出是服务端太旧。
 * `connect()` 因此先问 `rx_server_protocol()`：它不在、而改名前的 `rxdb_server_version()` 还在，就报带升级指引的
 * {@link SupabaseConfigError}；其余情形（新服务端、两个都不在、探针本身失败）照旧往下连。
 *
 * 桩客户端记下每一次 RPC；没登记应答的函数一律按「服务端没部署」（`PGRST202`）应答。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType, type EntityType } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseConfigError } from '../errors.js';
import { testJwt } from './realtime-test-tokens.js';

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const LOCAL = { adapter: 'wa-sqlite' };
const REMOTE = { adapter: 'supabase' };
/** 改名前的参考 SQL 里与 `rx_server_version()` 对应的函数：服务端是否停在 0.0.29 及更早就看它在不在 */
const LEGACY_SERVER_VERSION = 'rxdb_server_version';
const PROTOCOL = { protocol: 1, release: '0.0.30' };

@Entity({
  name: 'ProbeNote',
  tableName: 'probe_notes',
  sync: { type: SyncType.Full, local: LOCAL, remote: REMOTE },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class ProbeNote extends EntityBase {
  declare title: string;
}

/** 只存本地、不经远端同步的实体：实例只接身份与授权（US-238） */
@Entity({
  name: 'LocalNote',
  tableName: 'local_notes',
  sync: { type: SyncType.None, local: LOCAL },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class LocalNote extends EntityBase {
  declare title: string;
}

type RpcAnswer = { data: unknown; error: { code?: string; message: string } | null; status: number };
/** 一个 RPC 的应答：固定应答，或抛出（模拟网络层失败） */
type RpcScript = RpcAnswer | Error;

const ok = (data: unknown): RpcAnswer => ({ data, error: null, status: 200 });
const missing = (name: string): RpcAnswer => ({
  data: null,
  error: { code: 'PGRST202', message: `Could not find the function public.${name} without parameters` },
  status: 404
});

/**
 * 记下每一次 RPC 的桩客户端
 *
 * @param answers - 按函数名的应答；同一个函数可给一串，按调用次序取，取完了停在最后一个
 */
function createFakeClient(answers: Record<string, RpcScript | RpcScript[]>) {
  const requests: string[] = [];
  const served = new Map<string, number>();
  const channelInstance = { on: vi.fn(), subscribe: vi.fn() };
  channelInstance.on.mockReturnValue(channelInstance);

  const rpc = vi.fn(async (name: string, params?: { p_tables?: { schema: string; table: string }[] }) => {
    requests.push(`rpc:${name}`);
    if (name === 'rx_check_rls') {
      const tables = params?.p_tables ?? [];
      return ok(tables.map(table => ({ ...table, exists: true, rlsEnabled: true, relationKind: 'table' })));
    }
    if (name === 'rx_caller_buckets') return ok(['public']);
    const script = answers[name];
    if (script === undefined) return missing(name);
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
      requests.push(`from:${table}`);
      throw new Error(`unexpected table access: ${table}`);
    }),
    channel: vi.fn(() => channelInstance),
    removeChannel: vi.fn(async () => undefined),
    realtime: {
      setAuth: vi.fn(async () => undefined),
      accessTokenValue: testJwt({ role: 'authenticated', sub: USER_A })
    },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } })
    }
  };
  return { client, requests };
}

type FakeClient = ReturnType<typeof createFakeClient>;

/** 不经实例连接，直接拿适配器；实例级同步配置只登记远端，实体各自声明怎么同步 */
function createAdapter(entities: EntityType[], fake: FakeClient): AiaoRxAdapterSupabase {
  const rx = new AiaoRx({
    dbName: `probe-${crypto.randomUUID().slice(0, 12)}`,
    entities,
    sync: { type: SyncType.None, local: LOCAL, remote: REMOTE }
  });
  return new AiaoRxAdapterSupabase(rx, { client: fake.client as never, supabaseUrl: SCOPE });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('connect() 先探服务端协议（0.0.30 落盘名改名）', () => {
  it('新名不在、改名前的 rxdb_server_version() 还在：报带升级指引的配置错误，不做 RLS 自检、不订阅', async () => {
    const fake = createFakeClient({ [LEGACY_SERVER_VERSION]: ok('PostgreSQL 17.4') });
    const adapter = createAdapter([ProbeNote], fake);

    const failure = await adapter.connect().then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(SupabaseConfigError);
    expect(String((failure as Error).message)).toContain('0.0.29 or earlier');
    expect(String((failure as Error).message)).toContain('docker/sql/production/rx-rename-upgrade.sql');
    expect(String((failure as Error).message)).toContain('website/docs/migration/persisted-identifiers.md');
    expect(fake.requests).toEqual(['rpc:rx_server_protocol', `rpc:${LEGACY_SERVER_VERSION}`]);
    expect(fake.client.channel).not.toHaveBeenCalled();
  });

  it('旧服务端没升级之前，每次 connect() 都报同一个错误', async () => {
    const fake = createFakeClient({ [LEGACY_SERVER_VERSION]: ok('PostgreSQL 17.4') });
    const adapter = createAdapter([ProbeNote], fake);

    await expect(adapter.connect()).rejects.toBeInstanceOf(SupabaseConfigError);
    await expect(adapter.connect()).rejects.toBeInstanceOf(SupabaseConfigError);

    expect(fake.requests).toEqual([
      'rpc:rx_server_protocol',
      `rpc:${LEGACY_SERVER_VERSION}`,
      'rpc:rx_server_protocol',
      `rpc:${LEGACY_SERVER_VERSION}`
    ]);
  });

  it('新服务端：先问协议再做 RLS 自检，答出过一次之后的 connect() 不再问', async () => {
    const fake = createFakeClient({ rx_server_protocol: ok(PROTOCOL) });
    const adapter = createAdapter([ProbeNote], fake);

    await adapter.connect();
    await adapter.disconnect();
    await adapter.connect();

    expect(fake.requests.filter(request => request === 'rpc:rx_server_protocol')).toHaveLength(1);
    expect(fake.requests.slice(0, 2)).toEqual(['rpc:rx_server_protocol', 'rpc:rx_check_rls']);
    expect(fake.requests).not.toContain(`rpc:${LEGACY_SERVER_VERSION}`);
  });

  it('两个函数都不在（例如只装了部分参考 SQL）：照旧往下连，不报错', async () => {
    const fake = createFakeClient({});
    const adapter = createAdapter([ProbeNote], fake);

    await adapter.connect();

    expect(fake.requests.slice(0, 3)).toEqual([
      'rpc:rx_server_protocol',
      `rpc:${LEGACY_SERVER_VERSION}`,
      'rpc:rx_check_rls'
    ]);
  });

  it('探针本身失败（离线、超时）：照旧往下连，下一次 connect() 再问', async () => {
    const fake = createFakeClient({ rx_server_protocol: [new TypeError('Failed to fetch'), ok(PROTOCOL)] });
    const adapter = createAdapter([ProbeNote], fake);

    await adapter.connect();
    await adapter.disconnect();
    await adapter.connect();

    expect(fake.requests.filter(request => request === 'rpc:rx_server_protocol')).toHaveLength(2);
    expect(fake.requests).not.toContain(`rpc:${LEGACY_SERVER_VERSION}`);
  });

  it('PostgREST 报的是别的错误（例如 5xx）：不当成旧服务端，照旧往下连', async () => {
    const fake = createFakeClient({
      rx_server_protocol: { data: null, error: { code: '503', message: 'upstream unavailable' }, status: 503 },
      [LEGACY_SERVER_VERSION]: ok('PostgreSQL 17.4')
    });
    const adapter = createAdapter([ProbeNote], fake);

    await adapter.connect();

    expect(fake.requests).not.toContain(`rpc:${LEGACY_SERVER_VERSION}`);
  });

  it('只接身份与授权的实例（US-238）：连接时不发探针', async () => {
    const fake = createFakeClient({ [LEGACY_SERVER_VERSION]: ok('PostgreSQL 17.4') });
    const adapter = createAdapter([LocalNote], fake);

    await adapter.connect();

    expect(fake.requests).toEqual([]);
  });
});
