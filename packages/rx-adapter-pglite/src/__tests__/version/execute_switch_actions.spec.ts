import { AiaoRx, encodeAiaoRxChangeEntityId, getEntityMetadata, SwitchVersionActions, SyncType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { dispatch_switch_events, execute_switch_actions } from '../../version/execute_switch_actions.js';
import { convertSwitchResultToSql } from '../../version/switch-result.utils.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

/**
 * 辅助函数：创建空的 SwitchVersionActions
 */
const emptyActions = (): SwitchVersionActions => ({
  deletes: new Map(),
  updates: new Map(),
  inserts: new Map()
});

/**
 * 生成 SwitchVersionChange 的 key
 */
const generateKey = (entity: Todo): string => {
  const metadata = getEntityMetadata(Todo);
  return `${metadata.namespace}:${metadata.name}:${entity.id}`;
};

describe('execute_switch_actions 单元测试', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    db.adapter(
      'pglite',
      db =>
        new AiaoRxAdapterPGlite(db, {
          store: 'memory'
        })
    );
    rx = db;
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterEach(async () => await cleanup_db(adapter));

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  describe('execute_switch_actions', () => {
    it('应处理空操作', async () => {
      const actions = emptyActions();

      const switchAction = await convertSwitchResultToSql(adapter, actions);
      await execute_switch_actions(adapter, switchAction);

      // 无操作应正常完成
      expect(switchAction.inserts).toHaveLength(0);
      expect(switchAction.updates).toHaveLength(0);
      expect(switchAction.deletes).toHaveLength(0);
    });

    it('应正确执行删除操作', async () => {
      // 先创建一个 Todo
      const todo = new Todo();
      todo.title = 'to-be-deleted';
      await todo.save();

      // 验证已创建
      const countBefore = await adapter.getRepository(Todo).count({
        where: { combinator: 'and', rules: [] }
      });
      expect(countBefore).toBe(1);

      // 执行删除操作 - deletes 只需要 patch 包含 id
      const actions = emptyActions();
      actions.deletes.set(generateKey(todo), {
        patch: { id: todo.id } as Partial<Todo>,
        inversePatch: { ...todo } as Partial<Todo>
      });

      const switchAction = await convertSwitchResultToSql(adapter, actions);
      await execute_switch_actions(adapter, switchAction);

      // 验证已删除
      const countAfter = await adapter.getRepository(Todo).count({
        where: { combinator: 'and', rules: [] }
      });
      expect(countAfter).toBe(0);
    });

    it('应正确执行插入操作', async () => {
      const todo = new Todo();
      todo.title = 'inserted-todo';

      // inserts 需要 patch 包含完整实体数据
      const actions = emptyActions();
      actions.inserts.set(generateKey(todo), {
        patch: { ...todo } as Partial<Todo>,
        inversePatch: null
      });

      const switchAction = await convertSwitchResultToSql(adapter, actions);
      await execute_switch_actions(adapter, switchAction);

      expect(switchAction.inserts[0].successResults?.rows).toHaveLength(1);

      // 验证已插入
      const todos = await adapter.getRepository(Todo).find({
        where: { combinator: 'and', rules: [] }
      });
      expect(todos.length).toBe(1);
      expect(todos[0].title).toBe('inserted-todo');
    });

    it('应正确执行更新操作', async () => {
      // 先创建一个 Todo
      const todo = new Todo();
      todo.title = 'original-title';
      await todo.save();

      // 准备更新数据 - 只包含需要更新的字段和 id
      const actions = emptyActions();
      actions.updates.set(generateKey(todo), {
        patch: { id: todo.id, title: 'updated-title' } as Partial<Todo>,
        inversePatch: { id: todo.id, title: 'original-title' } as Partial<Todo>
      });

      const switchAction = await convertSwitchResultToSql(adapter, actions);
      await execute_switch_actions(adapter, switchAction);

      expect(switchAction.updates[0].successResults?.rows).toHaveLength(1);

      // 直接从数据库查询（绕过缓存）验证更新成功
      const result = await adapter.internalQuery(`SELECT * FROM "public"."todos" WHERE id = $1`, [todo.id]);
      expect(result.rows.length).toBe(1);
      expect((result.rows[0] as { title: string }).title).toBe('updated-title');
    });

    // 恢复这一步只重挂触发器、不写分支表（US-314 B1.3），失败只能出在重建触发器的 DDL 上。注入点挂在切换要删的那张
    // 业务表上：删行时（此刻原触发器函数已经随「关触发器」删掉）用同名、返回类型不同的函数占住它的名字，恢复那一步的
    // `CREATE OR REPLACE FUNCTION … RETURNS TRIGGER` 就必然失败，只能整条回滚。
    it('恢复 trigger 失败时回滚切换 DML 并保留原 trigger', async () => {
      const todo = new Todo({ title: 'must-survive' });
      await todo.save();
      await adapter.query(`
        CREATE OR REPLACE FUNCTION "rx"."fail_switch_actions"()
        RETURNS TRIGGER AS $$
        BEGIN
          EXECUTE 'CREATE FUNCTION "public"."todos_change_trigger_fn"() RETURNS integer LANGUAGE sql AS $body$ SELECT 1 $body$';
          RETURN OLD;
        END;
        $$ LANGUAGE plpgsql
      `);
      await adapter.query(`
        CREATE TRIGGER "fail_switch_actions_trigger"
        BEFORE DELETE ON "public"."todos"
        FOR EACH ROW EXECUTE FUNCTION "rx"."fail_switch_actions"()
      `);

      const actions = emptyActions();
      actions.deletes.set(generateKey(todo), {
        patch: { id: todo.id } as Partial<Todo>,
        inversePatch: { ...todo } as Partial<Todo>
      });
      const switchAction = await convertSwitchResultToSql(adapter, actions);

      try {
        await expect(execute_switch_actions(adapter, switchAction, undefined, true)).rejects.toThrow(
          /cannot change return type/
        );
      } finally {
        await adapter.query(`DROP TRIGGER IF EXISTS "fail_switch_actions_trigger" ON "public"."todos"`);
        await adapter.query(`DROP FUNCTION IF EXISTS "rx"."fail_switch_actions"()`);
      }

      const existing = await adapter.internalQuery(`SELECT id FROM "public"."todos" WHERE id = $1`, [todo.id]);
      expect(existing.rows).toHaveLength(1);
      // 分支表也跟着回滚了：main 还在、还是激活的
      const branches = await adapter.internalQuery<{ id: string; activated: boolean }>(
        `SELECT "id", "activated" FROM "rx"."rx_branch" ORDER BY "id"`
      );
      expect(branches.rows).toEqual([{ id: 'main', activated: true }]);

      const after = new Todo({ title: 'trigger-still-alive' });
      await after.save();
      const changes = await adapter.internalQuery<{ branchId: string }>(
        `SELECT "branchId" FROM "rx"."rx_change"
         WHERE "entity" = 'Todo' AND "entityId" = $1`,
        [encodeAiaoRxChangeEntityId(after.id)]
      );
      expect(changes.rows).toHaveLength(1);
      expect(changes.rows[0].branchId).toBe('main');
    });

    it('外层事务里 disableTriggers 重挂触发器不再自死锁', async () => {
      const todo = new Todo({ title: 'nested-disable-triggers' });
      const actions = emptyActions();
      actions.inserts.set(generateKey(todo), { patch: { ...todo } as Partial<Todo>, inversePatch: null });

      // `pull-batch.ts` 的真实形态：外层已经开着事务，事务内再调 disableTriggers 的写。
      // 重挂触发器要读当前分支；那一步若走 `versionManager.getCurrentBranch()`，仓库读经真实
      // 适配器重新入队，而并发度 1 的槽位正被外层事务占着 —— 排在自己身后，永久挂起。
      await adapter.transaction(executor => executor.mergeChanges(actions, undefined, true), false);

      const rows = await adapter.internalQuery(`SELECT id FROM "public"."todos" WHERE id = $1`, [todo.id]);
      expect(rows.rows).toHaveLength(1);

      // 触发器确实被重挂了：窗口之后的普通写仍然进变更日志。
      const after = new Todo({ title: 'triggers-rebuilt' });
      await after.save();
      const changes = await adapter.internalQuery(
        `SELECT "entityId" FROM "rx"."rx_change" WHERE "entity" = 'Todo' AND "entityId" = $1`,
        [encodeAiaoRxChangeEntityId(after.id)]
      );
      expect(changes.rows).toHaveLength(1);
    }, 15000);
  });

  describe('dispatch_switch_events', () => {
    it('应在有操作时派发事件', async () => {
      // 创建一个 Todo
      const todo = new Todo();
      todo.title = 'event-test';
      await todo.save();

      // 执行包含操作的切换
      const actions = emptyActions();
      actions.updates.set(generateKey(todo), {
        patch: { ...todo } as Partial<Todo>,
        inversePatch: { ...todo } as Partial<Todo>
      });

      const switchAction = await convertSwitchResultToSql(adapter, actions);
      await execute_switch_actions(adapter, switchAction);

      // dispatch_switch_events 应该不抛异常
      await expect(dispatch_switch_events(adapter, switchAction)).resolves.not.toThrow();
    });
  });
});
