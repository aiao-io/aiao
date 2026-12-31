import {
  ACTIVE_BRANCH_KEY,
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  Entity,
  EntityBase,
  PropertyType,
  SKIP_BRANCH_SWITCH_PREPARE,
  SwitchVersionActions,
  WorktreeBranchHeldError,
  encodeAiaoRxChangeEntityId,
  getEntityMetadata,
  type EntityLocalCreatedEvent,
  type EntityLocalUpdatedEvent,
  type SwitchVersionChange
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { SQLITE_NOW_ISO_SQL } from '../sqlite-core.utils.js';
import { dispatch_switch_events, execute_switch_actions } from '../version/execute_switch_actions.js';
import { convertSwitchResultToSql } from '../version/switch-result.utils.js';
import { generateSwitchBranchSql } from '../version/switch_branch.js';
import type { AdapterFactory } from './adapter-factory.js';
import { cleanup_db } from './test-utils.js';

/**
 * 「createTables 建表触发器」用例专用夹具：模拟 `AiaoRx.#ensureEntityTables` 补建缺失实体表的场景。
 *
 * @remarks
 * 不复用套件顶层的 `Todo`：`Todo` 的表已经在 `beforeAll` 里随 `factory.createAdapter` 建过，
 * 同一张表不能被 `createTables` 二次 `CREATE TABLE`（`create_table_sql.ts` 不带
 * `IF NOT EXISTS`）。这里单独放一个从未建过表的实体，留给下面「9. createTables 建表触发器」
 * 一次性调用 `adapter.createTables([LateBranchTodo])`。
 */
@Entity({
  name: 'LateBranchTodo',
  tableName: 'late_branch_todo',
  properties: [{ name: 'title', type: PropertyType.string, nullable: true }]
})
class LateBranchTodo extends EntityBase {
  title?: string | null;
}

/**
 * 「分支表的活查询（US-222）」用例的夹具：关掉变更日志的业务实体。删行之后活查询要立刻反映，
 * 与分支表走同一条事件路径（不写变更日志的表只有行号通知）。
 */
@Entity({
  name: 'UnloggedNote',
  tableName: 'unlogged_note',
  log: false,
  properties: [{ name: 'title', type: PropertyType.string, nullable: true }]
})
class UnloggedNote extends EntityBase {
  title?: string | null;
}

/** 「localChanges 写进变更日志」用例的夹具：主键与几种值在日志里都另有编码。 */
@Entity({
  name: 'LoggedKinds',
  tableName: 'logged_kinds',
  log: true,
  properties: [
    { name: 'id', type: PropertyType.bigint, primary: true },
    { name: 'amount', type: PropertyType.bigint, nullable: true },
    { name: 'payload', type: PropertyType.binary, nullable: true },
    { name: 'done', type: PropertyType.boolean, nullable: true },
    { name: 'dueAt', type: PropertyType.date, nullable: true },
    { name: 'extra', type: PropertyType.json, nullable: true }
  ]
})
class LoggedKinds extends EntityBase<bigint> {
  declare id: bigint;
  amount?: bigint | null;
  payload?: Uint8Array | null;
  done?: boolean | null;
  dueAt?: Date | null;
  extra?: object | null;
}

/** Version Branch 测试：分支切换动作的生成与执行。 */
export function versionBranchSuite(factory: AdapterFactory) {
  describe(`Version Branch [${factory.name}]`, { concurrent: false }, () => {
    let adapter: AiaoRxAdapterSqliteBase;
    let rx: AiaoRx;

    beforeAll(async () => {
      adapter = await factory.createAdapter<AiaoRxAdapterSqliteBase>({ entities: [Todo, UnloggedNote, LoggedKinds] });
      rx = adapter.rx;
    });

    afterAll(async () => {
      if (adapter) {
        await adapter.rx.disconnectAll();
      }
    });

    /**
     * 变更日志里最后一条变更的 id。
     *
     * `rx$rx_change.id` 是 `INTEGER PRIMARY KEY AUTOINCREMENT`，产品契约是单调递增、
     * 删行也不回收；`cleanup_db` 因此不重置 `sqlite_sequence`（否则跨测试复用 id 会让
     * 身份缓存把上一个测试的变更实体当成本测试的新行）。所以断言 `fromChangeId` 只能比
     * 「刚写入的那条变更」，不能写死字面量 1。
     */
    const lastChangeId = async (): Promise<number> => {
      const { rows } = await adapter.rawQuery(`SELECT MAX(id) FROM "rx$rx_change";`);
      return Number(rows[0][0]);
    };

    // ================================================================
    // 1. create_branch
    // ================================================================
    describe('分支创建 (createBranch)', () => {
      beforeEach(async () => await cleanup_db(adapter));

      it('从有数据的主分支创建新分支', async () => {
        const todo = new Todo();
        todo.title = '1';
        await todo.save();
        const result = await rx.versionManager.createBranch('branch_01');
        expect(result).contain({
          activated: false,
          id: 'branch_01',
          fromChangeId: await lastChangeId(),
          parentId: 'main',
          local: true,
          remote: false
        });
      });

      it('从空的主分支创建新分支', async () => {
        const result = await rx.versionManager.createBranch('branch_01');
        expect(result).contain({
          activated: false,
          id: 'branch_01',
          fromChangeId: null,
          local: true,
          remote: false
        });
      });
    });

    // ================================================================
    // 2. execute_switch_actions
    // ================================================================
    describe('execute_switch_actions 单元测试', () => {
      const emptyActions = (): SwitchVersionActions => ({
        deletes: new Map(),
        updates: new Map(),
        inserts: new Map()
      });

      const generateKey = (entity: Todo): string => {
        const metadata = getEntityMetadata(Todo);
        return `${metadata.namespace}:${metadata.name}:${entity.id}`;
      };

      afterEach(async () => await cleanup_db(adapter));

      describe('execute_switch_actions', () => {
        it('应处理空操作', async () => {
          const actions = emptyActions();

          const switchAction = await convertSwitchResultToSql(adapter, actions);
          await execute_switch_actions(adapter, switchAction);

          expect(switchAction.inserts).toHaveLength(0);
          expect(switchAction.updates).toHaveLength(0);
          expect(switchAction.deletes).toHaveLength(0);
        });

        it('应正确执行删除操作', async () => {
          const todo = new Todo();
          todo.title = 'to-be-deleted';
          await todo.save();

          const countBefore = await adapter.getRepository(Todo).count({
            where: { combinator: 'and', rules: [] }
          });
          expect(countBefore).toBe(1);

          const actions = emptyActions();
          actions.deletes.set(generateKey(todo), {
            patch: { id: todo.id } as Partial<Todo>,
            inversePatch: { ...todo } as Partial<Todo>
          });

          const switchAction = await convertSwitchResultToSql(adapter, actions);
          await execute_switch_actions(adapter, switchAction);

          const countAfter = await adapter.getRepository(Todo).count({
            where: { combinator: 'and', rules: [] }
          });
          expect(countAfter).toBe(0);
        });

        it('应正确执行插入操作', async () => {
          const todo = new Todo();
          todo.title = 'inserted-todo';

          const actions = emptyActions();
          actions.inserts.set(generateKey(todo), {
            patch: { ...todo } as Partial<Todo>,
            inversePatch: null
          });

          const switchAction = await convertSwitchResultToSql(adapter, actions);
          await execute_switch_actions(adapter, switchAction);

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('inserted-todo');
        });

        it('应正确执行更新操作', async () => {
          const todo = new Todo();
          todo.title = 'original-title';
          await todo.save();

          const actions = emptyActions();
          actions.updates.set(generateKey(todo), {
            patch: { id: todo.id, title: 'updated-title' } as Partial<Todo>,
            inversePatch: { id: todo.id, title: 'original-title' } as Partial<Todo>
          });

          const switchAction = await convertSwitchResultToSql(adapter, actions);
          await execute_switch_actions(adapter, switchAction);

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: todo.id }] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('updated-title');
        });
      });

      describe('dispatch_switch_events', () => {
        it('应在有操作时派发事件', async () => {
          const todo = new Todo();
          todo.title = 'event-test';
          await todo.save();

          const actions = emptyActions();
          actions.updates.set(generateKey(todo), {
            patch: { ...todo } as Partial<Todo>,
            inversePatch: { ...todo } as Partial<Todo>
          });

          const switchAction = await convertSwitchResultToSql(adapter, actions);
          await execute_switch_actions(adapter, switchAction);

          expect(() => dispatch_switch_events(adapter, switchAction)).not.toThrow();
        });
      });

      describe('switch DELETE 事件的 inversePatch 用删除时行的状态', () => {
        it('carry 重写把行抬到新 updatedAt 后，切回分支的删除事件不得被陈旧守卫拦掉', async () => {
          const todo = new Todo();
          todo.title = 'carried';
          await todo.save();
          const savedAt = todo.updatedAt as Date;

          // 模拟 carry/settle 的重写：一次 switch UPDATE 经 getSwitchUpdatedAt 把行抬到
          // 比历史记录更新的 updatedAt（switch 写不进历史是既定行为），缓存同步抬升。
          const bump = emptyActions();
          bump.updates.set(generateKey(todo), {
            patch: { ...todo } as Partial<Todo>,
            inversePatch: { ...todo } as Partial<Todo>
          });
          await execute_switch_actions(adapter, await convertSwitchResultToSql(adapter, bump));

          // 前提：行与缓存的 updatedAt 已经高于 save 时记进历史的快照
          const [bumped] = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: todo.id }] }
          });
          expect((bumped.updatedAt as Date).getTime()).toBeGreaterThan(savedAt.getTime());

          let latest: string[] = [];
          const subscription = rx.entityManager
            .getRepository(Todo)
            .findAll({ where: { combinator: 'and', rules: [] } })
            .subscribe(rows => (latest = rows.map(row => String(row.title))));
          try {
            await expect.poll(() => latest).toEqual(['carried']);

            // 切回原分支：删除动作的 inversePatch 按历史折叠，只带 save 时的旧 updatedAt。
            // 触发器关着写（工作树物化与同步拉取同一个口径）：这行只有 dispatch_switch_events
            // 派发的一条删除事件，没有触发器补发的"删除时行快照"事件。
            const remove = emptyActions();
            remove.deletes.set(generateKey(todo), {
              patch: null,
              inversePatch: { ...todo, updatedAt: savedAt } as Partial<Todo>
            });
            await execute_switch_actions(adapter, await convertSwitchResultToSql(adapter, remove), true);

            await expect.poll(() => latest).toEqual([]);
          } finally {
            subscription.unsubscribe();
          }
        });
      });
    });

    // ================================================================
    // 3. merge-changes（合并变更）
    // ================================================================
    describe('mergeChanges', () => {
      const change = (patch: Partial<Todo> | null, inversePatch: Partial<Todo> | null = null) => ({
        patch,
        inversePatch
      });

      const uuid = () => crypto.randomUUID();

      const find_all_todos = async () => {
        return await adapter.getRepository(Todo).find({
          where: { combinator: 'and', rules: [] },
          limit: Number.MAX_SAFE_INTEGER
        });
      };

      const find_all_changes = async () =>
        await adapter.getRepository(AiaoRxChange).find({
          where: { combinator: 'and', rules: [] },
          limit: Number.MAX_SAFE_INTEGER
        });

      afterEach(async () => await cleanup_db(adapter));

      describe('基础功能', () => {
        it('空 actions 不会出错', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map()
          };

          await expect(adapter.mergeChanges(actions)).resolves.toBeUndefined();
        });

        it('能正确插入数据', async () => {
          const todoId = uuid();
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              [
                `public:Todo:${todoId}`,
                change({ id: todoId, title: 'Inserted Todo', completed: false } as Partial<Todo>)
              ]
            ]),
            updates: new Map()
          };

          await adapter.mergeChanges(actions);

          const todos = await find_all_todos();
          expect(todos).toHaveLength(1);
          expect(todos[0].id).toBe(todoId);
          expect(todos[0].title).toBe('Inserted Todo');
          expect(todos[0].completed).toBe(false);
        });

        it('能正确更新数据', async () => {
          const todo = new Todo();
          todo.title = 'Original Title';
          await todo.save();

          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map([[`public:Todo:${todo.id}`, change({ title: 'Updated Title', completed: true })]])
          };

          await adapter.mergeChanges(actions);

          const todos = await find_all_todos();
          expect(todos).toHaveLength(1);
          expect(todos[0].title).toBe('Updated Title');
          expect(todos[0].completed).toBe(true);
        });

        it('能正确删除数据', async () => {
          const todo = new Todo();
          todo.title = 'To Be Deleted';
          await todo.save();

          const todosBeforeDelete = await find_all_todos();
          expect(todosBeforeDelete).toHaveLength(1);

          const actions: SwitchVersionActions = {
            deletes: new Map([
              [
                `public:Todo:${todo.id}`,
                change(null, { id: todo.id, title: 'To Be Deleted', completed: false } as Partial<Todo>)
              ]
            ]),
            inserts: new Map(),
            updates: new Map()
          };

          await adapter.mergeChanges(actions);

          const todosAfterDelete = await find_all_todos();
          expect(todosAfterDelete).toHaveLength(0);
        });
      });

      describe('触发器控制', () => {
        it('默认会生成 AiaoRxChange 记录', async () => {
          const todoId = uuid();
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              [
                `public:Todo:${todoId}`,
                change({ id: todoId, title: 'With Trigger', completed: false } as Partial<Todo>)
              ]
            ]),
            updates: new Map()
          };

          await adapter.mergeChanges(actions, undefined, false);

          const changes = await find_all_changes();
          expect(changes.length).toBeGreaterThan(0);
          expect(changes.some((c: AiaoRxChange) => c.entityId === todoId)).toBe(true);
        });

        it('disableTriggers=true 不会生成 AiaoRxChange 记录', async () => {
          await cleanup_db(adapter);

          const todoId = uuid();
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              [
                `public:Todo:${todoId}`,
                change({ id: todoId, title: 'Without Trigger', completed: false } as Partial<Todo>)
              ]
            ]),
            updates: new Map()
          };

          await adapter.mergeChanges(actions, undefined, true);

          const changes = await find_all_changes();
          expect(changes.filter((c: AiaoRxChange) => c.entityId === todoId)).toHaveLength(0);
        });
      });

      describe('混合操作', () => {
        it('能同时处理插入、更新和删除', async () => {
          const todo1 = new Todo();
          todo1.title = 'Todo 1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'Todo 2';
          await todo2.save();

          const newTodoId = uuid();

          const actions: SwitchVersionActions = {
            deletes: new Map([[`public:Todo:${todo1.id}`, change(null)]]),
            inserts: new Map([
              [
                `public:Todo:${newTodoId}`,
                change({ id: newTodoId, title: 'New Todo', completed: false } as Partial<Todo>)
              ]
            ]),
            updates: new Map([[`public:Todo:${todo2.id}`, change({ title: 'Updated Todo 2', completed: true })]])
          };

          await adapter.mergeChanges(actions);

          const todos = await find_all_todos();
          expect(todos).toHaveLength(2);

          const todoIds = todos.map(t => t.id);
          expect(todoIds).not.toContain(todo1.id);
          expect(todoIds).toContain(todo2.id);
          expect(todoIds).toContain(newTodoId);

          const updatedTodo = todos.find(t => t.id === todo2.id);
          expect(updatedTodo?.title).toBe('Updated Todo 2');
          expect(updatedTodo?.completed).toBe(true);
        });
      });

      describe('批量操作', () => {
        it('能批量插入多条数据', async () => {
          const id1 = uuid();
          const id2 = uuid();
          const id3 = uuid();
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              [`public:Todo:${id1}`, change({ id: id1, title: 'Batch 1', completed: false } as Partial<Todo>)],
              [`public:Todo:${id2}`, change({ id: id2, title: 'Batch 2', completed: true } as Partial<Todo>)],
              [`public:Todo:${id3}`, change({ id: id3, title: 'Batch 3', completed: false } as Partial<Todo>)]
            ]),
            updates: new Map()
          };

          await adapter.mergeChanges(actions);

          const todos = await find_all_todos();
          expect(todos).toHaveLength(3);
        });

        it('能批量删除多条数据', async () => {
          const todo1 = new Todo();
          todo1.title = 'Delete 1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'Delete 2';
          await todo2.save();

          const todo3 = new Todo();
          todo3.title = 'Delete 3';
          await todo3.save();

          const actions: SwitchVersionActions = {
            deletes: new Map([
              [`public:Todo:${todo1.id}`, change(null)],
              [`public:Todo:${todo2.id}`, change(null)],
              [`public:Todo:${todo3.id}`, change(null)]
            ]),
            inserts: new Map(),
            updates: new Map()
          };

          await adapter.mergeChanges(actions);

          const todos = await find_all_todos();
          expect(todos).toHaveLength(0);
        });
      });

      describe('localChanges 写进变更日志', () => {
        const emptyActions = (): SwitchVersionActions => ({
          deletes: new Map(),
          inserts: new Map(),
          updates: new Map()
        });

        /** 一条要写进日志的记录；没给的列为空 */
        const logged = (values: Partial<AiaoRxChange>): Omit<AiaoRxChange, 'id'> =>
          ({
            namespace: 'public',
            branchId: 'main',
            type: 'UPDATE',
            patch: null,
            inversePatch: null,
            ...values
          }) as Omit<AiaoRxChange, 'id'>;

        const retitle = (id: string, title: string): SwitchVersionActions => ({
          ...emptyActions(),
          updates: new Map([[`public:Todo:${id}`, change({ title }, {})]])
        });

        const savedTodo = async (title: string): Promise<Todo> => {
          const todo = new Todo();
          todo.title = title;
          await todo.save();
          return todo;
        };

        it('读回来和给的一样：主键、bigint、二进制、时间、布尔、JSON', async () => {
          const values = {
            amount: 9007199254740993n,
            payload: new Uint8Array([0, 1, 255]),
            done: true,
            dueAt: new Date('2026-12-26T08:00:00.123Z'),
            extra: { nested: ["it's", null] }
          };
          const before = { amount: null, payload: null, done: false, dueAt: null, extra: null };
          const transactionId = uuid();
          await adapter.mergeChanges(
            emptyActions(),
            [
              logged({ entity: 'LoggedKinds', entityId: 7n, type: 'INSERT', patch: values }),
              logged({
                entity: 'LoggedKinds',
                entityId: 7n,
                patch: values,
                inversePatch: before,
                remoteId: 0,
                transactionId
              }),
              logged({
                entity: 'LoggedKinds',
                entityId: 7n,
                type: 'DELETE',
                inversePatch: values,
                tableSetSuffix: 'other'
              })
            ],
            true
          );

          const changes = (await find_all_changes()).sort((a, b) => a.id - b.id);
          expect(
            changes.map(
              ({ entity, entityId, branchId, type, patch, inversePatch, remoteId, transactionId, tableSetSuffix }) => ({
                row: [entity, entityId, branchId],
                type,
                patch,
                inversePatch,
                marks: [remoteId ?? null, transactionId ?? null, tableSetSuffix ?? null]
              })
            )
          ).toEqual([
            {
              row: ['LoggedKinds', 7n, 'main'],
              type: 'INSERT',
              patch: values,
              inversePatch: null,
              marks: [null, null, null]
            },
            {
              row: ['LoggedKinds', 7n, 'main'],
              type: 'UPDATE',
              patch: values,
              inversePatch: before,
              marks: [0, transactionId, null]
            },
            {
              row: ['LoggedKinds', 7n, 'main'],
              type: 'DELETE',
              patch: null,
              inversePatch: values,
              marks: [null, null, 'other']
            }
          ]);
        });

        it('写下的主键能按编码后的值查到，和触发器记下的是同一行', async () => {
          const todo = await savedTodo('a');
          await adapter.mergeChanges(retitle(todo.id, 'b'), [logged({ entity: 'Todo', entityId: todo.id })], true);

          const found = await adapter.getRepository(AiaoRxChange).find({
            where: {
              combinator: 'and',
              rules: [{ field: 'entityId', operator: '=', value: encodeAiaoRxChangeEntityId(todo.id) }]
            }
          });
          expect(found.map(({ type }) => type).sort()).toEqual(['INSERT', 'UPDATE']);
        });

        it('触发器开着时不写：触发器已经记了，再写就重了', async () => {
          const todo = await savedTodo('a');
          await adapter.mergeChanges(
            retitle(todo.id, 'b'),
            [logged({ entity: 'Todo', entityId: todo.id, patch: { title: 'given' }, inversePatch: {} })],
            false
          );

          const titles = (await find_all_changes())
            .filter(({ type }) => type === 'UPDATE')
            .map(({ patch }) => (patch as Partial<Todo>).title);
          expect(titles).toEqual(['b']);
        });

        it('一次几百条照样写全，次序不变', async () => {
          const amounts = Array.from({ length: 450 }, (_, index) => BigInt(index));
          await adapter.mergeChanges(
            emptyActions(),
            amounts.map(amount =>
              logged({ entity: 'LoggedKinds', entityId: amount, patch: { amount }, inversePatch: {} })
            ),
            true
          );

          const changes = (await find_all_changes()).sort((a, b) => a.id - b.id);
          expect(changes.map(({ entityId }) => entityId)).toEqual(amounts);
        });

        it('远端没有的记录（远端号 0）不再派一遍实体事件，日志自己的事件照派', async () => {
          const todo = await savedTodo('a');
          const seen: string[] = [];
          const onUpdate = (event: EntityLocalUpdatedEvent) => {
            for (const { entity, id, patch } of event.entities) {
              if (id === todo.id) seen.push(`${entity} ${(patch as Partial<Todo>).title}`);
            }
          };
          const onCreate = (event: EntityLocalCreatedEvent) => {
            for (const { entity, patch } of event.entities) {
              if (entity === 'AiaoRxChange' && (patch as Partial<AiaoRxChange>).remoteId === 0) seen.push(entity);
            }
          };
          rx.addEventListener(ENTITY_LOCAL_UPDATE_EVENT, onUpdate);
          rx.addEventListener(ENTITY_LOCAL_CREATE_EVENT, onCreate);
          try {
            const record = logged({
              entity: 'Todo',
              entityId: todo.id,
              patch: { title: 'b' },
              inversePatch: { title: 'a' },
              remoteId: 0
            });
            await adapter.mergeChanges(retitle(todo.id, 'b'), [record], true);
            await vi.waitFor(() => expect(seen).toContain('AiaoRxChange'));
            expect(seen).toEqual(['Todo b', 'AiaoRxChange']);

            // 表没动、只补一条日志：一条实体事件也没有
            await adapter.mergeChanges(emptyActions(), [record], true);
            await vi.waitFor(() => expect(seen.filter(entry => entry === 'AiaoRxChange')).toHaveLength(2));
            expect(seen).toEqual(['Todo b', 'AiaoRxChange', 'AiaoRxChange']);
          } finally {
            rx.removeEventListener(ENTITY_LOCAL_UPDATE_EVENT, onUpdate);
            rx.removeEventListener(ENTITY_LOCAL_CREATE_EVENT, onCreate);
          }
        });

        it('和业务表同一笔事务：日志写不进去，表也不变', async () => {
          const todo = await savedTodo('a');
          const broken = logged({ entity: 'Todo', entityId: todo.id, type: null as never });

          await expect(adapter.mergeChanges(retitle(todo.id, 'b'), [broken], true)).rejects.toThrow();
          expect((await find_all_todos()).map(({ title }) => title)).toEqual(['a']);
          expect(await find_all_changes()).toHaveLength(1);
        });
      });
    });

    // ================================================================
    // 4. merge_branch
    // ================================================================
    describe('分支合并 (mergeBranch)', () => {
      const find_all_todos = async () =>
        await adapter.getRepository(Todo).find({
          where: { combinator: 'and', rules: [] }
        });

      const find_all_changes = async () =>
        await adapter.getRepository(AiaoRxChange).find({
          where: { combinator: 'and', rules: [] },
          limit: Number.MAX_SAFE_INTEGER
        });

      const find_all_branches = async () =>
        await adapter.getRepository(AiaoRxBranch).find({
          where: { combinator: 'and', rules: [] },
          limit: Number.MAX_SAFE_INTEGER
        });

      const todo_titles = async () => {
        const todos = await find_all_todos();
        return todos.map(t => t.title).sort();
      };

      afterEach(async () => await cleanup_db(adapter));

      // 基础合并

      it('空分支合并，merged=0', async () => {
        await rx.versionManager.createBranch('feature');
        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(0);
        expect(result.strategy).toBe('squash');
        expect(result.sourceDeleted).toBe(false);
      });

      it('合并分支中新创建的数据到 main', async () => {
        const todo1 = new Todo();
        todo1.title = 'main-todo';
        await todo1.save();

        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo2 = new Todo();
        todo2.title = 'feature-todo-1';
        await todo2.save();

        const todo3 = new Todo();
        todo3.title = 'feature-todo-2';
        await todo3.save();

        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual(['main-todo']);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(2);
        expect(result.strategy).toBe('squash');
        expect(await todo_titles()).toEqual(['feature-todo-1', 'feature-todo-2', 'main-todo']);
      });

      it('合并分支中修改的数据到 main', async () => {
        const todo = new Todo();
        todo.title = 'original';
        await todo.save();

        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        todo.title = 'modified-in-feature';
        await todo.save();

        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual(['original']);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(1);
        expect(await todo_titles()).toEqual(['modified-in-feature']);
      });

      it('合并分支中删除的数据到 main', async () => {
        const todo = new Todo();
        todo.title = 'to-delete';
        await todo.save();

        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        await todo.remove();

        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual(['to-delete']);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(1);
        expect(await todo_titles()).toEqual([]);
      });

      // Squash 压缩效果

      it('squash 合并压缩 INSERT + UPDATE 为一次 INSERT', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo = new Todo();
        todo.title = 'draft';
        await todo.save();
        todo.title = 'v2';
        await todo.save();
        todo.title = 'final';
        await todo.save();

        await rx.versionManager.switchBranch('main');

        expect(await todo_titles()).toEqual([]);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(1);
        expect(await todo_titles()).toEqual(['final']);

        const changes = await find_all_changes();
        const mainChanges = changes.filter(c => c.branchId === 'main');
        const featureInsertChanges = mainChanges.filter(c => c.entityId === todo.id && c.type === 'INSERT');
        expect(featureInsertChanges.length).toBe(1);
      });

      // Normal 合并

      it('normal 合并产生相同的数据结果', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo = new Todo();
        todo.title = 'feature-data';
        await todo.save();

        await rx.versionManager.switchBranch('main');

        const result = await rx.versionManager.mergeBranch('feature', { strategy: 'normal' });

        expect(result.merged).toBe(1);
        expect(result.strategy).toBe('normal');
        expect(await todo_titles()).toEqual(['feature-data']);
      });

      // 原子性

      /**
       * normal 策略逐条调用 mergeChanges。整个循环必须在一个事务里，
       * 否则第 k 条失败时前 k-1 条已落库、触发器也已在目标分支生成 AiaoRxChange，
       * 目标分支停在「合了一半」的状态。
       */
      it('normal 合并中途失败时，目标分支不留下任何半截数据', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        for (const title of ['n1', 'n2', 'n3']) {
          const todo = new Todo();
          todo.title = title;
          await todo.save();
        }

        await rx.versionManager.switchBranch('main');

        const changesBefore = (await find_all_changes()).length;
        expect(await todo_titles()).toEqual([]);

        // 第 2 条变更落库时炸掉
        // ⚠️ 不能 `.bind(adapter)`：C2 起 executor 通过一个 `query` 被改写过的**门面**调用
        // `mergeChanges`（`this` = 门面），内部 helper 收到的 adapter 就是门面，其 query 才落在
        // 本事务里。把 `this` 绑死在真实适配器上，helper 会走真实 `runInTransaction` 再开一个
        // 事务 —— 而队列的唯一槽位正被当前事务占用，于是死锁并毒化本文件后续所有用例。
        const original = adapter.mergeChanges;
        let call = 0;
        const spy = vi.spyOn(adapter, 'mergeChanges').mockImplementation(async function (
          this: unknown,
          ...args: Parameters<typeof original>
        ) {
          call++;
          if (call === 2) throw new Error('merge exploded on change #2');
          return original.apply(this, args);
        });

        try {
          await expect(rx.versionManager.mergeBranch('feature', { strategy: 'normal' })).rejects.toThrow(
            'merge exploded on change #2'
          );
        } finally {
          spy.mockRestore();
        }

        // 第 1 条即使已经执行过，也必须随事务一起回滚
        expect(await todo_titles()).toEqual([]);
        expect((await find_all_changes()).length).toBe(changesBefore);
      });

      it('normal 合并全部成功时按条数落库', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        for (const title of ['n1', 'n2', 'n3']) {
          const todo = new Todo();
          todo.title = title;
          await todo.save();
        }

        await rx.versionManager.switchBranch('main');

        const result = await rx.versionManager.mergeBranch('feature', { strategy: 'normal' });

        expect(result.merged).toBe(3);
        expect(await todo_titles()).toEqual(['n1', 'n2', 'n3']);
      });

      // deleteSource 选项

      it('合并后删除源分支', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo = new Todo();
        todo.title = 'data';
        await todo.save();

        await rx.versionManager.switchBranch('main');

        const result = await rx.versionManager.mergeBranch('feature', { deleteSource: true });

        expect(result.sourceDeleted).toBe(true);
        expect(await todo_titles()).toEqual(['data']);

        const branches = await find_all_branches();
        expect(branches.find(b => b.id === 'feature')).toBeUndefined();
      });

      it('合并后默认不删除源分支', async () => {
        await rx.versionManager.createBranch('feature');

        await rx.versionManager.mergeBranch('feature');

        const branches = await find_all_branches();
        expect(branches.find(b => b.id === 'feature')).toBeDefined();
      });

      // 错误场景

      it('合并不存在的分支抛错', async () => {
        await expect(rx.versionManager.mergeBranch('ghost')).rejects.toThrow("Branch 'ghost' not found");
      });

      it('合并自身抛错', async () => {
        await expect(rx.versionManager.mergeBranch('main')).rejects.toThrow("Cannot merge branch 'main' into itself");
      });

      // 合并后的触发器验证

      it('合并产生的变更记录属于目标分支', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo = new Todo();
        todo.title = 'in-feature';
        await todo.save();

        await rx.versionManager.switchBranch('main');
        await rx.versionManager.mergeBranch('feature');

        const changes = await find_all_changes();
        const mainInsert = changes.find(c => c.branchId === 'main' && c.entityId === todo.id && c.type === 'INSERT');
        expect(mainInsert).toBeDefined();
      });

      // 复合场景

      it('混合 INSERT + UPDATE + DELETE 合并', async () => {
        const todo1 = new Todo();
        todo1.title = 'keep';
        await todo1.save();

        const todo2 = new Todo();
        todo2.title = 'will-update';
        await todo2.save();

        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo3 = new Todo();
        todo3.title = 'new-in-feature';
        await todo3.save();

        todo2.title = 'updated-in-feature';
        await todo2.save();

        await todo1.remove();

        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual(['keep', 'will-update']);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(3);
        expect(await todo_titles()).toEqual(['new-in-feature', 'updated-in-feature']);
      });

      it('squash 合并过滤幽灵删除：feature 内 INSERT+DELETE 对 main 无影响', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const ghost = new Todo();
        ghost.title = 'ghost';
        await ghost.save();
        await ghost.remove();

        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual([]);

        const result = await rx.versionManager.mergeBranch('feature');

        expect(result.merged).toBe(0);
        expect(await todo_titles()).toEqual([]);
      });

      it('normal 合并 INSERT+DELETE 两条变更都应用到 main', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const ghost = new Todo();
        ghost.title = 'ghost';
        await ghost.save();
        await ghost.remove();

        await rx.versionManager.switchBranch('main');

        const result = await rx.versionManager.mergeBranch('feature', { strategy: 'normal' });

        expect(result.merged).toBe(2);
        expect(await todo_titles()).toEqual([]);
      });

      it('合并后可以继续在 main 分支正常操作', async () => {
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');

        const todo = new Todo();
        todo.title = 'from-feature';
        await todo.save();

        await rx.versionManager.switchBranch('main');
        await rx.versionManager.mergeBranch('feature');

        const todo2 = new Todo();
        todo2.title = 'after-merge';
        await todo2.save();

        expect(await todo_titles()).toEqual(['after-merge', 'from-feature']);

        const changes = await find_all_changes();
        const latest = changes.filter(c => c.entityId === todo2.id);
        expect(latest.every(c => c.branchId === 'main')).toBe(true);
      });

      it('对比与合并预览（US-312）：SQLite 编码的补丁上照样算对，merged 与随后的合并一致', async () => {
        const both = new Todo();
        both.title = 'both';
        await both.save();
        const status = new Todo();
        status.title = 'status';
        await status.save();
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');
        both.title = 'from-feature';
        await both.save();
        status.title = 'title-from-feature';
        await status.save();
        const added = new Todo();
        added.title = 'added';
        await added.save();
        await rx.versionManager.switchBranch('main');
        both.title = 'from-main';
        await both.save();
        status.completed = true;
        await status.save();

        const comparison = await rx.versionManager.compareBranches('main', 'feature');
        expect(new Map(comparison.entries.map(entry => [entry.entityId, entry.operation]))).toEqual(
          new Map([
            [both.id, 'UPDATE'],
            [status.id, 'UPDATE'],
            [added.id, 'INSERT']
          ])
        );
        // 布尔在 SQLite 里存成 0/1：两侧取值都来自变更日志，在同一种编码下比较
        const statusEntry = comparison.entries.find(entry => entry.entityId === status.id);
        expect(Object.keys(statusEntry?.patch ?? {}).sort()).toEqual(['completed', 'title']);

        const preview = await rx.versionManager.previewMerge('feature');
        const conflicts = new Map(preview.entries.map(entry => [entry.entityId, entry.conflict]));
        expect(conflicts.get(both.id)).toEqual({ kind: 'overwrite', fields: ['title'] });
        expect(conflicts.get(status.id)).toBeNull();
        expect(conflicts.get(added.id)).toBeNull();

        const result = await rx.versionManager.mergeBranch('feature');
        expect(preview.merged).toBe(result.merged);
        expect(await todo_titles()).toEqual(['added', 'from-feature', 'title-from-feature']);
      });
    });

    // ================================================================
    // 4b. 撤销 / 重做与子分支（US-315）
    // ================================================================
    describe('已被子分支继承的变更不能撤销 / 重做（US-315）', () => {
      const titleOf = async (id: Todo['id']) =>
        (
          await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
          })
        )[0]?.title;

      const inheritedBy = (...branchIds: string[]) => ({ reason: 'inherited_by_branch', branchIds });

      afterEach(async () => await cleanup_db(adapter));

      it('父分支撤销不了子分支已继承的变更：撤销栈停在分叉点并说明原因，切换往返之后 main 仍是撤销前的值', async () => {
        const todo = new Todo();
        todo.title = 'a';
        await todo.save();
        todo.title = 'b';
        await todo.save();
        const history = rx.versionManager.history();
        // 撤销会话被前面的合并用例清空过的话，靠这里的本地写入异步恢复：等两步都可撤销了再往下走，
        // 不然下面「撤销数为 0」可能只是会话还没恢复
        await expect.poll(() => firstValueFrom(history.undoCount$)).toBe(2);
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');
        todo.title = 'c';
        await todo.save();
        await rx.versionManager.switchBranch('main');

        await expect.poll(() => firstValueFrom(history.undoBarrier$)).toEqual(inheritedBy('feature'));
        expect(await firstValueFrom(history.undoCount$)).toBe(0);
        await history.undo();
        expect(await titleOf(todo.id)).toBe('b');

        await rx.versionManager.switchBranch('feature');
        expect(await titleOf(todo.id)).toBe('c');
        await rx.versionManager.switchBranch('main');
        expect(await titleOf(todo.id)).toBe('b');
      });

      it('重做同理：分叉时还撤销着、却落在继承范围里的变更不能重做', async () => {
        const x = new Todo();
        x.title = 'x1';
        await x.save();
        const y = new Todo();
        y.title = 'y';
        await y.save();
        x.title = 'x2';
        await x.save();
        const scoped = rx.versionManager.history(x);
        // 撤销会话被别的操作清空过的话，靠这里的本地写入异步恢复：等两步都可撤销了再撤
        await expect.poll(() => firstValueFrom(scoped.undoCount$)).toBe(2);
        await scoped.undo();
        await scoped.undo();
        expect(await titleOf(x.id)).toBeUndefined();
        await rx.versionManager.createBranch('feature');

        await expect.poll(() => firstValueFrom(scoped.redoCount$)).toBe(0);
        expect(await firstValueFrom(scoped.redoBarrier$)).toEqual(inheritedBy('feature'));
        await scoped.redo();
        expect(await titleOf(x.id)).toBeUndefined();

        await rx.versionManager.switchBranch('feature');
        expect(await titleOf(x.id)).toBeUndefined();
        expect(await titleOf(y.id)).toBe('y');
        await rx.versionManager.switchBranch('main');
        expect(await titleOf(x.id)).toBeUndefined();
      });
    });

    // ================================================================
    // 4c. 分支表的活查询（US-222）
    // ================================================================
    describe('分支表的活查询跟得上建分支、删分支（US-222）', () => {
      afterEach(async () => await cleanup_db(adapter));

      it('建分支、删分支、合并时删源分支之后，订阅分支表的活查询发出的行与库里一致', async () => {
        const all = { where: { combinator: 'and' as const, rules: [] } };
        let latest: string[] = [];
        const subscription = rx.entityManager
          .getRepository(AiaoRxBranch)
          .findAll(all)
          .subscribe(rows => (latest = rows.map(row => row.id).sort()));
        try {
          await expect.poll(() => latest).toEqual(['main']);
          await rx.versionManager.createBranch('feature');
          await expect.poll(() => latest).toEqual(['feature', 'main']);
          await rx.versionManager.removeBranch('feature');
          await expect.poll(() => latest).toEqual(['main']);

          await rx.versionManager.createBranch('merged');
          await rx.versionManager.switchBranch('merged');
          const todo = new Todo();
          todo.title = 'from-merged';
          await todo.save();
          await rx.versionManager.switchBranch('main');
          await rx.versionManager.mergeBranch('merged', { deleteSource: true });
          await expect.poll(() => latest).toEqual(['main']);
        } finally {
          subscription.unsubscribe();
        }
      });

      it('其余关掉变更日志的实体同理：删行之后活查询立刻不再有它', async () => {
        const note = new UnloggedNote();
        note.title = 'unlogged';
        await note.save();
        let latest: string[] = [];
        const subscription = rx.entityManager
          .getRepository(UnloggedNote)
          .findAll({ where: { combinator: 'and', rules: [] } })
          .subscribe(rows => (latest = rows.map(row => String(row.title))));
        try {
          await expect.poll(() => latest).toEqual(['unlogged']);
          await note.remove();
          await expect.poll(() => latest).toEqual([]);
        } finally {
          subscription.unsubscribe();
        }
      });
    });

    // ================================================================
    // 4c'. 切分支之后的业务实体活查询
    // ================================================================
    describe('切走之后，分支上插入又改过的行不再留在活查询里', () => {
      afterEach(async () => {
        if ((await rx.versionManager.getCurrentBranch())?.id !== 'main') await rx.versionManager.switchBranch('main');
        await cleanup_db(adapter);
      });

      it('列表活查询与库里一致：切走时撤回的删除带着删除前的整行，不被当成迟到的删除丢掉', async () => {
        await rx.versionManager.createBranch('edited');
        await rx.versionManager.switchBranch('edited');
        const todo = new Todo();
        todo.title = 'first';
        await todo.save();
        // 改的时候 updatedAt 至少前进 1ms：身份缓存里的实例因此比插入时的那一版新
        await new Promise(resolve => setTimeout(resolve, 5));
        todo.title = 'second';
        await todo.save();
        let latest: string[] = [];
        const subscription = rx.entityManager
          .getRepository(Todo)
          .findByCursor({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'id', sort: 'asc' }], limit: 20 })
          .subscribe(rows => (latest = rows.map(row => String(row.title))));
        try {
          await expect.poll(() => latest).toEqual(['second']);
          await rx.versionManager.switchBranch('main');
          await expect.poll(() => latest).toEqual([]);
          await rx.versionManager.switchBranch('edited');
          await expect.poll(() => latest).toEqual(['second']);
        } finally {
          subscription.unsubscribe();
        }
      });
    });

    // ================================================================
    // 4c''. 切分支只写净变化
    // ================================================================
    describe('切分支只写净变化', () => {
      afterEach(async () => {
        if ((await rx.versionManager.getCurrentBranch())?.id !== 'main') await rx.versionManager.switchBranch('main');
        await cleanup_db(adapter);
      });

      const titleOf = async (id: string) =>
        (
          await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
          })
        )[0]?.title;

      /** 照拉取的写法改一行：只写表，不进变更日志 */
      const pulled = (id: string, title: string) => {
        const { namespace, name } = getEntityMetadata(Todo);
        const updates = new Map([[`${namespace}:${name}:${id}`, { patch: { title }, inversePatch: {} }]]);
        return adapter.mergeChanges({ inserts: new Map(), updates, deletes: new Map() }, undefined, true);
      };

      /** 在 main 上存一行 a，再分出 feature */
      const forked = async () => {
        const todo = new Todo();
        todo.title = 'a';
        await todo.save();
        await rx.versionManager.createBranch('feature');
        return todo;
      };

      const roundTrip = async () => {
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
      };

      it('改了又改回去的字段：切走再切回来，拉来的值还在', async () => {
        const todo = await forked();
        todo.title = 'b';
        await todo.save();
        todo.title = 'a';
        await todo.save();
        await pulled(todo.id, 'remote');

        await roundTrip();
        expect(await titleOf(todo.id)).toBe('remote');
      });

      it('删掉又恢复的行：切走再切回来，拉来的值还在', async () => {
        const todo = await forked();
        const { id } = todo;
        await todo.remove();
        const [removal] = await adapter.getRepository(AiaoRxChange).find({
          where: { combinator: 'and', rules: [{ field: 'type', operator: '=', value: 'DELETE' }] }
        });
        await rx.versionManager.restoreEntity(todo, { changeId: String(removal.id) });
        await pulled(id, 'remote');

        await roundTrip();
        expect(await titleOf(id)).toBe('remote');
      });

      it('删掉之后用同一个 id 另建的行：两边各看到自己的那一行，创建时间也是', async () => {
        const createdAtOf = async (id: string) =>
          (
            await adapter.getRepository(Todo).find({
              where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
            })
          )[0]?.createdAt.getTime();
        const todo = await forked();
        const { id } = todo;
        const first = await createdAtOf(id);
        await todo.remove();
        await new Promise(resolve => setTimeout(resolve, 5));
        const rebuilt = new Todo();
        rebuilt.id = id;
        rebuilt.title = 'rebuilt';
        await rebuilt.save();
        const second = await createdAtOf(id);
        expect(second).not.toBe(first);

        await rx.versionManager.switchBranch('feature');
        expect([await titleOf(id), await createdAtOf(id)]).toEqual(['a', first]);
        await rx.versionManager.switchBranch('main');
        expect([await titleOf(id), await createdAtOf(id)]).toEqual(['rebuilt', second]);
      });
    });

    // ================================================================
    // 4d. 被可写检出位持有的分支（US-314 B1.2）
    // ================================================================
    // 一条分支至多被一个检出位持有。主检出位点亮目标分支时写的是哨兵，正好把持有键覆盖掉，
    // 唯一索引里始终只有一个哨兵、撞不上——只能在点亮之前问一句「它在不在别人手里」。
    describe('主检出位不能切到被可写检出位持有的分支（US-314 B1.2）', () => {
      const holderKey = '*worktree:wt1*';

      afterEach(async () => await cleanup_db(adapter));

      it('切过去被拒：分支表一行不动，之后的写入仍记在原分支', async () => {
        await rx.versionManager.createBranch('held');
        await adapter.internalQuery(`UPDATE "rx$rx_branch" SET "activeKey" = ? WHERE "id" = 'held'`, [holderKey]);

        await expect(rx.versionManager.switchBranch('held')).rejects.toBeInstanceOf(WorktreeBranchHeldError);

        const { rows } = await adapter.rawQuery(
          `SELECT "id", "activated", "activeKey" FROM "rx$rx_branch" ORDER BY "id"`
        );
        expect(rows).toEqual([
          ['held', 0, holderKey],
          ['main', 1, ACTIVE_BRANCH_KEY]
        ]);
        const todo = new Todo();
        todo.title = 'after-rejected-switch';
        await todo.save();
        const changes = await adapter.rawQuery(`SELECT "branchId" FROM "rx$rx_change" WHERE "entityId" = ?`, [
          encodeAiaoRxChangeEntityId(todo.id)
        ]);
        expect(changes.rows).toEqual([['main']]);
      });
    });

    // ================================================================
    // 5. remove_branch
    // ================================================================
    describe('removeBranch', () => {
      beforeEach(async () => await cleanup_db(adapter));

      it('should throw error when trying to remove non-existent branch', async () => {
        await expect(rx.versionManager.removeBranch('non-existent-branch')).rejects.toThrow(
          "Branch 'non-existent-branch' not found"
        );
      });

      it('should throw error when trying to remove main branch', async () => {
        await expect(rx.versionManager.removeBranch('main')).rejects.toThrow('Cannot remove main branch');
      });

      it('003', async () => {
        const todo = new Todo();
        todo.title = '1';
        await todo.save();
        await rx.versionManager.createBranch('branch_01');
        await rx.versionManager.removeBranch('branch_01');
        const branches = await adapter.getRepository(AiaoRxBranch).find({
          where: {
            combinator: 'and',
            rules: [{ field: 'id', operator: '=', value: 'branch_01' }]
          }
        });
        expect(branches.length).toBe(0);
      });
    });

    // ================================================================
    // 6. switch-result.utils
    // ================================================================
    describe('switch-result.utils', () => {
      const change = (patch: object | null, inversePatch: object | null = null): SwitchVersionChange => ({
        patch,
        inversePatch
      });

      // 语句是参数化的：SQL 里只有 ? 占位符，值在 params 中，两者分开断言。
      const sqlOf = (item: { statements: { sql: string }[] }): string => item.statements.map(s => s.sql).join(' ');
      const paramsOf = (item: { statements: { params: unknown[] }[] }): unknown[] =>
        item.statements.flatMap(s => s.params);

      describe('convertSwitchResultToSql', () => {
        it('应该处理空的 actions', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes).toHaveLength(0);
          expect(result.inserts).toHaveLength(0);
          expect(result.updates).toHaveLength(0);
        });

        it('应该生成删除 SQL（字符串 ID）', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map([
              ['public:Todo:todo-1', change(null, { title: 'Old 1' })],
              ['public:Todo:todo-2', change(null, { title: 'Old 2' })]
            ]),
            inserts: new Map(),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes).toHaveLength(1);
          expect(result.deletes[0].ids.size).toBe(2);
          expect(sqlOf(result.deletes[0])).toContain('DELETE FROM');
          expect(paramsOf(result.deletes[0])).toEqual(expect.arrayContaining(['todo-1', 'todo-2']));
        });

        it('应该生成插入 SQL', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              ['public:Todo:todo-1', change({ title: 'Test Todo', completed: false })],
              ['public:Todo:todo-2', change({ title: 'Another Todo', completed: true })]
            ]),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.inserts).toHaveLength(1);
          expect(result.inserts[0].ids.size).toBe(2);
          expect(sqlOf(result.inserts[0])).toContain('INSERT');
          expect(paramsOf(result.inserts[0])).toEqual(expect.arrayContaining(['Test Todo', 'Another Todo']));
        });

        it('应该在插入时应用默认值', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([['public:Todo:todo-1', change({ title: 'Test Todo' })]]),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.inserts).toHaveLength(1);
          expect(result.inserts[0].statements.length).toBeGreaterThan(0);
          const insertSql = sqlOf(result.inserts[0]);
          expect(insertSql).toContain('INSERT');
        });

        it('应该处理带有函数的默认值', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([['public:Todo:todo-1', change({ title: 'Test Todo' })]]),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.inserts).toHaveLength(1);
          expect(sqlOf(result.inserts[0])).toContain('INSERT');
        });

        it('应该生成更新 SQL', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map([
              ['public:Todo:todo-1', change({ title: 'Updated Todo', completed: true })],
              ['public:Todo:todo-2', change({ title: 'Another Updated', completed: false })]
            ])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.updates).toHaveLength(1);
          expect(result.updates[0].ids.size).toBe(2);
          expect(sqlOf(result.updates[0])).toContain('UPDATE');
          expect(paramsOf(result.updates[0])).toEqual(expect.arrayContaining(['Updated Todo', 'Another Updated']));
        });

        it('应该同时处理删除、插入和更新', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map([['public:Todo:todo-old', change(null)]]),
            inserts: new Map([['public:Todo:todo-new', change({ title: 'New Todo', completed: false })]]),
            updates: new Map([['public:Todo:todo-1', change({ title: 'Updated', completed: true })]])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes).toHaveLength(1);
          expect(result.inserts).toHaveLength(1);
          expect(result.updates).toHaveLength(1);
        });

        it('应该按命名空间和实体名称分组操作', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map([
              ['public:Todo:todo-1', change(null)],
              ['public:Todo:todo-2', change(null)],
              ['public:Todo:todo-3', change(null)]
            ]),
            inserts: new Map(),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes.length).toBe(1);
          expect(result.deletes[0].ids.size).toBe(3);
          expect(result.deletes[0].metadata.name).toBe('Todo');
        });

        it('应该处理包含 updatedAt 的更新', async () => {
          const now = new Date();
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map([['public:Todo:todo-1', change({ title: 'Updated', updatedAt: now })]])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.updates).toHaveLength(1);
          expect(sqlOf(result.updates[0])).toContain('UPDATE');
        });

        it('应该处理不包含 updatedAt 的更新', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map([['public:Todo:todo-1', change({ title: 'Updated' })]])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.updates).toHaveLength(1);
          expect(sqlOf(result.updates[0])).toContain('UPDATE');
        });

        it('应该返回包含 metadata 的结果', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map([['public:Todo:todo-1', change(null)]]),
            inserts: new Map([['public:Todo:todo-2', change({ title: 'Test', completed: false })]]),
            updates: new Map([['public:Todo:todo-3', change({ title: 'Updated' })]])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes[0].metadata).toBeDefined();
          expect(result.deletes[0].metadata.name).toBe('Todo');
          expect(result.inserts[0].metadata).toBeDefined();
          expect(result.inserts[0].metadata.name).toBe('Todo');
          expect(result.updates[0].metadata).toBeDefined();
          expect(result.updates[0].metadata.name).toBe('Todo');
        });

        it('应该在结果中包含实体 IDs 集合', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map([
              ['public:Todo:todo-1', change(null)],
              ['public:Todo:todo-2', change(null)]
            ]),
            inserts: new Map([
              ['public:Todo:todo-3', change({ title: 'New 1', completed: false })],
              ['public:Todo:todo-4', change({ title: 'New 2', completed: false })]
            ]),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.deletes[0].ids.has('todo-1')).toBe(true);
          expect(result.deletes[0].ids.has('todo-2')).toBe(true);
          expect(result.inserts[0].ids.has('todo-3')).toBe(true);
          expect(result.inserts[0].ids.has('todo-4')).toBe(true);
        });

        it('应该为相同实体类型的多个操作生成正确的 SQL', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map([
              ['public:Todo:todo-1', change({ title: 'First', completed: false })],
              ['public:Todo:todo-2', change({ title: 'Second', completed: true })],
              ['public:Todo:todo-3', change({ title: 'Third', completed: false })]
            ]),
            updates: new Map()
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.inserts).toHaveLength(1);
          const insertSql = sqlOf(result.inserts[0]);
          expect(paramsOf(result.inserts[0])).toEqual(expect.arrayContaining(['First', 'Second', 'Third']));
          const insertCount = (insertSql.match(/INSERT/g) || []).length;
          expect(insertCount).toBe(3);
        });

        it('应该为多个更新生成正确的 SQL', async () => {
          const actions: SwitchVersionActions = {
            deletes: new Map(),
            inserts: new Map(),
            updates: new Map([
              ['public:Todo:todo-1', change({ title: 'Updated 1', completed: true })],
              ['public:Todo:todo-2', change({ title: 'Updated 2', completed: false })]
            ])
          };

          const result = await convertSwitchResultToSql(adapter, actions);

          expect(result.updates).toHaveLength(1);
          const updateSql = sqlOf(result.updates[0]);
          expect(paramsOf(result.updates[0])).toEqual(expect.arrayContaining(['Updated 1', 'Updated 2']));
          const updateCount = (updateSql.match(/UPDATE/g) || []).length;
          expect(updateCount).toBe(2);
        });
      });
    });

    // ================================================================
    // 7. switch-version
    // ================================================================
    describe('版本切换 (switchVersion)', () => {
      const find_all_changes = async () =>
        await adapter.getRepository(AiaoRxChange).find({
          where: {
            combinator: 'and',
            rules: []
          },
          limit: Number.MAX_SAFE_INTEGER
        });

      const find_all_branches = async () =>
        await adapter.getRepository(AiaoRxBranch).find({
          where: {
            combinator: 'and',
            rules: []
          },
          limit: Number.MAX_SAFE_INTEGER
        });

      beforeEach(async () => await cleanup_db(adapter));

      afterEach(async () => await cleanup_db(adapter));

      it('分支没变化，直接切换', async () => {
        const todo = new Todo();
        todo.title = '1';
        await todo.save();
        const branch_01 = await rx.versionManager.createBranch('branch_01');
        expect(branch_01.activated).toEqual(false);
        expect(branch_01.fromChangeId).toEqual(await lastChangeId());
        expect(branch_01.parentId).toEqual('main');
        await rx.versionManager.switchBranch('branch_01');
        expect(branch_01.activated).toBe(true);
        await rx.versionManager.switchBranch('main');
        expect(branch_01.activated).toBe(false);
      });

      it('两个空分支随便切', async () => {
        const branch_01 = await rx.versionManager.createBranch('branch_01');
        await rx.versionManager.switchBranch('branch_01');
        expect(branch_01.activated).toBe(true);
        await rx.versionManager.switchBranch('main');
        expect(branch_01.activated).toBe(false);
      });

      describe('正确清空测试缓存', () => {
        it('A', async () => {
          const todo = new Todo();
          todo.title = '1';
          await todo.save();
          await rx.versionManager.createBranch('branch_01');
        });

        it('B', async () => {
          const todo = new Todo();
          todo.title = '2';
          await todo.save();
          const end_changes = await find_all_changes();
          expect(end_changes[0].entityId).toBe(todo.id);
        });
      });

      it('会清空数据', async () => {
        const todo_count = async () =>
          await adapter.getRepository(Todo).count({
            where: {
              combinator: 'and',
              rules: []
            }
          });
        const branch_01 = await rx.versionManager.createBranch('branch_01');
        expect(branch_01.activated).toBe(false);
        const todo = new Todo();
        todo.title = '1';
        await todo.save();
        todo.title = '2';
        await todo.save();
        todo.title = '3';
        await todo.save();
        await rx.versionManager.switchBranch('branch_01');
        expect(await todo_count()).toBe(0);
        await rx.versionManager.switchBranch('main');
        expect(await todo_count()).toBe(1);
        expect(todo.title).toBe('3');
      });

      it('test_004', async () => {
        const todo_titles = async () => {
          const todos = await adapter.getRepository(Todo).find({
            where: {
              combinator: 'and',
              rules: []
            }
          });
          return todos.map(todo => todo.title);
        };
        await rx.versionManager.createBranch('branch_01');
        const todo = new Todo();
        todo.title = '1';
        await todo.save();
        await rx.versionManager.switchBranch('branch_01');
        const triggers = await adapter.internalQuery(
          `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger';`
        );
        const triggerRows = triggers.results[0].rows || [];
        const expectTriggers = triggerRows.some(row => row[2] && String(row[2]).includes('branch_01'));
        expect(expectTriggers).toBe(true);
        expect(await todo_titles()).toEqual([]);
        const all_branches = await find_all_branches();
        expect(all_branches.find(b => b.id === 'branch_01')?.activated).toBe(true);
        const todo2 = new Todo();
        todo2.title = '2';
        await todo2.save();
        const changes = await find_all_changes();
        const change = changes.find(c => c.entityId == todo2.id);
        expect(change!.branchId).toBe('branch_01');
        expect(await todo_titles()).toEqual(['2']);
        await rx.versionManager.switchBranch('main');
        expect(await todo_titles()).toEqual(['1']);
      });

      describe('父子分支切换', () => {
        it('从空数据父分支切换到子分支', async () => {
          await rx.versionManager.createBranch('branch_01');

          const todo = new Todo();
          todo.title = 'parent-1';
          await todo.save();

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'child-1';
          await todo2.save();

          const changes = await find_all_changes();
          const child_change = changes.find(c => c.entityId === todo2.id);
          expect(child_change?.branchId).toBe('branch_01');

          await rx.versionManager.switchBranch('main');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('parent-1');
        });

        it('父分支前进后再切换到子分支', async () => {
          const todo1 = new Todo();
          todo1.title = 'parent-1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'parent-2';
          await todo2.save();

          await rx.versionManager.createBranch('branch_01');

          const todo3 = new Todo();
          todo3.title = 'parent-3';
          await todo3.save();

          await rx.versionManager.switchBranch('branch_01');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(2);
          expect(todos[0].title).toBe('parent-1');
          expect(todos[1].title).toBe('parent-2');
        });

        it('子分支回退到父分支的起点', async () => {
          const todo1 = new Todo();
          todo1.title = 'parent-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'child-1';
          await todo2.save();

          const todo3 = new Todo();
          todo3.title = 'child-2';
          await todo3.save();

          await rx.versionManager.switchBranch('main');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('parent-1');
        });
      });

      describe('兄弟分支切换', () => {
        it('通过共同父节点切换兄弟分支', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');
          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'branch_01-1';
          await todo2.save();

          await rx.versionManager.switchBranch('branch_02');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('root-1');

          const todo3 = new Todo();
          todo3.title = 'branch_02-1';
          await todo3.save();

          await rx.versionManager.switchBranch('branch_01');

          const branch_01_todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(branch_01_todos.length).toBe(2);
          expect(branch_01_todos.map(t => t.title).sort()).toEqual(['branch_01-1', 'root-1']);
        });

        it('兄弟分支有不同的 fromChangeId', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'root-2';
          await todo2.save();

          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_01');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('root-1');
        });
      });

      describe('多代分支切换', () => {
        it('孙子分支回退到祖父分支', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'child-1';
          await todo2.save();

          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_02');

          const todo3 = new Todo();
          todo3.title = 'grandchild-1';
          await todo3.save();

          await rx.versionManager.switchBranch('main');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('root-1');
        });

        it('祖父分支前进到孙子分支', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'child-1';
          await todo2.save();

          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_02');

          const todo3 = new Todo();
          todo3.title = 'grandchild-1';
          await todo3.save();

          await rx.versionManager.switchBranch('main');
          await rx.versionManager.switchBranch('branch_02');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(3);
          expect(todos.map(t => t.title).sort()).toEqual(['child-1', 'grandchild-1', 'root-1']);
        });

        it('堂兄弟分支切换', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');
          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'branch_01-1';
          await todo2.save();

          await rx.versionManager.createBranch('branch_03');

          await rx.versionManager.switchBranch('branch_02');

          const todo3 = new Todo();
          todo3.title = 'branch_02-1';
          await todo3.save();

          await rx.versionManager.createBranch('branch_04');

          await rx.versionManager.switchBranch('branch_03');

          const todo4 = new Todo();
          todo4.title = 'branch_03-1';
          await todo4.save();

          await rx.versionManager.switchBranch('branch_04');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(2);
          expect(todos.map(t => t.title).sort()).toEqual(['branch_02-1', 'root-1']);
        });
      });

      describe('叔侄关系', () => {
        it('从叔叔切换到侄子', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_uncle');
          await rx.versionManager.createBranch('branch_parent');

          await rx.versionManager.switchBranch('branch_uncle');

          const todo2 = new Todo();
          todo2.title = 'uncle-1';
          await todo2.save();

          await rx.versionManager.switchBranch('branch_parent');

          const todo3 = new Todo();
          todo3.title = 'parent-1';
          await todo3.save();

          await rx.versionManager.createBranch('branch_nephew');

          await rx.versionManager.switchBranch('branch_nephew');

          const todo4 = new Todo();
          todo4.title = 'nephew-1';
          await todo4.save();

          await rx.versionManager.switchBranch('branch_uncle');
          await rx.versionManager.switchBranch('branch_nephew');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(3);
          expect(todos.map(t => t.title).sort()).toEqual(['nephew-1', 'parent-1', 'root-1']);
        });

        it('从侄子切换到叔叔', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_uncle');
          await rx.versionManager.createBranch('branch_parent');

          await rx.versionManager.switchBranch('branch_parent');

          const todo2 = new Todo();
          todo2.title = 'parent-1';
          await todo2.save();

          await rx.versionManager.createBranch('branch_nephew');

          await rx.versionManager.switchBranch('branch_nephew');

          const todo3 = new Todo();
          todo3.title = 'nephew-1';
          await todo3.save();

          await rx.versionManager.switchBranch('branch_uncle');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('root-1');

          const todo4 = new Todo();
          todo4.title = 'uncle-1';
          await todo4.save();

          await rx.versionManager.switchBranch('branch_nephew');

          const nephew_todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(nephew_todos.length).toBe(3);
          expect(nephew_todos.map(t => t.title).sort()).toEqual(['nephew-1', 'parent-1', 'root-1']);
        });
      });

      describe('从 main 创建的兄弟分支', () => {
        it('在有数据的 main 上创建新分支并切换', async () => {
          const todo1 = new Todo();
          todo1.title = 'main-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_new');

          await rx.versionManager.switchBranch('branch_new');

          const todos_new = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_new.length).toBe(1);
          expect(todos_new[0].title).toBe('main-1');

          const todo2 = new Todo();
          todo2.title = 'branch-1';
          await todo2.save();

          await rx.versionManager.switchBranch('main');

          const todos_main = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_main.length).toBe(1);
          expect(todos_main[0].title).toBe('main-1');
        });

        it('多个从 main 派生的分支之间切换', async () => {
          const todo1 = new Todo();
          todo1.title = 'main-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch1');

          await rx.versionManager.switchBranch('branch1');

          const todo2 = new Todo();
          todo2.title = 'branch1-1';
          await todo2.save();

          await rx.versionManager.switchBranch('main');

          await rx.versionManager.createBranch('branch2');

          await rx.versionManager.switchBranch('branch2');

          const todo3 = new Todo();
          todo3.title = 'branch2-1';
          await todo3.save();

          await rx.versionManager.createBranch('branch2_child');

          await rx.versionManager.switchBranch('branch2_child');

          const todo4 = new Todo();
          todo4.title = 'branch2_child-1';
          await todo4.save();

          await rx.versionManager.switchBranch('branch1');

          const branch1_todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(branch1_todos.length).toBe(2);
          expect(branch1_todos.map(t => t.title).sort()).toEqual(['branch1-1', 'main-1']);
        });
      });

      describe('同一分支内数据变化', () => {
        it('分支内连续添加多个数据', async () => {
          const todo1 = new Todo();
          todo1.title = 'v1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'v2';
          await todo2.save();

          const todo3 = new Todo();
          todo3.title = 'v3';
          await todo3.save();

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(3);
          expect(todos.map(t => t.title).sort()).toEqual(['v1', 'v2', 'v3']);
        });

        it('分支切换后验证数据变化', async () => {
          const todo1 = new Todo();
          todo1.title = 'v1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'v2';
          await todo2.save();

          await rx.versionManager.createBranch('branch_test');

          const todo3 = new Todo();
          todo3.title = 'v3';
          await todo3.save();

          await rx.versionManager.switchBranch('branch_test');

          const todos_branch = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_branch.length).toBe(2);
          expect(todos_branch[0].title).toBe('v1');
          expect(todos_branch[1].title).toBe('v2');

          await rx.versionManager.switchBranch('main');

          const todos_main = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_main.length).toBe(3);
        });
      });

      describe('数据完整性验证', () => {
        it('切换分支后验证 change 记录的 branchId 正确', async () => {
          await rx.versionManager.createBranch('branch_01');

          const todo1 = new Todo();
          todo1.title = 'main-1';
          await todo1.save();
          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'branch-1';
          await todo2.save();

          const changes = await find_all_changes();
          const main_change = changes.find(c => c.entityId === todo1.id);
          const branch_change = changes.find(c => c.entityId === todo2.id);

          expect(main_change?.branchId).toBe('main');
          expect(branch_change?.branchId).toBe('branch_01');
        });

        it('验证分支的 activated 状态正确更新', async () => {
          await rx.versionManager.createBranch('branch_01');
          await rx.versionManager.createBranch('branch_02');

          await rx.versionManager.switchBranch('branch_01');

          let branches = await find_all_branches();
          expect(branches.find(b => b.id === 'main')?.activated).toBe(false);
          expect(branches.find(b => b.id === 'branch_01')?.activated).toBe(true);
          expect(branches.find(b => b.id === 'branch_02')?.activated).toBe(false);

          await rx.versionManager.switchBranch('branch_02');

          branches = await find_all_branches();
          expect(branches.find(b => b.id === 'main')?.activated).toBe(false);
          expect(branches.find(b => b.id === 'branch_01')?.activated).toBe(false);
          expect(branches.find(b => b.id === 'branch_02')?.activated).toBe(true);
        });

        it('多次切换后数据一致性', async () => {
          const todo1 = new Todo();
          todo1.title = 'main-1';
          await todo1.save();

          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo2 = new Todo();
          todo2.title = 'branch-1';
          await todo2.save();

          await rx.versionManager.switchBranch('main');
          await rx.versionManager.switchBranch('branch_01');
          await rx.versionManager.switchBranch('main');
          await rx.versionManager.switchBranch('branch_01');
          await rx.versionManager.switchBranch('main');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('main-1');
        });
      });

      describe('边界情况', () => {
        it('切换到相同的分支时会直接返回（避免不必要操作）', async () => {
          const todo = new Todo();
          todo.title = 'test';
          await todo.save();

          const currentBranch = await adapter.getRepository(AiaoRxBranch).find({
            where: {
              combinator: 'and',
              rules: [{ field: 'activated', operator: '=', value: true }]
            },
            limit: 1
          });
          expect(currentBranch.length).toBe(1);
          expect(currentBranch[0].id).toBe('main');

          await expect(rx.versionManager.switchBranch('main')).resolves.toBeUndefined();

          const afterBranch = await adapter.getRepository(AiaoRxBranch).find({
            where: {
              combinator: 'and',
              rules: [{ field: 'activated', operator: '=', value: true }]
            },
            limit: 1
          });
          expect(afterBranch.length).toBe(1);
          expect(afterBranch[0].id).toBe('main');
        });

        it('空父分支到子分支（fromChangeId=0）', async () => {
          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo = new Todo();
          todo.title = 'child-1';
          await todo.save();

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(1);
          expect(todos[0].title).toBe('child-1');
        });

        it('子分支回退到空父分支', async () => {
          await rx.versionManager.createBranch('branch_01');

          await rx.versionManager.switchBranch('branch_01');

          const todo = new Todo();
          todo.title = 'child-1';
          await todo.save();

          await rx.versionManager.switchBranch('main');

          const todos = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos.length).toBe(0);
        });

        it('三个兄弟分支：从第一个切换到第三个', async () => {
          const todo1 = new Todo();
          todo1.title = 'root-1';
          await todo1.save();

          const todo2 = new Todo();
          todo2.title = 'root-2';
          await todo2.save();

          await rx.versionManager.createBranch('branch_01');

          const todo3 = new Todo();
          todo3.title = 'root-3';
          await todo3.save();

          await rx.versionManager.createBranch('branch_02');

          const todo4 = new Todo();
          todo4.title = 'root-4';
          await todo4.save();

          await rx.versionManager.createBranch('branch_03');

          await rx.versionManager.switchBranch('branch_01');

          const todos_b1 = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_b1.length).toBe(2);
          expect(todos_b1[0].title).toBe('root-1');
          expect(todos_b1[1].title).toBe('root-2');

          await rx.versionManager.switchBranch('branch_03');

          const todos_b3 = await adapter.getRepository(Todo).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(todos_b3.length).toBe(4);
          expect(todos_b3.map(t => t.title).sort()).toEqual(['root-1', 'root-2', 'root-3', 'root-4']);
        });
      });
    });

    // ================================================================
    // 8. switch_branch
    // ================================================================
    describe('switch_branch 单元测试', () => {
      afterEach(async () => await cleanup_db(adapter));

      describe('generateSwitchBranchSql', () => {
        it('应生成包含触发器重建SQL的语句', async () => {
          const sql = generateSwitchBranchSql(adapter, 'test-branch');

          expect(sql.toUpperCase()).toContain('TRIGGER');
          expect(sql).toContain('UPDATE');
          expect(sql).toContain('rx_branch');
          expect(sql).toContain('RETURNING');
        });

        it('应正确转义分支ID中的单引号', async () => {
          const sql = generateSwitchBranchSql(adapter, "test'branch");

          expect(sql).toContain("test''branch");
        });

        it('应使用SQLite语法 (1/0)', async () => {
          const sql = generateSwitchBranchSql(adapter, 'test-branch');

          expect(sql).toMatch(/\b1\b/);
          expect(sql).toMatch(/\b0\b/);
          expect(sql).toContain(SQLITE_NOW_ISO_SQL);
        });
      });

      describe('switch_branch 集成功能', () => {
        it('switchBranch方法应正确切换分支', async () => {
          await rx.versionManager.createBranch('feature-branch');

          const branches = await adapter.getRepository(AiaoRxBranch).find({
            where: { combinator: 'and', rules: [] }
          });
          const mainBranch = branches.find(b => b.id === 'main');
          const featureBranch = branches.find(b => b.id === 'feature-branch');

          expect(mainBranch?.activated).toBe(true);
          expect(featureBranch?.activated).toBe(false);

          await rx.versionManager.switchBranch('feature-branch');

          const branchesAfter = await adapter.getRepository(AiaoRxBranch).find({
            where: { combinator: 'and', rules: [] }
          });
          const mainAfter = branchesAfter.find(b => b.id === 'main');
          const featureAfter = branchesAfter.find(b => b.id === 'feature-branch');

          expect(mainAfter?.activated).toBe(false);
          expect(featureAfter?.activated).toBe(true);
        });

        // 回归：历史子系统（invalidateRedoStack / undo-redo-apply）借 switchBranch 批量套用
        // actions，它们只想「作用在当前分支」。旧实现要求调用方先 getCurrentBranch() 再传
        // branchId —— 两次 await 之间若发生真正的分支切换，这条迟到的调用会把 activated 和
        // 全部触发器倒回旧分支，后续写入被错标成旧分支。省略 branchId 时必须由适配器在事务内
        // 解析当前分支，绝不改变激活分支。
        it('switchBranch 省略 branchId 时作用于当前分支且不改变激活分支', async () => {
          await rx.versionManager.createBranch('stay-branch');
          await rx.versionManager.switchBranch('stay-branch');

          await adapter.switchBranch({
            actions: { deletes: new Map(), inserts: new Map(), updates: new Map() },
            // 这条调用的全部意义就是「分支不换」，没有前置条件可校验。
            prepare: SKIP_BRANCH_SWITCH_PREPARE
          });

          const branchesAfter = await adapter.getRepository(AiaoRxBranch).find({
            where: { combinator: 'and', rules: [] }
          });
          expect(branchesAfter.find(b => b.id === 'main')?.activated).toBe(false);
          expect(branchesAfter.find(b => b.id === 'stay-branch')?.activated).toBe(true);

          // 触发器也必须留在当前分支：后续写入的变更日志要标成 stay-branch
          const todo = new Todo();
          todo.title = 'stay';
          await todo.save();
          const { rows } = await adapter.rawQuery(`SELECT branchId FROM "rx$rx_change" ORDER BY id DESC LIMIT 1;`);
          expect(rows[0][0]).toBe('stay-branch');
        });
      });
    });

    // ================================================================
    // 9. createTables 建表触发器
    // ================================================================
    describe('createTables 补建的表，变更触发器挂在哪条分支上', () => {
      afterEach(async () => {
        // `LateBranchTodo` 从没进过 `adapter.rx.config.entities`：`cleanup_db` 交给共享清库
        // 工具的两段方言 SQL（`remove_all_triggers_sql`、`resetToMainBranchSql` 背后的
        // `generateSwitchBranchSql`）都只按这份配置枚举实体，天生够不到这张临时补建的表——
        // 它的删除触发器烙的是 'late-table-branch'，清库既不会撤掉它，也不会把它重装回 main。
        //
        // 留给共享工具那段逐表 DELETE 循环去清这一行会出事：循环按 `sqlite_master` 的建表
        // 顺序走（无 ORDER BY），系统表 `rx$rx_change` 建于 bootstrap、排在前面，这张表是
        // 本用例才临时补建的、天然排在后面。轮到这张表时那个还活着的删除触发器会向
        // `rx$rx_change` 级联插入一条 branchId = 'late-table-branch' 的新行——而
        // `rx$rx_change` 自己那一轮 DELETE 早就轮过了，不会回头再清一次。等循环清完
        // `rx$rx_branch` 并只补回 main，这条级联行就成了悬空引用，COMMIT 时被 deferred FK
        // 检查逮住（`FOREIGN KEY constraint failed`）。
        //
        // 直接 DROP TABLE 绕开整条链路：SQLite 官方文档（sqlite.org/foreignkeys.html）写明
        // DROP TABLE 内部等价于一次 implicit DELETE，但"the implicit DELETE does not cause
        // any SQL triggers to fire"。整张表连同那一行、连同三个触发器一起消失，之后
        // `sqlite_master` 也不会再报出这张表，共享工具的逐表循环根本碰不到它。
        await adapter.internalQuery('DROP TABLE IF EXISTS "public$late_branch_todo";');
        await cleanup_db(adapter);
      });

      // 库停在非 main 分支时创建新表，触发器必须直接烙上这条真实分支，而不是先写 main
      // 再指望别的机制回头纠正：不经 transaction() 的裸写不会触发「下一个默认事务重建
      // 全部触发器」的自愈，这里直接用一次裸写把结果照出来，不给自愈遮掩问题的机会。
      it('库停在非 main 分支时，补建的表要把变更记在当前分支名下', async () => {
        await rx.versionManager.createBranch('late-table-branch');
        await rx.versionManager.switchBranch('late-table-branch');

        await adapter.createTables([LateBranchTodo]);

        // 不经 transaction()：内部直连客户端执行，既不入队也不开事务，因此不会触发
        // 「下一个默认事务重建全部触发器」的自愈，直接暴露建表期挂错分支的触发器。
        await adapter.internalQuery(
          `INSERT INTO "public$late_branch_todo" ("id", "title", "createdAt", "updatedAt") ` +
            `VALUES ('late-1', 'late', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);`
        );

        const { results } = await adapter.internalQuery(`SELECT "branchId" FROM "rx$rx_change";`);
        const branchIds = results[0].rows.map(row => row[0]);
        expect(branchIds).toEqual(['late-table-branch']);
      });
    });
  });
}
