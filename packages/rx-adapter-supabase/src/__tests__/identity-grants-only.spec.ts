/**
 * @fileoverview 只接身份与授权的实例（US-238）—— 桩客户端，不连真栈
 *
 * @remarks
 * 实例里没有实体经 Supabase 同步（实体全部只存本地，共享数据由应用经自己的服务端命令改变）时，适配器只为
 * 身份核对（US-035）与授权快照（US-029）连上：连接时不做 RLS 自检、不订阅变更频道、不问分区，服务端只需部署
 * 授权函数；同步入口报配置错误，不打到服务端根本没装的日志 SQL 上。有实体经它同步时一切照旧。
 *
 * 桩客户端记下每一次 RPC 与表访问；授权函数之外的 RPC 一律按「服务端没部署」（PGRST202）应答，表访问直接报错。
 * 只部署最小安装集的真栈用例见 `identity-grants-only-stack.spec.ts`；最小安装集的 SQL 与完整安装（04）的一致性在文末。
 */
import {
  AiaoRx,
  AiaoRxIdentityMismatchError,
  Entity,
  EntityBase,
  PropertyType,
  SyncType,
  type EntityType,
  type SyncOptions
} from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseConfigError } from '../errors.js';
import { RX_CHANGES_TOPIC } from '../handle_supabase_change.js';
import { testJwt } from './realtime-test-tokens.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const USER_B = '00000000-0000-4000-8000-0000000000b2';
const LOCAL = { adapter: 'wa-sqlite' };
const REMOTE = { adapter: 'supabase' };
/** 实例级配置：远端只为授权快照而配，实体各自声明怎么同步 */
const INSTANCE_SYNC = { type: SyncType.None, local: LOCAL, remote: REMOTE } satisfies SyncOptions;
/** 快照里的权限名按字母序排好，桩应答也按这个顺序给，断言才能原样比对 */
const TEAM_GRANTS = [{ scope: 'team:t1', permissions: ['edit', 'read'] }];
/** 只存本地、按团队作用域判定写权限的实体：Admin 团队库的形状 */
@Entity({
  name: 'TeamNote',
  tableName: 'team_notes',
  sync: { type: SyncType.None, local: LOCAL },
  access: { scope: { property: 'teamId', prefix: 'team:' } },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'teamId', type: PropertyType.string }
  ]
})
class TeamNote extends EntityBase {
  declare title: string;
  declare teamId: string;
}

@Entity({
  name: 'SyncedNote',
  tableName: 'synced_notes',
  sync: { type: SyncType.Full, local: LOCAL, remote: REMOTE },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class SyncedNote extends EntityBase {
  declare title: string;
}

@Entity({
  name: 'CachedNote',
  tableName: 'cached_notes',
  sync: { type: SyncType.QueryCache, local: LOCAL, remote: REMOTE },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class CachedNote extends EntityBase {
  declare title: string;
}

/** 实体上的远端名只是占位：日志同步经实例的远端走（`push-receipts.spec.ts` 的 `RlsTodo` 就是这样声明的） */
@Entity({
  name: 'PlaceholderNote',
  tableName: 'placeholder_notes',
  sync: { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})
class PlaceholderNote extends EntityBase {
  declare title: string;
}

type AuthListener = (event: string, session: { access_token: string } | null) => void;

const tokenOf = (subject: string): string => testJwt({ role: 'authenticated', sub: subject });

/**
 * 记下每一次请求的桩客户端
 *
 * @param subject - 会话一开始属于谁
 */
function createFakeClient(subject = USER_A) {
  const requests: string[] = [];
  const rlsTables: unknown[] = [];
  const authListeners: AuthListener[] = [];
  let token = tokenOf(subject);
  const channelInstance = { on: vi.fn(), subscribe: vi.fn() };
  channelInstance.on.mockReturnValue(channelInstance);

  const rpc = vi.fn(async (name: string, params?: { p_tables?: { schema: string; table: string }[] }) => {
    requests.push(`rpc:${name}`);
    if (name === 'rx_caller_grants') return { data: TEAM_GRANTS, error: null, status: 200 };
    if (name === 'rx_caller_buckets') return { data: ['public'], error: null, status: 200 };
    // 完整安装的服务端协议（连接时的改名探针问它）；只装最小安装集的库没有它，只接授权的实例也不问
    if (name === 'rx_server_protocol') return { data: { protocol: 1, release: '0.0.30' }, error: null, status: 200 };
    if (name === 'rx_check_rls') {
      const tables = params?.p_tables ?? [];
      rlsTables.push(...tables);
      return {
        data: tables.map(table => ({ ...table, exists: true, rlsEnabled: true, relationKind: 'table' })),
        error: null,
        status: 200
      };
    }
    return {
      data: null,
      error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
      status: 404
    };
  });
  const from = vi.fn((table: string) => {
    requests.push(`from:${table}`);
    throw new Error(`unexpected table access: ${table}`);
  });
  const client = {
    rpc,
    from,
    channel: vi.fn(() => channelInstance),
    removeChannel: vi.fn(async () => undefined),
    realtime: {
      setAuth: vi.fn(async () => undefined),
      get accessTokenValue() {
        return token;
      }
    },
    auth: {
      onAuthStateChange: (listener: AuthListener) => {
        authListeners.push(listener);
        return { data: { subscription: { unsubscribe: () => undefined } } };
      }
    }
  };

  return {
    client,
    requests,
    rlsTables,
    /** 会话换了主人：之后每个请求带的是它的令牌 */
    signInAs(next: string) {
      token = tokenOf(next);
    },
    /** 认证客户端报一次登录事件 */
    emitSignIn(next: string) {
      token = tokenOf(next);
      for (const listener of authListeners) listener('SIGNED_IN', { access_token: token });
    }
  };
}

type FakeClient = ReturnType<typeof createFakeClient>;

/** 等实时队列里排着的轮换都跑完 */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const databases: AiaoRx[] = [];

afterEach(async () => {
  await Promise.all(databases.splice(0).map(rx => rx.disconnectAll()));
  vi.restoreAllMocks();
});

/**
 * 建实例、登记本地库与 Supabase 适配器，不连接
 *
 * @param entities - 实例的实体
 * @param fake - 桩客户端
 * @param declared - 库声明的身份（`AiaoRxOptions.identity.subject`）；不给就不声明
 */
function openDatabase(entities: EntityType[], fake: FakeClient, declared?: string): AiaoRx {
  const rx = new AiaoRx({
    dbName: `grants-${crypto.randomUUID().slice(0, 12)}`,
    context: { userId: USER_A },
    ...(declared === undefined ? {} : { identity: { scope: SCOPE, subject: declared } }),
    entities,
    sync: INSTANCE_SYNC
  });
  databases.push(rx);
  rx.adapter(
    'wa-sqlite',
    db => new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS', async: true, worker: false, wasmPath: asyncWasmPath })
  );
  rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: fake.client as never, supabaseUrl: SCOPE }));
  return rx;
}

/** 不经实例连接，直接拿适配器（实例不连本地库） */
function createAdapter(entities: EntityType[], fake: FakeClient): AiaoRxAdapterSupabase {
  const rx = new AiaoRx({ dbName: `grants-${crypto.randomUUID().slice(0, 12)}`, entities, sync: INSTANCE_SYNC });
  return new AiaoRxAdapterSupabase(rx, { client: fake.client as never, supabaseUrl: SCOPE });
}

/** 适配器自己打到控制台的每一条（info / warn / error） */
function captureSupabaseLogs(): () => string[] {
  const spies = (['info', 'warn', 'error'] as const).map(level => vi.spyOn(console, level));
  return () =>
    spies
      .flatMap(spy => spy.mock.calls)
      .map(args => args.map(String).join(' '))
      .filter(line => line.startsWith('[AiaoRx Supabase]') || line.includes('Supabase Realtime'));
}

describe('实例里没有实体经 Supabase 同步：只接身份与授权（US-238）', () => {
  it('AC#1 连接时只调授权函数：不做 RLS 自检、不问分区、不订阅变更频道，控制台没有自检或频道告警', async () => {
    const fake = createFakeClient();
    const logs = captureSupabaseLogs();
    const rx = openDatabase([TeamNote], fake, USER_A);

    await rx.connect('wa-sqlite');
    await rx.connect('supabase');

    expect(fake.requests).toEqual(['rpc:rx_caller_grants']);
    expect(fake.client.channel).not.toHaveBeenCalled();
    expect(rx.grants.snapshot).toMatchObject({ source: 'remote', grants: TEAM_GRANTS });
    expect(logs()).toEqual([]);
  });

  it('AC#2 之后的刷新、登录事件与令牌换人：只再问授权函数，不补订阅', async () => {
    const fake = createFakeClient();
    const logs = captureSupabaseLogs();
    const rx = openDatabase([TeamNote], fake);
    await rx.connect('wa-sqlite');
    await rx.connect('supabase');

    await rx.grants.refresh();
    fake.emitSignIn(USER_B);
    const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
    await adapter.callerIdentity();
    await settle();

    expect(fake.requests).toEqual(['rpc:rx_caller_grants', 'rpc:rx_caller_grants']);
    expect(fake.client.channel).not.toHaveBeenCalled();
    expect(logs()).toEqual([]);
  });

  it('AC#3 会话换成另一个用户：下一次碰远端照常报 AiaoRxIdentityMismatchError，一个请求都不发', async () => {
    const fake = createFakeClient();
    const rx = openDatabase([TeamNote], fake, USER_A);
    await rx.connect('wa-sqlite');
    await rx.connect('supabase');
    const sent = fake.requests.length;

    fake.signInAs(USER_B);

    await expect(rx.grants.refresh()).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(fake.requests).toHaveLength(sent);
  });

  it('AC#5 误调同步入口 pull() / push()：配置错误，说明实例没有经该远端同步的实体；不碰日志 SQL', async () => {
    const fake = createFakeClient();
    const rx = openDatabase([TeamNote], fake, USER_A);
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect('wa-sqlite');
    await rx.connect('supabase');

    for (const entry of [() => rx.syncManager.pull(), () => rx.syncManager.push()]) {
      const error = await entry().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(SupabaseConfigError);
      expect((error as Error).message).toMatch(/no entity of this AiaoRx instance syncs through the Supabase remote/);
    }
    expect(new Set(fake.requests)).toEqual(new Set(['rpc:rx_caller_grants']));
  });

  it.each<[string, (adapter: AiaoRxAdapterSupabase) => Promise<unknown>]>([
    ['backendId', adapter => adapter.backendId()],
    ['syncIdentity', adapter => adapter.syncIdentity()],
    ['pullChanges', adapter => adapter.pullChanges(0)],
    ['pullChangesBatch', adapter => adapter.pullChangesBatch([])],
    ['mergeChanges', adapter => adapter.mergeChanges({ inserts: new Map(), updates: new Map(), deletes: new Map() })],
    ['getChangeCount', adapter => adapter.getChangeCount(0)],
    ['countPendingChanges', adapter => adapter.countPendingChanges([], [])],
    ['getCallerBuckets', adapter => adapter.getCallerBuckets()],
    ['getEntitySyncInfo', adapter => adapter.getEntitySyncInfo('public', 'TeamNote')],
    ['getEntitySyncInfos', adapter => adapter.getEntitySyncInfos([])],
    ['getBucketSnapshotPoint', adapter => adapter.getBucketSnapshotPoint('public', 'TeamNote', 'team:t1')],
    ['getBucketChangeCount', adapter => adapter.getBucketChangeCount('public', 'TeamNote', 'team:t1', 0, [])],
    ['pullBucketSnapshot', adapter => adapter.pullBucketSnapshot('public', 'TeamNote', 'team:t1', undefined, null, 10)],
    ['pullBucketChanges', adapter => adapter.pullBucketChanges(0, 10, 'public', 'TeamNote', 'team:t1')],
    ['pushBranches', adapter => adapter.pushBranches([])],
    ['pullBranches', adapter => adapter.pullBranches()]
  ])('直接调适配器的同步方法 %s：配置错误，一个请求都不发', async (_label, call) => {
    const fake = createFakeClient();
    const adapter = createAdapter([TeamNote], fake);

    await expect(call(adapter)).rejects.toBeInstanceOf(SupabaseConfigError);
    expect(fake.requests).toEqual([]);
  });

  it('本地照常建分支：history 插件建分支前问远端 branchExists()，不发请求、答 false（本实例的分支从不登记到远端）', async () => {
    const fake = createFakeClient();
    const rx = openDatabase([TeamNote], fake, USER_A);
    rx.use(aiaoRxPluginHistory);
    await rx.connect('wa-sqlite');
    await rx.connect('supabase');
    const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;

    await expect(adapter.branchExists('main')).resolves.toBe(false);
    const branch = await rx.versionManager.createBranch('feature');

    expect(branch.id).toBe('feature');
    expect(fake.requests).toEqual(['rpc:rx_caller_grants']);
  });

  it('两侧都声明却 SyncType.None 的实体同样不算：它从不碰远端', async () => {
    @Entity({
      name: 'PairedNote',
      tableName: 'paired_notes',
      sync: { type: SyncType.None, local: LOCAL, remote: REMOTE },
      properties: [{ name: 'title', type: PropertyType.string }]
    })
    class PairedNote extends EntityBase {
      declare title: string;
    }
    const fake = createFakeClient();
    const adapter = createAdapter([PairedNote], fake);

    await adapter.connect();

    expect(fake.requests).toEqual([]);
    expect(fake.client.channel).not.toHaveBeenCalled();
  });
});

describe('有实体经 Supabase 同步：与现状一致（US-238 AC#4）', () => {
  it.each<[string, EntityType, string]>([
    ['Full', SyncedNote, 'synced_notes'],
    ['QueryCache', CachedNote, 'cached_notes'],
    ['远端名只是占位的 Full', PlaceholderNote, 'placeholder_notes']
  ])('%s 实体与只存本地的实体同在：自检含日志表与它的表、问分区并订阅变更频道', async (_label, EntityType, table) => {
    const fake = createFakeClient();
    const adapter = createAdapter([TeamNote, EntityType], fake);

    await adapter.connect();

    expect(fake.requests).toEqual(['rpc:rx_server_protocol', 'rpc:rx_check_rls', 'rpc:rx_caller_buckets']);
    expect(fake.rlsTables).toEqual([
      { schema: 'public', table: 'rx_change' },
      { schema: 'public', table: 'rx_branch' },
      { schema: 'public', table }
    ]);
    expect(fake.client.channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
  });

  it('同步方法照常放行：直接调 mergeChanges 不报配置错误（空批次不发请求，交回空回执）', async () => {
    const fake = createFakeClient();
    const adapter = createAdapter([TeamNote, PlaceholderNote], fake);

    await expect(adapter.mergeChanges({ inserts: new Map(), updates: new Map(), deletes: new Map() })).resolves.toEqual(
      { results: [] }
    );
  });
});

const FULL_INSTALL_PATH = '../../../../docker/sql/04-rx-utils-functions.sql';
const GRANTS_ONLY_PATH = '../../../../docker/sql/production/rx-identity-grants-only.sql';
/** 完整安装（04）与最小安装集的 SQL 原文；仓库根下的文件经 glob 读，不当成模块导入 */
const SQL_SOURCES = import.meta.glob<string>(
  ['../../../../docker/sql/04-rx-utils-functions.sql', '../../../../docker/sql/production/rx-identity-grants-only.sql'],
  { query: '?raw', import: 'default', eager: true }
);

function sqlSource(path: string): string {
  const sql = SQL_SOURCES[path];
  if (sql === undefined) throw new Error(`读不到 ${path}`);
  return sql;
}

const FULL_INSTALL_SQL = sqlSource(FULL_INSTALL_PATH);
const GRANTS_ONLY_SQL = sqlSource(GRANTS_ONLY_PATH);

/** 从 SQL 文件里取出一个函数的完整定义：从 `CREATE OR REPLACE FUNCTION <签名>` 到函数体结尾的 `$$;` */
function functionDefinition(sql: string, signature: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${signature}`);
  expect(start, signature).toBeGreaterThanOrEqual(0);
  return sql.slice(start, sql.indexOf('$$;', start) + '$$;'.length);
}

describe('最小安装集的 SQL（docker/sql/production/rx-identity-grants-only.sql）', () => {
  it.each(['public.rx_caller_grants()', 'public.rx_caller_scopes(p_permission text)'])(
    '%s 与 04 的平台默认逐字一致：两种安装给同一个用户同一份授权',
    signature => {
      expect(functionDefinition(GRANTS_ONLY_SQL, signature)).toBe(functionDefinition(FULL_INSTALL_SQL, signature));
    }
  );

  it('只建这两个函数：没有日志表、策略、触发器与别的函数', () => {
    const created = [
      ...GRANTS_ONLY_SQL.matchAll(
        /CREATE (?:OR REPLACE )?(FUNCTION|TABLE|VIEW|POLICY|TRIGGER|SCHEMA|INDEX)\s+([\w.]+)/g
      )
    ].map(([, kind, name]) => `${kind} ${name}`);

    expect(created).toEqual(['FUNCTION public.rx_caller_grants', 'FUNCTION public.rx_caller_scopes']);
  });
});
