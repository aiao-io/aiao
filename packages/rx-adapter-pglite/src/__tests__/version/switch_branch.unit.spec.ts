import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

const triggerControl = vi.hoisted(() => ({
  mode: 'actual' as 'actual' | 'throw' | 'empty'
}));

const transactionResultMock = vi.hoisted(() => vi.fn());

vi.mock('../../table/trigger_sql.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../table/trigger_sql.js')>();
  return {
    ...actual,
    default: (...args: Parameters<typeof actual.default>) => {
      if (triggerControl.mode === 'throw') {
        throw new Error('trigger fail');
      }
      if (triggerControl.mode === 'empty') {
        return '   \n  ';
      }
      return actual.default(...args);
    }
  };
});

vi.mock('../../transaction_pglite_result.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../transaction_pglite_result.js')>();
  return {
    ...actual,
    transaction_pglite_result: (...args: unknown[]) => transactionResultMock(...args)
  };
});

import {
  AiaoRxBranch,
  AiaoRxUniqueHandoverError,
  AiaoRxUniqueViolationError,
  WorktreeBranchHeldError,
  WorktreeTableSet,
  type SwitchBranchOptions
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { User } from '@aiao/rx-test/shop';
import { AiaoRxAdapterPGliteError } from '../../pglite.utils.js';
import { generateBranchTriggerSqlFor, generateSwitchBranchSql, switch_branch } from '../../version/switch_branch.js';

type MockAdapter = {
  query: ReturnType<typeof vi.fn>;
  transaction: ReturnType<typeof vi.fn>;
  rx: { config: { entities: unknown[] }; dispatchEvent: ReturnType<typeof vi.fn> };
} & Record<string, unknown>;

/**
 * 一次 `switch_branch` 调用的选项，`prepare` 是可断言的 spy。
 *
 * @remarks
 * 契约要求适配器在解析出目标分支之后、动第一行之前 `await options.prepare(...)`
 * （见 `rx-adapter.ts` › `SwitchBranchOptions.prepare`）。这里**不**用
 * `SKIP_BRANCH_SWITCH_PREPARE`：那个常量是给「分支不换、确实没有前置条件可校验」的调用点
 * 用的，而本文件每条用例都在真的换分支——拿它顶上会把「switch_branch 到底调没调 prepare」
 * 这件事本身从用例里抹掉。
 */
const switchOptions = (branchId: string): SwitchBranchOptions & { prepare: Mock<SwitchBranchOptions['prepare']> } => ({
  branchId,
  actions: { deletes: new Map(), updates: new Map(), inserts: new Map() },
  prepare: vi.fn(async () => undefined)
});

const makeAdapter = (overrides: Record<string, unknown> = {}): MockAdapter => {
  const query = vi.fn().mockResolvedValue({ rows: [{ id: 'main', activated: true }], affectedRows: 1, fields: [] });
  const adapter: MockAdapter = {
    query,
    tableSet: WorktreeTableSet.MAIN,
    transaction: vi.fn((fn: (executor: { adapter: unknown; tableSet: unknown }) => Promise<unknown>) =>
      fn({ adapter, tableSet: adapter.tableSet })
    ),
    setAiaoRxChangeSequence: vi.fn(),
    encryptionContext: { resolveEntityMetadata: vi.fn() },
    rx: {
      config: { entities: [] as unknown[] },
      dispatchEvent: vi.fn()
    },
    ...overrides
  } as MockAdapter;
  return adapter;
};

describe('switch_branch pure unit edges', () => {
  afterEach(() => {
    triggerControl.mode = 'actual';
    transactionResultMock.mockReset();
    vi.clearAllMocks();
  });

  it('generateSwitchBranchSql escapes quotes without entities', () => {
    const sql = generateSwitchBranchSql(makeAdapter() as never, "test'branch");
    expect(sql).toContain("test''branch");
    expect(sql).toContain('UPDATE');
    expect(sql).toContain('TRUE');
  });

  it('generateSwitchBranchSql skips log:false entities (AiaoRxBranch)', () => {
    const sql = generateSwitchBranchSql(
      makeAdapter({ rx: { config: { entities: [AiaoRxBranch] }, dispatchEvent: vi.fn() } }) as never,
      'b-log-false'
    );
    expect(sql).toContain('b-log-false');
    expect(sql).toContain('UPDATE');
    // 没有触发器时剩下的就是分支表那两条 UPDATE —— 熄灭旧行、点亮新行。
    expect(sql.split('---STATEMENT_SEPARATOR---').length).toBe(2);
  });

  // 熄灭旧行与点亮新行必须是**两条**语句。挤进一条 `SET activated = CASE ... END` 里，
  // `activeKey` 就要在同一条语句内从 A 行搬到 B 行——可空唯一索引是逐行立即检查的
  // （`SET CONSTRAINTS ALL DEFERRED` 对普通唯一索引无效），按行处理顺序会瞬时撞上自己。
  it('generateSwitchBranchSql 拆成熄灭 + 点亮两条，且 activated 与 activeKey 同进同出', () => {
    const sql = generateSwitchBranchSql(makeAdapter() as never, 'feature-1');
    const [deactivate, activate, ...rest] = sql.split('---STATEMENT_SEPARATOR---').map(part => part.trim());

    expect(rest).toEqual([]);
    // 先熄灭：哨兵键必须在被别人写入之前先让出来。
    expect(deactivate).toContain('activated = FALSE');
    expect(deactivate).toContain('"activeKey" = NULL');
    expect(deactivate).toContain(`WHERE activated = TRUE AND id != 'feature-1'`);
    expect(activate).toContain('activated = TRUE');
    expect(activate).toContain(`"activeKey" = '*active*'`);
    expect(activate).toContain(`WHERE id = 'feature-1'`);
    // 两条都要 RETURNING：少一条，那一侧的行就不进事件派发，undo/redo 消费者看不到它翻转过。
    expect(deactivate).toContain('RETURNING *');
    expect(activate).toContain('RETURNING *');
  });

  // `updatedAt` 只在**真正翻转**的行上推进，是既有语义（两处 inversePatch 依赖它）。
  // 熄灭那条的 WHERE 已经把「没翻转的行」排除干净，所以它无条件推进；
  // 点亮那条会扫到「本来就是当前分支」的行，必须留着条件。
  it('generateSwitchBranchSql 的 updatedAt 只在真正翻转的行上推进', () => {
    const [deactivate, activate] = generateSwitchBranchSql(makeAdapter() as never, 'feature-1')
      .split('---STATEMENT_SEPARATOR---')
      .map(part => part.trim());

    expect(deactivate).toContain('"updatedAt" = NOW()');
    expect(deactivate).not.toContain('CASE');
    expect(activate).toContain('"updatedAt" = CASE WHEN activated = FALSE THEN NOW() ELSE "updatedAt" END');
  });

  it('generateSwitchBranchSql propagates trigger generation failures', () => {
    triggerControl.mode = 'throw';

    expect(() =>
      generateSwitchBranchSql(
        makeAdapter({ rx: { config: { entities: [Todo] }, dispatchEvent: vi.fn() } }) as never,
        'branch-1'
      )
    ).toThrow('trigger fail');
  });

  it('generateSwitchBranchSql includes non-empty trigger SQL and skips whitespace-only', () => {
    const adapter = makeAdapter({ rx: { config: { entities: [Todo] }, dispatchEvent: vi.fn() } });

    triggerControl.mode = 'actual';
    const sql = generateSwitchBranchSql(adapter as never, 'b1');
    expect(sql).toContain('---STATEMENT_SEPARATOR---');
    expect(sql.toLowerCase()).toContain('trigger');

    triggerControl.mode = 'empty';
    const sql2 = generateSwitchBranchSql(adapter as never, 'b2');
    expect(sql2).not.toMatch(/CREATE\s+TRIGGER/i);
    expect(sql2).toContain('UPDATE');
  });

  it('switch_branch without actions only runs branch SQL', async () => {
    const adapter = makeAdapter();
    adapter.query.mockResolvedValue({ rows: [], affectedRows: 0, fields: [] });
    transactionResultMock.mockResolvedValue([]);

    const options = switchOptions('solo');
    await switch_branch(adapter as never, options);

    expect(options.prepare).toHaveBeenCalledWith({ executor: expect.anything(), targetBranchId: 'solo' });
    expect(adapter.query).toHaveBeenCalled();
    expect(adapter.rx.dispatchEvent).not.toHaveBeenCalled();
  });

  it('switch_branch keeps trigger removal and restoration in one transaction', async () => {
    const adapter = makeAdapter();
    transactionResultMock.mockResolvedValue([]);

    await switch_branch(adapter as never, switchOptions('feature'));

    expect(adapter.transaction).toHaveBeenCalledTimes(1);
  });

  it('switch_branch dispatches branch update events when results exist', async () => {
    const now = new Date('2020-01-01T00:00:00.000Z');
    const adapter = makeAdapter();
    adapter.query.mockResolvedValue({
      rows: [
        { id: 'main', activated: false, updatedAt: now, createdAt: now },
        { id: 'feature', activated: true, updatedAt: now, createdAt: now }
      ],
      affectedRows: 2,
      fields: []
    });
    transactionResultMock.mockResolvedValue([
      { id: 'main', activated: false, updatedAt: now, createdAt: now },
      { id: 'feature', activated: true, updatedAt: now, createdAt: now }
    ]);

    await switch_branch(adapter as never, switchOptions('feature'));

    expect(transactionResultMock).toHaveBeenCalled();
    expect(adapter.rx.dispatchEvent).toHaveBeenCalled();
    const event = adapter.rx.dispatchEvent.mock.calls[0][0];
    expect(event.entities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'feature',
          type: 'UPDATE',
          inversePatch: expect.objectContaining({ activated: false })
        }),
        expect.objectContaining({
          id: 'main',
          type: 'UPDATE',
          inversePatch: expect.objectContaining({ activated: true })
        })
      ])
    );
  });

  it('switch_branch recordAt falls back and affectedRows uses rows.length', async () => {
    const adapter = makeAdapter();
    // 没有 affectedRows → convertResults 使用 rows.length。
    adapter.query.mockResolvedValue({
      rows: [{ id: 'solo', activated: true }],
      fields: []
    });
    transactionResultMock.mockResolvedValue([
      { id: 'solo', activated: true } // 没有 updatedAt/createdAt → new Date()
    ]);

    await switch_branch(adapter as never, switchOptions('solo'));

    expect(adapter.rx.dispatchEvent).toHaveBeenCalled();
    const event = adapter.rx.dispatchEvent.mock.calls[0][0];
    expect(event.entities[0].recordAt).toBeInstanceOf(Date);
    expect(event.entities[0].id).toBe('solo');
  });

  it('switch_branch wraps failures as AiaoRxAdapterPGliteError', async () => {
    const adapter = makeAdapter();
    const cause = new Error('db down');
    Reflect.set(cause, 'code', '08006');
    adapter.query.mockRejectedValue(cause);

    const promise = switch_branch(adapter as never, switchOptions('bad'));
    await expect(promise).rejects.toBeInstanceOf(AiaoRxAdapterPGliteError);
    await expect(promise).rejects.toMatchObject({
      message: 'switch branch bad failed: db down',
      originalError: cause,
      cause
    });
  });

  it.each([
    new AiaoRxUniqueViolationError('public', 'Todo', 'title', new Error('duplicate key')),
    new AiaoRxUniqueHandoverError('public', 'Todo', 'title', ['a'], '表达式索引')
  ])('唯一值的错误原样抛出，调用方才认得出实体与字段：$name', async rejection => {
    const adapter = makeAdapter();
    adapter.query.mockRejectedValue(rejection);
    await expect(switch_branch(adapter as never, switchOptions('dup'))).rejects.toBe(rejection);
  });

  it('prepare 被拒时原样抛出，且一条写都没发过', async () => {
    const adapter = makeAdapter();
    adapter.query.mockResolvedValue({ rows: [], affectedRows: 0, fields: [] });
    const options = switchOptions('feature');
    const rejection = new Error('工作树不干净');
    options.prepare.mockRejectedValue(rejection);

    // 两条断言各管一件事：
    // 1. **原样抛出**——前置校验的拒绝是调用方的领域错误（`WorkingTreeDirtyError` 之类），
    //    包成 AiaoRxAdapterPGliteError 会让调用方的 `instanceof` 全部落空。
    // 2. **一条写都没发**——只断错误类型的话，一个「先删触发器再校验」的实现照样能过，
    //    而那正是两事务版本留下的那个窗口。排在它前面的只有一次只读：目标分支有没有被持有。
    await expect(switch_branch(adapter as never, options)).rejects.toBe(rejection);
    expect(adapter.query.mock.calls).toEqual([
      ['SELECT "activeKey" FROM "rx"."rx_branch" WHERE id = $1::text', ['feature']]
    ]);
  });

  // 目标分支在可写检出位手里（US-314 B1.2）：点亮写的是哨兵，会把持有键覆盖掉，唯一索引撞不上，
  // 只能在点亮之前读一次。排在前置校验之前（与 git 同序：先答能不能检出，再问工作树干不干净）。
  it('目标分支被可写检出位持有时原样抛出 WorktreeBranchHeldError，prepare 没调、一条写都没发', async () => {
    const adapter = makeAdapter();
    adapter.query.mockResolvedValue({ rows: [{ activeKey: '*worktree:wt1*' }], affectedRows: 0, fields: [] });
    const options = switchOptions('feature');

    const error = await switch_branch(adapter as never, options).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorktreeBranchHeldError);
    expect(error).toMatchObject({ branchId: 'feature', holderKey: '*worktree:wt1*' });
    expect(options.prepare).not.toHaveBeenCalled();
    expect(adapter.query).toHaveBeenCalledTimes(1);
  });

  // 影子表集（US-314 B1.3）：非成员经解析器落回主表集的名字，不收窄就会按持有分支重烙主表集的触发器
  it('generateBranchTriggerSqlFor 对影子表集只给成员挂触发器', () => {
    const sql = generateBranchTriggerSqlFor(makeAdapter() as never, WorktreeTableSet.of('wt_a1', [Todo]), 'held', [
      Todo,
      User
    ]);

    expect(sql).toContain('"public$wt_a1"."todos"');
    expect(sql).toContain('held');
    expect(sql).not.toContain('"shop"."user"');
    expect(sql).not.toContain('"public"."todos"');
  });

  // 省略 branchId（撤销 / 重做、重做栈失效）= 留在当前分支、只套用 actions。从前也照跑熄灭 + 点亮两条 UPDATE，
  // 点亮那条的 RETURNING 行还派出一条「activated 翻转了」的假事件（US-314 B1.3）。没有要拿下的分支，也就不查持有。
  it('省略 branchId 时只按当前分支重挂触发器：分支表一行不写，也不派分支事件', async () => {
    const adapter = makeAdapter({ rx: { config: { entities: [Todo] }, dispatchEvent: vi.fn() } });
    adapter.query.mockResolvedValue({ rows: [{ id: 'feature' }], affectedRows: 0, fields: [] });
    const prepare = vi.fn(async () => undefined);

    await switch_branch(adapter as never, {
      actions: { deletes: new Map(), updates: new Map(), inserts: new Map() },
      prepare
    });

    expect(prepare).toHaveBeenCalledWith({ executor: expect.anything(), targetBranchId: 'feature' });
    const statements = adapter.query.mock.calls.map(call => String(call[0]));
    expect(statements.some(sql => sql.includes('"rx"."rx_branch"') && !sql.startsWith('SELECT'))).toBe(false);
    expect(statements.some(sql => sql.includes('CREATE') && sql.includes('feature'))).toBe(true);
    expect(adapter.rx.dispatchEvent).not.toHaveBeenCalled();
  });

  it('switch_branch transaction failure is wrapped', async () => {
    const adapter = makeAdapter({
      transaction: vi.fn(async () => {
        throw new Error('tx fail');
      })
    });

    await expect(switch_branch(adapter as never, switchOptions('tx'))).rejects.toThrow(/switch branch tx failed/);
  });
});
