import { WorktreeTableSet, type AiaoRx, type EntityType } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SqliteSuccessResult } from '../../sqlite-core.interface.js';
import { Todo } from '../fixtures/Todo.js';

class BranchSamplingAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'sqlite-core-branch-sampling-test';

  constructor(
    rx: AiaoRx,
    private readonly client: SqliteClientLike
  ) {
    super(rx);
  }

  protected async createClient(): Promise<SqliteClientLike> {
    return this.client;
  }
}

const createAiaoRxMock = (entities: EntityType[]): AiaoRx =>
  ({
    config: { entities, dbName: 'sqlite-core-branch-sampling' },
    context: {},
    connect: vi.fn().mockResolvedValue(undefined),
    dispatchEvent: vi.fn(),
    worktreeTableSet: WorktreeTableSet.MAIN,
    schemaManager: { getEntityTypeByTableName: vi.fn(), getEntityMetadata: vi.fn(), getEntityType: vi.fn() }
  }) as unknown as AiaoRx;

const BRANCH_READ_PATTERN = /^SELECT [^;]*FROM "rx\$rx_branch"/;

const okResult = (sql: string, results: SqliteSuccessResult['results'] = []): SqliteSuccessResult => ({
  sql,
  results,
  rowsAffected: 0,
  elapsed: 0
});

/**
 * 另一条连接在本事务拿到写锁之前完成了 `switchBranch(feature)`：
 * 本连接 BEGIN 之前读分支表得到的是 main，BEGIN（拿到锁）之后读到的才是 feature。
 */
const createSwitchedClient = (): { client: SqliteClientLike; sqls: string[] } => {
  const sqls: string[] = [];
  let begun = false;
  const client: SqliteClientLike = {
    execute: vi.fn(async (sql: string) => {
      sqls.push(sql);
      if (sql.startsWith('BEGIN')) begun = true;
      if (!BRANCH_READ_PATTERN.test(sql)) return okResult(sql);
      return okResult(sql, [{ columns: ['id'], rows: [[begun ? 'feature' : 'main']] }]);
    }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    version: vi.fn().mockResolvedValue('3.0.0'),
    addEventListener: vi.fn(),
    beginTransactionSql: () => 'BEGIN IMMEDIATE;'
  };
  return { client, sqls };
};

describe('记日志的默认事务按 BEGIN 之后的分支装触发器', () => {
  it('分支在 BEGIN 拿到写锁之后读，变更日志记在切换后的分支名下', async () => {
    const { client, sqls } = createSwitchedClient();
    const adapter = new BranchSamplingAdapter(createAiaoRxMock([Todo]), client);

    await adapter.transaction(async tx => {
      await tx.execute('SELECT 1');
    });

    const begin = sqls.findIndex(sql => sql.startsWith('BEGIN'));
    const read = sqls.findIndex(sql => BRANCH_READ_PATTERN.test(sql));
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(read).toBeGreaterThan(begin);
    const triggers = sqls.filter(sql => sql.includes('CREATE TRIGGER')).join('\n');
    expect(triggers).toContain("'feature'");
    expect(triggers).not.toContain("'main'");
  });

  it('读分支失败时回滚已开的事务', async () => {
    const { client, sqls } = createSwitchedClient();
    vi.mocked(client.execute).mockImplementation(async (sql: string) => {
      sqls.push(sql);
      if (BRANCH_READ_PATTERN.test(sql)) throw new Error('branch read failed');
      return okResult(sql);
    });
    const adapter = new BranchSamplingAdapter(createAiaoRxMock([Todo]), client);

    await expect(adapter.transaction(async () => undefined)).rejects.toThrow('branch read failed');

    const begin = sqls.findIndex(sql => sql.startsWith('BEGIN'));
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(sqls.at(-1)).toBe('ROLLBACK');
  });

  it('序幕（BEGIN、读分支、装触发器）撞上另一条连接的写锁（database is locked）：回滚后退避重来，事务体只执行一次', async () => {
    const { client, sqls } = createSwitchedClient();
    let busy = 2;
    const execute = vi.mocked(client.execute).getMockImplementation()!;
    vi.mocked(client.execute).mockImplementation(async (sql: string, bindings?: unknown[]) => {
      if (sql.includes('CREATE TRIGGER') && busy > 0) {
        busy -= 1;
        sqls.push(sql);
        throw new Error('sqlite-wasm execute() failed: database is locked');
      }
      return execute(sql, bindings as never);
    });
    const adapter = new BranchSamplingAdapter(createAiaoRxMock([Todo]), client);
    const body = vi.fn(async () => 'done');

    await expect(adapter.transaction(body)).resolves.toBe('done');

    expect(body).toHaveBeenCalledTimes(1);
    expect(sqls.filter(sql => sql === 'ROLLBACK')).toHaveLength(2);
    expect(sqls.filter(sql => sql.startsWith('BEGIN'))).toHaveLength(3);
    expect(sqls.at(-1)).toMatch(/COMMIT;$/);
  });

  it('写锁一直拿不到：有限次重来之后照原错误失败并回滚，事务体一次都不执行', async () => {
    const { client, sqls } = createSwitchedClient();
    const execute = vi.mocked(client.execute).getMockImplementation()!;
    vi.mocked(client.execute).mockImplementation(async (sql: string, bindings?: unknown[]) => {
      if (sql.includes('CREATE TRIGGER')) {
        sqls.push(sql);
        throw new Error('database is locked');
      }
      return execute(sql, bindings as never);
    });
    const adapter = new BranchSamplingAdapter(createAiaoRxMock([Todo]), client);
    const body = vi.fn(async () => 'done');

    await expect(adapter.transaction(body)).rejects.toThrow('database is locked');

    expect(body).not.toHaveBeenCalled();
    expect(sqls.at(-1)).toBe('ROLLBACK');
  }, 20000);
});
