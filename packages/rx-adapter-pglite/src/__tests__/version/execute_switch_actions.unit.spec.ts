import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const {
  removeAllTriggersSqlMock,
  generateBranchTriggerSqlMock,
  getEntityObjectFromResultMock,
  removeEntityIdsFromCacheMock,
  transactionPgliteResultMock
} = vi.hoisted(() => ({
  removeAllTriggersSqlMock: vi.fn(),
  generateBranchTriggerSqlMock: vi.fn(),
  getEntityObjectFromResultMock: vi.fn(),
  removeEntityIdsFromCacheMock: vi.fn(),
  transactionPgliteResultMock: vi.fn()
}));

vi.mock('../../table/remove_trigger_sql.js', () => ({
  default: (...args: unknown[]) => removeAllTriggersSqlMock(...args)
}));
// 只给重挂触发器那一个：关触发器的路径若又回去调整段切分支（会顺手写分支表），这里就是 not a function
vi.mock('../../version/switch_branch.js', () => ({
  generateBranchTriggerSql: (...args: unknown[]) => generateBranchTriggerSqlMock(...args)
}));
vi.mock('../../pglite.utils.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../pglite.utils.js')>();
  return {
    ...actual,
    getEntityObjectFromResult: (...args: unknown[]) => getEntityObjectFromResultMock(...args)
  };
});
vi.mock('../../transaction_pglite_result.js', () => ({
  remove_entity_ids_from_cache: (...args: unknown[]) => removeEntityIdsFromCacheMock(...args),
  transaction_pglite_result: (...args: unknown[]) => transactionPgliteResultMock(...args)
}));

import {
  AiaoRx,
  AiaoRxBranch,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  getEntityMetadata,
  SyncType,
  WorktreeTableSet,
  type AiaoRxEntityId,
  type IAiaoRxAdapter
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { getTableNameByMetadata } from '../../table-name-resolver.js';
import { dispatch_switch_events, execute_switch_actions } from '../../version/execute_switch_actions.js';
import type { SwitchVersionSqlResult } from '../../version/switch-result.interface.js';

const metadata = getEntityMetadata(Todo);
const target: SwitchVersionSqlResult['target'] = {
  tableSet: WorktreeTableSet.MAIN,
  includesCascades: false,
  schema: () => [metadata]
};

/**
 * 分支表的物理名，向生产元数据现问。
 *
 * 替身靠它认出「重挂触发器前的那次分支读」。写死 `'rx_branch'` 的话，改了 `@Entity` 的
 * `tableName` 之后替身会安静地退回 `rows: []`，而 `readCurrentBranchId` 的 fail-fast 抛出来
 * 的是「currentBranch is undefined」——读起来像生产缺陷，其实是替身过期了。
 */
const BRANCH_TABLE = getTableNameByMetadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);

const baseAction = (overrides: Record<string, unknown> = {}) => ({
  metadata,
  ids: new Set<string | number>(['t1']),
  changes: new Map([
    [
      't1',
      {
        patch: { id: 't1', title: 'x' },
        inversePatch: { id: 't1', title: 'old' }
      }
    ]
  ]),
  sql: 'SELECT 1',
  params: [] as unknown[],
  successResults: { rows: [{ id: 't1' }], affectedRows: 1, fields: [] },
  ...overrides
});

describe('execute_switch_actions unit edges', () => {
  // `getEntityType(metadata)` 读的 ENTITY_TYPE 反向引用是 `EntityManager.init()` 写上去的，
  // 装饰器阶段没有（装饰器返回的是子类，那时还不知道最终注册进来的是哪一个）。
  // 这个 spec 原本从不 init，metadata 上就没有反向引用 —— 旧实现把它当 `undefined` 一路带下去，
  // 现在 `getEntityType` fail-fast，缺的这一步就显形了。补一次最小 init（不连适配器）。
  beforeAll(() => {
    const rx = new AiaoRx({
      dbName: 'execute-switch-actions-unit',
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    // 桩必须带 `getRepository`：init 之后的订阅链会去取仓库，缺了会冒出 unhandled error。
    rx.adapter(
      'pglite',
      () =>
        ({
          getRepository: () => ({
            find: async () => [],
            count: async () => 0,
            create: async () => undefined,
            update: async () => undefined,
            remove: async () => undefined
          })
        }) as unknown as IAiaoRxAdapter
    );
    rx.init();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const makeAdapter = () => {
    const dispatchEvent = vi.fn();
    const adapter = {
      tableSet: WorktreeTableSet.MAIN,
      transaction: vi.fn(async (fn: () => Promise<void>) => {
        await fn();
      }),
      // execute_switch_actions 改走 runInTransaction（已在事务中就复用当前事务）。
      // C2 起回调收到 executor，而 execute_switch_actions 用的是 `executor.adapter`
      // （事务作用域门面）—— 不能再用闭包里的 adapter，否则翻转后会排在自己身后挂死。
      // 替身把它指回本 mock adapter，因此下面对 adapter.query 的断言语义不变。
      runInTransaction: vi.fn(async (fn: (executor: { adapter: unknown }) => Promise<void>) => {
        await fn({ adapter });
      }),
      // rows 显式声明元素类型：默认从 [] 推出 never[]，用例里的 mockResolvedValueOnce 就塞不进行数据
      query: vi.fn(
        async (sql: string): Promise<{ rows: Record<string, unknown>[]; affectedRows: number; fields: unknown[] }> =>
          // 重挂触发器要的分支 id 现在经**本事务**读（见 read_current_branch_id.ts），
          // 不再走 versionManager —— 替身因此必须回答这条 SELECT，否则 fail-fast 会直接抛。
          sql.includes(BRANCH_TABLE) ?
            { rows: [{ id: 'main' }], affectedRows: 0, fields: [] }
          : { rows: [], affectedRows: 0, fields: [] }
      ),
      rx: {
        // 留着是为了断言它**没**被调：那次调用正是 C2 下的自死锁源头（外层事务占着并发度 1 的
        // 槽位，仓库读再入队等于排在自己身后），它一旦回来这条替身会立刻让用例变红。
        versionManager: {
          getCurrentBranch: vi.fn(async () => ({ id: 'main' }))
        },
        dispatchEvent
      },
      encryptionContext: undefined
    };
    return adapter;
  };

  it('disableTriggers removes then reinstalls branch triggers', async () => {
    removeAllTriggersSqlMock.mockReturnValue('DROP TRIGGER...');
    generateBranchTriggerSqlMock.mockReturnValue('CREATE TRIGGER...');

    const adapter = makeAdapter();
    const switchAction: SwitchVersionSqlResult = { target, deletes: [], inserts: [], updates: [] };

    await execute_switch_actions(adapter as never, switchAction, undefined, true);

    expect(adapter.runInTransaction).toHaveBeenCalledTimes(1);
    expect(removeAllTriggersSqlMock).toHaveBeenCalledWith(adapter, WorktreeTableSet.MAIN);
    expect(adapter.query).toHaveBeenCalledWith('DROP TRIGGER...');
    expect(
      adapter.rx.versionManager.getCurrentBranch,
      '分支 id 又走回了 versionManager：外层已开事务时这一读会排在自己身后永久挂起'
    ).not.toHaveBeenCalled();
    expect(adapter.query).toHaveBeenCalledWith(expect.stringContaining(BRANCH_TABLE), undefined);
    // 按本实例这套表、当前分支只重挂触发器，分支表不写（US-314 B1.3）
    expect(generateBranchTriggerSqlMock).toHaveBeenCalledWith(adapter, WorktreeTableSet.MAIN, 'main');
    expect(adapter.query).toHaveBeenCalledWith('CREATE TRIGGER...');
  });

  it('disableTriggers skips remove when SQL is empty', async () => {
    removeAllTriggersSqlMock.mockReturnValue('');
    generateBranchTriggerSqlMock.mockReturnValue('CREATE TRIGGER...');

    const adapter = makeAdapter();
    await execute_switch_actions(adapter as never, { target, deletes: [], inserts: [], updates: [] }, undefined, true);

    // 两次：读分支 id + 重挂触发器。空的 DROP 一次都不该下发。
    expect(adapter.query).toHaveBeenCalledTimes(2);
    expect(adapter.query).not.toHaveBeenCalledWith('');
    expect(adapter.query).toHaveBeenCalledWith('CREATE TRIGGER...');
  });

  it('executes delete/insert/update SQL inside transaction', async () => {
    const adapter = makeAdapter();
    adapter.query
      .mockResolvedValueOnce({ rows: [{ id: 't1' }], affectedRows: 1, fields: [] })
      .mockResolvedValueOnce({ rows: [{ id: 't1' }], affectedRows: 1, fields: [] })
      .mockResolvedValueOnce({ rows: [{ id: 't1' }], affectedRows: 1, fields: [] });
    getEntityObjectFromResultMock.mockResolvedValue({ id: 't1', title: 'from-db' });
    transactionPgliteResultMock
      .mockResolvedValueOnce([{ id: 't1', createdAt: new Date('2020-01-01') }])
      .mockResolvedValueOnce([{ id: 't1', updatedAt: new Date('2020-01-02') }]);

    const switchAction = {
      target,
      deletes: [baseAction({ sql: 'DELETE FROM t', params: [['t1']] })],
      inserts: [baseAction({ sql: 'INSERT INTO t' })],
      updates: [baseAction({ sql: 'UPDATE t' })]
    };

    await execute_switch_actions(adapter as never, switchAction as never);

    // 走 runInTransaction：调用方已开事务时复用当前事务，否则它内部再开
    expect(adapter.runInTransaction).toHaveBeenCalled();
    expect(adapter.query).toHaveBeenCalledWith('DELETE FROM t', [['t1']]);
    expect(adapter.query).toHaveBeenCalledWith('INSERT INTO t');
    expect(adapter.query).toHaveBeenCalledWith('UPDATE t');
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalRemovedEvent));
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalCreatedEvent));
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalUpdatedEvent));
  });

  it('dispatch insert/update events throw when change map misses id', async () => {
    const adapter = makeAdapter();
    transactionPgliteResultMock.mockResolvedValue([{ id: 't1' }]);
    const action = baseAction({ changes: new Map() }) as never;
    for (const actions of [{ inserts: [action] }, { updates: [action] }]) {
      await expect(
        dispatch_switch_events(adapter as never, { target, deletes: [], inserts: [], updates: [], ...actions })
      ).rejects.toThrow(/Missing switch change/);
    }
  });

  it('dispatch delete skips ids that had no row in the database', async () => {
    getEntityObjectFromResultMock.mockResolvedValue({ id: 't1', title: 'from-db' });
    const adapter = makeAdapter();
    const absent = { patch: null, inversePatch: null };
    const partly = baseAction({
      ids: new Set(['gone', 't1']),
      changes: new Map([
        ['gone', absent],
        ['t1', absent]
      ])
    });
    const wholly = baseAction({
      ids: new Set(['gone']),
      changes: new Map([['gone', { patch: null, inversePatch: { id: 'gone', title: 'from-history' } }]]),
      successResults: { rows: [], affectedRows: 0, fields: [] }
    });

    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [wholly as never, partly as never],
      inserts: [],
      updates: []
    });

    expect(removeEntityIdsFromCacheMock.mock.calls.map(([, , ids]) => ids)).toEqual([['t1']]);
    const events = adapter.rx.dispatchEvent.mock.calls.map(([event]) => event as EntityLocalRemovedEvent);
    expect(events.map(({ entities }) => entities.map(({ id }) => id))).toEqual([['t1']]);
  });

  it('dispatch delete events throw when inverse patch is missing', async () => {
    getEntityObjectFromResultMock.mockResolvedValue({ title: 'no-id' });
    const adapter = makeAdapter();
    const action = baseAction({
      changes: new Map([['t1', { patch: { id: 't1' }, inversePatch: null }]]),
      successResults: { rows: [{ id: 't1' }], affectedRows: 1, fields: [] }
    });
    await expect(
      dispatch_switch_events(adapter as never, {
        target,
        deletes: [action as never],
        inserts: [],
        updates: []
      })
    ).rejects.toThrow(/Missing DELETE inverse patch/);
  });

  it('dispatch insert/update events and throw when results not executed', async () => {
    const adapter = makeAdapter();
    transactionPgliteResultMock
      .mockResolvedValueOnce([{ id: 't1', createdAt: new Date('2020-01-01') }])
      .mockResolvedValueOnce([{ id: 't1', updatedAt: new Date('2020-01-02') }]);

    const insert = baseAction({
      changes: new Map([['t1', { patch: { id: 't1', title: 'n' }, inversePatch: null }]])
    });
    const update = baseAction();
    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [],
      inserts: [insert as never],
      updates: [update as never]
    });

    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalCreatedEvent));
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalUpdatedEvent));

    await expect(
      dispatch_switch_events(adapter as never, {
        target,
        deletes: [baseAction({ successResults: undefined }) as never],
        inserts: [],
        updates: []
      })
    ).rejects.toThrow(/has not been executed/);
  });

  it('dispatch delete uses returned inverse when change inversePatch is null', async () => {
    getEntityObjectFromResultMock.mockResolvedValue({ id: 't1', title: 'from-db' });
    const adapter = makeAdapter();
    const action = baseAction({
      changes: new Map([['t1', { patch: { id: 't1' }, inversePatch: null }]])
    });

    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [action as never],
      inserts: [],
      updates: []
    });

    expect(removeEntityIdsFromCacheMock).toHaveBeenCalled();
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalRemovedEvent));
  });

  it('dispatch delete prefers the returned row over the history inversePatch', async () => {
    getEntityObjectFromResultMock.mockResolvedValue({ id: 't1', title: 'from-db' });
    const adapter = makeAdapter();
    const action = baseAction({
      changes: new Map([['t1', { patch: { id: 't1' }, inversePatch: { id: 't1', title: 'from-history' } }]])
    });

    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [action as never],
      inserts: [],
      updates: []
    });

    const event = adapter.rx.dispatchEvent.mock.calls[0]?.[0] as EntityLocalRemovedEvent;
    expect(event.entities.map(entity => [entity.id, entity.inversePatch?.['title']])).toEqual([['t1', 'from-db']]);
  });

  it('keeps number and bigint returned rows distinct when building DELETE inverse patches', async () => {
    getEntityObjectFromResultMock.mockImplementation(async (_metadata: unknown, row: Record<string, unknown>) => row);
    const adapter = makeAdapter();
    const action = baseAction({
      ids: new Set([1, 1n]),
      changes: new Map<AiaoRxEntityId, { patch: null; inversePatch: null }>([
        [1, { patch: null, inversePatch: null }],
        [1n, { patch: null, inversePatch: null }]
      ]),
      successResults: {
        rows: [
          { id: 1, title: 'number' },
          { id: 1n, title: 'bigint' }
        ],
        affectedRows: 2,
        fields: []
      }
    });

    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [action as never],
      inserts: [],
      updates: []
    });

    const event = adapter.rx.dispatchEvent.mock.calls[0]?.[0] as EntityLocalRemovedEvent;
    expect(event.entities.map(entity => [entity.id, entity.inversePatch?.['title']])).toEqual([
      [1, 'number'],
      [1n, 'bigint']
    ]);
  });

  it('insert/update recordAt falls back when timestamps missing; affectedRows falls back', async () => {
    const adapter = makeAdapter();
    transactionPgliteResultMock
      .mockResolvedValueOnce([{ id: 't1' }]) // 没有 createdAt
      .mockResolvedValueOnce([{ id: 't1' }]); // 没有 updatedAt/createdAt

    const insert = baseAction({
      changes: new Map([['t1', { patch: { id: 't1', title: 'n' }, inversePatch: null }]]),
      successResults: { rows: [{ id: 't1' }], fields: [] } // 没有 affectedRows
    });
    const update = baseAction({
      changes: new Map([
        [
          't1',
          {
            patch: { id: 't1', title: 'u' },
            inversePatch: { id: 't1', title: 'old' }
          }
        ]
      ]),
      successResults: { rows: [{ id: 't1' }], fields: [] }
    });

    await dispatch_switch_events(adapter as never, {
      target,
      deletes: [],
      inserts: [insert as never],
      updates: [update as never]
    });

    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalCreatedEvent));
    expect(adapter.rx.dispatchEvent).toHaveBeenCalledWith(expect.any(EntityLocalUpdatedEvent));

    const created = adapter.rx.dispatchEvent.mock.calls.find(
      ([event]) => event instanceof EntityLocalCreatedEvent
    )?.[0] as EntityLocalCreatedEvent;
    const updated = adapter.rx.dispatchEvent.mock.calls.find(
      ([event]) => event instanceof EntityLocalUpdatedEvent
    )?.[0] as EntityLocalUpdatedEvent;
    expect(created.entities[0]?.recordAt).toBeInstanceOf(Date);
    expect(updated.entities[0]?.recordAt).toBeInstanceOf(Date);
  });

  it('requirePatch throws for missing INSERT/UPDATE patches', async () => {
    const adapter = makeAdapter();
    transactionPgliteResultMock
      .mockResolvedValueOnce([{ id: 't1', createdAt: new Date() }])
      .mockResolvedValueOnce([{ id: 't1', updatedAt: new Date() }]);

    await expect(
      dispatch_switch_events(adapter as never, {
        target,
        deletes: [],
        inserts: [
          baseAction({
            changes: new Map([['t1', { patch: null, inversePatch: null }]])
          }) as never
        ],
        updates: []
      })
    ).rejects.toThrow(/Missing INSERT patch/);

    await expect(
      dispatch_switch_events(adapter as never, {
        target,
        deletes: [],
        inserts: [],
        updates: [
          baseAction({
            changes: new Map([['t1', { patch: { id: 't1' }, inversePatch: null }]])
          }) as never
        ]
      })
    ).rejects.toThrow(/Missing UPDATE inverse patch/);
  });
});
