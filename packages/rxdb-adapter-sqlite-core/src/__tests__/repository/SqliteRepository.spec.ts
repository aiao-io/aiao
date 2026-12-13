import {
  Entity,
  EntityBase,
  type EntityType,
  type EntityUpdateData,
  getEntityStatus,
  PropertyType,
  RxDB,
  RxDBUniqueViolationError,
  SyncType
} from '@aiao/rxdb';
import { describe, expect, it } from 'vitest';
import { SqliteRepository } from '../../repository/SqliteRepository.js';
import { RxDBAdapterSqliteBase, type SqliteClientLike } from '../../RxDBAdapterSqliteBase.js';
import type { SQLiteCompatibleType, SqliteSuccessResult } from '../../sqlite-core.interface.js';
import { RxDBAdapterSqliteError } from '../../sqlite-core.utils.js';
import { Todo } from '../fixtures/Todo.js';

interface RecordedQuery {
  sql: string;
  params?: SQLiteCompatibleType[];
}

type QueryHandler = (sql: string, params?: SQLiteCompatibleType[]) => Promise<SqliteSuccessResult>;

class RepositoryTestAdapter extends RxDBAdapterSqliteBase {
  readonly name = 'sqlite-core-repository-test';
  readonly queryCalls: RecordedQuery[] = [];

  constructor(
    rxdb: RxDB,
    private readonly queryHandler: QueryHandler
  ) {
    super(rxdb);
  }

  override query(sql: string, params?: SQLiteCompatibleType[]): Promise<SqliteSuccessResult> {
    this.queryCalls.push({ sql, params });
    return this.queryHandler(sql, params);
  }

  override writeQuery(sql: string, params?: SQLiteCompatibleType[]): Promise<SqliteSuccessResult> {
    this.queryCalls.push({ sql, params });
    return this.queryHandler(sql, params);
  }

  protected async createClient(): Promise<SqliteClientLike> {
    throw new Error('RepositoryTestAdapter.createClient must not be called');
  }
}

@Entity({
  name: 'Category',
  namespace: 'assets',
  tableName: 'asset_category',
  properties: [{ name: 'label', columnName: 'name', type: PropertyType.string, unique: true }]
})
class Category extends EntityBase {
  declare label: string;
}

@Entity({
  name: 'NullableTodo',
  tableName: 'nullable_todos',
  properties: [{ name: 'title', type: PropertyType.string, nullable: true }]
})
class NullableTodo extends EntityBase {
  title!: string | null;
}

const createRxdb = (dbName: string, entities: EntityType[] = [Todo]): RxDB => {
  const rxdb = new RxDB({
    dbName,
    entities,
    sync: { local: { adapter: 'noop' }, type: SyncType.None }
  });
  rxdb.schemaManager.init();
  rxdb.entityManager.init();
  return rxdb;
};

const ISO = '2026-01-01T00:00:00.000Z';

const todoRowsResult = (sql: string, rows: (string | number)[][]): SqliteSuccessResult => ({
  sql,
  rowsAffected: rows.length,
  elapsed: 0,
  results: [{ columns: ['__rowid', 'id', 'title', 'completed', 'createdAt', 'updatedAt'], rows }]
});

const emptyResult = (sql: string): SqliteSuccessResult => ({ sql, rowsAffected: 0, elapsed: 0, results: [] });

const createTodoRef = (rxdb: RxDB, id: string, title: string, local: boolean) =>
  rxdb.entityManager.createEntityRef(
    Todo,
    { id, title, completed: false, createdAt: new Date(ISO), updatedAt: new Date(ISO) } as EntityUpdateData<
      typeof Todo
    >,
    { local, modified: false }
  );

describe('SqliteRepository', () => {
  it('get 命中时返回实体并使用 LIMIT 1 查询', async () => {
    const rxdb = createRxdb('sqlite-core-repo-get');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [[1, 'todo-1', 'hello', 0, ISO, ISO]])
    );
    const repository = new SqliteRepository(adapter, Todo);

    const entity = await repository.get('todo-1');

    expect(entity.id).toBe('todo-1');
    expect(entity.title).toBe('hello');
    expect(adapter.queryCalls).toHaveLength(1);
    expect(adapter.queryCalls[0].sql).toContain('LIMIT 1');
  });

  it('get 未命中时抛出 Entity not found', async () => {
    const rxdb = createRxdb('sqlite-core-repo-get-miss');
    const adapter = new RepositoryTestAdapter(rxdb, async sql => todoRowsResult(sql, []));
    const repository = new SqliteRepository(adapter, Todo);

    await expect(repository.get('todo-miss')).rejects.toThrow(RxDBAdapterSqliteError);
    await expect(repository.get('todo-miss')).rejects.toThrow('Entity (todo-miss) not found');
  });

  it('find 返回实体数组并写入查询缓存', async () => {
    const rxdb = createRxdb('sqlite-core-repo-find');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [
        [1, 'todo-1', 'one', 0, ISO, ISO],
        [2, 'todo-2', 'two', 1, ISO, ISO]
      ])
    );
    const repository = new SqliteRepository(adapter, Todo);

    const entities = await repository.find({ where: { combinator: 'and', rules: [] } });

    expect(entities.map(entity => entity.id)).toEqual(['todo-1', 'todo-2']);
    expect(adapter.getEntityByRowId(2n, Todo)).toBe(entities[1]);
  });

  it('find 必须把命中缓存的干净实体刷新成库里的最新行', async () => {
    const rxdb = createRxdb('sqlite-core-repo-find-refresh');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [[1, 'todo-1', 'after-raw-update', 1, ISO, ISO]])
    );
    const repository = new SqliteRepository(adapter, Todo);
    const cached = createTodoRef(rxdb, 'todo-1', 'before-raw-update', true);

    const [entity] = await repository.find({ where: { combinator: 'and', rules: [] } });

    // SELECT 发出去了、行也回来了，但只要不把它合进缓存实体，读到的永远是进程启动那一刻的旧值。
    // 任何绕过 ORM 的写（HEAD CAS、启用能力的 CAS）此后在本进程里都不可见 —— PGlite 那一端
    // 每次读都回填，同一段代码两个后端两种结果。
    expect(entity).toBe(cached);
    expect(entity.title).toBe('after-raw-update');
    expect(entity.completed).toBe(true);
  });

  it('find 回填不得吞掉未保存的本地编辑', async () => {
    const rxdb = createRxdb('sqlite-core-repo-find-merge');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [[1, 'todo-1', 'external-title', 1, ISO, ISO]])
    );
    const repository = new SqliteRepository(adapter, Todo);
    const cached = createTodoRef(rxdb, 'todo-1', 'baseline', true);
    cached.title = 'user is typing';
    expect(getEntityStatus(cached).modified).toBe(true);

    const [entity] = await repository.find({ where: { combinator: 'and', rules: [] } });

    // 刷新不能整行覆盖：那会把未保存的编辑写进基线、把 modified 归零，UI 看着没变，
    // 下一次 save() 静默 no-op（entity-status.ts#applyExternal 的原话）。
    expect(entity.title).toBe('user is typing');
    expect(entity.completed).toBe(true);
    expect(getEntityStatus(entity).modified).toBe(true);
  });

  it('count 返回首行首列的数量', async () => {
    const rxdb = createRxdb('sqlite-core-repo-count');
    const adapter = new RepositoryTestAdapter(rxdb, async sql => ({
      sql,
      rowsAffected: 0,
      elapsed: 0,
      results: [{ columns: ['count'], rows: [[5]] }]
    }));
    const repository = new SqliteRepository(adapter, Todo);

    await expect(repository.count({ where: { combinator: 'and', rules: [] } })).resolves.toBe(5);
    expect(adapter.queryCalls[0].sql).toContain('SELECT COUNT');
  });

  it.each(['create', 'update'] as const)('%s 将本表唯一列冲突映射到实体属性', async operation => {
    const rxdb = createRxdb(`sqlite-core-unique-${operation}`, [Category]);
    const cause = new RxDBAdapterSqliteError('UNIQUE constraint failed: assets$asset_category.name');
    const adapter = new RepositoryTestAdapter(rxdb, async () => {
      throw cause;
    });
    const repository = new SqliteRepository(adapter, Category);
    const entity = rxdb.entityManager.instantiate(Category, { label: '办公设备' });

    const save = operation === 'create' ? repository.create(entity) : repository.update(entity, { label: '网络设备' });

    await expect(save).rejects.toBeInstanceOf(RxDBUniqueViolationError);
    await expect(save).rejects.toMatchObject({ namespace: 'assets', entity: 'Category', field: 'label', cause });
  });

  it.each(['other$asset_category.name', 'assets$asset_category.name, assets$asset_category.id'])(
    '保留其它表或复合唯一约束的原始错误：%s',
    async target => {
      const rxdb = createRxdb('sqlite-core-unique-unmatched', [Category]);
      const cause = new RxDBAdapterSqliteError(`UNIQUE constraint failed: ${target}`);
      const adapter = new RepositoryTestAdapter(rxdb, async () => {
        throw cause;
      });
      const repository = new SqliteRepository(adapter, Category);
      const entity = rxdb.entityManager.instantiate(Category, { label: '办公设备' });

      await expect(repository.create(entity)).rejects.toBe(cause);
    }
  );

  it('create 生成 INSERT 语句并强制刷新缓存', async () => {
    const rxdb = createRxdb('sqlite-core-repo-create');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [[9, 'todo-create', 'created-in-db', 0, ISO, ISO]])
    );
    const repository = new SqliteRepository(adapter, Todo);
    const entity = createTodoRef(rxdb, 'todo-create', 'local-title', false);

    const created = await repository.create(entity);

    expect(created).toBe(entity);
    expect(adapter.queryCalls[0].sql).toMatch(/^INSERT INTO "public\$todos"/);
    expect(adapter.queryCalls[0].sql).toContain('RETURNING rowid as __rowid');
    expect(adapter.queryCalls[0].params).toContain('todo-create');
    expect(entity.title).toBe('created-in-db');
    expect(adapter.getEntityByRowId(9n, Todo)).toBe(entity);
  });

  it('update 生成 UPDATE 语句且 updatedAt 单调递增', async () => {
    const rxdb = createRxdb('sqlite-core-repo-update');
    const adapter = new RepositoryTestAdapter(rxdb, async sql =>
      todoRowsResult(sql, [[3, 'todo-update', 'next', 0, ISO, '2026-01-03T00:00:00.000Z']])
    );
    const repository = new SqliteRepository(adapter, Todo);
    const entity = createTodoRef(rxdb, 'todo-update', 'before', true);

    const updated = await repository.update(entity, { title: 'next' } as Partial<InstanceType<typeof Todo>>);

    expect(updated).toBe(entity);
    expect(entity.title).toBe('next');
    expect(getEntityStatus(entity).patch).toEqual({});
    expect(getEntityStatus(entity).modified).toBe(false);
    const [call] = adapter.queryCalls;
    expect(call.sql).toMatch(/^UPDATE "public\$todos" SET/);
    expect(call.params).toContain('next');
    expect(call.params).toContain('todo-update');
    const updatedAtParam = call.params?.find(
      param => typeof param === 'string' && param.endsWith('Z') && param !== 'next'
    );
    expect(new Date(String(updatedAtParam)).getTime()).toBeGreaterThan(new Date(ISO).getTime());
  });

  it('update 写入期间的新编辑保留为下一次保存的差异', async () => {
    const rxdb = createRxdb('sqlite-core-repo-update-merge');
    let entered!: () => void;
    let resume!: () => void;
    const reached = new Promise<void>(resolve => {
      entered = resolve;
    });
    const gate = new Promise<void>(resolve => {
      resume = resolve;
    });
    const adapter = new RepositoryTestAdapter(rxdb, async sql => {
      entered();
      await gate;
      return todoRowsResult(sql, [[3, 'todo-update', 'saved', 0, ISO, '2026-01-03T00:00:00.000Z']]);
    });
    const repository = new SqliteRepository(adapter, Todo);
    const entity = createTodoRef(rxdb, 'todo-update', 'before', true);
    entity.title = 'saved';

    const saving = repository.update(entity, getEntityStatus(entity).patch);
    await reached;
    entity.title = 'later';
    entity.completed = true;
    resume();
    await saving;

    expect(entity.title).toBe('later');
    expect(entity.completed).toBe(true);
    const status = getEntityStatus(entity);
    expect(status.origin.title).toBe('saved');
    expect(status.origin.completed).toBe(false);
    expect(status.patch).toEqual({ title: 'later', completed: true });
    expect(status.modified).toBe(true);
    expect(entity.updatedAt.toISOString()).toBe('2026-01-03T00:00:00.000Z');
  });

  it.each(['before', null])('update 写入期间撤回原值%s，回填仍保留撤回意图', async original => {
    const rxdb = createRxdb(`sqlite-core-repo-revert-${original === null ? 'null' : 'text'}`, [NullableTodo]);
    let entered!: () => void;
    let resume!: () => void;
    const reached = new Promise<void>(resolve => {
      entered = resolve;
    });
    const gate = new Promise<void>(resolve => {
      resume = resolve;
    });
    const adapter = new RepositoryTestAdapter(rxdb, async sql => {
      entered();
      await gate;
      return {
        sql,
        rowsAffected: 1,
        elapsed: 0,
        results: [
          {
            columns: ['__rowid', 'id', 'title', 'createdAt', 'updatedAt'],
            rows: [[3, 'todo-revert', 'submitted', ISO, ISO]]
          }
        ]
      };
    });
    const repository = new SqliteRepository(adapter, NullableTodo);
    const entity = rxdb.entityManager.createEntityRef(
      NullableTodo,
      {
        id: 'todo-revert',
        title: original,
        createdAt: new Date(ISO),
        updatedAt: new Date(ISO)
      } as EntityUpdateData<typeof NullableTodo>,
      { local: true, modified: false }
    );
    entity.title = 'submitted';
    const saving = repository.update(entity, getEntityStatus(entity).patch);
    await reached;
    entity.title = original;
    resume();
    await saving;

    expect(entity.title).toBe(original);
    const status = getEntityStatus(entity);
    expect(status.origin.title).toBe('submitted');
    expect(status.patch).toEqual({ title: original });
    expect(status.modified).toBe(true);
  });

  it('remove 本地实体时执行 DELETE 并同步状态', async () => {
    const rxdb = createRxdb('sqlite-core-repo-remove');
    const adapter = new RepositoryTestAdapter(rxdb, async sql => emptyResult(sql));
    const repository = new SqliteRepository(adapter, Todo);
    const entity = createTodoRef(rxdb, 'todo-remove', 'removing', true);

    const removed = await repository.remove(entity);

    expect(removed).toBe(entity);
    expect(adapter.queryCalls[0].sql).toMatch(/^DELETE FROM "public\$todos"/);
    expect(adapter.queryCalls[0].params).toEqual(['todo-remove']);
    const status = getEntityStatus(entity);
    expect(status.removed).toBe(true);
    expect(status.modified).toBe(false);
    expect((status.origin as { title?: string }).title).toBe('removing');
  });

  it('remove 非本地实体时抛错且不执行 SQL', async () => {
    const rxdb = createRxdb('sqlite-core-repo-remove-miss');
    const adapter = new RepositoryTestAdapter(rxdb, async sql => emptyResult(sql));
    const repository = new SqliteRepository(adapter, Todo);
    const entity = createTodoRef(rxdb, 'todo-not-local', 'ghost', false);

    await expect(repository.remove(entity)).rejects.toThrow('not saved local');
    expect(adapter.queryCalls).toHaveLength(0);
  });
});
