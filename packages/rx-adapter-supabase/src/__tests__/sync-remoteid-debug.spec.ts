/**
 * Pull remoteId 调试测试
 *
 * 专门测试 pull 后 AiaoRxChange 的 remoteId 是否正确设置
 */
import { AiaoRx, AiaoRxChange, encodeAiaoRxChangeEntityId, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSupabase } from '../index.js';
import { cleanupSqliteAdapter, createAuthenticatedTestClient, getSupabaseServiceRoleClient } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const TEST_USER_ID = '00000000-0000-0000-0000-000000000010';
const changeEntityIdQueryValues = (id: string): string[] => [id, encodeAiaoRxChangeEntityId(id)];

describe('Pull remoteId 调试测试', () => {
  const testPrefix = `remoteid-debug-${Date.now()}`;
  let rx: AiaoRx;
  let remoteAdapter: AiaoRxAdapterSupabase;
  let localAdapter: AiaoRxAdapterWaSqlite;

  async function cleanupRemoteData(adapter: AiaoRxAdapterSupabase) {
    try {
      // todos 上有 change 触发器：必须先删实体，再清 rx_change，否则会残留 DELETE change
      await adapter.client.from('todos').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      await getSupabaseServiceRoleClient().from('rx_change').delete().neq('id', 0);
    } catch (error) {
      console.warn('Cleanup warning:', error);
    }
  }

  async function cleanupLocalChanges() {
    await cleanupSqliteAdapter(localAdapter);
  }

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName: `remoteid-debug-test-${Date.now()}`,
      context: { userId: TEST_USER_ID },
      entities: [Todo],
      sync: {
        local: { adapter: 'wa-sqlite' },
        remote: { adapter: 'supabase' },
        type: SyncType.None
      }
    });

    rx.adapter(
      'wa-sqlite',
      db =>
        new AiaoRxAdapterWaSqlite(db, {
          vfs: 'MemoryAsyncVFS',
          async: true,
          worker: false,
          wasmPath: asyncWasmPath
        })
    );

    rx.adapter(
      'supabase',
      async db =>
        new AiaoRxAdapterSupabase(db, {
          client: createAuthenticatedTestClient()
        })
    );

    // 推/拉同步的入口（`push()` / `pull()` / `*Repository()`）自 US-025 阶段 D 起住进
    // `@aiao/rx-plugin-sync`，而 `pushableCount$` 这类历史侧状态仍归
    // `@aiao/rx-plugin-history`。同步插件 `inject: ['plugin:history']`，两个都得装。
    // 必须早于 `connect()` —— `connect()` 内部才调 `init()`，插件在那一刻装上。
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);

    await rx.connect('wa-sqlite');
    remoteAdapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
    localAdapter = (await rx.getAdapter('wa-sqlite')) as AiaoRxAdapterWaSqlite;
    await cleanupRemoteData(remoteAdapter);
  });

  afterAll(async () => {
    if (remoteAdapter) {
      await cleanupRemoteData(remoteAdapter);
    }
  });

  it('验证 pull 来的数据不生成本地 AiaoRxChange 记录', async () => {
    // 清理之前测试留下的本地 changes
    await cleanupLocalChanges();

    // 验证清理后的状态
    const changeRepo = localAdapter.getRepository(AiaoRxChange);
    await changeRepo.find({ where: { combinator: 'and', rules: [] } });

    // 清空之前的变更
    await rx.syncManager.push();

    // 1. 在远程创建数据
    const remoteId = crypto.randomUUID();
    const remoteTitle = `${testPrefix}-test-1`;

    await remoteAdapter.client.from('todos').insert({
      id: remoteId,
      title: remoteTitle,
      completed: false,
      createdBy: 'remote-client',
      updatedBy: 'remote-client',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    // 在远程 AiaoRxChange 表插入记录（日志表直写走 service_role）
    const { error } = await getSupabaseServiceRoleClient()
      .from('rx_change')
      .insert({
        namespace: 'public',
        entity: 'Todo',
        entityId: remoteId,
        type: 'INSERT',
        patch: { id: remoteId, title: remoteTitle, completed: false },
        clientId: 'remote-client',
        createdAt: new Date().toISOString()
      })
      .select('id')
      .single();

    if (error) throw error;

    await rx.syncManager.pull();

    // 3. 验证本地 AiaoRxChange 表中不应该有这条记录
    const localChanges = await changeRepo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'entityId', operator: 'in', value: changeEntityIdQueryValues(remoteId) }]
      }
    });

    // Pull 来的数据不应该生成本地 change 记录
    expect(localChanges.length).toBe(0);

    // 但应该应用到实体表
    const todoRepo = localAdapter.getRepository(Todo);
    const todo = await todoRepo.findOne({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: remoteId }] }
    });
    expect(todo).toBeDefined();
    expect(todo?.title).toBe(remoteTitle);
  });

  it('验证本地创建的 change 没有 remoteId', async () => {
    const todo = new Todo();
    todo.title = `${testPrefix}-local-test`;
    await todo.save();

    const changeRepo = localAdapter.getRepository(AiaoRxChange);
    const localChanges = await changeRepo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'entityId', operator: 'in', value: changeEntityIdQueryValues(todo.id) }]
      }
    });

    expect(localChanges.length).toBeGreaterThanOrEqual(1);
    expect(localChanges.every(c => c.remoteId === null)).toBe(true);
  });

  it('验证 push 后再 pull 不会重复数据', async () => {
    // 清理之前测试留下的本地 changes
    await cleanupLocalChanges();
    // 创建并 push 本地数据
    const todo = new Todo();
    todo.title = `${testPrefix}-push-then-pull`;
    await todo.save();

    await rx.syncManager.push();

    // Pull - 不应该重复 pull 刚 push 的数据
    await rx.syncManager.pull();

    // 查询本地 AiaoRxChange
    const changeRepo = localAdapter.getRepository(AiaoRxChange);
    const localChanges = await changeRepo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'entityId', operator: 'in', value: changeEntityIdQueryValues(todo.id) }]
      }
    });

    // 本地仍只有一条变更，push ACK 会写回远程 change id，pull 不会重复创建。
    expect(localChanges).toHaveLength(1);
    expect(localChanges.every(change => change.remoteId !== null)).toBe(true);
  });
});
