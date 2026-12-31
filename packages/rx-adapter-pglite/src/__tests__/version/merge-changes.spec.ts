import {
  AiaoRx,
  AiaoRxChange,
  encodeAiaoRxChangeEntityId,
  Entity,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityBase,
  PropertyType,
  SwitchVersionActions,
  SyncType,
  type EntityLocalCreatedEvent,
  type EntityLocalUpdatedEvent
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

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

/**
 * 辅助函数：创建 SwitchVersionChange
 */
const change = (patch: Partial<Todo> | null, inversePatch: Partial<Todo> | null = null) => ({ patch, inversePatch });

/**
 * 辅助函数：生成 UUID
 */
const uuid = () => crypto.randomUUID();

describe('mergeChanges', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  const find_all_todos = async () => {
    // 使用 internalQuery 绕过缓存，直接从数据库读取
    const result = await adapter.internalQuery<Todo>('SELECT * FROM "public"."todos"');
    return result.rows;
  };

  const find_all_changes = async () =>
    await adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [] },
      limit: Number.MAX_SAFE_INTEGER
    });

  beforeAll(async () => {
    const db = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo, LoggedKinds],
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
          [`public:Todo:${todoId}`, change({ id: todoId, title: 'Inserted Todo', completed: false } as Partial<Todo>)]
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
      // 先创建一条数据
      const todo = new Todo();
      todo.title = 'Original Title';
      await todo.save();

      // 通过 mergeChanges 更新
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
      // 先创建一条数据
      const todo = new Todo();
      todo.title = 'To Be Deleted';
      await todo.save();

      const todosBeforeDelete = await find_all_todos();
      expect(todosBeforeDelete).toHaveLength(1);

      // 通过 mergeChanges 删除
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
          [`public:Todo:${todoId}`, change({ id: todoId, title: 'With Trigger', completed: false } as Partial<Todo>)]
        ]),
        updates: new Map()
      };

      await adapter.mergeChanges(actions, undefined, false);

      const changes = await find_all_changes();
      expect(changes.length).toBeGreaterThan(0);
      expect(changes.some((c: AiaoRxChange) => c.entityId === todoId)).toBe(true);
    });

    it('disableTriggers=true 不会生成 AiaoRxChange 记录', async () => {
      // 清空之前的 changes
      await cleanup_db(adapter);

      const todoId = uuid();
      const actions: SwitchVersionActions = {
        deletes: new Map(),
        inserts: new Map([
          [`public:Todo:${todoId}`, change({ id: todoId, title: 'Without Trigger', completed: false } as Partial<Todo>)]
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
      // 创建两条初始数据
      const todo1 = new Todo();
      todo1.title = 'Todo 1';
      await todo1.save();

      const todo2 = new Todo();
      todo2.title = 'Todo 2';
      await todo2.save();

      const newTodoId = uuid();

      // 混合操作：删除 todo1，更新 todo2，插入新的
      const actions: SwitchVersionActions = {
        deletes: new Map([[`public:Todo:${todo1.id}`, change(null)]]),
        inserts: new Map([
          [`public:Todo:${newTodoId}`, change({ id: newTodoId, title: 'New Todo', completed: false } as Partial<Todo>)]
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
      // 创建多条数据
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
    const emptyActions = (): SwitchVersionActions => ({ deletes: new Map(), inserts: new Map(), updates: new Map() });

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
          logged({ entity: 'LoggedKinds', entityId: 7n, type: 'DELETE', inversePatch: values, tableSetSuffix: 'other' })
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
        amounts.map(amount => logged({ entity: 'LoggedKinds', entityId: amount, patch: { amount }, inversePatch: {} })),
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
