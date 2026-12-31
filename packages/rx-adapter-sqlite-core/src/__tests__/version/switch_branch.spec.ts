import {
  AiaoRx,
  AiaoRxUniqueHandoverError,
  AiaoRxUniqueViolationError,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  NO_COLUMN_DEFAULTS,
  SyncType,
  WorktreeBranchHeldError,
  WorktreeTableSet,
  type AiaoRxEntityLocalUpdatedEventData,
  type EntityType,
  type SwitchBranchOptions,
  type SwitchVersionActions
} from '@aiao/rx';
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { AiaoRxAdapterSqliteBase, SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SQLiteCompatibleType, SqliteSuccessResult } from '../../sqlite-core.interface.js';
import { SQLITE_NOW_ISO_SQL } from '../../sqlite-core.utils.js';
import { generateSwitchBranchSql, switch_branch } from '../../version/switch_branch.js';
import { Todo } from '../fixtures/Todo.js';

const rx = new AiaoRx({
  dbName: 'sqlite-core-switch-branch',
  entities: [Todo],
  sync: { local: { adapter: 'noop' }, type: SyncType.None }
});
rx.schemaManager.init();
rx.entityManager.init();

const successResult = (
  sql: string,
  rowsAffected = 0,
  results: SqliteSuccessResult['results'] = []
): SqliteSuccessResult => ({ sql, rowsAffected, elapsed: 1, results });

interface ExecutedCall {
  sql: string;
  params?: SQLiteCompatibleType[];
}

interface SwitchAdapterOptions {
  /** 「点亮目标分支」那条 UPDATE 返回的行 */
  branchRows?: SQLiteCompatibleType[][];
  /** 「熄灭旧 active 行」那条 UPDATE 返回的行 */
  deactivateRows?: SQLiteCompatibleType[][];
  /** 分支切换 UPDATE 语句返回 undefined（覆盖 branchSwitchResult 缺失分支） */
  branchResultUndefined?: boolean;
  /** SQL 包含该片段时抛错 */
  failOn?: string;
  /** `failOn` 命中时抛什么 */
  failWith?: Error;
  /** 目标分支此刻的 `activeKey`；不给就是没人持有 */
  targetActiveKey?: string | null;
  /** 「当前分支」那次读的答案（省略 branchId 时用）；不给就是 main */
  currentBranchId?: string;
  /** 覆盖 config.entities */
  entities?: EntityType[];
}

const branchColumns = ['__rowid', 'id', 'activated', 'local', 'remote', 'createdAt', 'updatedAt'];

const createSwitchAdapter = (options: SwitchAdapterOptions = {}) => {
  const calls: ExecutedCall[] = [];
  const dispatched: unknown[] = [];
  const client = {
    execute: async (sql: string, params?: SQLiteCompatibleType[]) => {
      calls.push({ sql, params });
      if (options.failOn && sql.includes(options.failOn)) {
        throw options.failWith ?? new Error('boom');
      }
      // 熄灭与点亮是两条独立的 execute，桩要分别作答：两条都回同一批行的话，
      // 「两侧的行都进事件派发」这一点就成了桩的巧合，而不是被测代码的行为。
      if (sql.includes('UPDATE "rx$rx_branch"')) {
        if (options.branchResultUndefined) return undefined as unknown as SqliteSuccessResult;
        const rows = (sql.includes('activeKey = NULL') ? options.deactivateRows : options.branchRows) ?? [];
        return successResult(sql, rows.length, [{ columns: branchColumns, rows }]);
      }
      // 切换之前查目标分支有没有被可写检出位持有（US-314 B1.2）
      if (sql.startsWith('SELECT activeKey FROM "rx$rx_branch"')) {
        return successResult(sql, 0, [{ columns: ['activeKey'], rows: [[options.targetActiveKey ?? null]] }]);
      }
      if (sql.trimStart().startsWith('SELECT')) {
        return successResult(sql, 1, [
          { columns: ['__rowid', 'id', 'title', 'completed'], rows: [[1, 'todo-1', 'T1', 0]] }
        ]);
      }
      return successResult(sql, 1);
    },
    // 省略 branchId 时适配器经 `query` 读当前分支（`read_current_branch_id`）
    query: async (sql: string, params?: SQLiteCompatibleType[]) => {
      calls.push({ sql, params });
      if (sql.includes('"activated" = ?')) {
        return { rowsAffected: 0, columns: ['id'], rows: [[options.currentBranchId ?? 'main']] };
      }
      return { rowsAffected: 0, columns: [], rows: [] };
    }
  } as unknown as SqliteClientLike;

  const adapter = {
    tableSet: WorktreeTableSet.MAIN,
    transaction: async (run: (tx: SqliteClientLike) => Promise<unknown>) =>
      run(Object.assign(client, { tableSet: adapter.tableSet, adapter })),
    encryptionContext: { keyring: null, namespace: 'switch-branch-test' },
    cacheRowIdEntity: () => undefined,
    columnDefaults: async () => NO_COLUMN_DEFAULTS,
    rx: {
      config: options.entities ? { entities: options.entities } : rx.config,
      schemaManager: rx.schemaManager,
      entityManager: rx.entityManager,
      context: rx.context,
      dispatchEvent: (event: unknown) => dispatched.push(event)
    }
  } as unknown as AiaoRxAdapterSqliteBase;

  return { adapter, calls, dispatched };
};

/** 从整段切换 SQL 里挑出打在分支表上的 UPDATE 语句，按出现顺序返回。 */
const branchUpdatesOf = (sql: string): string[] =>
  sql
    .split(';')
    .map(statement => statement.trim())
    .filter(statement => statement.startsWith('UPDATE') && statement.includes('rx_branch'));

describe('generateSwitchBranchSql', () => {
  it('应为开启日志的实体重建触发器并更新 activated 标记', () => {
    const { adapter } = createSwitchAdapter();
    const sql = generateSwitchBranchSql(adapter, 'feature-1');

    expect(sql).toContain('"public$todos_insert"');
    expect(sql).toContain('RETURNING rowid as __rowid,*');
  });

  // 熄灭旧行与点亮新行必须是**两条**语句。挤进一条 `SET activated = CASE ... END` 里，
  // `activeKey` 就要在同一条语句内从 A 行搬到 B 行——可空唯一索引是逐行立即检查的
  // （`SET CONSTRAINTS ALL DEFERRED` 对普通唯一索引无效），按行处理顺序会瞬时撞上自己。
  it('拆成熄灭 + 点亮两条 UPDATE，且 activated 与 activeKey 同进同出', () => {
    const { adapter } = createSwitchAdapter({ entities: [] });
    const sql = generateSwitchBranchSql(adapter, 'feature-1');
    const [deactivate, activate, ...rest] = branchUpdatesOf(sql);

    expect(rest).toEqual([]);
    // 先熄灭：哨兵键必须在被别人写入之前先让出来。
    expect(deactivate).toContain('activated = 0');
    expect(deactivate).toContain('activeKey = NULL');
    expect(deactivate).toContain(`WHERE activated = 1 AND id != 'feature-1'`);
    expect(activate).toContain('activated = 1');
    expect(activate).toContain(`activeKey = '*active*'`);
    expect(activate).toContain(`WHERE id = 'feature-1'`);
    // 两条都要 RETURNING：少一条，那一侧的行就不进事件派发，undo/redo 消费者看不到它翻转过。
    expect(deactivate).toContain('RETURNING rowid as __rowid,*');
    expect(activate).toContain('RETURNING rowid as __rowid,*');
  });

  // `updatedAt` 只在**真正翻转**的行上推进，是既有语义（两处 inversePatch 依赖它）。
  // 熄灭那条的 WHERE 已经把「没翻转的行」排除干净，所以它无条件推进；
  // 点亮那条会扫到「本来就是当前分支」的行，必须留着条件。
  it('updatedAt 只在真正翻转的行上推进', () => {
    const { adapter } = createSwitchAdapter({ entities: [] });
    const [deactivate, activate] = branchUpdatesOf(generateSwitchBranchSql(adapter, 'feature-1'));

    expect(deactivate).toContain(`updatedAt = ${SQLITE_NOW_ISO_SQL}`);
    expect(deactivate).not.toContain('CASE');
    expect(activate).toContain(`updatedAt = CASE WHEN activated = 0 THEN ${SQLITE_NOW_ISO_SQL} ELSE updatedAt END`);
  });

  // 裸 `CURRENT_TIMESTAMP` 写出 `YYYY-MM-DD HH:MM:SS`（无时区），读回时 iOS 解析失败、其他端按本地时区错位；
  // 必须与建表默认值同一个 ISO-8601 UTC 格式
  it('updatedAt 写入 ISO-8601 UTC，而不是裸 CURRENT_TIMESTAMP', () => {
    const { adapter } = createSwitchAdapter({ entities: [] });
    const [deactivate, activate] = branchUpdatesOf(generateSwitchBranchSql(adapter, 'feature-1'));

    expect(deactivate).not.toContain('CURRENT_TIMESTAMP');
    expect(activate).not.toContain('CURRENT_TIMESTAMP');
  });

  it('log: false 的实体不应生成触发器', () => {
    const { adapter } = createSwitchAdapter();
    const sql = generateSwitchBranchSql(adapter, 'main');

    // AiaoRxBranch 等系统表 log: false，不应重建触发器
    expect(sql).not.toContain('"rx$rx_branch_insert"');
  });

  it('branchId 含单引号时应被转义', () => {
    const { adapter } = createSwitchAdapter({ entities: [] });
    const sql = generateSwitchBranchSql(adapter, "br'1");

    expect(sql).toContain(`WHERE id = 'br''1'`);
    expect(sql).toContain(`id != 'br''1'`);
  });

  it('触发器生成失败时应抛出，不允许部分表静默失去历史', () => {
    const METADATA = Symbol.for('@aiao/rx/ɵMetadata');
    const brokenEntity = {
      [METADATA]: { name: 'SbBroken', namespace: 'public', tableName: 'sb_broken', log: true }
    } as unknown as EntityType;
    const { adapter } = createSwitchAdapter({ entities: [brokenEntity] });

    expect(() => generateSwitchBranchSql(adapter, 'main')).toThrow();
  });
});

/**
 * 一次 `switch_branch` 调用的选项，`prepare` 是可断言的 spy。
 *
 * @remarks
 * 契约要求适配器在解析出目标分支之后、动第一行之前 `await options.prepare(...)`
 * （见 `rx-adapter.ts` › `SwitchBranchOptions.prepare`）。这里**不**用
 * `SKIP_BRANCH_SWITCH_PREPARE`：那个常量留给「分支不换、确实没有前置条件可校验」的调用点，
 * 本组每条用例都在真的换分支。
 */
const switchOptions = (branchId: string): SwitchBranchOptions & { prepare: Mock<SwitchBranchOptions['prepare']> } => ({
  branchId,
  actions: { inserts: new Map(), updates: new Map(), deletes: new Map() },
  prepare: vi.fn(async () => undefined)
});

describe('switch_branch', () => {
  it('空 actions 时应移除触发器并执行分支切换', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter();

    const options = switchOptions('main');
    await switch_branch(adapter, options);

    expect(options.prepare).toHaveBeenCalledWith({ executor: expect.anything(), targetBranchId: 'main' });
    expect(calls.some(call => call.sql.includes('DROP TRIGGER'))).toBe(true);
    expect(calls.some(call => call.sql.includes('rx_branch'))).toBe(true);
    // 分支切换未返回任何行时不应派发事件
    expect(dispatched).toEqual([]);
  });

  it('分支切换返回行时应派发 UPDATE 事件并翻转 inversePatch 的 activated', async () => {
    const { adapter, dispatched } = createSwitchAdapter({
      branchRows: [
        [1, 'feature', 1, 1, 0, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z'],
        [2, 'main', 0, 1, 0, '2026-01-01T00:00:00.000Z', null],
        [3, 'stale', 0, 1, 0, null, null]
      ]
    });

    await switch_branch(adapter, switchOptions('feature'));

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toBeInstanceOf(EntityLocalUpdatedEvent);
    const events = (dispatched[0] as { entities: AiaoRxEntityLocalUpdatedEventData[] }).entities;
    expect(events).toHaveLength(3);
    expect(events[0].inversePatch).toMatchObject({ activated: 0 });
    expect(events[1].inversePatch).toMatchObject({ activated: 1 });
    // recordAt 依次回退：updatedAt → createdAt → 当前时间
    expect(events[0].recordAt).toEqual(new Date('2026-01-02T00:00:00.000Z'));
    expect(events[1].recordAt).toEqual(new Date('2026-01-01T00:00:00.000Z'));
    expect(events[2].recordAt).toBeInstanceOf(Date);
  });

  // 两条 `RETURNING` 必须**逐条**执行。拼成一段交给一次 `execute()` 时，oo1 的 `db.exec()`
  // 只收第一条有结果列的语句的行，点亮目标分支那条的行会被静默丢掉——SQL 照常生效，
  // 只有缓存里的目标分支实体停在 `activated = false`，没有任何报错。
  it('熄灭与点亮两条 UPDATE 的行都要进事件派发', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter({
      entities: [],
      deactivateRows: [[2, 'main', 0, 1, 0, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z']],
      branchRows: [[1, 'feature', 1, 1, 0, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z']]
    });

    await switch_branch(adapter, switchOptions('feature'));

    const branchCalls = calls.filter(call => call.sql.includes('UPDATE "rx$rx_branch"'));
    expect(branchCalls).toHaveLength(2);
    expect(branchCalls[0].sql).toContain('activeKey = NULL');
    expect(branchCalls[1].sql).toContain(`activeKey = '*active*'`);

    expect(dispatched).toHaveLength(1);
    const events = (dispatched[0] as { entities: AiaoRxEntityLocalUpdatedEventData[] }).entities;
    expect(events.map(event => event.id)).toEqual(['main', 'feature']);
  });

  it('分支切换语句无结果时不应派发事件', async () => {
    const { adapter, dispatched } = createSwitchAdapter({ branchResultUndefined: true });

    await switch_branch(adapter, switchOptions('main'));

    expect(dispatched).toEqual([]);
  });

  it('携带 actions 时应执行删除/插入/更新语句并更新序列号', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter();
    const actions = {
      deletes: new Map([['public:Todo:todo-9', { patch: null, inversePatch: { title: 'old' } }]]),
      inserts: new Map([['public:Todo:todo-1', { patch: { title: 'T1' }, inversePatch: null }]]),
      updates: new Map([['public:Todo:todo-2', { patch: { title: 'T2' }, inversePatch: { title: 'T2-old' } }]]),
      updateAiaoRxChangeSequence: 42
    } as unknown as SwitchVersionActions;

    await switch_branch(adapter, { ...switchOptions('feature'), actions });

    expect(calls.some(call => call.sql.startsWith('DELETE FROM "public$todos"'))).toBe(true);
    expect(calls.some(call => call.sql.includes('INTO "public$todos"'))).toBe(true);
    expect(calls.some(call => call.sql.startsWith('UPDATE "public$todos"'))).toBe(true);
    expect(calls.some(call => call.sql === 'DELETE FROM sqlite_sequence WHERE name = ?')).toBe(true);
    const seqInsert = calls.find(call => call.sql === 'INSERT INTO sqlite_sequence(name, seq) VALUES(?, ?)');
    expect(seqInsert?.params).toEqual(['rx$rx_change', 42]);

    // 事件顺序：分支 UPDATE（无行则跳过）→ DELETE → INSERT → UPDATE
    expect(dispatched.some(event => event instanceof EntityLocalRemovedEvent)).toBe(true);
    expect(dispatched.some(event => event instanceof EntityLocalCreatedEvent)).toBe(true);
    expect(dispatched.some(event => event instanceof EntityLocalUpdatedEvent)).toBe(true);
  });

  it('事务内失败时应包装为 switch branch failed 错误', async () => {
    const { adapter } = createSwitchAdapter({ failOn: 'DROP TRIGGER' });

    await expect(switch_branch(adapter, switchOptions('main'))).rejects.toThrow(/switch branch main failed/);
  });

  it.each([
    new AiaoRxUniqueViolationError('public', 'Todo', 'title', new Error('UNIQUE constraint failed')),
    new AiaoRxUniqueHandoverError('public', 'Todo', 'title', ['a'], '表达式索引')
  ])('唯一值的错误原样抛出，调用方才认得出实体与字段：$name', async failWith => {
    const { adapter } = createSwitchAdapter({ failOn: 'DROP TRIGGER', failWith });
    await expect(switch_branch(adapter, switchOptions('main'))).rejects.toBe(failWith);
  });

  it('prepare 被拒时原样抛出，且一条写都没发过', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter();
    const options = switchOptions('feature');
    const rejection = new Error('工作树不干净');
    options.prepare.mockRejectedValue(rejection);

    // 两条断言各管一件事：
    // 1. **原样抛出**——前置校验的拒绝是调用方的领域错误（`WorkingTreeDirtyError` 之类），
    //    包成 AiaoRxAdapterSqliteError 会让调用方的 `instanceof` 全部落空。
    // 2. **一条写都没发**——只断错误类型的话，一个「先删触发器再校验」的实现照样能过，
    //    而那正是两事务版本留下的那个窗口。排在它前面的只有一次只读：目标分支有没有被持有。
    await expect(switch_branch(adapter, options)).rejects.toBe(rejection);
    expect(calls).toEqual([{ sql: 'SELECT activeKey FROM "rx$rx_branch" WHERE id = ?', params: ['feature'] }]);
    expect(dispatched).toEqual([]);
  });

  // 目标分支在可写检出位手里（US-314 B1.2）：点亮写的是哨兵，会把持有键覆盖掉，唯一索引撞不上，
  // 只能在点亮之前读一次。排在前置校验之前（与 git 同序：先答能不能检出，再问工作树干不干净）。
  it('目标分支被可写检出位持有时原样抛出 WorktreeBranchHeldError，prepare 没调、一条写都没发', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter({ targetActiveKey: '*worktree:wt1*' });
    const options = switchOptions('feature');

    const error = await switch_branch(adapter, options).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorktreeBranchHeldError);
    expect(error).toMatchObject({ branchId: 'feature', holderKey: '*worktree:wt1*' });
    expect(options.prepare).not.toHaveBeenCalled();
    expect(calls).toEqual([{ sql: 'SELECT activeKey FROM "rx$rx_branch" WHERE id = ?', params: ['feature'] }]);
    expect(dispatched).toEqual([]);
  });

  // 省略 branchId（撤销 / 重做、重做栈失效）= 留在当前分支、只套用 actions。从前这里也照跑熄灭 + 点亮两条 UPDATE，
  // 点亮那条的 RETURNING 行还派出一条「activated 翻转了」的假事件（US-314 B1.3）。没有要拿下的分支，也就不查持有。
  it('省略 branchId 时只按当前分支重挂触发器：分支表一行不写，也不派分支事件', async () => {
    const { adapter, calls, dispatched } = createSwitchAdapter({
      currentBranchId: 'feature',
      branchRows: [[1, 'feature', 1, 1, 0, '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z']]
    });
    const prepare = vi.fn<SwitchBranchOptions['prepare']>(async () => undefined);

    await switch_branch(adapter, { prepare, actions: { deletes: new Map(), inserts: new Map(), updates: new Map() } });

    expect(prepare).toHaveBeenCalledWith({ executor: expect.anything(), targetBranchId: 'feature' });
    expect(calls.some(call => call.sql.includes('"rx$rx_branch"') && !call.sql.includes('"activated" = ?'))).toBe(
      false
    );
    expect(calls.some(call => call.sql.includes('CREATE TRIGGER') && call.sql.includes(`'feature'`))).toBe(true);
    expect(dispatched).toEqual([]);
  });

  it('目标分支已由主检出位持有（留在当前分支）时照常切换', async () => {
    const { adapter, calls } = createSwitchAdapter({ targetActiveKey: '*active*' });

    await switch_branch(adapter, switchOptions('main'));

    expect(calls.some(call => call.sql.includes('DROP TRIGGER'))).toBe(true);
    expect(calls.filter(call => call.sql.includes('UPDATE "rx$rx_branch"'))).toHaveLength(2);
  });
});
