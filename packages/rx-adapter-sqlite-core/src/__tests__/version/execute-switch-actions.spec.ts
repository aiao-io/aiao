import {
  AiaoRx,
  getEntityMetadata,
  getEntityStatus,
  PropertyType,
  SyncType,
  transitionMetadata,
  WorktreeTableSet,
  type AiaoRxChange,
  type EntityUpdateData
} from '@aiao/rx';
import type { Keyring } from '@aiao/rx-adapter-encrypted';
import { describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterSqliteBase, SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SQLiteCompatibleType, SqliteSuccessResult } from '../../sqlite-core.interface.js';
import { dispatch_switch_events, execute_switch_actions } from '../../version/execute_switch_actions.js';
import type { SwitchVersionSqlResult } from '../../version/switch-result.utils.js';
import { Todo } from '../fixtures/Todo.js';

const successResult = (
  sql: string,
  rowsAffected = 0,
  results: SqliteSuccessResult['results'] = []
): SqliteSuccessResult => ({ sql, rowsAffected, elapsed: 1, results });

const target: SwitchVersionSqlResult['target'] = {
  tableSet: WorktreeTableSet.MAIN,
  includesCascades: false,
  schema: () => []
};

const emptySwitchAction = (): SwitchVersionSqlResult => ({ target, deletes: [], inserts: [], updates: [] });

type LocalChange = Omit<AiaoRxChange, 'id'>;

/** 形状合法的信封：写日志只看形状，不解密 */
const envelopeOf = (cipher: string) => `2|AGCM256|${'k'.repeat(11)}|${'i'.repeat(16)}|${cipher}|${'t'.repeat(22)}`;

const createLocalChange = (overrides: Partial<LocalChange> = {}): LocalChange =>
  ({
    type: 'INSERT',
    namespace: 'secure',
    entity: 'SecretEntity',
    branchId: 'main',
    entityId: 'secret-1',
    patch: { secret: envelopeOf('next'), plain: 'visible' },
    inversePatch: { secret: envelopeOf('previous') },
    ...overrides
  }) as unknown as LocalChange;

const rx = new AiaoRx({
  dbName: 'sqlite-core-switch-execution',
  entities: [Todo],
  sync: { local: { adapter: 'noop' }, type: SyncType.None }
});
rx.schemaManager.init();
rx.entityManager.init();

describe('execute_switch_actions', () => {
  it('只执行结构化 statements，并合并多条 SELECT 结果', async () => {
    const metadata = getEntityMetadata(Todo);
    const calls: Array<{ sql: string; params?: SQLiteCompatibleType[] }> = [];
    const client = {
      execute: async (sql: string, params?: SQLiteCompatibleType[]) => {
        calls.push({ sql, params });
        if (sql === 'SELECT first') {
          return successResult(sql, 1, [{ columns: ['marker'], rows: [['first']] }]);
        }
        if (sql === 'SELECT second') {
          return successResult(sql, 2, [{ columns: ['marker'], rows: [['second']] }]);
        }
        return successResult(sql, 1);
      }
    } as unknown as SqliteClientLike;

    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      transaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      runInTransaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      encryptionContext: { keyring: null, namespace: 'execute-review' },
      rx: {
        config: rx.config,
        entityManager: rx.entityManager,
        dispatchEvent: () => undefined
      }
    } as unknown as AiaoRxAdapterSqliteBase;

    const itemBase = {
      metadata,
      ids: new Set<string>(),
      changes: new Map(),
      statements: [
        { sql: 'WRITE one ?', params: ['one'] },
        { sql: 'WRITE two ?', params: ['two'] }
      ]
    };
    const updateItem = {
      ...itemBase,
      selectStatements: [
        { sql: 'SELECT first', params: ['first-param'] },
        { sql: 'SELECT second', params: ['second-param'] }
      ]
    };
    const switchAction = {
      target,
      deletes: [{ ...itemBase, ids: new Set(['one', 'two']), selectStatements: [{ sql: 'SELECT gone', params: [] }] }],
      inserts: [],
      updates: [updateItem]
    } as unknown as SwitchVersionSqlResult;

    await execute_switch_actions(adapter, switchAction);

    expect(calls).toEqual([
      { sql: 'SELECT gone', params: [] },
      { sql: 'WRITE one ?', params: ['one'] },
      { sql: 'WRITE two ?', params: ['two'] },
      { sql: 'WRITE one ?', params: ['one'] },
      { sql: 'WRITE two ?', params: ['two'] },
      { sql: 'SELECT first', params: ['first-param'] },
      { sql: 'SELECT second', params: ['second-param'] }
    ]);
    expect(updateItem.successResults).toEqual({
      sql: 'SELECT first\nSELECT second',
      rowsAffected: 3,
      elapsed: 2,
      results: [
        { columns: ['marker'], rows: [['first']] },
        { columns: ['marker'], rows: [['second']] }
      ]
    });
  });

  it('UPDATE 事件使用 changes 中的精准 patch，而不是整行实体', async () => {
    const metadata = getEntityMetadata(Todo);
    const dispatched: unknown[] = [];
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      encryptionContext: { keyring: null, namespace: 'event-review' },
      cacheRowIdEntity: () => undefined,
      rx: {
        config: rx.config,
        entityManager: rx.entityManager,
        dispatchEvent: (event: unknown) => dispatched.push(event)
      }
    } as unknown as AiaoRxAdapterSqliteBase;

    const id = 'todo-event';
    const switchAction = {
      target,
      deletes: [],
      inserts: [],
      updates: [
        {
          metadata,
          ids: new Set([id]),
          statements: [],
          sql: '',
          changes: new Map([
            [
              id,
              {
                patch: { title: 'new title' },
                inversePatch: { title: 'old title' }
              }
            ]
          ]),
          successResults: successResult('SELECT todo', 0, [
            {
              columns: ['id', 'title', 'completed'],
              rows: [[id, 'new title', 0]]
            }
          ])
        }
      ]
    } as unknown as SwitchVersionSqlResult;

    await dispatch_switch_events(adapter, switchAction);

    expect(dispatched).toHaveLength(1);
    const event = dispatched[0] as { entities: Array<{ patch: Record<string, unknown> }> };
    expect(event.entities[0]?.patch).toEqual({ title: 'new title' });
    expect(event.entities[0]?.patch).not.toHaveProperty('id');
    expect(event.entities[0]?.patch).not.toHaveProperty('completed');
    expect(event.entities[0]?.patch).not.toHaveProperty('createdAt');
    expect(event.entities[0]?.patch).not.toHaveProperty('updatedAt');
  });

  // SQLC-019：撤销删除 / 分支切换复活一行时，恢复 INSERT 命中的是缓存里那个
  // 仍标着 removed=true、字段停在删除前快照的旧引用。数据库已经是权威，
  // 必须像 UPDATE 路径一样 forcedUpdate 全量 hydrate（含 origin），否则 UI 继续显示旧数据。
  it('恢复 INSERT 全量刷新缓存实体的字段与 origin', async () => {
    const metadata = getEntityMetadata(Todo);
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      encryptionContext: { keyring: null, namespace: 'restore-insert-review' },
      cacheRowIdEntity: () => undefined,
      rx: {
        config: rx.config,
        entityManager: rx.entityManager,
        dispatchEvent: () => undefined
      }
    } as unknown as AiaoRxAdapterSqliteBase;

    const id = 'todo-restore-insert';
    // 删除前的缓存快照：标题是旧值，状态已被 remove_entity_ids_from_cache 打成 removed
    const cached = rx.entityManager.createEntityRef(
      Todo,
      {
        id,
        title: 'stale-title',
        completed: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z')
      } as EntityUpdateData<typeof Todo>,
      { local: true, modified: false }
    );
    const status = getEntityStatus(cached);
    status.removed = true;
    status.local = false;

    const switchAction = {
      target,
      deletes: [],
      inserts: [
        {
          metadata,
          ids: new Set([id]),
          statements: [],
          sql: '',
          changes: new Map([[id, { patch: { title: 'restored-title' }, inversePatch: null }]]),
          successResults: successResult('SELECT restore', 0, [
            {
              columns: ['id', 'title', 'completed', 'createdAt', 'updatedAt'],
              rows: [[id, 'restored-title', 1, '2026-01-01T00:00:00.000Z', '2026-01-03T00:00:00.000Z']]
            }
          ])
        }
      ],
      updates: []
    } as unknown as SwitchVersionSqlResult;

    await dispatch_switch_events(adapter, switchAction);

    expect(cached.title).toBe('restored-title');
    expect(cached.completed).toBe(true);
    // origin 必须跟着走，否则下一次 patch 计算会把「恢复」当成本地未保存修改重新写库
    expect((status.origin as { title?: string; completed?: boolean }).title).toBe('restored-title');
    expect((status.origin as { title?: string; completed?: boolean }).completed).toBe(true);
    expect(status.removed).toBe(false);
    expect(status.local).toBe(true);
    expect(status.modified).toBe(false);
  });

  it('bigint id 的删除、创建和更新事件使用 typed change key', async () => {
    const metadata = getEntityMetadata(Todo);
    const dispatched: unknown[] = [];
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      encryptionContext: { keyring: null, namespace: 'typed-event-review' },
      cacheRowIdEntity: () => undefined,
      rx: {
        config: rx.config,
        entityManager: rx.entityManager,
        dispatchEvent: (event: unknown) => dispatched.push(event)
      }
    } as unknown as AiaoRxAdapterSqliteBase;
    const id = 9_007_199_254_740_993n;
    const switchAction = {
      target,
      deletes: [
        {
          metadata,
          ids: new Set([id]),
          statements: [],
          sql: '',
          changes: new Map([[id, { patch: null, inversePatch: { title: 'deleted' } }]]),
          successResults: successResult('SELECT delete', 0, [
            { columns: ['id', 'title', 'completed'], rows: [[id, 'stored delete', 0]] }
          ])
        }
      ],
      inserts: [
        {
          metadata,
          ids: new Set([id]),
          statements: [],
          sql: '',
          changes: new Map([[id, { patch: { title: 'inserted' }, inversePatch: null }]]),
          successResults: successResult('SELECT insert', 0, [
            { columns: ['id', 'title', 'completed'], rows: [[id, 'stored insert', 0]] }
          ])
        }
      ],
      updates: [
        {
          metadata,
          ids: new Set([id]),
          statements: [],
          sql: '',
          changes: new Map([[id, { patch: { title: 'updated' }, inversePatch: { title: 'inserted' } }]]),
          successResults: successResult('SELECT update', 0, [
            { columns: ['id', 'title', 'completed'], rows: [[id, 'stored update', 1]] }
          ])
        }
      ]
    } as unknown as SwitchVersionSqlResult;

    await dispatch_switch_events(adapter, switchAction);

    expect(dispatched).toHaveLength(3);
    // 删除用删之前库里的那一行，不用历史里的前像
    expect((dispatched[0] as { entities: Array<{ inversePatch: object }> }).entities[0]).toMatchObject({
      id,
      inversePatch: { id, title: 'stored delete', completed: false }
    });
    expect((dispatched[1] as { entities: Array<{ patch: object }> }).entities[0]?.patch).toEqual({
      title: 'inserted'
    });
    expect((dispatched[2] as { entities: Array<{ patch: object }> }).entities[0]?.patch).toEqual({
      title: 'updated'
    });
  });

  describe('删除事件只认删之前库里有的行', () => {
    const dispatchRemoval = async (item: Record<string, unknown>) => {
      const dispatched: Array<{ entities: Array<Record<string, unknown>> }> = [];
      const adapter = {
        tableSet: WorktreeTableSet.MAIN,
        encryptionContext: { keyring: null, namespace: 'removal-review' },
        rx: {
          config: rx.config,
          entityManager: rx.entityManager,
          dispatchEvent: (event: never) => dispatched.push(event)
        }
      } as unknown as AiaoRxAdapterSqliteBase;
      const removal = { metadata: getEntityMetadata(Todo), statements: [], ...item };
      await dispatch_switch_events(adapter, {
        target,
        deletes: [removal],
        inserts: [],
        updates: []
      } as unknown as SwitchVersionSqlResult);
      return dispatched.flatMap(({ entities }) => entities.map(({ id, inversePatch }) => [id, inversePatch]));
    };
    const listed = { patch: null, inversePatch: { title: '历史里的' } };
    const stored = (rows: SQLiteCompatibleType[][], columns = ['id', 'title']) =>
      successResult('SELECT', 0, [{ columns, rows }]);

    it('清单里有、库里没有的行不发事件，一行都没有时整个不发', async () => {
      const ids = new Set(['gone', 'here']);
      const changes = new Map([...ids].map(id => [id, listed]));
      expect(await dispatchRemoval({ ids, changes, successResults: stored([['here', '库里的']]) })).toEqual([
        ['here', { id: 'here', title: '库里的' }]
      ]);
      expect(await dispatchRemoval({ ids, changes, successResults: stored([]) })).toEqual([]);
    });

    it('清单里的 id 是字符串、库里是整数（远端日志就是这样）：事件带库里的 id', async () => {
      const changes = new Map([['42', listed]]);
      expect(
        await dispatchRemoval({ ids: new Set(['42']), changes, successResults: stored([[42, '库里的']]) })
      ).toEqual([[42, { id: 42, title: '库里的' }]]);
    });

    it('没读过库，或读到的行认不出主键：照常报错', async () => {
      const item = { ids: new Set(['here']), changes: new Map([['here', listed]]) };
      await expect(dispatchRemoval(item)).rejects.toThrow(/has not been executed/);
      await expect(dispatchRemoval({ ...item, successResults: stored([['库里的']], ['title']) })).rejects.toThrow(
        /Missing DELETE inverse patch/
      );
    });
  });

  it('禁用触发器但读不到当前分支时应抛出，不提交无触发器的库', async () => {
    const calls: string[] = [];
    const client = {
      execute: async (sql: string) => {
        calls.push(sql);
        // 无当前分支：SELECT 返回空行
        return successResult(sql, 0, [{ columns: ['id'], rows: [] }]);
      }
    } as unknown as SqliteClientLike;
    const internalQuery = vi.fn(async () => successResult('internal'));
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      transaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      runInTransaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      internalQuery,
      encryptionContext: { keyring: null, namespace: 'empty-review' },
      rx: {
        config: { entities: [] },
        dispatchEvent: () => undefined
      }
    } as unknown as AiaoRxAdapterSqliteBase;

    await expect(execute_switch_actions(adapter, emptySwitchAction(), true)).rejects.toThrow(
      /currentBranch is undefined/
    );

    // 仅探测当前分支（activated + main 回退），随后失败回滚而不是静默提交
    expect(calls).toHaveLength(2);
    expect(calls.every(sql => sql.startsWith('SELECT '))).toBe(true);
    expect(internalQuery).not.toHaveBeenCalled();
  });

  it('禁用触发器时照样写 localChanges：信封原样写下、明文拒绝，并在受保护事务中重建当前分支触发器', async () => {
    const encryptedMetadata = transitionMetadata({
      name: 'SecretEntity',
      namespace: 'secure',
      tableName: 'secret_entity',
      properties: [
        { name: 'id', type: PropertyType.string, primary: true },
        { name: 'plain', type: PropertyType.string },
        {
          name: 'secret',
          columnName: 'secret_ciphertext',
          type: PropertyType.string,
          encrypted: true
        }
      ]
    });
    const plainMetadata = transitionMetadata({
      name: 'PlainEntity',
      namespace: 'secure',
      properties: [
        { name: 'id', type: PropertyType.string, primary: true },
        { name: 'plain', type: PropertyType.string }
      ]
    });
    const encrypt = vi.fn(async () => '1|AGCM256|encrypted');
    const keyring = { encrypt } as unknown as Keyring;
    const calls: string[] = [];
    const client = {
      execute: async (sql: string) => {
        calls.push(sql);
        // 分支探测：activated 命中 feature
        if (sql.startsWith('SELECT ') && sql.includes('activated')) {
          return successResult(sql, 1, [{ columns: ['id'], rows: [['feature']] }]);
        }
        return successResult(sql);
      }
    } as unknown as SqliteClientLike;
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      transaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      runInTransaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) => run(client),
      encryptionContext: { keyring, namespace: 'secure' },
      rx: {
        config: { entities: [Todo] },
        schemaManager: {
          getEntityMetadata: (entity: string) => {
            if (entity === 'SecretEntity') return encryptedMetadata;
            if (entity === 'PlainEntity') return plainMetadata;
            return undefined;
          }
        },
        dispatchEvent: () => undefined
      }
    } as unknown as AiaoRxAdapterSqliteBase;
    const localChanges = [
      createLocalChange({ transactionId: 'tx-1', remoteId: 'remote-1' }),
      createLocalChange({ entityId: 'secret-2', patch: null, inversePatch: null }),
      createLocalChange({
        entity: 'PlainEntity',
        entityId: 'plain-1',
        patch: { plain: 'plain' },
        inversePatch: null
      }),
      createLocalChange({
        entity: 'MissingEntity',
        entityId: 'missing-1',
        patch: { plain: 'missing' },
        inversePatch: null
      })
    ];

    await execute_switch_actions(adapter, emptySwitchAction(), true, localChanges);

    const localChangesSql = calls.find(sql => sql.startsWith('INSERT INTO "rx$rx_change"'));
    expect(localChangesSql).toBeDefined();
    expect(localChangesSql).toContain(envelopeOf('next'));
    expect(localChangesSql).toContain(envelopeOf('previous'));
    expect(localChangesSql).toContain('visible');
    expect(localChangesSql).toContain('NULL');
    expect(encrypt).not.toHaveBeenCalled();
    // 触发器按当前分支（feature）重挂；分支表不写（US-314 B1.3）
    expect(calls.some(sql => sql.includes('CREATE TRIGGER') && sql.includes(`'feature'`))).toBe(true);
    expect(calls.some(sql => sql.includes('UPDATE "rx$rx_branch"'))).toBe(false);

    const plaintext = createLocalChange({ patch: { secret: 'top-secret' } } as unknown as Partial<LocalChange>);
    await expect(execute_switch_actions(adapter, emptySwitchAction(), true, [plaintext])).rejects.toThrow(
      'secret_entity.secret_ciphertext 要原样写下信封，拿到的却是明文'
    );
    expect(calls.join('\n')).not.toContain('top-secret');
  });

  it('派发事件时覆盖缺失 change 与缺失 SELECT 结果：删除不看 change，创建和更新退回库里的行', async () => {
    const metadata = getEntityMetadata(Todo);
    const dispatched: unknown[] = [];
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      encryptionContext: { keyring: null, namespace: 'event-fallback-review' },
      cacheRowIdEntity: () => undefined,
      rx: {
        config: rx.config,
        entityManager: rx.entityManager,
        dispatchEvent: (event: unknown) => dispatched.push(event)
      }
    } as unknown as AiaoRxAdapterSqliteBase;
    const switchAction = {
      target,
      deletes: [
        {
          metadata,
          ids: new Set(['delete-with-change', 'delete-without-change']),
          statements: [],
          sql: '',
          changes: new Map([['delete-with-change', { patch: null, inversePatch: { title: 'listed title' } }]]),
          successResults: successResult('SELECT deletes', 0, [
            {
              columns: ['id', 'title'],
              rows: [
                ['delete-with-change', 'stored title'],
                ['delete-without-change', 'another title']
              ]
            }
          ])
        }
      ],
      inserts: [
        { metadata, ids: new Set(), statements: [], sql: '', changes: new Map() },
        {
          metadata,
          ids: new Set(['insert-with-change', 'insert-without-change']),
          statements: [],
          sql: '',
          changes: new Map([['insert-with-change', { patch: { title: 'precise title' }, inversePatch: null }]]),
          successResults: successResult('SELECT inserts', 0, [
            {
              columns: ['id', 'title', 'completed'],
              rows: [
                ['insert-with-change', 'stored title', 0],
                ['insert-without-change', 'fallback title', 1]
              ]
            }
          ])
        }
      ],
      updates: [
        { metadata, ids: new Set(), statements: [], sql: '', changes: new Map() },
        {
          metadata,
          ids: new Set(['update-without-change']),
          statements: [],
          sql: '',
          changes: new Map(),
          successResults: successResult('SELECT update', 0, [
            {
              columns: ['id', 'title', 'completed'],
              rows: [['update-without-change', 'fallback update', 1]]
            }
          ])
        }
      ]
    } as unknown as SwitchVersionSqlResult;

    await dispatch_switch_events(adapter, switchAction);

    expect(dispatched).toHaveLength(3);
    const deleteEvent = dispatched[0] as {
      entities: Array<{ inversePatch: Record<string, unknown> }>;
    };
    expect(deleteEvent.entities.map(entity => entity.inversePatch['title'])).toEqual(['stored title', 'another title']);
    const insertEvent = dispatched[1] as {
      entities: Array<{ patch: Record<string, unknown> }>;
    };
    expect(insertEvent.entities[0]?.patch).toEqual({ title: 'precise title' });
    expect(insertEvent.entities[1]?.patch).toMatchObject({
      id: 'insert-without-change',
      title: 'fallback title',
      completed: true
    });
    const updateEvent = dispatched[2] as {
      entities: Array<{ patch: Record<string, unknown>; inversePatch: Record<string, unknown> }>;
    };
    expect(updateEvent.entities[0]?.patch).toMatchObject({
      id: 'update-without-change',
      title: 'fallback update',
      completed: true
    });
    expect(updateEvent.entities[0]?.inversePatch).toEqual({});
  });
});
