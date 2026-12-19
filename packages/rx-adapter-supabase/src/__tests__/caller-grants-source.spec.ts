/**
 * @fileoverview 授权快照的 Supabase 来源（US-029 AC#14～#16）—— 真实 Supabase 栈
 *
 * @remarks
 * 共享夹具 `CatalogItem`（US-234 阶段 B 起声明了 `tenant:` 作用域与增删改所需的 `edit`）连上 Supabase 之后，快照来自
 * `rx_caller_grants()`：连接时、同步每一轮进门时各读一次。用例以普通 authenticated 身份运行，权限只经成员表与
 * US-234 的 RPC 改，不用 mock。AC#16 不改共享栈：客户端外面套一层，把 `rx_caller_grants` 换成一个不存在的函数名，
 * 拿到的是真栈对「没有这个函数」的真实应答（PGRST202），适配器自己的映射与核心的连接处置照常走一遍。
 *
 * 每轮用带 runId 的租户与用户，结束时按 id 清理，不碰演示租户。
 */
import {
  AiaoRx,
  AiaoRxChange,
  AiaoRxGrantSnapshot,
  getEntityStatus,
  PermissionDeniedError,
  SyncType,
  type EntityType,
  type RuleGroup
} from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { CatalogItem, Todo } from '@aiao/rx-test/entities';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SupabaseConfigError } from '../errors.js';
import { AiaoRxAdapterSupabase } from '../index.js';
import { getSupabaseServiceRoleClient, signTestAccessToken } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const SUPABASE_URL = import.meta.env['VITE_SUPABASE_URL'] || '';
const SUPABASE_KEY = import.meta.env['VITE_SUPABASE_KEY'] || '';

const ADMIN = ['read', 'edit', 'manage'];
const STAFF = ['read'];

interface Grant {
  scope: string;
  permissions: string[];
}

describe.skipIf(!SUPABASE_URL || !SUPABASE_KEY)('授权快照的 Supabase 来源（US-029 阶段 C）', () => {
  const runId = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const tenant = `us029-${runId}`;
  const category = `us029-${runId}`;
  /** 一直是管理员：负责把 manager 降为员工 */
  const owner = crypto.randomUUID();
  /** 先是管理员、用例中途被 owner 降为员工 */
  const manager = crypto.randomUUID();
  /** 自助加入的员工 */
  const staff = crypto.randomUUID();
  const service = getSupabaseServiceRoleClient();
  const databases: AiaoRx[] = [];
  const entityIds: string[] = [];

  function client(user: string): SupabaseClient {
    return createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      accessToken: () => signTestAccessToken(user)
    });
  }

  /** 同一个客户端，但服务端「没有」`rx_caller_grants()`：调用换成一个不存在的函数名 */
  function withoutGrantsFunction(remote: SupabaseClient): SupabaseClient {
    const missing = `rx_caller_grants_absent_${runId}`;
    return new Proxy(remote, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (property === 'rpc') {
          return (name: string, ...rest: unknown[]) =>
            (target.rpc as (fn: string, ...args: unknown[]) => unknown)(
              name === 'rx_caller_grants' ? missing : name,
              ...rest
            );
        }
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
  }

  async function grantsOf(user: string): Promise<Grant[]> {
    const { data, error } = await client(user).rpc('rx_caller_grants');
    expect(error).toBeNull();
    return data as Grant[];
  }

  async function seed(name: string): Promise<string> {
    const id = crypto.randomUUID();
    entityIds.push(id);
    const { error } = await service.from('catalog_items').insert({
      id,
      name: `${runId}/${name}`,
      category,
      price: 100,
      cost: 60,
      visibility: 'tenant',
      tenantId: tenant
    });
    expect(error).toBeNull();
    return id;
  }

  /** 与 demo 同一条规则：租户内部商品全量，公开商品只取本轮的分类 */
  const rule = (): RuleGroup => ({
    combinator: 'or',
    rules: [
      { field: 'visibility', operator: '=', value: 'tenant' },
      { field: 'category', operator: 'in', value: [category] }
    ]
  });

  function create(remote: SupabaseClient, entities: EntityType[] = [CatalogItem]): AiaoRx {
    const rx = new AiaoRx({
      dbName: `us029-${runId}-${databases.length}`,
      context: { userId: crypto.randomUUID() },
      entities,
      sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } },
      syncOverrides:
        entities.includes(CatalogItem) ?
          [
            {
              entity: CatalogItem,
              sync: {
                type: SyncType.Filter,
                local: { adapter: 'wa-sqlite' },
                remote: { adapter: 'supabase', filter: rule }
              }
            }
          ]
        : []
    });
    databases.push(rx);
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    rx.adapter(
      'wa-sqlite',
      db =>
        new AiaoRxAdapterWaSqlite(db, { vfs: 'MemoryAsyncVFS', async: true, worker: false, wasmPath: asyncWasmPath })
    );
    rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: remote }));
    return rx;
  }

  async function open(remote: SupabaseClient) {
    const rx = create(remote);
    const local = (await rx.connect('wa-sqlite')) as AiaoRxAdapterWaSqlite;
    await rx.connect('supabase');
    return { rx, local };
  }

  const pull = (rx: AiaoRx) => rx.syncManager.pullRepository('public', 'CatalogItem', { fetchAll: true });
  const push = (rx: AiaoRx) => rx.syncManager.pushRepository('public', 'CatalogItem');
  const item = (rx: AiaoRx, id: string) => firstValueFrom(rx.entityManager.getRepository(CatalogItem).get(id as never));

  async function localRow(local: AiaoRxAdapterWaSqlite, id: string): Promise<CatalogItem | undefined> {
    const rows = await local.getRepository(CatalogItem).find({ where: { combinator: 'and', rules: [] } });
    return rows.find(row => row.id === id);
  }

  /** 本地变更日志的行数：被拒的写不能留下待推修改 */
  const localChanges = (local: AiaoRxAdapterWaSqlite) =>
    local.getRepository(AiaoRxChange).count({ where: { combinator: 'and', rules: [] } });

  beforeAll(async () => {
    const { error: tenantError } = await service.from('demo_tenants').insert({ id: tenant, name: `US-029 ${runId}` });
    expect(tenantError, 'demo_tenants 缺失：先用 nx run rx-adapter-supabase:test-env 初始化测试栈').toBeNull();
    const { error: adminError } = await service.from('demo_tenant_members').insert([
      { user_id: owner, tenant_id: tenant, permissions: ADMIN, generation: 1, active: true },
      { user_id: manager, tenant_id: tenant, permissions: ADMIN, generation: 1, active: true }
    ]);
    expect(adminError).toBeNull();
    // 员工自己加入：与演示的「加入」按钮发同一个请求，只带租户，拿到的只有 read
    const { error: joinError } = await client(staff).rpc('demo_join_tenant', { p_tenant_id: tenant });
    expect(joinError).toBeNull();
  });

  afterAll(async () => {
    await Promise.all(databases.map(rx => rx.disconnectAll().catch(() => undefined)));
    const { error: itemError } = await service.from('catalog_items').delete().eq('tenantId', tenant);
    expect(itemError).toBeNull();
    const { error: logError } = await service.from('rx_change').delete().in('entityId', entityIds);
    expect(logError).toBeNull();
    const { error: historyError } = await service.from('rx_change_history').delete().in('entityId', entityIds);
    expect(historyError).toBeNull();
    const { error: memberError } = await service.from('demo_tenant_members').delete().eq('tenant_id', tenant);
    expect(memberError).toBeNull();
    const { error: deleteError } = await service.from('demo_tenants').delete().eq('id', tenant);
    expect(deleteError).toBeNull();
  });

  it('AC#14：员工连接后快照与 rx_caller_grants() 一致；本机改本租户的商品当场被拒，没有待推修改', async () => {
    const id = await seed('staff-local');
    const { rx, local } = await open(client(staff));

    expect(rx.grants.snapshot.status).toBe('known');
    expect(rx.grants.snapshot.source).toBe('remote');
    expect(rx.grants.snapshot.grants).toEqual(
      AiaoRxGrantSnapshot.known(await grantsOf(staff), 'remote', new Date()).grants
    );
    expect(rx.grants.snapshot.has(`tenant:${tenant}`, 'edit')).toBe(false);

    await pull(rx);
    const before = await localChanges(local);
    const row = await item(rx, id);
    row.price = 1;
    const error = await row.save().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PermissionDeniedError);
    expect((error as PermissionDeniedError).violations).toEqual([
      expect.objectContaining({ entity: 'CatalogItem', id, scope: `tenant:${tenant}`, requires: 'edit' })
    ]);
    // 被拒的写一条都没发出：变更日志没多一行，落库值仍是原价；未保存的编辑留在实例上，由用户决定丢不丢
    expect(await localChanges(local)).toBe(before);
    expect(getEntityStatus(row).origin).toMatchObject({ price: 100 });
    await expect(rx.grants.set([])).rejects.toThrow(/refresh\(\)/);
  });

  it('AC#15：管理员本机改了、未推送，期间被降为员工：推送被拒、本机对齐、进被拒清单；同步后快照刷新，之后本机写当场被拒', async () => {
    const id = await seed('demoted');
    const { rx, local } = await open(client(manager));
    expect(rx.grants.snapshot.has(`tenant:${tenant}`, 'edit')).toBe(true);
    await pull(rx);
    const edited = await item(rx, id);
    edited.price = 1;
    await edited.save();

    const { error: demoteError } = await client(owner).rpc('demo_set_member_permissions', {
      p_tenant_id: tenant,
      p_user_id: manager,
      p_permissions: STAFF
    });
    expect(demoteError).toBeNull();

    const result = await push(rx);

    expect(result).toMatchObject({ pushed: 0, rejected: 1 });
    expect(rx.syncState.snapshot.lastRejections).toEqual([
      expect.objectContaining({ entity: 'CatalogItem', entityId: id, reason: 'denied' })
    ]);
    expect(await localRow(local, id)).toMatchObject({ price: 100 });
    expect(rx.grants.snapshot.has(`tenant:${tenant}`, 'edit')).toBe(false);

    await pull(rx);
    const before = await localChanges(local);
    const again = await item(rx, id);
    again.price = 2;
    await expect(again.save()).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(await localChanges(local)).toBe(before);
    expect(getEntityStatus(again).origin).toMatchObject({ price: 100 });
  });

  it('AC#16：实体声明了作用域、远端没有 rx_caller_grants()：连接报错，点名函数与部署文档，快照不当成空的', async () => {
    const rx = create(withoutGrantsFunction(client(staff)));
    await rx.connect('wa-sqlite');

    const error = await rx.connect('supabase').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SupabaseConfigError);
    expect((error as Error).message).toMatch(
      /rx_caller_grants\(\)[\s\S]*website\/docs\/migration\/supabase-member-permissions\.md/
    );
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });

  it('AC#16 对照：没有实体声明作用域时远端一次都不问，没有这个函数也照常连接', async () => {
    const rx = create(withoutGrantsFunction(client(staff)), [Todo]);
    await rx.connect('wa-sqlite');

    await expect(rx.connect('supabase')).resolves.toBeDefined();
    expect(rx.grants.snapshot).toBe(AiaoRxGrantSnapshot.UNKNOWN);
  });
});
