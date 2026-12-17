import {
  compactChanges,
  createEntitySyncResolver,
  Entity,
  EntityBase,
  getAiaoRxEntityIdentityKey,
  getEntityMetadata,
  PropertyType,
  SyncStateHub,
  SyncType,
  type AiaoRx,
  type AiaoRxMutationsMap,
  type EntityMetadata,
  type EntityPropertyMetadata,
  type EntityType,
  type IAiaoRxChange,
  type RuleGroup
} from '@aiao/rx';
import type { FindTreeOptions } from '@aiao/rx-plugin-tree';
import { Todo, TypeDemo } from '@aiao/rx-test/entities';
import { Order, OrderItem, User } from '@aiao/rx-test/shop';
import { firstValueFrom, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../AiaoRxAdapterSupabase.js';
import { SupabaseConfigError, SupabaseDataError } from '../errors.js';
import { handleSupabaseChanges, RX_CHANGES_TOPIC } from '../handle_supabase_change.js';
import { SUPABASE_PAGE_SIZE } from '../pagination.js';
import { apply_rule_group } from '../rule_group_builder.js';
import type { SupabaseAdapterOptions } from '../supabase.interface.js';
import type { MergeChangesPayload, MergeChangesUpsertPayload } from '../supabase.merge-changes.js';
import { SupabaseRepository } from '../SupabaseRepository.js';
import { SupabaseTreeRepository } from '../SupabaseTreeRepository.js';
import { SIGNED_IN_TOKEN, testJwt } from './realtime-test-tokens.js';

class FakeTreeEntity {
  id = '';
  title = '';
  parentId: string | null = null;
  createdAt = new Date();
  updatedAt = new Date();
}

@Entity({
  name: 'ScopedRecord',
  namespace: 'shop',
  tableName: 'scoped_records',
  properties: []
})
class ShopScopedRecord extends EntityBase {}

@Entity({
  name: 'ScopedRecord',
  namespace: 'tenant',
  tableName: 'tenant_scoped_records',
  properties: []
})
class TenantScopedRecord extends EntityBase {}

/**
 * public 与 tenant 下同名、同表名的一对实体（RV-01a1bb299b62），远端只靠 schema 区分。
 * QueryCache 经 `queryCacheEntityIdentifier` 给 public 实体传裸名 `Twin`、给 tenant 实体传 `tenant:Twin`。
 */
@Entity({ name: 'Twin', tableName: 'twins', properties: [] })
class PublicTwin extends EntityBase {}

@Entity({ name: 'Twin', namespace: 'tenant', tableName: 'twins', properties: [] })
class TenantTwin extends EntityBase {}

/** 主键 `id` 映射到自定义物理列的实体：查询路径按 columnName 解析，批量写只支持默认 `id` 列 */
@Entity({
  name: 'KeyedRecord',
  tableName: 'keyed_records',
  properties: [{ name: 'id', type: PropertyType.uuid, primary: true, readonly: true, columnName: 'record_key' }]
})
class KeyedRecord extends EntityBase {}

const property = (name: string, type: PropertyType): EntityPropertyMetadata =>
  ({ name, columnName: name, type }) as EntityPropertyMetadata;

function createAiaoRx(entities: EntityType[] = []): AiaoRx {
  const metadata = entities.map(entity => getEntityMetadata(entity));
  return {
    context: { userId: 'test-user', clientId: 'local-client' },
    config: { entities },
    // 与真实实例一样带库级同步解析器：RLS 自检只查经远端同步的实体（系统表与只存本地的实体不查）
    entitySync: createEntitySyncResolver({
      type: SyncType.Full,
      local: { adapter: 'local' },
      remote: { adapter: 'supabase' }
    }),
    schemaManager: {
      getEntityType: vi.fn(
        (name: string, namespace: string) =>
          entities[metadata.findIndex(item => item.name === name && (!namespace || item.namespace === namespace))]
      ),
      getEntityMetadata: vi.fn((name: string, namespace: string) =>
        metadata.find(item => item.name === name && (!namespace || item.namespace === namespace))
      )
    },
    dispatchEvent: vi.fn(),
    // 适配器每次往返都往这儿报结局；本套件不判可达性，用桩避免真 monitor 的退避定时器漏进下个用例
    reachability: { report: () => undefined },
    // 用**真**的 hub 而不是桩：`#refreshPullableCount()` 经 `requestPullableRefresh()`
    // 发请求，重数逻辑自 US-025 阶段 C 起住在 `@aiao/rx-plugin-history` 的执行者里，
    // 而「请求到底有没有送到已绑定的执行者」正是那两条用例要验的 —— 桩会把它验没。
    // 这里不 `use()` 插件：用例自己 `bindPullableRefresh()` 一个 spy 当执行者。
    syncState: new SyncStateHub({ online$: of(true) })
  } as unknown as AiaoRx;
}

const AUTHENTICATED_TOKEN = SIGNED_IN_TOKEN;

const jwtFor = (claims: Record<string, unknown>): string =>
  `header.${btoa(JSON.stringify(claims)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}.signature`;

function createRealtimeAuth(
  accessTokenValue: string | null = AUTHENTICATED_TOKEN,
  accessTokenProvider?: () => Promise<string | null>
) {
  let currentAccessToken = accessTokenValue;
  return {
    setAuth: vi.fn(async () => {
      if (accessTokenProvider) currentAccessToken = await accessTokenProvider();
    }),
    get accessTokenValue() {
      return currentAccessToken;
    },
    set accessTokenValue(value: string | null) {
      currentAccessToken = value;
    }
  };
}

/**
 * @param entities - 实例的实体；默认一个经 Supabase 同步的 `Todo`：适配器只在实例里有实体经它同步时订阅变更、放行日志同步（US-238）
 */
function createAdapter(
  clientOverrides: Record<string, unknown> = {},
  options: Partial<SupabaseAdapterOptions> = {},
  entities: EntityType[] = [Todo]
) {
  // 订阅私有频道前适配器会先 realtime.setAuth() 并看令牌是否属于已登录用户（US-225），桩客户端默认已登录
  const configuredAccessToken = clientOverrides.accessToken;
  const accessTokenProvider =
    typeof configuredAccessToken === 'function' ? (configuredAccessToken as () => Promise<string | null>) : undefined;
  const realtime = clientOverrides.realtime ?? createRealtimeAuth(AUTHENTICATED_TOKEN, accessTokenProvider);
  const client = { realtime, ...clientOverrides };
  const rx = createAiaoRx(entities);

  return new AiaoRxAdapterSupabase(rx, {
    client: client as never,
    supabaseUrl: 'https://project-a.supabase.co',
    ...options
  });
}

function createRepositoryClientMocks() {
  const createResponse = { id: 'todo-create', createdBy: 'test-user', updatedBy: 'test-user' };
  const updateResponse = { id: 'todo-update', updatedBy: 'test-user' };

  const insertSingle = vi.fn(async () => ({ data: createResponse, error: null }));
  const insertSelect = vi.fn(() => ({ single: insertSingle }));
  const insert = vi.fn(() => ({ select: insertSelect }));

  const updateSingle = vi.fn(async () => ({ data: updateResponse, error: null }));
  const updateSelect = vi.fn(() => ({ single: updateSingle }));
  const updateEq = vi.fn(() => ({ select: updateSelect }));
  const update = vi.fn(() => ({ eq: updateEq }));

  const from = vi.fn(() => ({ insert, update }));
  const schema = vi.fn(() => ({ from }));

  return {
    client: { from, schema },
    insert,
    update
  };
}

/** 记录所有链式方法调用的 query builder 替身，方法均返回自身以支持链式调用 */
function recordingQuery() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        return (...args: unknown[]) => {
          calls.push({ method: String(prop), args });
          return proxy;
        };
      }
    }
  );
  return { proxy, calls };
}

interface QueryResponse {
  data: Record<string, unknown>[] | null;
  error: { message: string } | null;
  count?: number | null;
}

function resolvedRecordingQuery(
  response: QueryResponse | ((calls: Array<{ method: string; args: unknown[] }>) => QueryResponse)
) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop === 'symbol' || prop === '@@observable') return undefined;
        if (prop === 'then') {
          return (resolve: (value: QueryResponse) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve(typeof response === 'function' ? response(calls) : response).then(resolve, reject);
        }

        return (...args: unknown[]) => {
          calls.push({ method: String(prop), args });
          return proxy;
        };
      }
    }
  );
  return { proxy, calls };
}

/**
 * 模拟 PostgREST 的分页链尾：`.order(...).range(...)` 之后才 await。
 *
 * 树遍历的每一层都要翻页（SUPA-004），手写替身若停在 `.in()` 就 await，
 * 会把「不分页」这个缺陷当成契约锁住。
 */
function pagedResponse<T>(result: T): { order: () => { range: () => Promise<T> } } {
  return { order: () => ({ range: async () => result }) };
}

function buildTreeRepository(adapter: AiaoRxAdapterSupabase, metadataOverrides: Record<string, unknown> = {}) {
  const repository = Object.create(SupabaseTreeRepository.prototype) as SupabaseTreeRepository<typeof FakeTreeEntity>;
  Object.assign(repository, {
    adapter,
    // 真构造函数走的是 `super(adapter.rx, …)`；这里绕开了构造函数，得自己补上同一份引用
    rx: adapter.rx,
    EntityType: FakeTreeEntity,
    metadata: {
      name: 'MenuLarge',
      tableName: 'menu_large',
      propertyMap: new Map(),
      features: {},
      ...metadataOverrides
    }
  });
  return repository;
}

/** 树用例里的一行远端数据 */
interface TreeRow {
  id: string;
  title: string;
  parentId: string | null;
}

/** 查询链上记录下来的一次调用 */
interface ChainCall {
  method: string;
  args: unknown[];
}

/**
 * 内存版 PostgREST 表：按链上的 `eq` / `is` / `in` 过滤、按 `order` 排序、按 `range` / `limit` 取窗口，
 * 并像服务端 `max-rows` 那样把单次响应截在一页以内。
 *
 * 不翻页、不排序的实现在这里与在真 PostgREST 上一样静默丢行或乱序，不会被替身放过；
 * 判据因此可以只看结果，不必锁定发了哪几条请求。
 */
function createPostgrestTable(rows: readonly TreeRow[]) {
  const select = () => {
    const calls: ChainCall[] = [];
    const builder: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(resolve({ data: runPostgrestQuery(rows, calls), error: null, status: 200 }))
    };
    for (const method of ['eq', 'is', 'in', 'order', 'range', 'limit']) {
      builder[method] = (...args: unknown[]) => {
        calls.push({ method, args });
        return builder;
      };
    }
    return builder;
  };
  const from = vi.fn(() => ({ select }));
  return { schema: vi.fn(() => ({ from })) };
}

/** 按 PostgREST 的语义执行一条记录下来的查询链 */
function runPostgrestQuery(rows: readonly TreeRow[], calls: ChainCall[]): TreeRow[] {
  const matched = rows.filter(row => calls.every(call => matchesPostgrestFilter(row, call)));
  const order = calls.find(call => call.method === 'order');
  if (order) {
    const column = order.args[0] as keyof TreeRow;
    const direction = (order.args[1] as { ascending: boolean }).ascending ? 1 : -1;
    matched.sort((a, b) => direction * String(a[column]).localeCompare(String(b[column])));
  }

  const range = calls.find(call => call.method === 'range');
  const limit = calls.find(call => call.method === 'limit');
  const start = range ? Number(range.args[0]) : 0;
  const size = range ? Number(range.args[1]) - start + 1 : Number(limit?.args[0] ?? SUPABASE_PAGE_SIZE);
  return matched.slice(start, start + Math.min(size, SUPABASE_PAGE_SIZE));
}

/** PostgREST 走 URL 传参，`eq` / `in` 按字符串比较；`null` 只有 `is` 能匹配 */
function matchesPostgrestFilter(row: TreeRow, { method, args }: ChainCall): boolean {
  const cell = row[args[0] as keyof TreeRow];
  if (method === 'eq') return cell !== null && String(cell) === String(args[1]);
  if (method === 'is') return cell === null;
  if (method === 'in') return cell !== null && (args[1] as unknown[]).map(String).includes(String(cell));
  return true;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('supabase review regressions', () => {
  it('支持 accessToken 配置的客户端读取当前用户身份', async () => {
    const adapter = createAdapter({
      accessToken: async () => jwtFor({ role: 'authenticated', sub: 'user-from-token' })
    });

    await expect(adapter.callerIdentity()).resolves.toEqual({
      scope: 'https://project-a.supabase.co',
      subject: 'user-from-token'
    });
  });

  it('accessToken 为空或没有 sub 时按 anon 处理', async () => {
    const emptyTokenAdapter = createAdapter({ accessToken: async () => null });
    const malformedTokenAdapter = createAdapter({ accessToken: async () => jwtFor({ role: 'anon' }) });

    await expect(emptyTokenAdapter.callerIdentity()).resolves.toEqual({
      scope: 'https://project-a.supabase.co',
      subject: 'anon'
    });
    await expect(malformedTokenAdapter.callerIdentity()).resolves.toEqual({
      scope: 'https://project-a.supabase.co',
      subject: 'anon'
    });
  });

  it('requires a non-empty URL and key when no client is supplied', () => {
    const rx = createAiaoRx();

    expect(() => new AiaoRxAdapterSupabase(rx, {})).toThrow(SupabaseConfigError);
    expect(() => new AiaoRxAdapterSupabase(rx, { supabaseUrl: '  ', supabaseKey: 'test-key' })).toThrow(
      SupabaseConfigError
    );
    expect(
      () => new AiaoRxAdapterSupabase(rx, { supabaseUrl: 'https://example.supabase.co', supabaseKey: '  ' })
    ).toThrow(SupabaseConfigError);
  });

  it('checks RLS for the change and branch system tables by default', async () => {
    const subscribe = vi.fn(() => undefined);
    const channel = vi.fn(() => ({ on: vi.fn(() => ({ subscribe })) }));
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const adapter = createAdapter({ rpc, channel }, {}, [Todo]);

    await adapter.connect();

    expect(rpc).toHaveBeenCalledWith('rx_check_rls', {
      p_tables: expect.arrayContaining([
        { schema: 'public', table: 'rx_change' },
        { schema: 'public', table: 'rx_branch' },
        { schema: 'public', table: 'todos' }
      ])
    });
  });

  it('scopes pull and count queries by both logical namespace and entity', async () => {
    const pullQuery = resolvedRecordingQuery({ data: [], error: null });
    const countQuery = resolvedRecordingQuery({ data: [{ id: 9 }], count: 1, error: null });
    const from = vi.fn().mockReturnValueOnce(pullQuery.proxy).mockReturnValueOnce(countQuery.proxy);
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord]);

    await adapter.pullChanges(0, 10, ['shop:ScopedRecord']);
    await adapter.getChangeCount(0, ['shop:ScopedRecord']);

    for (const calls of [pullQuery.calls, countQuery.calls]) {
      expect(calls).toContainEqual({ method: 'eq', args: ['namespace', 'shop'] });
      expect(calls).toContainEqual({ method: 'eq', args: ['entity', 'ScopedRecord'] });
      // 与 rx_pull_changes 同口径：分区日志只经按区 RPC 拉取，旧式拉取与计数都只看未分区日志
      expect(calls).toContainEqual({ method: 'is', args: ['bucket', null] });
    }
  });

  /**
   * `filter` 只在恰好一个实体 scope 时才被应用，其余情况静默忽略 ——
   * 对以 filter 做数据隔离（多租户按 `ownerId` 过滤）的场景就是越权数据下发。
   * 按「无 fallback 兜底」铁律，无法应用时必须 fail-fast 而不是降级为全量拉取。
   */
  it('pullChanges 在多 scope 下带 filter 时必须抛错，而不是静默返回未过滤结果', async () => {
    const from = vi.fn();
    const adapter = createAdapter({ from }, {}, [Todo, ShopScopedRecord]);
    const filter = {
      combinator: 'and',
      rules: [{ field: 'ownerId', operator: '=', value: 'u1' }]
    } as RuleGroup<Record<string, unknown>> as RuleGroup<unknown>;

    await expect(adapter.pullChanges(0, 10, ['Todo', 'shop:ScopedRecord'], filter)).rejects.toThrow(
      /exactly one repository scope/i
    );
    expect(from).not.toHaveBeenCalled();
  });

  it('pullChanges 在无 repositoryFilter 下带 filter 时同样抛错', async () => {
    const from = vi.fn();
    const adapter = createAdapter({ from }, {}, [Todo]);
    const filter = {
      combinator: 'and',
      rules: [{ field: 'ownerId', operator: '=', value: 'u1' }]
    } as RuleGroup<Record<string, unknown>> as RuleGroup<unknown>;

    await expect(adapter.pullChanges(0, 10, undefined, filter)).rejects.toThrow(/exactly one repository scope/i);
    expect(from).not.toHaveBeenCalled();
  });

  it('pullChanges rejects relation filters that cannot be evaluated from an entity snapshot', async () => {
    const rpc = vi.fn();
    const adapter = createAdapter({ rpc }, {}, [Todo]);

    await expect(
      adapter.pullChanges(0, 10, ['Todo'], {
        combinator: 'and',
        rules: [{ field: 'owner.name', operator: '=', value: 'alice' }]
      } as never)
    ).rejects.toThrow('only supports direct entity fields');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('pullChanges returns early for a non-positive limit', async () => {
    const from = vi.fn();
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.pullChanges(0, 0, ['Todo'])).resolves.toEqual([]);
    await expect(adapter.pullChanges(0, -1, ['Todo'])).resolves.toEqual([]);

    expect(from).not.toHaveBeenCalled();
  });

  it('pullChanges combines scopes, applies branch filtering, sorts, and trims results', async () => {
    const query = resolvedRecordingQuery({
      data: [
        {
          id: 3,
          createdAt: '2026-07-10T03:00:00.000Z',
          updatedAt: null
        },
        {
          id: 1,
          createdAt: '2026-07-10T01:00:00.000Z',
          updatedAt: '2026-07-10T02:00:00.000Z'
        },
        {
          id: 2,
          createdAt: '2026-07-10T02:00:00.000Z'
        }
      ],
      error: null
    });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord, Todo]);

    const result = await adapter.pullChanges(0, 2, ['shop:ScopedRecord', 'Todo'], undefined, 'feature');

    expect(query.calls).toContainEqual({
      method: 'or',
      args: ['and(namespace.eq.shop,entity.eq.ScopedRecord),and(namespace.eq.public,entity.eq.Todo)']
    });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['branchId', 'feature'] });
    expect(result.map(change => change.id)).toEqual([1, 2]);
    expect(result[0].createdAt).toEqual(new Date('2026-07-10T01:00:00.000Z'));
    expect(result[0].updatedAt).toEqual(new Date('2026-07-10T02:00:00.000Z'));
    expect(result[1].updatedAt).toBeNull();
  });

  it('pullChanges handles null data and reports query errors', async () => {
    const emptyQuery = resolvedRecordingQuery({ data: null, error: null });
    const errorQuery = resolvedRecordingQuery({ data: null, error: { message: 'read denied' } });
    const from = vi.fn().mockReturnValueOnce(emptyQuery.proxy).mockReturnValueOnce(errorQuery.proxy);
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.pullChanges(0, 10, ['Todo'])).resolves.toEqual([]);
    await expect(adapter.pullChanges(0, 10, ['Todo'])).rejects.toThrow(
      new SupabaseDataError('Failed to pull changes: read denied')
    );
  });

  it('pullChanges sends filters to the snapshot RPC even when no row currently matches', async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const adapter = createAdapter({ rpc }, {}, [ShopScopedRecord]);
    const filter = {
      combinator: 'and',
      rules: [{ field: 'status', operator: '=', value: 'active' }]
    } as const;

    await expect(adapter.pullChanges(0, 10, ['shop:ScopedRecord'], filter)).resolves.toEqual([]);

    expect(rpc).toHaveBeenCalledWith('rx_pull_changes', {
      p_since_id: 0,
      p_limit: 10,
      p_namespace: 'shop',
      p_entity: 'ScopedRecord',
      p_branch_id: null,
      p_filter: filter
    });
  });

  it('getChangeCount combines scopes and preserves the cursor for null aggregates', async () => {
    const query = resolvedRecordingQuery({ data: null, count: null, error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord, Todo]);

    const result = await adapter.getChangeCount(17, ['shop:ScopedRecord', 'Todo'], 'feature');

    expect(query.calls).toContainEqual({
      method: 'or',
      args: ['and(namespace.eq.shop,entity.eq.ScopedRecord),and(namespace.eq.public,entity.eq.Todo)']
    });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['branchId', 'feature'] });
    expect(result).toEqual({ count: 0, latestChangeId: 17 });
  });

  it('getChangeCount 不按 clientId 排除：它每次启动都换，自己推的由同步插件按本地记下的远端 id 减掉（US-233）', async () => {
    const query = resolvedRecordingQuery({ data: [{ id: 9 }], count: 1, error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.getChangeCount(5, ['Todo'])).resolves.toEqual({ count: 1, latestChangeId: 9 });

    expect(query.calls.filter(call => JSON.stringify(call.args).includes('clientId'))).toEqual([]);
  });

  it('getBucketChangeCount 按实体、分区、游标与分支数，不按 clientId 排除（US-233）', async () => {
    const query = resolvedRecordingQuery({ data: null, count: 1, error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.getBucketChangeCount('public', 'Todo', 'tenant:a', 68, ['main'])).resolves.toBe(1);

    expect(from).toHaveBeenCalledWith('rx_change');
    expect(query.calls).toContainEqual({ method: 'eq', args: ['namespace', 'public'] });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['entity', 'Todo'] });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['bucket', 'tenant:a'] });
    expect(query.calls).toContainEqual({ method: 'gt', args: ['id', 68] });
    expect(query.calls).toContainEqual({ method: 'in', args: ['branchId', ['main']] });
    expect(query.calls.filter(call => JSON.stringify(call.args).includes('clientId'))).toEqual([]);
  });

  it('getBucketChangeCount 给了 id 时只数这些 id（US-233：数本库推上去的有几条落在这个分区）', async () => {
    const query = resolvedRecordingQuery({ data: null, count: 2, error: null });
    const adapter = createAdapter({ from: vi.fn(() => query.proxy) }, {}, [Todo]);

    await expect(adapter.getBucketChangeCount('public', 'Todo', 'public', 68, ['main'], [70, 71, 72])).resolves.toBe(2);

    expect(query.calls).toContainEqual({ method: 'in', args: ['id', [70, 71, 72]] });
  });

  it('getBucketChangeCount 应答里没有条数时报数据错误，不当成 0', async () => {
    const query = resolvedRecordingQuery({ data: null, count: null, error: null });
    const adapter = createAdapter({ from: vi.fn(() => query.proxy) }, {}, [Todo]);

    await expect(adapter.getBucketChangeCount('public', 'Todo', 'public', 0, ['main'])).rejects.toThrow(
      new SupabaseDataError('Failed to count bucket changes: invalid response data')
    );
  });

  it('getBucketChangeCount reports query errors', async () => {
    const query = resolvedRecordingQuery({ data: null, error: { message: 'bucket count denied' } });
    const adapter = createAdapter({ from: vi.fn(() => query.proxy) }, {}, [Todo]);

    await expect(adapter.getBucketChangeCount('public', 'Todo', 'public', 0, ['main'])).rejects.toThrow(
      new SupabaseDataError('Failed to count bucket changes: bucket count denied')
    );
  });

  it('getBucketSnapshotPoint 按实体、分区与分支问远端，水位原样交回', async () => {
    const rpc = vi.fn(async () => ({ data: 7, error: null, status: 200 }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);

    await expect(adapter.getBucketSnapshotPoint('public', 'Todo', 'tenant:a', ['main', 'feature'])).resolves.toBe(7);

    expect(rpc).toHaveBeenCalledWith('rx_bucket_snapshot_point', {
      p_namespace: 'public',
      p_entity: 'Todo',
      p_bucket: 'tenant:a',
      p_branch_ids: ['main', 'feature']
    });
  });

  it('getBucketSnapshotPoint 分区还没有日志时水位是 0，不传分支则 p_branch_ids 为 null', async () => {
    const rpc = vi.fn(async () => ({ data: 0, error: null, status: 200 }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);

    await expect(adapter.getBucketSnapshotPoint('public', 'Todo', 'public')).resolves.toBe(0);

    expect(rpc).toHaveBeenCalledWith('rx_bucket_snapshot_point', {
      p_namespace: 'public',
      p_entity: 'Todo',
      p_bucket: 'public',
      p_branch_ids: null
    });
  });

  // 参考 SQL 声明 `RETURNS integer`，PostgREST 一定交回 JSON 数字，只有非负安全整数才是水位。
  // 其余形状都是服务端契约被破坏：`Number(null)` 与 `Number('')` 都是 0，当成水位会把「远端有变更」显示成「已同步」
  it.each([
    ['null', null],
    ['空串', ''],
    ['数字字符串', '7'],
    ['undefined', undefined],
    ['布尔值', false],
    ['空数组', []],
    ['NaN', Number.NaN],
    ['负数', -1],
    ['小数', 1.5],
    ['超出安全整数范围的数', Number.MAX_SAFE_INTEGER + 1]
  ])('getBucketSnapshotPoint 应答是 %s 时报数据错误，不当成水位', async (_label, data) => {
    const rpc = vi.fn(async () => ({ data, error: null, status: 200 }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);

    await expect(adapter.getBucketSnapshotPoint('public', 'Todo', 'public', ['main'])).rejects.toThrow(
      new SupabaseDataError('Failed to read bucket snapshot point: invalid response data')
    );
  });

  it('getBucketSnapshotPoint reports query errors', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'bucket is not authorized' }, status: 403 }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);

    await expect(adapter.getBucketSnapshotPoint('public', 'Todo', 'tenant:a', ['main'])).rejects.toThrow(
      new SupabaseDataError('Failed to read bucket snapshot point: bucket is not authorized')
    );
  });

  // US-236：同步状态统计此前逐个实体各问一次登记信息、各数一次日志，一个页面打开要几十次串行往返
  describe('批量登记信息与批量待拉数（US-236）', () => {
    const TODO = { namespace: 'public', entity: 'Todo' };
    const CATALOG = { namespace: 'public', entity: 'CatalogItem' };
    const info = (repository: { namespace: string; entity: string }, bucketed: boolean, tableName: string | null) => ({
      ...repository,
      tableName,
      bucketed
    });
    const respond = (data: unknown) => vi.fn(async () => ({ data, error: null, status: 200 }));

    it('getEntitySyncInfos 一次问齐，按请求的顺序交回', async () => {
      const answer = [info(TODO, false, 'todos'), info(CATALOG, true, 'catalog_items')];
      const rpc = respond(answer);
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      await expect(adapter.getEntitySyncInfos([TODO, CATALOG])).resolves.toEqual(answer);

      expect(rpc).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenCalledWith('rx_entity_sync_infos', { p_entities: [TODO, CATALOG] });
    });

    it('getEntitySyncInfos 没有要问的实体：一个请求都不发', async () => {
      const rpc = vi.fn();
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      await expect(adapter.getEntitySyncInfos([])).resolves.toEqual([]);
      expect(rpc).not.toHaveBeenCalled();
    });

    // 按下标对答案：少一项、顺序错了，就会把别的实体的分区标记安到这个实体头上，
    // 分区实体被当成不分区，拉取只读未分区日志，静默拉空
    it.each([
      ['未知分区范围', [info(TODO, false, 'todos'), { ...info(CATALOG, true, null), bucketScope: 'unknown' }]],
      ['不是数组', info(TODO, false, 'todos')],
      ['少一项', [info(TODO, false, 'todos')]],
      ['顺序对不上', [info(CATALOG, true, 'catalog_items'), info(TODO, false, 'todos')]],
      ['bucketed 不是布尔值', [info(TODO, false, 'todos'), { ...info(CATALOG, true, null), bucketed: 'true' }]],
      ['tableName 不是字符串也不是 null', [info(TODO, false, 'todos'), { ...info(CATALOG, true, null), tableName: 1 }]]
    ])('getEntitySyncInfos 应答%s时报数据错误', async (_label, data) => {
      const adapter = createAdapter({ rpc: respond(data) }, {}, [Todo]);

      await expect(adapter.getEntitySyncInfos([TODO, CATALOG])).rejects.toThrow(
        new SupabaseDataError('Failed to resolve entity sync infos: invalid response data')
      );
    });

    // 旧服务端没部署这个函数：与 rx_entity_sync_info 那次同一个约定，先升级 SQL 再升级客户端，这里响亮报错
    it('getEntitySyncInfos reports query errors', async () => {
      const rpc = vi.fn(async () => ({
        data: null,
        error: { message: 'Could not find the function public.rx_entity_sync_infos', code: 'PGRST202' },
        status: 404
      }));
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      // 错误码原样保留：调用方据 PGRST202 看得出是服务端还没升级
      await expect(adapter.getEntitySyncInfos([TODO])).rejects.toThrow(
        new SupabaseDataError(
          'Failed to resolve entity sync infos: Could not find the function public.rx_entity_sync_infos',
          { code: 'PGRST202' }
        )
      );
    });

    it('countPendingChanges 一次数清全部探针：游标、分区、本库推上去的远端 id 与分支随请求体发出', async () => {
      const rpc = respond([3, 0]);
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      await expect(
        adapter.countPendingChanges(
          [
            { ...TODO, bucket: null, afterId: 40, excludeIds: [41, 42] },
            { ...CATALOG, bucket: 'tenant:a', afterId: 68, excludeIds: [] }
          ],
          ['feature', 'main']
        )
      ).resolves.toEqual([3, 0]);

      expect(rpc).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenCalledWith('rx_pending_change_counts', {
        p_probes: [
          { ...TODO, bucket: null, afterId: 40, excludeIds: [41, 42] },
          { ...CATALOG, bucket: 'tenant:a', afterId: 68, excludeIds: [] }
        ],
        p_branch_ids: ['feature', 'main']
      });
    });

    it('countPendingChanges 没有探针：一个请求都不发', async () => {
      const rpc = vi.fn();
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      await expect(adapter.countPendingChanges([], ['main'])).resolves.toEqual([]);
      expect(rpc).not.toHaveBeenCalled();
    });

    // 条数少了、多了或不是非负安全整数：按下标对会把数安到别的仓库头上，当成 0 会把「有更新」显示成「已同步」
    it.each([
      ['null', null],
      ['少一项', [3]],
      ['多一项', [3, 0, 1]],
      ['有数字字符串', [3, '0']],
      ['有负数', [3, -1]],
      ['有小数', [3, 0.5]]
    ])('countPendingChanges 应答是%s时报数据错误', async (_label, data) => {
      const adapter = createAdapter({ rpc: respond(data) }, {}, [Todo]);

      await expect(
        adapter.countPendingChanges(
          [
            { ...TODO, bucket: null, afterId: 0, excludeIds: [] },
            { ...CATALOG, bucket: 'public', afterId: 0, excludeIds: [] }
          ],
          ['main']
        )
      ).rejects.toThrow(new SupabaseDataError('Failed to count pending changes: invalid response data'));
    });

    it('countPendingChanges reports query errors', async () => {
      const rpc = vi.fn(async () => ({ data: null, error: { message: 'count denied' }, status: 403 }));
      const adapter = createAdapter({ rpc }, {}, [Todo]);

      await expect(
        adapter.countPendingChanges([{ ...TODO, bucket: null, afterId: 0, excludeIds: [] }], ['main'])
      ).rejects.toThrow(new SupabaseDataError('Failed to count pending changes: count denied'));
    });
  });

  it('getChangeCount preserves the cursor when count data has no latest row', async () => {
    const query = resolvedRecordingQuery({ data: [], count: 2, error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.getChangeCount(23, ['Todo'])).resolves.toEqual({ count: 2, latestChangeId: 23 });
  });

  it('getChangeCount reports query errors', async () => {
    const query = resolvedRecordingQuery({ data: null, error: { message: 'count denied' } });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [Todo]);

    await expect(adapter.getChangeCount(0, ['Todo'])).rejects.toThrow(
      new SupabaseDataError('Failed to get change count: count denied')
    );
  });

  it('skips empty push, batch pull, and id lookup operations', async () => {
    const from = vi.fn();
    const schema = vi.fn();
    const rpc = vi.fn();
    const adapter = createAdapter({ from, schema, rpc }, {}, [Todo]);

    await expect(adapter.mergeChanges({ inserts: new Map(), updates: new Map(), deletes: new Map() })).resolves.toEqual(
      { results: [] }
    );
    await expect(adapter.pullChangesBatch([], 10)).resolves.toEqual([]);
    await expect(firstValueFrom(adapter.findByIds('Todo', []))).resolves.toEqual([]);

    expect(from).not.toHaveBeenCalled();
    expect(schema).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('mergeChanges decodes typed action keys before sending entity IDs to Supabase', async () => {
    const rpc = vi.fn(async () => ({
      data: { max_change_id: 3, change_id_mapping: [], entity_results: [] },
      error: null
    }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);
    const insertId = '11111111-1111-4111-8111-111111111111';
    const updateId = '22222222-2222-4222-8222-222222222222';
    const deleteId = '33333333-3333-4333-8333-333333333333';
    const key = (id: string) => `public:Todo:${getAiaoRxEntityIdentityKey(id)}`;

    await adapter.mergeChanges({
      inserts: new Map([[key(insertId), { patch: { title: 'inserted' }, inversePatch: null }]]),
      updates: new Map([[key(updateId), { patch: { title: 'updated' }, inversePatch: null }]]),
      deletes: new Map([[key(deleteId), { patch: null, inversePatch: { title: 'deleted' } }]])
    });

    expect(rpc).toHaveBeenCalledWith(
      'rx_mutations',
      expect.objectContaining({
        p_changes: expect.arrayContaining([
          expect.objectContaining({ entityId: insertId, type: 'INSERT' }),
          expect.objectContaining({ entityId: updateId, type: 'UPDATE' }),
          expect.objectContaining({ entityId: deleteId, type: 'DELETE' })
        ]),
        // US-220：新建只走 p_upserts，修改只走 p_updates（只含 id + 改动列 + updatedBy，不带 createdBy）
        p_upserts: [
          {
            schema: 'public',
            table: 'todos',
            data: [{ id: insertId, title: 'inserted', createdBy: 'test-user', updatedBy: 'test-user' }]
          }
        ],
        p_updates: [
          { schema: 'public', table: 'todos', data: [{ id: updateId, title: 'updated', updatedBy: 'test-user' }] }
        ],
        p_deletes: [expect.objectContaining({ ids: [deleteId] })],
        p_skip_sync: true
      })
    );
  });

  // US-218 阶段 A：远端配对校验（RX002）要求每个 main 日志键恰好对应一次业务写，且最后一条为 DELETE 的键才进 p_deletes。
  // 这里按推送路径（compactChanges → mergeChanges）锁住客户端载荷满足这一点，保证正常推送不会被配对校验拒绝（SC-003）
  it('mergeChanges pairs every main change key with exactly one entity write', async () => {
    // 覆盖检查（US-218 FR-017）要求 change_id_mapping 覆盖传入的每个 localId，
    // 这里本批源变更的 id 固定是 1-5。
    const rpc = vi.fn<(name: string, params: MergeChangesPayload) => Promise<unknown>>(async () => ({
      data: {
        max_change_id: 5,
        change_id_mapping: [1, 2, 3, 4, 5].map(localId => ({ localId, remoteId: localId + 100 })),
        entity_results: []
      },
      error: null
    }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);
    const [x, y, z] = [
      '44444444-4444-4444-8444-444444444444',
      '55555555-5555-4555-8555-555555555555',
      '66666666-6666-4666-8666-666666666666'
    ];
    const change = (
      id: number,
      type: IAiaoRxChange['type'],
      entityId: string,
      inversePatch: Record<string, unknown> | null
    ) =>
      ({
        id,
        namespace: 'public',
        entity: 'Todo',
        entityId,
        type,
        branchId: 'main',
        patch: type === 'DELETE' ? null : { title: `v${id}` },
        inversePatch,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id))
      }) as IAiaoRxChange;
    const changes = [
      change(1, 'UPDATE', x, { title: 'remote-x' }),
      change(2, 'INSERT', y, null),
      change(3, 'INSERT', z, null),
      change(4, 'DELETE', x, { title: 'v1' }),
      change(5, 'UPDATE', z, { title: 'v3' })
    ];

    const pushStartedAt = Date.now();
    await adapter.mergeChanges(compactChanges(changes), undefined, changes);

    const payload = rpc.mock.calls[0]?.[1];
    if (!payload) throw new Error('rx_mutations was not called');
    // 日志的 createdAt 是每条变更的编辑时刻（拉取方 LWW 比的就是它），推送时刻记在 updatedAt
    expect(payload.p_changes.map(log => log['createdAt'])).toEqual(changes.map(item => item.createdAt.toISOString()));
    for (const log of payload.p_changes) {
      expect(new Date(String(log['updatedAt'])).getTime()).toBeGreaterThanOrEqual(pushStartedAt);
    }
    const keyOf = (schema: unknown, table: unknown, id: unknown) => `${String(schema)}.${String(table)}.${String(id)}`;
    const rowKeys = (groups: MergeChangesUpsertPayload[]) =>
      groups.flatMap(group => group.data.map(row => keyOf(group.schema, group.table, row['id'])));
    const deleteKeys = payload.p_deletes.flatMap(group => group.ids.map(id => keyOf(group.schema, group.table, id)));
    const writeKeys = [...rowKeys(payload.p_upserts), ...rowKeys(payload.p_updates), ...deleteKeys];

    const lastTypeByKey = new Map<string, unknown>();
    for (const log of payload.p_changes.filter(log => log['branchId'] === 'main')) {
      lastTypeByKey.set(keyOf(log['schema'], log['table'], log['entityId']), log['type']);
    }
    const lastDeleteKeys = [...lastTypeByKey].filter(([, type]) => type === 'DELETE').map(([key]) => key);

    expect(new Set(writeKeys).size).toBe(writeKeys.length);
    expect(new Set(writeKeys)).toEqual(new Set(lastTypeByKey.keys()));
    expect(deleteKeys).toEqual(lastDeleteKeys);
    expect(deleteKeys).toEqual([`public.todos.${x}`]);
  });

  it('mergeChanges leaves every entity write array empty on a non-main branch', async () => {
    const rpc = vi.fn(async () => ({
      data: { max_change_id: 3, change_id_mapping: [], entity_results: [] },
      error: null
    }));
    const adapter = createAdapter({ rpc }, {}, [Todo]);
    const key = (id: string) => `public:Todo:${getAiaoRxEntityIdentityKey(id)}`;

    await adapter.mergeChanges(
      {
        inserts: new Map([
          [key('11111111-1111-4111-8111-111111111111'), { patch: { title: 'i' }, inversePatch: null }]
        ]),
        updates: new Map([
          [key('22222222-2222-4222-8222-222222222222'), { patch: { title: 'u' }, inversePatch: null }]
        ]),
        deletes: new Map([[key('33333333-3333-4333-8333-333333333333'), { patch: null, inversePatch: { title: 'd' } }]])
      },
      'feature-branch'
    );

    expect(rpc).toHaveBeenCalledWith(
      'rx_mutations',
      expect.objectContaining({ p_upserts: [], p_updates: [], p_deletes: [], p_skip_sync: true })
    );
  });

  it('mutations 的直写载荷保留独立的 p_updates 数组', async () => {
    const rpc = vi
      .fn<(name: string, payload: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValue({ data: { upserted: [] }, error: null });
    const adapter = createAdapter({ rpc }, {}, [Todo]);
    const remove = new Map([[Todo, new Set([{ id: 't1' } as unknown as Todo])]]);

    await adapter.mutations({ create: new Map(), update: new Map(), remove });

    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc.mock.calls[0]?.[1]).toHaveProperty('p_updates', []);
  });

  it('query-cache operations handle null data without inventing rows', async () => {
    const metadataQuery = resolvedRecordingQuery({ data: null, error: null });
    const entitiesQuery = resolvedRecordingQuery({ data: null, error: null });
    const from = vi.fn().mockReturnValueOnce(metadataQuery.proxy).mockReturnValueOnce(entitiesQuery.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema }, {}, [ShopScopedRecord]);

    await expect(
      firstValueFrom(adapter.fetchMetadata('shop:ScopedRecord', { combinator: 'and', rules: [] }))
    ).resolves.toEqual([]);
    await expect(firstValueFrom(adapter.findByIds('shop:ScopedRecord', ['missing']))).resolves.toEqual([]);
  });

  it('query-cache operations report Supabase query errors', async () => {
    const metadataQuery = resolvedRecordingQuery({ data: null, error: { message: 'metadata denied' } });
    const entitiesQuery = resolvedRecordingQuery({ data: null, error: { message: 'entities denied' } });
    const from = vi.fn().mockReturnValueOnce(metadataQuery.proxy).mockReturnValueOnce(entitiesQuery.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema }, {}, [ShopScopedRecord]);

    await expect(
      firstValueFrom(adapter.fetchMetadata('shop:ScopedRecord', { combinator: 'and', rules: [] }))
    ).rejects.toThrow(new SupabaseDataError('Failed to fetch metadata: metadata denied'));
    await expect(firstValueFrom(adapter.findByIds('shop:ScopedRecord', ['one']))).rejects.toThrow(
      new SupabaseDataError('Failed to find by ids: entities denied')
    );
  });

  it('rejects an explicit namespace and entity pair that is not configured', async () => {
    const from = vi.fn();
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord]);

    await expect(adapter.getChangeCount(0, ['tenant:ScopedRecord'])).rejects.toThrow(
      'Entity "tenant:ScopedRecord" is not configured'
    );
    expect(from).not.toHaveBeenCalled();
  });

  it('includes namespace in every batch pull condition', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord, Todo]);

    await adapter.pullChangesBatch(
      [
        { namespace: 'shop', entity: 'ScopedRecord', sinceId: 7 },
        { namespace: 'public', entity: 'Todo', sinceId: 11 }
      ],
      50
    );

    expect(query.calls).toContainEqual({
      method: 'or',
      args: ['and(namespace.eq.shop,entity.eq.ScopedRecord,id.gt.7),and(namespace.eq.public,entity.eq.Todo,id.gt.11)']
    });
    expect(query.calls).toContainEqual({ method: 'is', args: ['bucket', null] });
  });

  it('uses an explicit namespace for the single-request batch fast path', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ from }, {}, [ShopScopedRecord, TenantScopedRecord]);

    await adapter.pullChangesBatch([{ namespace: 'shop', entity: 'ScopedRecord', sinceId: 7 }], 50);

    expect(query.calls).toContainEqual({ method: 'eq', args: ['namespace', 'shop'] });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['entity', 'ScopedRecord'] });
  });

  /**
   * RV-01a1bb299b62：裸实体名一律指 public，与 sqlite-core、PGlite 的 QueryCache 解析以及
   * `queryCacheEntityIdentifier`（public 写裸名）同一契约。旧实现在全部命名空间里找、重名即抛，
   * 于是 public 与 tenant 同名时，QueryCache 的读、计数与离线重放的远端探测全部报歧义。
   */
  it('does not search other namespaces for a bare name (RV-01a1bb299b62)', async () => {
    const from = vi.fn();
    const unique = createAdapter({ from }, {}, [ShopScopedRecord]);
    const duplicated = createAdapter({ from }, {}, [ShopScopedRecord, TenantScopedRecord]);

    // 旧实现把只配在 shop 下的那一个当成裸名的目标、两个命名空间都有才报歧义；现在两种情况都只在 public 下找
    await expect(unique.getChangeCount(0, ['ScopedRecord'])).rejects.toThrow(
      'Entity "ScopedRecord" is not configured in namespace "public"'
    );
    await expect(duplicated.pullChanges(0, 10, ['ScopedRecord'])).rejects.toThrow('"namespace:entity"');
    expect(from).not.toHaveBeenCalled();
  });

  it('resolves a bare name to public when tenant has the same entity (RV-01a1bb299b62)', async () => {
    const metadataQuery = resolvedRecordingQuery({
      data: [{ id: 'one', updatedAt: '2026-07-11T00:00:00.000Z' }],
      error: null
    });
    const entitiesQuery = resolvedRecordingQuery({ data: [{ id: 'one' }], error: null });
    const from = vi.fn().mockReturnValueOnce(metadataQuery.proxy).mockReturnValueOnce(entitiesQuery.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema }, {}, [PublicTwin, TenantTwin]);

    // QueryCache 的 `count()` 就是这次 `fetchMetadata` 的行数；离线重放的远端探测与缓存修复走的也是这两个方法
    const metadata = await firstValueFrom(adapter.fetchMetadata('Twin', { combinator: 'and', rules: [] }));
    const rows = await firstValueFrom(adapter.findByIds('Twin', ['one']));

    expect(metadata).toEqual([{ id: 'one', updatedAt: '2026-07-11T00:00:00.000Z' }]);
    expect(rows).toEqual([{ id: 'one' }]);
    expect(schema.mock.calls).toEqual([['public'], ['public']]);
    expect(from.mock.calls).toEqual([['twins'], ['twins']]);
  });

  it('keeps tenant:Twin on the tenant schema next to a public Twin (RV-01a1bb299b62)', async () => {
    const metadataQuery = resolvedRecordingQuery({ data: [], error: null });
    const entitiesQuery = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn().mockReturnValueOnce(metadataQuery.proxy).mockReturnValueOnce(entitiesQuery.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema }, {}, [PublicTwin, TenantTwin]);

    await firstValueFrom(adapter.fetchMetadata('tenant:Twin', { combinator: 'and', rules: [] }));
    await firstValueFrom(adapter.findByIds('tenant:Twin', ['one']));

    expect(schema.mock.calls).toEqual([['tenant'], ['tenant']]);
  });

  it('scopes bare-name pulls, counts and namespace-less batch requests to public (RV-01a1bb299b62)', async () => {
    const pullQuery = resolvedRecordingQuery({ data: [], error: null });
    const countQuery = resolvedRecordingQuery({ data: [], count: 0, error: null });
    const batchQuery = resolvedRecordingQuery({ data: [], error: null });
    const from = vi
      .fn()
      .mockReturnValueOnce(pullQuery.proxy)
      .mockReturnValueOnce(countQuery.proxy)
      .mockReturnValueOnce(batchQuery.proxy);
    const adapter = createAdapter({ from }, {}, [PublicTwin, TenantTwin]);

    await adapter.pullChanges(0, 10, ['Twin']);
    await adapter.getChangeCount(0, ['Twin']);
    // `PullBatchRequest.namespace` 省略时按默认命名空间解析，也就是 public
    await adapter.pullChangesBatch(
      [
        { entity: 'Twin', sinceId: 3 },
        { namespace: 'tenant', entity: 'Twin', sinceId: 5 }
      ],
      50
    );

    for (const calls of [pullQuery.calls, countQuery.calls]) {
      expect(calls).toContainEqual({ method: 'eq', args: ['namespace', 'public'] });
      expect(calls).toContainEqual({ method: 'eq', args: ['entity', 'Twin'] });
    }
    expect(batchQuery.calls).toContainEqual({
      method: 'or',
      args: ['and(namespace.eq.public,entity.eq.Twin,id.gt.3),and(namespace.eq.tenant,entity.eq.Twin,id.gt.5)']
    });
  });

  it('uses configured schema and table for query-cache operations', async () => {
    const metadataQuery = resolvedRecordingQuery({
      data: [{ id: 'one', updatedAt: '2026-07-11T00:00:00.000Z' }],
      error: null
    });
    const entitiesQuery = resolvedRecordingQuery({ data: [{ id: 'one' }], error: null });
    const from = vi.fn().mockReturnValueOnce(metadataQuery.proxy).mockReturnValueOnce(entitiesQuery.proxy);
    const schema = vi.fn(() => ({ from }));
    const rootFrom = vi.fn();
    const adapter = createAdapter({ schema, from: rootFrom }, {}, [ShopScopedRecord]);

    await firstValueFrom(
      adapter.fetchMetadata('shop:ScopedRecord', {
        combinator: 'and',
        rules: []
      })
    );
    await firstValueFrom(adapter.findByIds('shop:ScopedRecord', ['one']));

    expect(schema).toHaveBeenCalledTimes(2);
    expect(schema).toHaveBeenNthCalledWith(1, 'shop');
    expect(schema).toHaveBeenNthCalledWith(2, 'shop');
    expect(from).toHaveBeenNthCalledWith(1, 'scoped_records');
    expect(from).toHaveBeenNthCalledWith(2, 'scoped_records');
    expect(rootFrom).not.toHaveBeenCalled();
  });

  it('ignores realtime events outside the configured entity scope', () => {
    const adapter = createAdapter({}, {}, [ShopScopedRecord]);
    const adapterAiaoRx = (adapter as unknown as { rx: AiaoRx }).rx;
    const dispatchEvent = vi.mocked(adapterAiaoRx.dispatchEvent);
    const payload = {
      changes: [
        {
          namespace: 'tenant',
          entity: 'ScopedRecord',
          entityId: 'foreign-id',
          type: 'INSERT',
          branchId: 'main',
          clientId: 'other-client'
        }
      ]
    };

    handleSupabaseChanges(adapter, payload);

    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('does not call MenuLarge-specific RPCs for a generic tree repository', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const schema = vi.fn(() => ({ from }));
    const rpc = vi.fn();
    const adapter = createAdapter({ rpc, schema });
    const repository = buildTreeRepository(adapter, {
      name: 'CategoryTree',
      namespace: 'shop',
      tableName: 'category_tree'
    });

    await repository.findDescendants({ entityId: 'root', level: 2 });
    await repository.findAncestors({ entityId: 'leaf', level: 2 });

    expect(rpc).not.toHaveBeenCalled();
    expect(schema).toHaveBeenCalledWith('shop');
    expect(from).toHaveBeenCalledWith('category_tree');
  });

  it('keeps filtered change requests and response memory bounded by the requested limit', async () => {
    const rows = Array.from({ length: 50 }, (_, index) => ({
      id: index + 1,
      namespace: 'shop',
      entity: 'ScopedRecord',
      entityId: `id-${index}`,
      type: 'UPDATE',
      createdAt: '2026-01-01'
    }));
    const rpc = vi.fn(async () => ({ data: rows, error: null }));
    const adapter = createAdapter({ rpc }, {}, [ShopScopedRecord]);

    const changes = await adapter.pullChanges(0, 50, ['shop:ScopedRecord'], {
      combinator: 'and',
      rules: [{ field: 'status', operator: '=', value: 'active' }]
    });

    expect(rpc).toHaveBeenCalledOnce();
    expect(changes).toHaveLength(50);
  });

  it('uses !inner for a one-level relation filter', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema, from }, {}, [User, Order]);
    const repository = new SupabaseRepository(adapter, User);

    await repository.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'orders.amount', operator: '>', value: 100 }]
      }
    });

    const selectCall = query.calls.find(call => call.method === 'select');
    expect(selectCall?.args[0]).toContain('orders:order!inner(*)');
  });

  // 第二层关系名属于关联实体，拿根实体去查会落空：那条嵌入不进 select，PostgREST 以
  // 「'items' is not an embedded resource in this request」拒绝整个查询，两层 exists 从来跑不通
  it('embeds a nested exists relation resolved against the related entity, not the root', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema, from }, {}, [User, Order, OrderItem]);
    const repository = new SupabaseRepository(adapter, User);

    await repository.find({
      where: {
        combinator: 'and',
        rules: [
          {
            field: 'orders',
            operator: 'exists',
            where: {
              combinator: 'and',
              rules: [
                {
                  field: 'items',
                  operator: 'exists',
                  where: {
                    combinator: 'or',
                    rules: [
                      { field: 'quantity', operator: '=', value: 1 },
                      { field: 'quantity', operator: '=', value: 7 }
                    ]
                  }
                }
              ]
            }
          }
        ]
      }
    });

    const selectCall = query.calls.find(call => call.method === 'select');
    expect(selectCall?.args[0]).toBe('*, orders:order!inner(*, items:order_item!inner(*))');
    expect(query.calls).toContainEqual({
      method: 'or',
      args: ['quantity.eq.1,quantity.eq.7', { referencedTable: 'orders.items' }]
    });
  });

  // 两条 exists 落到同一条 `orders!inner` 嵌入上，PostgREST 要求同一笔订单同时满足两组条件，
  // 「有 100 的订单、也有 200 的订单」的用户被漏掉。每条 exists 各自一个嵌入别名，过滤按别名挂
  it('embeds independent exists rules on the same relation under their own aliases', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema, from }, {}, [User, Order, OrderItem]);
    const repository = new SupabaseRepository(adapter, User);
    const amountIs = (value: number) => ({
      combinator: 'and' as const,
      rules: [{ field: 'amount', operator: '=' as const, value }]
    });

    await repository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'orders', operator: 'exists', where: amountIs(100) },
          { field: 'orders', operator: 'exists', where: amountIs(200) }
        ]
      }
    });

    const selectCall = query.calls.find(call => call.method === 'select');
    expect(selectCall?.args[0]).toBe('*, orders__1:order!inner(*), orders__2:order!inner(*)');
    expect(query.calls).toContainEqual({ method: 'eq', args: ['orders__1.amount', 100] });
    expect(query.calls).toContainEqual({ method: 'eq', args: ['orders__2.amount', 200] });
  });

  it('mutations returns early for empty operations', async () => {
    const rpc = vi.fn();
    const adapter = createAdapter({ rpc });

    const result = await adapter.mutations({
      create: new Map(),
      update: new Map(),
      remove: new Map()
    } as unknown as AiaoRxMutationsMap<typeof FakeTreeEntity>);

    expect(result).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('getChangeCount uses a single query for count and latest id', async () => {
    const builder = {
      gt: vi.fn(),
      is: vi.fn(),
      in: vi.fn(),
      eq: vi.fn(),
      or: vi.fn(),
      order: vi.fn(),
      limit: vi.fn()
    };
    builder.gt.mockReturnValue(builder);
    builder.is.mockReturnValue(builder);
    builder.in.mockReturnValue(builder);
    builder.eq.mockReturnValue(builder);
    builder.or.mockReturnValue(builder);
    builder.order.mockReturnValue(builder);
    builder.limit.mockResolvedValue({ data: [{ id: 42 }], count: 3, error: null });

    const select = vi.fn(() => builder);
    const from = vi.fn(() => ({ select }));
    const adapter = createAdapter({ from }, {}, [Todo]);

    const result = await adapter.getChangeCount(10, ['Todo'], 'main');

    expect(result).toEqual({ count: 3, latestChangeId: 42 });
    expect(from).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
    expect(builder.is).toHaveBeenCalledWith('bucket', null);
  });

  it('between rejects arrays that do not contain exactly two values', () => {
    const invalidBetweenValue = [1] as unknown as [number, number];
    const filter: RuleGroup<{ score: number }> = {
      combinator: 'and',
      rules: [{ field: 'score', operator: 'between', value: invalidBetweenValue }]
    };

    expect(() => apply_rule_group({} as never, filter)).toThrow('between operator requires a two-item array');
  });

  it('connect warns when RLS is disabled for configured tables', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    const rpc = vi.fn(async () => ({
      data: [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: false, rlsForced: false }],
      error: null
    }));

    const adapter = createAdapter(
      { rpc, channel },
      {
        rlsCheck: {
          tables: [{ table: 'todo' }]
        }
      }
    );

    await adapter.connect();

    expect(rpc).toHaveBeenCalledWith('rx_check_rls', {
      p_tables: [{ schema: 'public', table: 'todo' }]
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('RLS is disabled for tables: public.todo'));
    expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
    warn.mockRestore();
  });

  // 分支深度评审 #4：普通视图以属主权限执行，有 SELECT 权的人都能绕过底层表的 RLS；只有 security_invoker 视图沿用调用者的 RLS
  it('connect warns about views without security_invoker, and accepts security_invoker views', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rpc = vi.fn(async () => ({
      data: [
        { schema: 'public', table: 'owner_view', exists: true, rlsEnabled: false, relationKind: 'view' },
        {
          schema: 'public',
          table: 'invoker_view',
          exists: true,
          rlsEnabled: false,
          relationKind: 'view',
          securityInvoker: true
        }
      ],
      error: null
    }));
    const adapter = createAdapter(
      { rpc, channel: vi.fn(() => ({ on: vi.fn(() => ({ subscribe: vi.fn() })) })) },
      { rlsCheck: { tables: [{ table: 'owner_view' }, { table: 'invoker_view' }] } }
    );

    await adapter.connect();

    const rlsWarnings = warn.mock.calls.map(([message]) => String(message)).filter(message => message.includes('RLS'));
    expect(rlsWarnings).toHaveLength(1);
    expect(rlsWarnings[0]).toContain('views without security_invoker');
    expect(rlsWarnings[0]).toContain('public.owner_view');
    expect(rlsWarnings[0]).not.toContain('public.invoker_view');
    expect(rlsWarnings[0]).not.toContain('RLS is disabled for tables');
    warn.mockRestore();
  });

  it('connect rejects disabled RLS in strict mode without starting realtime', async () => {
    const channel = vi.fn();
    const rpc = vi.fn<(name: string) => Promise<{ data: unknown; error: null }>>(async () => ({
      data: [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: false, rlsForced: false }],
      error: null
    }));
    const adapter = createAdapter(
      { rpc, channel },
      {
        rlsCheck: {
          failureMode: 'throw',
          tables: [{ table: 'todo' }]
        }
      }
    );

    await expect(adapter.connect()).rejects.toThrow('RLS is disabled for tables: public.todo');
    await expect(adapter.connect()).rejects.toThrow('RLS is disabled for tables: public.todo');

    // 第一次连接先问一次服务端协议（桩照样答出），答出之后不再问；RLS 自检两次连接各问一次
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['rx_server_protocol', 'rx_check_rls', 'rx_check_rls']);
    expect(channel).not.toHaveBeenCalled();
  });

  it('connect retries a transient RLS check failure in warn mode', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    const rpc = vi
      .fn()
      // 第一次连接先问服务端协议：新服务端答出之后不再问
      .mockResolvedValueOnce({ data: { protocol: 1, release: '0.0.30' }, error: null })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        data: [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: true, rlsForced: false }],
        error: null
      });
    const removeChannel = vi.fn(async () => undefined);
    const adapter = createAdapter({ rpc, channel, removeChannel }, { rlsCheck: { tables: [{ table: 'todo' }] } });

    await adapter.connect();
    await adapter.disconnect();
    await adapter.connect();

    expect(rpc).toHaveBeenCalledTimes(5);
    expect(rpc.mock.calls.filter(([name]) => name === 'rx_server_protocol')).toHaveLength(1);
    expect(rpc.mock.calls.filter(([name]) => name === 'rx_check_rls')).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Failed to fetch'));
  });

  it('connect accepts enabled RLS without requiring FORCE when writes use invoker rights', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    // 订阅通知时还会问 caller buckets：桩按 RPC 名给出各自真实的形状
    const rpc = vi.fn(async (name: string) => ({
      data:
        name === 'rx_caller_buckets' ?
          ['public']
        : [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: true, rlsForced: false }],
      error: null
    }));
    const adapter = createAdapter({ rpc, channel }, { rlsCheck: { tables: [{ table: 'todo' }] } });

    await adapter.connect();

    expect(warn).not.toHaveBeenCalled();
    expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
    warn.mockRestore();
  });

  it('connect accepts RLS-enabled-but-not-forced in strict mode', async () => {
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    const rpc = vi.fn(async () => ({
      data: [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: true, rlsForced: false }],
      error: null
    }));
    const adapter = createAdapter(
      { rpc, channel },
      { rlsCheck: { failureMode: 'throw', tables: [{ table: 'todo' }] } }
    );

    await expect(adapter.connect()).resolves.toBe(adapter);
    expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
  });

  it('connect accepts enabled RLS when the RPC also reports rlsForced', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    // 订阅通知时还会问 caller buckets：桩按 RPC 名给出各自真实的形状
    const rpc = vi.fn(async (name: string) => ({
      data:
        name === 'rx_caller_buckets' ?
          ['public']
        : [{ schema: 'public', table: 'todo', exists: true, rlsEnabled: true, rlsForced: true }],
      error: null
    }));
    const adapter = createAdapter({ rpc, channel }, { rlsCheck: { tables: [{ table: 'todo' }] } });

    await adapter.connect();

    expect(warn).not.toHaveBeenCalled();
    expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
    warn.mockRestore();
  });

  it('connect rejects a missing RLS RPC in strict mode without starting realtime', async () => {
    const channel = vi.fn();
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'function public.rx_check_rls(jsonb) does not exist' }
    }));
    const adapter = createAdapter(
      { rpc, channel },
      {
        rlsCheck: {
          failureMode: 'throw',
          tables: [{ table: 'todo' }]
        }
      }
    );

    await expect(adapter.connect()).rejects.toThrow(
      'RLS self-check skipped because RPC "rx_check_rls" is not installed'
    );

    expect(channel).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'reports a requested table as missing',
      data: [{ schema: 'public', table: 'todo', exists: false, rlsEnabled: false, rlsForced: false }]
    },
    {
      name: 'omits a requested table from the response',
      data: []
    }
  ])('connect rejects when the RLS RPC $name', async ({ data }) => {
    const channel = vi.fn();
    const rpc = vi.fn(async () => ({ data, error: null }));
    const adapter = createAdapter(
      { rpc, channel },
      {
        rlsCheck: {
          failureMode: 'throw',
          tables: [{ table: 'todo' }]
        }
      }
    );

    await expect(adapter.connect()).rejects.toThrow('RLS is disabled for tables: public.todo');

    expect(channel).not.toHaveBeenCalled();
  });

  it('connect skips RLS verification when explicitly disabled', async () => {
    const subscribe = vi.fn(() => undefined);
    const on = vi.fn(() => ({ subscribe }));
    const channel = vi.fn(() => ({ on }));
    const rpc = vi.fn();

    const adapter = createAdapter(
      { rpc, channel },
      {
        rlsCheck: false
      }
    );

    await adapter.connect();

    expect(rpc).toHaveBeenCalledWith('rx_caller_buckets');
    expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
  });

  describe('change notifications need a signed-in session (US-225)', () => {
    const subscribableChannel = () => {
      const channel: Record<string, unknown> = {};
      channel['on'] = vi.fn(() => channel);
      channel['subscribe'] = vi.fn(() => channel);
      return channel;
    };

    it.each([
      ['the anon key', testJwt({ role: 'anon' })],
      ['a new-style publishable key', 'sb_publishable_example'],
      ['a token whose payload is not JSON', 'header.bm90LWpzb24.signature'],
      ['no token at all', null]
    ])('does not subscribe or retry when realtime would join with %s', async (_label, token) => {
      vi.useFakeTimers();
      // 访客（anon）是正式支持的身份，不是配置错误：只给一条 info 提示，不报 warning
      const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const channel = vi.fn(subscribableChannel);
      const realtime = createRealtimeAuth(token);
      const adapter = createAdapter({ channel, realtime }, { rlsCheck: false });

      try {
        await adapter.connect();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(realtime.setAuth).toHaveBeenCalledOnce();
        expect(channel).not.toHaveBeenCalled();
        expect(info).toHaveBeenCalledOnce();
        expect(info).toHaveBeenCalledWith(expect.stringContaining('signed-in session'));
        expect(warn).not.toHaveBeenCalled();
      } finally {
        await adapter.disconnect();
        info.mockRestore();
        warn.mockRestore();
        vi.useRealTimers();
      }
    });

    // supabase-js 订阅 auth 事件后会异步补发一次 INITIAL_SESSION（只是报告当前会话，不是变化）。
    // 它赶在 connect() 建频道之前到达时，曾被当成「身份变了」再建一遍：访客每次加载都打两条提示
    it('ignores the INITIAL_SESSION report that races the first connect', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const auth = {
        onAuthStateChange: vi.fn((callback: (event: string, session: { access_token: string } | null) => void) => {
          queueMicrotask(() => callback('INITIAL_SESSION', null));
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        })
      };
      const channel = vi.fn(subscribableChannel);
      const realtime = createRealtimeAuth(testJwt({ role: 'anon' }));
      const adapter = createAdapter({ auth, channel, realtime }, { rlsCheck: false });

      try {
        await adapter.connect();
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(realtime.setAuth).toHaveBeenCalledOnce();
        expect(info).toHaveBeenCalledOnce();
        expect(channel).not.toHaveBeenCalled();
      } finally {
        await adapter.disconnect();
        info.mockRestore();
      }
    });

    it('subscribes on the next connect once the client is signed in', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const channel = vi.fn(subscribableChannel);
      const realtime = createRealtimeAuth(testJwt({ role: 'anon' }));
      const adapter = createAdapter(
        { channel, realtime, removeChannel: vi.fn(async () => undefined) },
        { rlsCheck: false }
      );

      try {
        await adapter.connect();
        expect(channel).not.toHaveBeenCalled();

        realtime.accessTokenValue = AUTHENTICATED_TOKEN;
        await adapter.connect();

        expect(realtime.setAuth).toHaveBeenCalledTimes(2);
        expect(channel).toHaveBeenCalledOnce();
        expect(channel).toHaveBeenCalledWith(RX_CHANGES_TOPIC, { config: { private: true } });
      } finally {
        await adapter.disconnect();
        info.mockRestore();
      }
    });

    it('subscribes with a service-role token', async () => {
      const channel = vi.fn(subscribableChannel);
      const adapter = createAdapter(
        {
          channel,
          realtime: createRealtimeAuth(testJwt({ role: 'service_role' })),
          removeChannel: vi.fn(async () => undefined)
        },
        { rlsCheck: false }
      );

      try {
        await adapter.connect();
        expect(channel).toHaveBeenCalledOnce();
      } finally {
        await adapter.disconnect();
      }
    });
  });

  it('auth 身份切换时重建 bucket 频道并丢弃旧频道的迟到广播', async () => {
    const tokenA = testJwt({ role: 'authenticated', sub: 'user-a' });
    const tokenB = testJwt({ role: 'authenticated', sub: 'user-b' });
    const authCallbacks: Array<(event: string, session: { access_token: string } | null) => void> = [];
    const subscription = { unsubscribe: vi.fn() };
    const auth = {
      onAuthStateChange: vi.fn((callback: (event: string, session: { access_token: string } | null) => void) => {
        authCallbacks.push(callback);
        return { data: { subscription } };
      })
    };
    const realtime = createRealtimeAuth(tokenA);
    const handlers: Array<(message: { payload: unknown }) => void> = [];
    const channels: Array<{ topic: string }> = [];
    const channel = vi.fn((topic: string) => {
      const entry = { topic };
      const channelInstance = {
        on: vi.fn((_type: string, _filter: unknown, handler: (message: { payload: unknown }) => void) => {
          handlers.push(handler);
          return channelInstance;
        }),
        subscribe: vi.fn((callback: (status: string) => void) => {
          callback('SUBSCRIBED');
          return channelInstance;
        })
      };
      channels.push(entry);
      return channelInstance;
    });
    const removeChannel = vi.fn(async () => undefined);
    const rpc = vi.fn(async (name: string) => ({
      data:
        name === 'rx_caller_buckets' ?
          realtime.accessTokenValue === tokenA ?
            ['public', 'user:user-a']
          : ['public', 'user:user-b']
        : null,
      error: null,
      status: 200
    }));
    const adapter = createAdapter({ auth, realtime, channel, removeChannel, rpc }, { rlsCheck: false }, [Todo]);
    const dispatchEvent = vi.mocked(adapter.rx.dispatchEvent);
    const notice = {
      changes: [
        {
          namespace: 'public',
          entity: 'Todo',
          entityId: 'stale-event',
          type: 'INSERT',
          branchId: 'main',
          clientId: 'other-client',
          createdAt: new Date().toISOString()
        }
      ]
    };

    await adapter.connect();
    expect(channels.map(item => item.topic)).toEqual([
      RX_CHANGES_TOPIC,
      `${RX_CHANGES_TOPIC}:bucket:public`,
      `${RX_CHANGES_TOPIC}:bucket:user:user-a`
    ]);
    const oldBroadcast = handlers[0];

    realtime.accessTokenValue = tokenB;
    authCallbacks[0]('TOKEN_REFRESHED', { access_token: tokenB });
    await vi.waitFor(() => expect(channel).toHaveBeenCalledTimes(6));

    expect(removeChannel).toHaveBeenCalledTimes(3);
    expect(channels.slice(3).map(item => item.topic)).toEqual([
      RX_CHANGES_TOPIC,
      `${RX_CHANGES_TOPIC}:bucket:public`,
      `${RX_CHANGES_TOPIC}:bucket:user:user-b`
    ]);

    dispatchEvent.mockClear();
    oldBroadcast({ payload: notice });
    expect(dispatchEvent).not.toHaveBeenCalled();
    handlers[3]({ payload: notice });
    expect(dispatchEvent).toHaveBeenCalledOnce();

    await adapter.disconnect();
    expect(subscription.unsubscribe).toHaveBeenCalledOnce();
  });

  it('connect() 之前的 auth 事件不起订阅：订阅只由 connect() 发起（RLS 自检在那里）', async () => {
    const tokenA = testJwt({ role: 'authenticated', sub: 'user-a' });
    const authCallbacks: Array<(event: string, session: { access_token: string } | null) => void> = [];
    const auth = {
      onAuthStateChange: vi.fn((callback: (event: string, session: { access_token: string } | null) => void) => {
        authCallbacks.push(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      })
    };
    const realtime = createRealtimeAuth(tokenA);
    const channel = vi.fn(() => {
      const channelInstance = {
        on: vi.fn(() => channelInstance),
        subscribe: vi.fn((callback: (status: string) => void) => {
          callback('SUBSCRIBED');
          return channelInstance;
        })
      };
      return channelInstance;
    });
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'rx_caller_buckets' ? ['public'] : null,
      error: null,
      status: 200
    }));
    const removeChannel = vi.fn(async () => undefined);
    const idle = createAdapter({ auth, realtime, channel, removeChannel, rpc }, { rlsCheck: false }, [Todo]);

    // 监听在构造时就装上了：应用登录发生在 connect() 之前
    authCallbacks[0]('SIGNED_IN', { access_token: tokenA });
    // disconnect() 与轮换排在同一条串行队列里：它返回时，事件触发的轮换一定已经跑完
    await idle.disconnect();
    expect(channel).not.toHaveBeenCalled();

    const connected = createAdapter({ auth, realtime, channel, removeChannel, rpc }, { rlsCheck: false }, [Todo]);
    try {
      authCallbacks[1]('SIGNED_IN', { access_token: tokenA });
      await connected.connect();
      expect(channel).toHaveBeenCalledTimes(2);
    } finally {
      await connected.disconnect();
    }
  });

  it('auth 事件带来读不出是谁的令牌：不在回调里抛错，退订旧身份的频道，下一次合法令牌照常重建', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const tokenA = testJwt({ role: 'authenticated', sub: 'user-a' });
    const tokenB = testJwt({ role: 'authenticated', sub: 'user-b' });
    // 声称已登录却没有 sub：手工注入的会话可能是这个形状
    const unidentified = testJwt({ role: 'authenticated' });
    const authCallbacks: Array<(event: string, session: { access_token: string } | null) => void> = [];
    const auth = {
      onAuthStateChange: vi.fn((callback: (event: string, session: { access_token: string } | null) => void) => {
        authCallbacks.push(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      })
    };
    const realtime = createRealtimeAuth(tokenA);
    const topics: string[] = [];
    const channel = vi.fn((topic: string) => {
      topics.push(topic);
      const channelInstance = {
        on: vi.fn(() => channelInstance),
        subscribe: vi.fn((callback: (status: string) => void) => {
          callback('SUBSCRIBED');
          return channelInstance;
        })
      };
      return channelInstance;
    });
    const removeChannel = vi.fn(async () => undefined);
    const rpc = vi.fn(async (name: string) => ({
      data:
        name === 'rx_caller_buckets' ?
          ['public', realtime.accessTokenValue === tokenA ? 'user:user-a' : 'user:user-b']
        : null,
      error: null,
      status: 200
    }));
    const adapter = createAdapter({ auth, realtime, channel, removeChannel, rpc }, { rlsCheck: false }, [Todo]);

    try {
      await adapter.connect();
      expect(channel).toHaveBeenCalledTimes(3);

      realtime.accessTokenValue = unidentified;
      expect(() => authCallbacks[0]('TOKEN_REFRESHED', { access_token: unidentified })).not.toThrow();
      await vi.waitFor(() => expect(removeChannel).toHaveBeenCalledTimes(3));
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Cannot tell who the session token belongs to'))
      );
      expect(channel).toHaveBeenCalledTimes(3);

      realtime.accessTokenValue = tokenB;
      authCallbacks[0]('SIGNED_IN', { access_token: tokenB });
      await vi.waitFor(() => expect(channel).toHaveBeenCalledTimes(6));
      expect(topics.slice(3)).toEqual([
        RX_CHANGES_TOPIC,
        `${RX_CHANGES_TOPIC}:bucket:public`,
        `${RX_CHANGES_TOPIC}:bucket:user:user-b`
      ]);
    } finally {
      await adapter.disconnect();
      warn.mockRestore();
    }
  });

  it('accessToken 模式没有 auth 事件：读到换了主人的令牌时重建 bucket 频道', async () => {
    const tokenFor = (user: string) => testJwt({ role: 'authenticated', sub: user });
    const userOf = (token: string | null) => (token === tokenFor('user-a') ? 'user-a' : 'user-b');
    // 不给 auth：配了 accessToken 的客户端访问 auth 就抛，适配器装不上 auth 监听
    const realtime = createRealtimeAuth(tokenFor('user-a'));
    const topics: string[] = [];
    const channel = vi.fn((topic: string) => {
      topics.push(topic);
      const channelInstance = {
        on: vi.fn(() => channelInstance),
        subscribe: vi.fn((callback: (status: string) => void) => {
          callback('SUBSCRIBED');
          return channelInstance;
        })
      };
      return channelInstance;
    });
    const removeChannel = vi.fn(async () => undefined);
    const rpc = vi.fn(async (name: string) => ({
      data: name === 'rx_caller_buckets' ? ['public', `user:${userOf(realtime.accessTokenValue)}`] : null,
      error: null,
      status: 200
    }));
    const adapter = createAdapter({ realtime, channel, removeChannel, rpc }, { rlsCheck: false }, [Todo]);
    const bucketTopics = (user: string) => [
      RX_CHANGES_TOPIC,
      `${RX_CHANGES_TOPIC}:bucket:public`,
      `${RX_CHANGES_TOPIC}:bucket:user:${user}`
    ];

    await adapter.connect();
    expect(topics).toEqual(bucketTopics('user-a'));

    // 同步每次与远端交换数据前都问 callerIdentity：此刻的令牌换了主人，频道跟着换
    realtime.accessTokenValue = tokenFor('user-b');
    await expect(adapter.callerIdentity()).resolves.toMatchObject({ subject: 'user-b' });
    await vi.waitFor(() => expect(channel).toHaveBeenCalledTimes(6));
    expect(removeChannel).toHaveBeenCalledTimes(3);
    expect(topics.slice(3)).toEqual(bucketTopics('user-b'));

    // 同一个身份再问、再 connect：不重建
    await adapter.callerIdentity();
    await adapter.connect();
    expect(channel).toHaveBeenCalledTimes(6);

    // 应用切回原账号后再调 connect()：按新身份重建
    realtime.accessTokenValue = tokenFor('user-a');
    await adapter.connect();
    await vi.waitFor(() => expect(channel).toHaveBeenCalledTimes(9));
    expect(topics.slice(6)).toEqual(bucketTopics('user-a'));

    await adapter.disconnect();
  });

  // 变更通知的频道按调用者的分区订阅，分区却会在会话中途变（管理员把成员加进或移出租户）。
  // 同步每次分区拉取与待拉数统计都会问一遍 getCallerBuckets()，适配器在那里对账：
  // 与订阅时的分区集合对不上就重建频道，新分区的提示不必等断线重连。
  //
  // 重建走实时队列，`disconnect()` 与它排在同一条队列里：用例用它当栅栏，返回时排在前面的重建（若有）已经跑完，
  // 不靠轮询，也能断言「没有重建」。
  describe('调用者的分区在会话中途变了：频道集跟着重建（US-033）', () => {
    interface BucketsResponse {
      data: unknown;
      error: { message: string } | null;
      status: number;
    }

    const granted = (...buckets: string[]): BucketsResponse => ({ data: buckets, error: null, status: 200 });
    const unavailable: BucketsResponse = { data: null, error: { message: 'rpc unavailable' }, status: 503 };
    const malformed: BucketsResponse = { data: ['public', 42], error: null, status: 200 };
    const bucketTopics = (...buckets: string[]) => [
      RX_CHANGES_TOPIC,
      ...buckets.map(bucket => `${RX_CHANGES_TOPIC}:bucket:${bucket}`)
    ];

    /** 桩客户端：按建立顺序记下每个频道，caller buckets 的应答由用例随时改 */
    function createBucketRealtime(initial: BucketsResponse, realtime = createRealtimeAuth()) {
      let response = initial;
      const created: Array<{ topic: string; instance: Record<string, unknown> }> = [];
      const channel = vi.fn((topic: string) => {
        const instance: Record<string, unknown> = { seq: created.length };
        instance['on'] = vi.fn(() => instance);
        instance['subscribe'] = vi.fn((callback: (status: string) => void) => {
          callback('SUBSCRIBED');
          return instance;
        });
        created.push({ topic, instance });
        return instance;
      });
      const removeChannel = vi.fn<(channel: unknown) => Promise<void>>(async () => undefined);
      const rpc = vi.fn(async (name: string) =>
        name === 'rx_caller_buckets' ? response : { data: null, error: null, status: 200 }
      );
      return {
        adapter: createAdapter({ channel, realtime, removeChannel, rpc }, { rlsCheck: false }, [Todo]),
        /** 建过的频道，按建立顺序 */
        created,
        removeChannel,
        respond: (next: BucketsResponse) => {
          response = next;
        },
        /** 到目前为止问过几次 caller buckets */
        bucketQueries: () => rpc.mock.calls.filter(([name]) => name === 'rx_caller_buckets').length,
        /** 已拆掉的频道，按拆的顺序 */
        removed: () => removeChannel.mock.calls.map(([removed]) => removed),
        topicsFrom: (start: number) => created.slice(start).map(item => item.topic),
        instances: () => created.map(item => item.instance)
      };
    }

    it('新增了分区：getCallerBuckets 读到差异就重建频道，旧频道全部拆掉，也不会反复重建', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;

      await adapter.connect();
      expect(bucketed.topicsFrom(0)).toEqual(bucketTopics('public', 'user:test-user'));

      // 管理员把用户加进租户 t1
      bucketed.respond(granted('public', 'user:test-user', 'tenant:t1'));
      // 对账不改调用方拿到的东西
      await expect(adapter.getCallerBuckets()).resolves.toEqual(['public', 'user:test-user', 'tenant:t1']);
      await adapter.disconnect();

      expect(bucketed.topicsFrom(3)).toEqual(bucketTopics('public', 'user:test-user', 'tenant:t1'));
      // 先拆旧的三个（重建），再拆重建出的四个（disconnect）：建过的每个频道恰好拆一次
      expect(bucketed.removed()).toEqual(bucketed.instances());
      // 连上、这次调用、重建里各问一次：重建里那次问分区不会再引发重建
      expect(bucketed.bucketQueries()).toBe(3);
    });

    it('撤销了分区：getCallerBuckets 读到差异就重建频道，被撤销分区的频道不再订阅', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user', 'tenant:t1'));
      const { adapter } = bucketed;

      await adapter.connect();
      expect(bucketed.topicsFrom(0)).toEqual(bucketTopics('public', 'user:test-user', 'tenant:t1'));

      bucketed.respond(granted('public', 'user:test-user'));
      await adapter.getCallerBuckets();
      await adapter.disconnect();

      expect(bucketed.topicsFrom(4)).toEqual(bucketTopics('public', 'user:test-user'));
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });

    it('分区集合没变（只是顺序不同、有重复）：getCallerBuckets 不重建频道', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;

      await adapter.connect();
      bucketed.respond(granted('user:test-user', 'public', 'public'));
      await expect(adapter.getCallerBuckets()).resolves.toEqual(['user:test-user', 'public', 'public']);
      await adapter.disconnect();

      expect(bucketed.topicsFrom(0)).toEqual(bucketTopics('public', 'user:test-user'));
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });

    it('连上时分区查询失败、只订阅了旧日志频道：之后一次成功的 getCallerBuckets 补建分区频道', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const bucketed = createBucketRealtime(unavailable);
      const { adapter } = bucketed;

      await adapter.connect();
      expect(bucketed.topicsFrom(0)).toEqual(bucketTopics());
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Failed to resolve caller buckets'));

      bucketed.respond(granted('public', 'user:test-user'));
      await adapter.getCallerBuckets();
      await adapter.disconnect();

      expect(bucketed.topicsFrom(1)).toEqual(bucketTopics('public', 'user:test-user'));
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });

    // 同步对每个仓库各问一次，它们读到的是同一份新分区：排队的重建到点时发现已经对上了，就不再重复
    it('同一次变化被并发的 getCallerBuckets 一起观察到：只重建一次', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;

      await adapter.connect();
      bucketed.respond(granted('public', 'user:test-user', 'tenant:t1'));
      await Promise.all([adapter.getCallerBuckets(), adapter.getCallerBuckets(), adapter.getCallerBuckets()]);
      await adapter.disconnect();

      expect(bucketed.created).toHaveLength(7);
      expect(bucketed.topicsFrom(3)).toEqual(bucketTopics('public', 'user:test-user', 'tenant:t1'));
      expect(bucketed.removed()).toEqual(bucketed.instances());
      // 连上 1 次、三个并发调用各 1 次、重建里 1 次；排队的另两次重建没有再问
      expect(bucketed.bucketQueries()).toBe(5);
    });

    // 订阅恢复后适配器会请求重算待拉数，执行者（同步插件）重数时又要问 getCallerBuckets()：
    // 那时订阅集合已经是新的，必须对得上，否则重建引发重算、重算引发重建，没完没了
    it('重建后订阅恢复触发的待拉数重算再问 getCallerBuckets：对得上，不再重建', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;
      const recounts: Promise<string[]>[] = [];
      adapter.rx.syncState.bindPullableRefresh(() => {
        // 回归成「重建与重算互相触发」会在微任务里没完没了，把页面卡死：远超预期就不再重算，让断言报出来
        if (recounts.length < 20) recounts.push(adapter.getCallerBuckets());
      });

      await adapter.connect();
      // 三个频道各报一次 SUBSCRIBED，这一批只请求一次（US-236）
      await vi.waitFor(() => expect(recounts).toHaveLength(1));

      bucketed.respond(granted('public', 'user:test-user', 'tenant:t1'));
      await adapter.getCallerBuckets();
      // 重建出的四个频道是新的一批，同样只请求一次
      await vi.waitFor(() => expect(recounts).toHaveLength(2));
      await Promise.all(recounts);
      await adapter.disconnect();

      expect(bucketed.created).toHaveLength(7);
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });

    it('已断开：getCallerBuckets 不借机重新订阅', async () => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;

      await adapter.connect();
      await adapter.disconnect();
      expect(bucketed.created).toHaveLength(3);

      bucketed.respond(granted('public', 'user:test-user', 'tenant:t1'));
      await adapter.getCallerBuckets();
      await adapter.disconnect();

      expect(bucketed.created).toHaveLength(3);
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });

    it('访客没有订阅：getCallerBuckets 不借机订阅，登录后仍要重新 connect()', async () => {
      vi.spyOn(console, 'info').mockImplementation(() => undefined);
      const realtime = createRealtimeAuth(testJwt({ role: 'anon' }));
      const bucketed = createBucketRealtime(granted('public'), realtime);
      const { adapter } = bucketed;

      await adapter.connect();
      realtime.accessTokenValue = AUTHENTICATED_TOKEN;
      await adapter.getCallerBuckets();
      await adapter.disconnect();

      expect(bucketed.created).toHaveLength(0);
    });

    it.each([
      ['查询失败', unavailable],
      ['应答形状不对', malformed]
    ])('%s：getCallerBuckets 照常抛错，频道保持原样', async (_label, failure) => {
      const bucketed = createBucketRealtime(granted('public', 'user:test-user'));
      const { adapter } = bucketed;

      await adapter.connect();
      bucketed.respond(failure);
      await expect(adapter.getCallerBuckets()).rejects.toBeInstanceOf(SupabaseDataError);
      await adapter.disconnect();

      expect(bucketed.created).toHaveLength(3);
      expect(bucketed.removed()).toEqual(bucketed.instances());
    });
  });

  it('reconnects realtime subscription with exponential backoff', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handlers: Array<(status: string, err?: { message?: string }) => void> = [];
    const channels: Array<Record<string, unknown>> = [];
    const channelFactory = vi.fn(() => {
      const channel = {
        on: vi.fn(() => channel),
        subscribe: vi.fn((handler: (status: string, err?: { message?: string }) => void) => {
          handlers.push(handler);
          return channel;
        })
      };
      channels.push(channel);
      return channel;
    });
    const removeChannel = vi.fn(async () => undefined);

    const adapter = createAdapter(
      { channel: channelFactory, removeChannel },
      {
        rlsCheck: false
      }
    );

    await adapter.connect();
    handlers[0]('CHANNEL_ERROR', { message: 'socket closed' });
    await vi.advanceTimersByTimeAsync(499);

    expect(channelFactory).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(removeChannel).toHaveBeenCalledWith(channels[0]);
    expect(channelFactory).toHaveBeenCalledTimes(2);

    handlers[1]('TIMED_OUT');
    await vi.advanceTimersByTimeAsync(999);

    expect(channelFactory).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);

    expect(removeChannel).toHaveBeenCalledWith(channels[1]);
    expect(channelFactory).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledWith('Supabase Realtime subscription failed:', { message: 'socket closed' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Retrying in 500ms'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Retrying in 1000ms'));
  });

  it('continues realtime recovery when removing the failed channel rejects', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handlers: Array<(status: string, err?: { message?: string }) => void> = [];
    const channelFactory = vi.fn(() => {
      const channel = {
        on: vi.fn(() => channel),
        subscribe: vi.fn((handler: (status: string, err?: { message?: string }) => void) => {
          handlers.push(handler);
          return channel;
        })
      };
      return channel;
    });
    const removeChannel = vi.fn().mockRejectedValueOnce(new Error('leave failed'));
    const adapter = createAdapter(
      { channel: channelFactory, removeChannel },
      {
        rlsCheck: false
      }
    );

    await adapter.connect();
    handlers[0]('CHANNEL_ERROR');
    await vi.advanceTimersByTimeAsync(500);

    expect(channelFactory).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Failed to remove realtime channel: leave failed'));
  });

  // 观察点自 US-025 阶段 C 起换成 `syncState` 的跳板：重数那段逻辑搬进了
  // `@aiao/rx-plugin-history`，适配器只负责发信号，不认识执行者。
  it('refreshes pullable count from persistent repository watermarks after subscribing', async () => {
    const handlers: Array<(status: string) => void> = [];
    const channelFactory = vi.fn(() => {
      const channel = {
        on: vi.fn(() => channel),
        subscribe: vi.fn((handler: (status: string) => void) => {
          handlers.push(handler);
          return channel;
        })
      };
      return channel;
    });
    const adapter = createAdapter(
      { channel: channelFactory },
      {
        rlsCheck: false
      }
    );
    const refresh = vi.fn();
    adapter.rx.syncState.bindPullableRefresh(refresh);

    await adapter.connect();
    handlers[0]('SUBSCRIBED');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  // US-236：统一频道加每个分区一个频道，一次建出的这一批各报一次 SUBSCRIBED。此前每报一次就请求一次重算，
  // 同步插件合成「正在数的一遍 + 收尾一遍」，打开页面就把所有仓库整整数两遍。等这一批都有了结局再请求一次：
  // 数的时候这一批都已订阅上，不存在「数的途中才订阅上的频道」
  describe('一批频道只请求一次待拉数重算（US-236）', () => {
    type StatusHandler = (status: string, err?: { message?: string }) => void;

    function createBatchRealtime() {
      const handlers: StatusHandler[] = [];
      const channel = vi.fn(() => {
        const instance: Record<string, unknown> = {};
        instance['on'] = vi.fn(() => instance);
        instance['subscribe'] = vi.fn((handler: StatusHandler) => {
          handlers.push(handler);
          return instance;
        });
        return instance;
      });
      const rpc = vi.fn(async (name: string) =>
        name === 'rx_caller_buckets' ?
          { data: ['public', 'user:test-user'], error: null, status: 200 }
        : { data: null, error: null, status: 200 }
      );
      const removeChannel = vi.fn(async () => undefined);
      const adapter = createAdapter({ channel, rpc, removeChannel }, { rlsCheck: false }, [Todo]);
      const refresh = vi.fn();
      adapter.rx.syncState.bindPullableRefresh(refresh);
      return { adapter, handlers, refresh };
    }

    /** 状态回调排在实时队列里处理：等队列走完再看请求了几次 */
    const settleQueue = () => new Promise(resolve => setTimeout(resolve, 0));

    it('三个频道都订阅上才请求，而且只请求一次', async () => {
      const { adapter, handlers, refresh } = createBatchRealtime();
      await adapter.connect();
      expect(handlers).toHaveLength(3);

      handlers[0]('SUBSCRIBED');
      handlers[1]('SUBSCRIBED');
      await settleQueue();
      expect(refresh).not.toHaveBeenCalled();

      handlers[2]('SUBSCRIBED');
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      await settleQueue();
      expect(refresh).toHaveBeenCalledOnce();
      await adapter.disconnect();
    });

    it('有频道订阅失败：这一批都有了结局之后，为订阅上的那几个数一次', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { adapter, handlers, refresh } = createBatchRealtime();
      await adapter.connect();

      handlers[0]('SUBSCRIBED');
      handlers[1]('TIMED_OUT');
      await settleQueue();
      expect(refresh).not.toHaveBeenCalled();

      handlers[2]('SUBSCRIBED');
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      await adapter.disconnect();
    });

    it('一个频道都没订阅上：不请求，等重连之后的那一批', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { adapter, handlers, refresh } = createBatchRealtime();
      await adapter.connect();

      for (const handler of handlers) handler('CHANNEL_ERROR', { message: 'join refused' });
      await settleQueue();

      expect(refresh).not.toHaveBeenCalled();
      await adapter.disconnect();
    });

    // 频道自己重新加入（Realtime 客户端的 rejoin）会再报一次 SUBSCRIBED：断开的那一段没听见，照旧请求重数
    it('这一批都有了结局之后，某个频道再报 SUBSCRIBED：单独请求一次', async () => {
      const { adapter, handlers, refresh } = createBatchRealtime();
      await adapter.connect();
      for (const handler of handlers) handler('SUBSCRIBED');
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());

      handlers[1]('SUBSCRIBED');

      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
      await adapter.disconnect();
    });
  });

  // US-246：批读在订阅就绪之后才发出，读到的就覆盖了订阅之前的变更，同步插件据此免掉订阅之后的那次待拉统计。
  // 次序是关键：这一批有了结局时先请求待拉校验、再放行等着的批读，批读发出的时刻才排在请求之后
  describe('等这一批频道有了结局：realtimeSettled（US-246）', () => {
    type StatusHandler = (status: string, err?: { message?: string }) => void;

    function createSettlingRealtime(log: string[]) {
      const handlers: StatusHandler[] = [];
      const channel = vi.fn(() => {
        const instance: Record<string, unknown> = {};
        instance['on'] = vi.fn(() => instance);
        instance['subscribe'] = vi.fn((handler: StatusHandler) => {
          handlers.push(handler);
          return instance;
        });
        return instance;
      });
      const rpc = vi.fn(async (name: string) =>
        name === 'rx_caller_buckets' ?
          { data: ['public', 'user:test-user'], error: null, status: 200 }
        : { data: null, error: null, status: 200 }
      );
      const removeChannel = vi.fn(async () => undefined);
      const adapter = createAdapter({ channel, rpc, removeChannel }, { rlsCheck: false }, [Todo]);
      adapter.rx.syncState.bindPullableRefresh(() => log.push('refresh'));
      const settled = () => adapter.realtimeSettled().then(() => log.push('settled'));
      return { adapter, handlers, settled };
    }

    const settleQueue = () => new Promise(resolve => setTimeout(resolve, 0));

    it('这一批每个频道都报过状态才完成，待拉校验的请求排在它前面', async () => {
      const log: string[] = [];
      const { adapter, handlers, settled } = createSettlingRealtime(log);
      await adapter.connect();
      const waiting = settled();

      handlers[0]('SUBSCRIBED');
      handlers[1]('SUBSCRIBED');
      await settleQueue();
      expect(log).toEqual([]);

      handlers[2]('SUBSCRIBED');
      await waiting;
      expect(log).toEqual(['refresh', 'settled']);
      await adapter.disconnect();
    });

    it('订阅失败也算有了结局：不请求待拉校验，等着的批读照常放行', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const log: string[] = [];
      const { adapter, handlers, settled } = createSettlingRealtime(log);
      await adapter.connect();
      const waiting = settled();

      for (const handler of handlers) handler('CHANNEL_ERROR', { message: 'join refused' });

      await waiting;
      expect(log).toEqual(['settled']);
      await adapter.disconnect();
    });

    it('没在订阅时立即完成：连接之前、这一批已有结局之后、断开之后', async () => {
      const log: string[] = [];
      const { adapter, handlers, settled } = createSettlingRealtime(log);
      await settled();
      await adapter.connect();
      for (const handler of handlers) handler('SUBSCRIBED');
      await settled();
      await adapter.disconnect();
      await settled();
      expect(log).toEqual(['settled', 'refresh', 'settled', 'settled']);
    });

    it('频道还没有结局就断开：等着的批读立即放行，不等满上限', async () => {
      const log: string[] = [];
      const { adapter, settled } = createSettlingRealtime(log);
      await adapter.connect();
      const waiting = settled();
      await settleQueue();

      await adapter.disconnect();

      await waiting;
      expect(log).toEqual(['settled']);
    });

    // Realtime 连不上（代理拦了 WebSocket）时重连一批接一批，每批都要等到加入超时：拉取不陪着等。
    // 重连那一批没有订阅上就不会请求待拉校验，订阅上了则由插件等随后的拉取或照常统计
    it('断线重连建出的这一批不让批读等', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const log: string[] = [];
      const { adapter, handlers, settled } = createSettlingRealtime(log);
      await adapter.connect();
      vi.useFakeTimers();
      try {
        for (const handler of handlers) handler('CHANNEL_ERROR', { message: 'socket closed' });
        await vi.advanceTimersByTimeAsync(500);
        expect(handlers).toHaveLength(6);

        await settled();
        expect(log).toEqual(['settled']);
      } finally {
        vi.useRealTimers();
      }
      await adapter.disconnect();
    });

    it('频道迟迟没有结局：最多等两秒', async () => {
      const log: string[] = [];
      const { adapter, settled } = createSettlingRealtime(log);
      await adapter.connect();
      vi.useFakeTimers();
      try {
        const waiting = settled();
        await vi.advanceTimersByTimeAsync(1_999);
        expect(log).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        await waiting;
        expect(log).toEqual(['settled']);
      } finally {
        vi.useRealTimers();
      }
      await adapter.disconnect();
    });
  });

  // 跳板是即发即忘的：执行者慢（这里干脆永不 settle）也不能把 `disconnect()` 拖住。
  it('does not let a pending pullable count refresh block disconnect', async () => {
    const removeChannel = vi.fn(async () => undefined);
    const handlers: Array<(status: string) => void> = [];
    const channelFactory = vi.fn(() => {
      const channel = {
        on: vi.fn(() => channel),
        subscribe: vi.fn((handler: (status: string) => void) => {
          handlers.push(handler);
          return channel;
        })
      };
      return channel;
    });
    const adapter = createAdapter(
      { channel: channelFactory, removeChannel },
      {
        rlsCheck: false
      }
    );
    const refresh = vi.fn(() => void new Promise<void>(() => undefined));
    adapter.rx.syncState.bindPullableRefresh(refresh);

    await adapter.connect();
    handlers[0]('SUBSCRIBED');
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());

    await expect(adapter.disconnect()).resolves.toBeUndefined();
    expect(removeChannel).toHaveBeenCalledOnce();
  });

  it('disconnect cancels pending realtime reconnect', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const handlers: Array<(status: string, err?: { message?: string }) => void> = [];
    const channels: Array<Record<string, unknown>> = [];
    const channelFactory = vi.fn(() => {
      const channel = {
        on: vi.fn(() => channel),
        subscribe: vi.fn((handler: (status: string, err?: { message?: string }) => void) => {
          handlers.push(handler);
          return channel;
        })
      };
      channels.push(channel);
      return channel;
    });
    const removeChannel = vi.fn(async () => undefined);

    const adapter = createAdapter(
      { channel: channelFactory, removeChannel },
      {
        rlsCheck: false
      }
    );

    await adapter.connect();
    handlers[0]('CLOSED');
    await adapter.disconnect();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(channelFactory).toHaveBeenCalledTimes(1);
    expect(removeChannel).toHaveBeenCalledTimes(1);
    expect(removeChannel).toHaveBeenCalledWith(channels[0]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Retrying in 500ms'));
  });

  it('repository create and update inject audit fields symmetrically', async () => {
    const { client, insert, update } = createRepositoryClientMocks();
    const adapter = createAdapter(client as Record<string, unknown>);
    const now = new Date();

    // create/update 的返回值要经 transform_row_to_entity 实例化，而 Todo 的构造函数需要 AiaoRx
    // 上下文；FakeTreeEntity 无此依赖，本用例只关心写入侧的审计字段注入。
    const repository = Object.create(SupabaseRepository.prototype) as SupabaseRepository<typeof FakeTreeEntity>;
    Object.assign(repository, {
      adapter,
      rx: adapter.rx,
      EntityType: FakeTreeEntity,
      metadata: {
        name: 'FakeTreeEntity',
        propertyMap: new Map([
          ['id', { ...property('id', PropertyType.string), readonly: true }],
          ['title', property('title', PropertyType.string)],
          ['createdAt', { ...property('createdAt', PropertyType.date), readonly: true }],
          ['updatedAt', { ...property('updatedAt', PropertyType.date), readonly: true }],
          ['createdBy', { ...property('createdBy', PropertyType.string), readonly: true }],
          ['updatedBy', { ...property('updatedBy', PropertyType.string), readonly: true }]
        ]),
        foreignKeyNames: [],
        foreignKeyColumnNames: [],
        foreignKeyRelationMap: new Map()
      }
    });

    const entity = {
      id: 'node-audit-fields',
      title: 'audit-fields',
      parentId: null,
      createdAt: now,
      updatedAt: now
    } as unknown as FakeTreeEntity;

    await repository.create(entity);
    await repository.update(entity, {
      id: 'replacement-id',
      title: 'updated',
      createdAt: new Date('2020-01-01T00:00:00.000Z'),
      updatedAt: new Date('2020-01-02T00:00:00.000Z')
    });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        createdBy: 'test-user',
        updatedBy: 'test-user'
      })
    );
    expect(update).toHaveBeenCalledWith({
      title: 'updated',
      updatedBy: 'test-user'
    });
  });

  // find() 把行经 transform_row_to_entity 还原成实体实例；create/update 直接把 PostgREST
  // 原始 JSON 强转返回——日期是字符串、对象不是实体类实例，与 find 及 sqlite/pglite 全不一致。
  it('repository create and update return transformed entity instances', async () => {
    const createdAt = '2026-04-11T00:00:00.000Z';
    const insertSingle = vi.fn(async () => ({
      data: { id: 'node-create', title: 'created', parentId: null, createdAt, updatedAt: createdAt },
      error: null
    }));
    const insert = vi.fn(() => ({ select: vi.fn(() => ({ single: insertSingle })) }));

    const updateSingle = vi.fn(async () => ({
      data: { id: 'node-update', title: 'updated', parentId: null, createdAt, updatedAt: createdAt },
      error: null
    }));
    const update = vi.fn(() => ({ eq: vi.fn(() => ({ select: vi.fn(() => ({ single: updateSingle })) })) }));

    const from = vi.fn(() => ({ insert, update }));
    const adapter = createAdapter({ from, schema: vi.fn(() => ({ from })) });
    // FakeTreeEntity 的构造函数不依赖 AiaoRx 上下文，可以真的被 transform_row_to_entity new 出来
    const repository = Object.create(SupabaseRepository.prototype) as SupabaseRepository<typeof FakeTreeEntity>;
    Object.assign(repository, {
      adapter,
      rx: adapter.rx,
      EntityType: FakeTreeEntity,
      metadata: {
        name: 'FakeTreeEntity',
        propertyMap: new Map([
          ['id', property('id', PropertyType.string)],
          ['title', property('title', PropertyType.string)],
          ['parentId', property('parentId', PropertyType.string)],
          ['createdAt', property('createdAt', PropertyType.date)],
          ['updatedAt', property('updatedAt', PropertyType.date)]
        ]),
        foreignKeyRelationMap: new Map()
      }
    });
    const entity = { id: 'node-transform', title: 'x', parentId: null } as unknown as FakeTreeEntity;

    const created = await repository.create(entity);
    expect(created).toBeInstanceOf(FakeTreeEntity);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);

    const updated = await repository.update(entity, { title: 'updated' });
    expect(updated).toBeInstanceOf(FakeTreeEntity);
    expect(updated.createdAt).toBeInstanceOf(Date);
    expect(updated.updatedAt).toBeInstanceOf(Date);
  });

  it('repository remove rejects when no row is deleted', async () => {
    const single = vi.fn(async () => ({
      data: null,
      error: { message: 'JSON object requested, multiple (or no) rows returned' }
    }));
    const select = vi.fn(() => ({ single }));
    const eq = vi.fn(() => ({ select }));
    const remove = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ delete: remove }));
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ from, schema });
    const repository = new SupabaseRepository(adapter, Todo);

    await expect(repository.remove({ id: 'missing' } as unknown as Todo)).rejects.toThrow('Failed to remove entity');
  });

  it('tree fallback loads descendants level by level and preserves entity transforms', async () => {
    const rootCreatedAt = new Date('2026-04-11T00:00:00.000Z').toISOString();
    const childCreatedAt = new Date('2026-04-11T01:00:00.000Z').toISOString();

    const rootNode = {
      id: 'root',
      title: 'Root',
      parentId: null,
      createdAt: rootCreatedAt,
      updatedAt: rootCreatedAt
    };
    const childNode = {
      id: 'child',
      title: 'Child',
      parentId: 'root',
      createdAt: childCreatedAt,
      updatedAt: childCreatedAt
    };

    const select = vi.fn(() => ({
      eq: vi.fn((_field: string, id: string) => ({
        limit: vi.fn(async () => ({ data: id === 'root' ? [rootNode] : [], error: null }))
      })),
      is: vi.fn(() => pagedResponse({ data: [rootNode], error: null })),
      in: vi.fn((_field: string, parentIds: string[]) =>
        pagedResponse({ data: parentIds.includes('root') ? [childNode] : [], error: null })
      )
    }));
    const from = vi.fn(() => ({ select }));
    const schema = vi.fn(() => ({ from }));
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'Could not find function public.get_descendants' }
    }));
    const adapter = createAdapter({ rpc, schema, from });
    const repository = Object.create(SupabaseTreeRepository.prototype) as SupabaseTreeRepository<
      typeof FakeTreeEntity
    > & {
      adapter: AiaoRxAdapterSupabase;
      EntityType: typeof FakeTreeEntity;
    };

    const repositoryInternals = {
      adapter,
      // 真构造函数走的是 `super(adapter.rx, …)`；这里绕开了构造函数，得自己补上同一份引用
      rx: adapter.rx,
      EntityType: FakeTreeEntity,
      metadata: {
        name: 'MenuLarge',
        propertyMap: new Map([
          ['id', property('id', PropertyType.string)],
          ['title', property('title', PropertyType.string)],
          ['parentId', property('parentId', PropertyType.string)],
          ['createdAt', property('createdAt', PropertyType.date)],
          ['updatedAt', property('updatedAt', PropertyType.date)]
        ]),
        features: {
          tree: { hasChildren: true }
        }
      }
    } satisfies {
      adapter: AiaoRxAdapterSupabase;
      EntityType: typeof FakeTreeEntity;
      metadata: Pick<EntityMetadata, 'name' | 'propertyMap' | 'features'>;
    };
    Object.assign(repository, repositoryInternals);

    const result = await repository.findDescendants({ entityId: 'root', level: 1 });

    expect(result.map(entity => entity.id)).toEqual(['root', 'child']);
    expect(result[0].createdAt).toBeInstanceOf(Date);
    expect((result[0] as unknown as Record<string, unknown>)['hasChildren']).toBe(true);
    expect((result[1] as unknown as Record<string, unknown>)['hasChildren']).toBe(false);
  });

  it('tree fallback queries metadata.tableName, not the entity name', async () => {
    const fromTables: string[] = [];
    const select = vi.fn(() => ({
      eq: vi.fn(() => ({ limit: vi.fn(async () => ({ data: [], error: null })) })),
      is: vi.fn(() => pagedResponse({ data: [], error: null })),
      in: vi.fn(() => pagedResponse({ data: [], error: null }))
    }));
    const from = vi.fn((table: string) => {
      fromTables.push(table);
      return { select };
    });
    const schema = vi.fn(() => ({ from }));
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'Could not find function public.get_descendants' }
    }));
    const adapter = createAdapter({ rpc, schema });
    const repository = buildTreeRepository(adapter);

    await repository.findDescendants({ entityId: 'root', level: 1 });

    expect(fromTables).toContain('menu_large');
    expect(fromTables).not.toContain('MenuLarge');
  });

  it('ancestor fallback queries metadata.tableName, not the entity name', async () => {
    const fromTables: string[] = [];
    // findAncestors 改为自底向上逐级查询后，链式调用是 select().eq().limit()；
    // hasChildren 判定则是 select().in().order().range()
    const select = vi.fn(() => ({
      eq: vi.fn(() => ({ limit: vi.fn(async () => ({ data: [], error: null })) })),
      in: vi.fn(() => pagedResponse({ data: [], error: null }))
    }));
    const from = vi.fn((table: string) => {
      fromTables.push(table);
      return { select };
    });
    const schema = vi.fn(() => ({ from }));
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'Could not find function public.get_ancestors' }
    }));
    const adapter = createAdapter({ rpc, schema });
    const repository = buildTreeRepository(adapter);

    await repository.findAncestors({ entityId: 'leaf', level: 5 });

    expect(fromTables).toContain('menu_large');
    expect(fromTables).not.toContain('MenuLarge');
  });

  /**
   * 原实现用一条无 where、无 range 的 `select('*')` 把整张表拉到客户端再内存回溯。
   * PostgREST 默认 `max-rows`（通常 1000）会**静默截断**：目标节点或其祖先落在截断之外时，
   * `while` 在 `nodeMap.get(currentId)` 未命中处提前 `break`，返回**不完整的祖先链且不报错**。
   */
  it('findAncestors 在表被 PostgREST 截断时仍返回完整祖先链', async () => {
    // 真实树：leaf → mid → root；但「整表查询」只会返回 1000 条噪音行（不含这三个）
    const tree: Record<string, { id: string; parentId: string | null }> = {
      leaf: { id: 'leaf', parentId: 'mid' },
      mid: { id: 'mid', parentId: 'root' },
      root: { id: 'root', parentId: null }
    };
    const truncated = Array.from({ length: 1000 }, (_, i) => ({ id: `noise-${i}`, parentId: null }));

    const from = vi.fn(() => {
      const calls: Array<{ method: string; args: unknown[] }> = [];
      const proxy: Record<string, unknown> = {};
      const record =
        (method: string) =>
        (...args: unknown[]) => {
          calls.push({ method, args });
          return proxy;
        };
      for (const m of ['select', 'eq', 'in', 'order', 'range', 'limit']) proxy[m] = record(m);
      // 按 id 精确查 → 命中真实节点；无 id 条件 → 模拟被截断的整表结果
      proxy['then'] = (resolve: (v: unknown) => unknown) => {
        const idCall = calls.find(c => c.method === 'eq' && c.args[0] === 'id');
        if (idCall) {
          const node = tree[String(idCall.args[1])];
          return Promise.resolve(resolve({ data: node ? [node] : [], error: null }));
        }
        const parentIn = calls.find(c => c.method === 'in' && c.args[0] === 'parentId');
        if (parentIn) return Promise.resolve(resolve({ data: [], error: null }));
        return Promise.resolve(resolve({ data: truncated, error: null }));
      };
      return proxy;
    });
    const schema = vi.fn(() => ({ from }));
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'Could not find function public.get_ancestors' } }));
    const adapter = createAdapter({ rpc, schema });
    const repository = buildTreeRepository(adapter);

    const ancestors = await repository.findAncestors({ entityId: 'leaf', level: 100 });

    expect(ancestors.map(a => (a as unknown as { id: string }).id)).toEqual(['leaf', 'mid', 'root']);
  });

  it('countDescendants never returns a negative value for a missing node', async () => {
    const query = resolvedRecordingQuery({ data: [], error: null });
    const from = vi.fn(() => query.proxy);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ schema });
    const repository = buildTreeRepository(adapter);

    const count = await repository.countDescendants({ entityId: 'missing', level: 100 });

    expect(count).toBe(0);
  });

  /**
   * 整数主键里 `0` 是合法 id。树查询曾用 truthy 判断「有没有传 entityId」与「祖先链有没有走到根」：
   * `entityId: 0` 退化成全树查询、`countDescendants` 不再扣掉锚点、
   * 祖先链在 `parentId: 0` 处提前收尾。sqlite-core / PGlite 都用 `== null`，三个适配器必须同一答案。
   */
  describe('integer id 0 is a real tree node', () => {
    /** 0 ← 1 ← 2 一条链，另有一个与之无关的根 10：全树查询会把它带出来，起到判别作用 */
    const createNumericHarness = () => {
      const nodes = [
        { id: 0, parentId: null },
        { id: 1, parentId: 0 },
        { id: 2, parentId: 1 },
        { id: 10, parentId: null }
      ];
      // 与真 PostgREST 一样每次 `select()` 开一条新的过滤链：findDescendants 复用同一个 `from()` 发多次查询
      const select = () => {
        const calls: Array<{ method: string; args: unknown[] }> = [];
        const proxy: Record<string, unknown> = {};
        const record =
          (method: string) =>
          (...args: unknown[]) => {
            calls.push({ method, args });
            return proxy;
          };
        for (const method of ['eq', 'in', 'is', 'order', 'range', 'limit']) proxy[method] = record(method);
        proxy['then'] = (resolve: (value: unknown) => unknown) => {
          const byId = calls.find(call => call.method === 'eq' && call.args[0] === 'id');
          const byParent = calls.find(call => call.method === 'in' && call.args[0] === 'parentId');
          // PostgREST 走 URL 传参，`in()` 里的 '0' 与整数 0 在服务端是同一个值
          const parentKeys = new Set((byParent?.args[1] as unknown[] | undefined)?.map(String));
          const data =
            byId ? nodes.filter(node => node.id === byId.args[1])
            : byParent ? nodes.filter(node => node.parentId !== null && parentKeys.has(String(node.parentId)))
            : nodes.filter(node => node.parentId === null);
          return Promise.resolve(resolve({ data, error: null }));
        };
        return proxy;
      };
      const from = vi.fn(() => ({ select }));
      const schema = vi.fn(() => ({ from }));
      return buildTreeRepository(createAdapter({ schema }));
    };
    const idsOf = (entities: unknown[]) => entities.map(entity => (entity as { id: number }).id);

    it('findDescendants anchors on id 0 instead of listing every root', async () => {
      const descendants = await createNumericHarness().findDescendants({ entityId: 0 as never });

      expect(idsOf(descendants)).toEqual([0, 1, 2]);
    });

    it('countDescendants excludes the id 0 anchor', async () => {
      const count = await createNumericHarness().countDescendants({ entityId: 0 as never });

      expect(count).toBe(2);
    });

    it('findAncestors walks through a parentId of 0 and accepts 0 as the anchor', async () => {
      const repository = createNumericHarness();

      expect(idsOf(await repository.findAncestors({ entityId: 2 as never }))).toEqual([2, 1, 0]);
      expect(idsOf(await repository.findAncestors({ entityId: 0 as never }))).toEqual([0]);
    });

    it('countAncestors excludes the id 0 anchor', async () => {
      const repository = createNumericHarness();

      expect(await repository.countAncestors({ entityId: 0 as never })).toBe(0);
      expect(await repository.countAncestors({ entityId: 2 as never })).toBe(2);
    });
  });

  /**
   * 不指定 entityId 查祖先（全树）时，起点是全部根节点。
   *
   * sqlite-core / PGlite 的递归 CTE 锚点是 `parentId is null`，递归成员 `children.id = c.parentId`
   * 在根上找不到任何节点，结果就是全部根（按主键升序），计数是 `count(*)` 即根数。
   * 树插件的实时 merge 也按这个口径把新根并进结果；Supabase 曾在这里直接返回 `[]`，
   * 同一个活查询首查为空、增量又冒出新根，前后矛盾（RV-084）。
   */
  describe('findAncestors / countAncestors 不指定 entityId：起点是全部根节点', () => {
    /** 比一页多一个根：不翻页就会丢掉最后一个 */
    const rootIds = Array.from(
      { length: SUPABASE_PAGE_SIZE + 1 },
      (_, index) => `root-${String(index).padStart(4, '0')}`
    );
    /** 有子节点的根：一个落在第一页，一个落在第二页，hasChildren 的分块查询得覆盖到翻页取回的根 */
    const parentRootIds = [rootIds[3], rootIds[SUPABASE_PAGE_SIZE]];
    // 根按主键倒序落表：不按主键排序的实现会整体倒序；单数号根不匹配 where，用来判别起点有没有被过滤
    const rows: TreeRow[] = [
      ...rootIds.map((id, index) => ({ id, title: index % 2 === 0 ? 'keep' : 'drop', parentId: null })).reverse(),
      { id: 'child-a', title: 'keep', parentId: parentRootIds[0] },
      { id: 'child-b', title: 'keep', parentId: parentRootIds[1] },
      { id: 'grandchild', title: 'keep', parentId: 'child-a' }
    ];
    const keepOnly: RuleGroup<FakeTreeEntity> = {
      combinator: 'and',
      rules: [{ field: 'title', operator: '=', value: 'keep' }]
    };
    const createHarness = (features: Record<string, unknown> = {}) =>
      buildTreeRepository(createAdapter(createPostgrestTable(rows)), { features });
    const idsOf = (entities: FakeTreeEntity[]) => entities.map(entity => entity.id);

    it('findAncestors 全树：翻页取回全部根，按主键升序，带 hasChildren', async () => {
      const repository = createHarness({ tree: { hasChildren: true } });

      const roots = await repository.findAncestors({});

      expect(idsOf(roots)).toEqual(rootIds);
      const hasChildren = roots.map(root => (root as unknown as Record<string, unknown>)['hasChildren']);
      expect(hasChildren.every(value => typeof value === 'boolean')).toBe(true);
      expect(idsOf(roots.filter((_, index) => hasChildren[index]))).toEqual(parentRootIds);
      // 树插件把「没传 entityId」统一成 null 再下发：两种写法同一个答案
      expect(idsOf(await repository.findAncestors({ entityId: null }))).toEqual(rootIds);
    });

    it.each<[string, FindTreeOptions<typeof FakeTreeEntity>]>([
      ['where', { where: keepOnly }],
      ['level: 0', { level: 0 }],
      ['where + level: 1', { where: keepOnly, level: 1 }]
    ])('findAncestors 全树带 %s：起点不过 where、不受 level 限制，仍是全部根', async (_label, options) => {
      expect(idsOf(await createHarness().findAncestors(options))).toEqual(rootIds);
    });

    it('countAncestors 全树：等于根数，不扣起点（与 sqlite-core 的 count(*) 同口径）', async () => {
      const repository = createHarness();

      expect(await repository.countAncestors({})).toBe(rootIds.length);
      expect(await repository.countAncestors({ entityId: null, where: keepOnly, level: 0 })).toBe(rootIds.length);
    });

    it('指定 entityId 时照旧：当前节点 + 祖先链，计数不含当前节点', async () => {
      const repository = createHarness();

      expect(idsOf(await repository.findAncestors({ entityId: 'grandchild' }))).toEqual([
        'grandchild',
        'child-a',
        parentRootIds[0]
      ]);
      expect(await repository.countAncestors({ entityId: 'grandchild' })).toBe(2);
    });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5])(
    'tree repositories reject an invalid level before querying: %s',
    async level => {
      const schema = vi.fn();
      const adapter = createAdapter({ schema });
      const repository = buildTreeRepository(adapter);

      await expect(repository.findDescendants({ entityId: 'root', level })).rejects.toThrow();
      await expect(repository.findAncestors({ entityId: 'root', level })).rejects.toThrow();
      expect(schema).not.toHaveBeenCalled();
    }
  );

  /** root → parent 两层链，子节点查询恒为空：够区分「往下走一层」与「原地不动」。 */
  const createAnchorHarness = () => {
    const nodes = new Map([
      ['root', { id: 'root', parentId: 'parent' }],
      ['parent', { id: 'parent', parentId: null }]
    ]);
    const loadChildren = vi.fn(() => pagedResponse({ data: [], error: null }));
    const select = vi.fn(() => ({
      eq: vi.fn((_field: string, id: string) => ({
        limit: vi.fn(async () => ({ data: nodes.has(id) ? [nodes.get(id)] : [], error: null }))
      })),
      in: loadChildren
    }));
    const from = vi.fn(() => ({ select }));
    const schema = vi.fn(() => ({ from }));
    return { loadChildren, repository: buildTreeRepository(createAdapter({ schema })) };
  };

  it('tree repositories default to unlimited depth', async () => {
    const { loadChildren, repository } = createAnchorHarness();

    const descendants = await repository.findDescendants({ entityId: 'root' });
    const ancestors = await repository.findAncestors({ entityId: 'root' });

    // 不传 level = 不限深度：后代必须真的往下查一层（root 没有子节点，结果仍只有自己）
    expect(descendants.map(entity => entity.id)).toEqual(['root']);
    expect(loadChildren).toHaveBeenCalled();
    // 祖先链一路走到根，不再停在锚点
    expect(ancestors.map(entity => entity.id)).toEqual(['root', 'parent']);
  });

  it('tree repositories stop at the anchor when level is 0', async () => {
    const { loadChildren, repository } = createAnchorHarness();

    const descendants = await repository.findDescendants({ entityId: 'root', level: 0 });
    const ancestors = await repository.findAncestors({ entityId: 'root', level: 0 });

    expect(descendants.map(entity => entity.id)).toEqual(['root']);
    expect(ancestors.map(entity => entity.id)).toEqual(['root']);
    expect(loadChildren).not.toHaveBeenCalled();
  });

  it('find appends a stable id order even when no orderBy is provided', async () => {
    const orderArgs: Array<[string, { ascending: boolean }]> = [];
    const builder: Record<string, unknown> = {};
    builder['select'] = vi.fn(() => builder);
    builder['order'] = vi.fn((field: string, opts: { ascending: boolean }) => {
      orderArgs.push([field, opts]);
      return builder;
    });
    builder['range'] = vi.fn(async () => ({ data: [], error: null }));
    const from = vi.fn(() => builder);
    const schema = vi.fn(() => ({ from }));
    const adapter = createAdapter({ from, schema });
    const repository = new SupabaseRepository(adapter, Todo);

    await repository.find({} as Parameters<typeof repository.find>[0]);

    expect(orderArgs).toContainEqual(['id', { ascending: true }]);
  });

  // 约定 NULL 是最小值（asc 靠前、desc 靠后），与 SQLite / PGlite / JS 比较器及游标谓词一致；
  // PostgREST 默认随 PostgreSQL（asc 时 NULL 靠后），可空列不显式写就会与游标翻页的方向相反
  it.each([
    ['asc', true],
    ['desc', false]
  ] as const)('find on a nullable column orders NULL as the smallest value (%s)', async (sort, nullsFirst) => {
    const orderArgs: Array<[string, Record<string, boolean>]> = [];
    const builder: Record<string, unknown> = {};
    builder['select'] = vi.fn(() => builder);
    builder['order'] = vi.fn((field: string, opts: Record<string, boolean>) => {
      orderArgs.push([field, opts]);
      return builder;
    });
    builder['range'] = vi.fn(async () => ({ data: [], error: null }));
    const from = vi.fn(() => builder);
    const schema = vi.fn(() => ({ from }));
    const repository = new SupabaseRepository(createAdapter({ from, schema }), TypeDemo);

    await repository.find({
      orderBy: [
        { field: 'string', sort },
        { field: 'id', sort }
      ]
    } as Parameters<typeof repository.find>[0]);

    // 非空列（id）不写 nullsFirst：结果相同，且显式 NULLS 方向会挡住默认索引的正向扫描
    expect(orderArgs).toEqual([
      ['string', { ascending: sort === 'asc', nullsFirst }],
      ['id', { ascending: sort === 'asc' }]
    ]);
  });
});

describe('rule_group_builder value escaping', () => {
  it('quotes OR scalar values that contain reserved characters', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'name', operator: '=', value: 'Hebdon,John' },
          { field: 'age', operator: '>', value: 18 }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('name.eq."Hebdon,John",age.gt.18');
  });

  it('quotes OR in() list items that contain commas', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'tag', operator: 'in', value: ['a,b', 'c'] },
          { field: 'age', operator: '>', value: 1 }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('tag.in.("a,b",c),age.gt.1');
  });

  it('escapes embedded double quotes and backslashes', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'note', operator: '=', value: 'say "hi"\\done' },
          { field: 'age', operator: '>', value: 1 }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('note.eq."say \\"hi\\"\\\\done",age.gt.1');
  });

  it('escapes reserved characters in notIn list values', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'and',
        rules: [{ field: 'tag', operator: 'notIn', value: ['a,b', 'c'] }]
      } as RuleGroup
    );

    const notCall = calls.find(call => call.method === 'not');
    expect(notCall?.args).toEqual(['tag', 'in', '("a,b",c)']);
  });

  it('quotes reserved characters in notBetween bounds', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'and',
        rules: [{ field: 'name', operator: 'notBetween', value: ['a,1', 'b,2'] }]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('name.lt."a,1",name.gt."b,2"');
  });

  it('leaves plain values unquoted (no behaviour change)', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'status', operator: '=', value: 'active' },
          { field: 'score', operator: '>=', value: 10 }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('status.eq.active,score.gte.10');
  });

  it('quotes the whole ilike pattern (wildcards included) when OR value has reserved chars', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'name', operator: 'contains', value: 'Hebdon,John' },
          { field: 'age', operator: '>', value: 18 }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    // 引号包裹整个 *值* （含通配符），否则 PostgREST 会在值内逗号处误拆条件
    expect(orCall?.args[0]).toBe('name.ilike."*Hebdon,John*",age.gt.18');
  });

  it('keeps ilike wildcards outside quotes for plain values', () => {
    const { proxy, calls } = recordingQuery();
    apply_rule_group(
      proxy as never,
      {
        combinator: 'or',
        rules: [
          { field: 'name', operator: 'startsWith', value: 'Jo' },
          { field: 'city', operator: 'endsWith', value: 'ton' }
        ]
      } as RuleGroup
    );

    const orCall = calls.find(call => call.method === 'or');
    expect(orCall?.args[0]).toBe('name.ilike.Jo*,city.ilike.*ton');
  });
});

/**
 * 远端列名契约：主键按 `id` 属性的 columnName 解析，其余字段（含外键）的物理列名就是属性名
 * （`normalize_supabase_update` 把列名键映回属性名、`create` 直接展开实体、`rule_group_builder`
 * 只给 `id` 换列名）。批量直写（`saveMany` / `mutations`）的载荷以 `id` 键定位行，只支持默认 `id` 主键列；
 * 同步推送按协议恒以 `id` 定位，不读主键的 columnName。
 */
describe('supabase column-name contract', () => {
  /** 主键映射到 `record_key` 的实体实例；绕开构造函数，`group_by_type` 只看原型上的 constructor */
  const keyedRecord = (id: string) => Object.assign(Object.create(KeyedRecord.prototype), { id }) as KeyedRecord;

  it('update injects updatedBy under the property name like create, even when its columnName is customized', async () => {
    const { client, update } = createRepositoryClientMocks();
    const adapter = createAdapter(client as Record<string, unknown>);
    const repository = Object.create(SupabaseRepository.prototype) as SupabaseRepository<typeof FakeTreeEntity>;
    Object.assign(repository, {
      adapter,
      rx: adapter.rx,
      EntityType: FakeTreeEntity,
      metadata: {
        name: 'FakeTreeEntity',
        propertyMap: new Map([
          ['id', { ...property('id', PropertyType.string), readonly: true }],
          ['title', { ...property('title', PropertyType.string), columnName: 'title_text' }],
          ['updatedBy', { ...property('updatedBy', PropertyType.string), columnName: 'updated_by', readonly: true }]
        ]),
        foreignKeyNames: [],
        foreignKeyColumnNames: [],
        foreignKeyRelationMap: new Map()
      }
    });

    await repository.update({ id: 'node-1' } as unknown as FakeTreeEntity, { title: 'renamed' });

    // 用户 patch 与审计字段同一口径：都是属性名键，不能一个 `title` 一个 `updated_by`
    expect(update).toHaveBeenCalledWith({ title: 'renamed', updatedBy: 'test-user' });
  });

  it('tree queries read the parent column under the parentId property name that CRUD writes', async () => {
    // 极简 PostgREST 替身：按调用方给的列名过滤，列不存在就什么都匹配不到
    const rows: Record<string, unknown>[] = [
      { id: 'root', title: 'Root', parentId: null },
      { id: 'leaf', title: 'Leaf', parentId: 'root' }
    ];
    const select = vi.fn(() => ({
      eq: vi.fn((column: string, value: unknown) => ({
        limit: vi.fn(async () => ({ data: rows.filter(row => row[column] === value), error: null }))
      })),
      is: vi.fn((column: string) => pagedResponse({ data: rows.filter(row => row[column] === null), error: null })),
      in: vi.fn((column: string, values: unknown[]) =>
        pagedResponse({ data: rows.filter(row => values.includes(row[column])), error: null })
      )
    }));
    const from = vi.fn(() => ({ select }));
    const adapter = createAdapter({ schema: vi.fn(() => ({ from })) });
    // parent 关系声明了 columnName：只对本地适配器生效，远端那一列仍是 CRUD 写入的 `parentId`
    const repository = buildTreeRepository(adapter, {
      relationMap: new Map([['parent', { name: 'parent', kind: 'm:1', columnName: 'parent_id' }]])
    });

    const ancestors = await repository.findAncestors({ entityId: 'leaf' });
    const descendants = await repository.findDescendants({});

    expect(ancestors.map(entity => entity.id)).toEqual(['leaf', 'root']);
    expect(descendants.map(entity => entity.id)).toEqual(['root', 'leaf']);
  });

  it('findByIds renames a custom primary key column to id without leaking the physical key', async () => {
    const query = resolvedRecordingQuery({
      data: [{ record_key: 'k1', updatedAt: '2026-01-01T00:00:00.000Z' }],
      error: null
    });
    const from = vi.fn(() => query.proxy);
    const adapter = createAdapter({ schema: vi.fn(() => ({ from })) }, {}, [KeyedRecord]);

    const rows = await firstValueFrom(adapter.findByIds('KeyedRecord', ['k1']));

    expect(query.calls).toContainEqual({ method: 'in', args: ['record_key', ['k1']] });
    // 行会被 QueryCache 原样交给本地 upsertMany：`id` 与 `record_key` 是同一物理列的两种写法，
    // 两个都带会被本地适配器以「同一列给了两次」拒掉
    expect(rows).toEqual([{ id: 'k1', updatedAt: '2026-01-01T00:00:00.000Z' }]);
  });

  it('saveMany rejects a custom primary key column before writing any group', async () => {
    const upsert = vi.fn(() => ({ select: vi.fn(async () => ({ data: [], error: null, status: 201 })) }));
    const from = vi.fn(() => ({ upsert }));
    const adapter = createAdapter({ schema: vi.fn(() => ({ from })) }, {}, [Todo, KeyedRecord]);
    const todo = Object.assign(Object.create(Todo.prototype), { id: '11111111-1111-4111-8111-111111111111' }) as Todo;

    // Todo 组排在前面：逐组写入时查到第二组才抛，会留下前一组已落库的半批
    await expect(adapter.saveMany([todo, keyedRecord('k1')])).rejects.toThrow(
      new SupabaseConfigError(
        'saveMany does not support public:KeyedRecord: its primary key "id" maps to column "record_key", ' +
          'but Supabase batch writes (saveMany / mutations) require the primary key column "id"'
      )
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each(['create', 'update', 'remove'] as const)(
    'mutations rejects a custom primary key column in %s before calling the RPC',
    async kind => {
      const rpc = vi.fn(async () => ({ data: { upserted: [] }, error: null }));
      const adapter = createAdapter({ rpc }, {}, [KeyedRecord]);
      const options: AiaoRxMutationsMap = { create: new Map(), update: new Map(), remove: new Map() };
      options[kind].set(KeyedRecord, new Set([keyedRecord('k1')]));

      await expect(adapter.mutations(options)).rejects.toThrow(SupabaseConfigError);
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  // 同步协议两端（变更日志触发器 `NEW.id`、`rx_mutations` 按 `id` 判冲突）都绑定业务表的 `id` 列：
  // 只在本地改了主键列名的同步实体推送照常可用，改按 columnName 下发或在这里拒绝都会弄坏它
  it('mergeChanges keys sync payloads by id regardless of the primary key columnName', async () => {
    const rpc = vi.fn(async () => ({
      data: { max_change_id: 1, change_id_mapping: [], entity_results: [] },
      error: null
    }));
    const adapter = createAdapter({ rpc }, {}, [KeyedRecord]);
    const id = '11111111-1111-4111-8111-111111111111';
    const key = `public:KeyedRecord:${getAiaoRxEntityIdentityKey(id)}`;

    await adapter.mergeChanges({
      inserts: new Map([[key, { patch: { title: 'x' }, inversePatch: null }]]),
      updates: new Map(),
      deletes: new Map()
    });

    expect(rpc).toHaveBeenCalledWith(
      'rx_mutations',
      expect.objectContaining({
        p_upserts: [
          {
            schema: 'public',
            table: 'keyed_records',
            data: [{ id, title: 'x', createdBy: 'test-user', updatedBy: 'test-user' }]
          }
        ]
      })
    );
  });
});
