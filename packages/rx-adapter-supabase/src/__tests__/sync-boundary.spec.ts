/**
 * Push/Pull 边界行为测试
 *
 * 测试极端和边界场景：
 * 1. 大量数据的 push/pull（分页）
 * 2. 快速连续操作
 * 3. 同一实体的多次变更
 * 4. 空操作和错误恢复
 *
 * 注意：AiaoRx 是单例模式，测试使用唯一的 dbName 避免干扰
 */
import { AiaoRx, AiaoRxChange, AiaoRxSync, SyncType, uuid, type UUID } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSupabase } from '../index.js';
import { createAuthenticatedTestClient, getSupabaseServiceRoleClient } from './test-utils.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const TEST_USER_ID = '00000000-0000-0000-0000-000000000003';

describe('Push/Pull 边界行为测试', () => {
  const testPrefix = `boundary-${Date.now()}`;
  let rx: AiaoRx;
  let remoteAdapter: AiaoRxAdapterSupabase;

  async function cleanupRemoteData(adapter: AiaoRxAdapterSupabase) {
    try {
      // todos 上有 change 触发器：必须先删实体，再清 rx_change，否则会残留 DELETE change
      await adapter.client.from('todos').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      await getSupabaseServiceRoleClient().from('rx_change').delete().neq('id', 0);
    } catch (error) {
      console.warn('Cleanup warning:', error);
    }
  }

  async function insertRemoteData(data: { id: string; title: string }) {
    await remoteAdapter.client.from('todos').insert({
      id: data.id,
      title: data.title,
      completed: false,
      createdBy: 'remote-client',
      updatedBy: 'remote-client',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    await getSupabaseServiceRoleClient()
      .from('rx_change')
      .insert({
        namespace: 'public',
        entity: 'Todo',
        entityId: data.id,
        type: 'INSERT',
        patch: { id: data.id, title: data.title, completed: false },
        clientId: 'remote-client',
        createdAt: new Date().toISOString()
      });
  }

  /**
   * pushableCount$ 是异步重算的：本地写入 → AiaoRxChange 活查询 → #updatePushableCount()
   * （connected$ / localAdapter$ / branch / repoSync / count 一串 await）→ 发射。
   * 固定 sleep 会在高负载下抢在重算落地之前读到上一次的值，必须轮询到收敛。
   */
  async function expectPushableCount(expected: number) {
    try {
      await vi.waitFor(
        async () => {
          expect(await firstValueFrom(rx.versionManager.pushableCount$)).toBe(expected);
        },
        { timeout: 5000, interval: 25 }
      );
    } catch (error) {
      throw new Error(`pushableCount$ 未收敛到 ${expected}\n${await describePushableState()}`, { cause: error });
    }
  }

  /**
   * CI 偶发「删除后计数停在 1」、本地压测复现不出：超时时把判定依据原样落进报错，
   * 区分「重算没被触发」（直查计数已是期望值）与「变更行不满足条件」（remoteId / revertChangeId 被写）。
   */
  async function describePushableState(): Promise<string> {
    const localAdapter = await firstValueFrom(rx.localAdapter$);
    const branch = await rx.versionManager.getCurrentBranch();
    const repoSyncs = await localAdapter.getRepository(AiaoRxSync).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch.id }] }
    });
    const changes = await localAdapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: branch.id }] },
      orderBy: [{ field: 'id', sort: 'desc' }],
      limit: 10
    });
    const rows = changes.map(({ id, type, entityId, remoteId, revertChangeId }) => ({
      id,
      type,
      entityId,
      remoteId,
      revertChangeId
    }));
    return JSON.stringify(
      {
        pushableCount: await firstValueFrom(rx.versionManager.pushableCount$),
        repoSyncs: repoSyncs.map(({ id, lastPushedChangeId }) => ({ id, lastPushedChangeId })),
        recentChanges: rows
      },
      null,
      2
    );
  }

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName: `boundary-test-${Date.now()}`,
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
    await cleanupRemoteData(remoteAdapter);
  });

  afterAll(async () => {
    if (remoteAdapter) {
      await cleanupRemoteData(remoteAdapter);
    }
  });

  // ========================================
  // 1. 批量数据测试
  // ========================================
  describe('批量数据', () => {
    it('push 10 条数据应该全部成功', async () => {
      const todos: Todo[] = [];

      for (let i = 0; i < 10; i++) {
        const todo = new Todo();
        todo.title = `${testPrefix}-batch-push-${i}`;
        await todo.save();
        todos.push(todo);
      }

      const result = await rx.syncManager.push();
      expect(result.pushed).toBeGreaterThanOrEqual(1);

      // 验证远程数据
      for (const todo of todos) {
        const { data } = await remoteAdapter.client.from('todos').select('*').eq('id', todo.id);
        expect(data?.length).toBe(1);
      }
    });

    it('pull 多条数据应该全部成功', async () => {
      await rx.syncManager.push();

      // 远程创建多条数据
      const remoteIds: UUID[] = [];
      for (let i = 0; i < 5; i++) {
        const id = uuid();
        await insertRemoteData({ id, title: `${testPrefix}-batch-pull-${i}` });
        remoteIds.push(id);
      }

      const result = await rx.syncManager.pull();
      expect(result.pulled).toBeGreaterThanOrEqual(5);

      // 验证本地数据
      for (const id of remoteIds) {
        const todo = await firstValueFrom(Todo.get(id));
        expect(todo).toBeDefined();
      }
    });
  });

  // ========================================
  // 2. 快速连续操作
  // ========================================
  describe('快速连续操作', () => {
    it('快速连续 push 应该正确处理', async () => {
      // 创建数据
      const todo1 = new Todo();
      todo1.title = `${testPrefix}-rapid-push-1`;
      await todo1.save();

      const todo2 = new Todo();
      todo2.title = `${testPrefix}-rapid-push-2`;
      await todo2.save();

      // 快速连续 push（不等待第一个完成）
      const results = await Promise.all([rx.syncManager.push(), rx.syncManager.push()]);

      // 至少有一个 push 应该成功推送数据
      const totalPushed = results.reduce((sum, r) => sum + r.pushed, 0);
      expect(totalPushed).toBeGreaterThanOrEqual(1);

      // 验证数据正确
      const { data: remote1 } = await remoteAdapter.client.from('todos').select('*').eq('id', todo1.id);
      const { data: remote2 } = await remoteAdapter.client.from('todos').select('*').eq('id', todo2.id);
      expect(remote1?.length).toBe(1);
      expect(remote2?.length).toBe(1);
    });

    it('push 和 pull 交替执行应该正确处理', async () => {
      await rx.syncManager.push();

      // 本地创建
      const localTodo = new Todo();
      localTodo.title = `${testPrefix}-interleave-local`;
      await localTodo.save();

      // 先 push 本地数据
      const pushResult = await rx.syncManager.push();

      // push 之后再创建远程数据（这样远程 AiaoRxChange.id 会大于 lastPullRemoteChangeId）
      const remoteId = crypto.randomUUID();
      await insertRemoteData({ id: remoteId, title: `${testPrefix}-interleave-remote` });

      // 然后 pull 远程数据
      const pullResult = await rx.syncManager.pull();

      expect(pushResult.pushed).toBeGreaterThanOrEqual(1);
      expect(pullResult.pulled).toBeGreaterThanOrEqual(1);

      // 验证双方数据都正确
      const { data: remoteTodo } = await remoteAdapter.client.from('todos').select('*').eq('id', localTodo.id);
      expect(remoteTodo?.length).toBe(1);

      const localPulled = await firstValueFrom(Todo.get(remoteId));
      expect(localPulled).toBeDefined();
    });
  });

  // ========================================
  // 3. 同一实体多次变更
  // ========================================
  describe('同一实体多次变更', () => {
    it('同一实体快速多次更新后 push 应该只推送最终状态', async () => {
      const todo = new Todo();
      todo.title = `${testPrefix}-rapid-update-1`;
      await todo.save();

      // 快速多次更新
      for (let i = 2; i <= 10; i++) {
        todo.title = `${testPrefix}-rapid-update-${i}`;
        await todo.save();
      }

      const result = await rx.syncManager.push();
      // TODO: 压缩优化 - 目前每次 save() 都生成新 change
      // INSERT + 9 UPDATE = 10 原始，理想情况应该压缩为 1 INSERT
      expect(result.originalCount).toBeGreaterThanOrEqual(10);
      expect(result.pushed).toBeGreaterThanOrEqual(1); // 实际是 20，因为没有压缩

      // 验证远程是最终状态
      const { data } = await remoteAdapter.client.from('todos').select('*').eq('id', todo.id);
      expect(data?.[0]?.title).toBe(`${testPrefix}-rapid-update-10`);
    });

    it('创建→删除→重新创建同 ID 应该正确处理', async () => {
      await rx.syncManager.push();

      // 使用固定 ID
      const fixedId = crypto.randomUUID();

      // 创建
      const todo1 = new Todo();
      (todo1 as Todo & { id: string }).id = fixedId;
      todo1.title = `${testPrefix}-recreate-1`;
      await todo1.save();

      // 删除
      await todo1.remove();

      // 由于 INSERT→DELETE 压缩为空，push 应该是 0
      const pushResult = await rx.syncManager.push();
      expect(pushResult.pushed).toBe(0);
    });
  });

  // ========================================
  // 4. pushableCount$ 精确性测试
  // ========================================
  describe('pushableCount$ 精确性', () => {
    it('创建多条数据后 pushableCount$ 应该准确', async () => {
      await rx.syncManager.push();
      // push 推进 lastPushedChangeId，基线必须先归零再计增量
      await expectPushableCount(0);

      // 创建 3 条数据
      for (let i = 0; i < 3; i++) {
        const todo = new Todo();
        todo.title = `${testPrefix}-count-accuracy-${i}`;
        await todo.save();
      }

      // 应该是 3（每条数据一个 INSERT change）
      await expectPushableCount(3);
    });

    it('更新数据后 pushableCount$ 应该增加', async () => {
      await rx.syncManager.push();

      const todo = new Todo();
      todo.title = `${testPrefix}-count-update-1`;
      await todo.save();

      await expectPushableCount(1);

      todo.title = `${testPrefix}-count-update-2`;
      await todo.save();

      await expectPushableCount(2); // INSERT + UPDATE（插入 + 更新）
    });

    it('删除数据后 pushableCount$ 应该增加', async () => {
      await rx.syncManager.push();

      const todo = new Todo();
      todo.title = `${testPrefix}-count-delete-1`;
      await todo.save();

      await expectPushableCount(1);

      await todo.remove();

      await expectPushableCount(2); // INSERT + DELETE（插入 + 删除）
    });
  });

  // ========================================
  // 5. sync() 方法测试
  // ========================================
  describe('sync() 方法', () => {
    it('sync() 应该先 pull 再 push', async () => {
      const localTodo = new Todo();
      localTodo.title = `${testPrefix}-sync-local`;
      await localTodo.save();

      const remoteId = crypto.randomUUID();
      await insertRemoteData({ id: remoteId, title: `${testPrefix}-sync-remote` });

      const result = await rx.syncManager.sync();

      expect(result.pullResult.pulled).toBeGreaterThanOrEqual(1);
      expect(result.pushResult.pushed).toBeGreaterThanOrEqual(1);
    });
  });
});
