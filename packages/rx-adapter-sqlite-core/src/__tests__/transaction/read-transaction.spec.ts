/**
 * @fileoverview 只读入口（`runInReadTransaction` / `readQuery` / 仓库读方法）不拿写锁，其余规矩与写事务相同。
 */
import { WorktreeTableSet, type AiaoRx, type EntityType, type WorkingTreeCaptureHook } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SqliteSuccessResult } from '../../sqlite-core.interface.js';
import type { SqliteTransactionExecutor } from '../../transaction/SqliteTransactionExecutor.js';
import { Todo } from '../fixtures/Todo.js';

const WRITE_BEGIN = 'PRAGMA write_hint;\nBEGIN IMMEDIATE;';
const READ_PRELUDE = ['BEGIN;', 'PRAGMA schema_version;'];

class ReadTransactionAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'sqlite-core-read-transaction-test';

  constructor(
    rx: AiaoRx,
    private readonly client: SqliteClientLike,
    private readonly lockName?: string
  ) {
    super(rx);
  }

  protected async createClient(): Promise<SqliteClientLike> {
    return this.client;
  }

  protected override sharedClientLockName(): string | undefined {
    return this.lockName;
  }
}

const createAiaoRxMock = (entities: EntityType[] = [Todo]): AiaoRx =>
  ({
    config: { entities, dbName: 'sqlite-core-read-transaction' },
    context: {},
    connect: vi.fn().mockResolvedValue(undefined),
    dispatchEvent: vi.fn(),
    worktreeTableSet: WorktreeTableSet.MAIN,
    schemaManager: { getEntityTypeByTableName: vi.fn(), getEntityMetadata: vi.fn(), getEntityType: vi.fn() }
  }) as unknown as AiaoRx;

const okResult = (sql: string): SqliteSuccessResult => ({ sql, results: [], rowsAffected: 0, elapsed: 0 });

/** 连接桩：记下收到的语句；`fail` 返回错误时那条语句报错。 */
const createClient = (fail: (sql: string) => Error | undefined = () => undefined) => {
  const sqls: string[] = [];
  const client: SqliteClientLike = {
    execute: vi.fn(async (sql: string) => {
      sqls.push(sql);
      const error = fail(sql);
      if (error) throw error;
      return okResult(sql);
    }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    release: vi.fn().mockResolvedValue(undefined),
    version: vi.fn().mockResolvedValue('3.0.0'),
    addEventListener: vi.fn(),
    beginTransactionSql: () => WRITE_BEGIN
  };
  return { client, sqls };
};

const createAdapter = (client: SqliteClientLike, rx = createAiaoRxMock()): ReadTransactionAdapter => {
  const adapter = new ReadTransactionAdapter(rx, client);
  adapter.completeBootstrap();
  return adapter;
};

const emptyWhere = { where: { combinator: 'and' as const, rules: [] } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('只读入口开延迟事务', () => {
  it.each([
    ['readQuery', (adapter: ReadTransactionAdapter) => adapter.readQuery('SELECT 1')],
    ['仓库 find', (adapter: ReadTransactionAdapter) => adapter.getRepository(Todo).find(emptyWhere)],
    ['getMetadataByIds', (adapter: ReadTransactionAdapter) => firstValueFrom(adapter.getMetadataByIds('Todo', ['a']))]
  ])('%s：BEGIN 不带写锁，先读一次库头，再执行，最后 COMMIT', async (_name, read) => {
    const { client, sqls } = createClient();
    await read(createAdapter(client));

    expect(sqls.slice(0, 2)).toEqual(READ_PRELUDE);
    expect(sqls[2]).toMatch(/^SELECT /);
    expect(sqls.slice(3)).toEqual(['COMMIT;']);
  });

  it.each([
    ['query', (adapter: ReadTransactionAdapter) => adapter.query('SELECT 1')],
    ['writeQuery', (adapter: ReadTransactionAdapter) => adapter.writeQuery('DELETE FROM t')],
    ['runInTransaction', (adapter: ReadTransactionAdapter) => adapter.runInTransaction(async () => undefined, false)]
  ])('%s 不看语句，仍用客户端给的写事务开始语句', async (_name, write) => {
    const { client, sqls } = createClient();
    await write(createAdapter(client));

    expect(sqls[0]).toBe(WRITE_BEGIN);
    expect(sqls[1]).toBe('PRAGMA defer_foreign_keys = ON;');
  });

  it('引导窗内的 readQuery 与 query 一样只发这一条语句', async () => {
    const { client, sqls } = createClient();
    const adapter = new ReadTransactionAdapter(createAiaoRxMock(), client);

    await adapter.readQuery('SELECT 1');

    expect(sqls).toEqual(['SELECT 1']);
  });
});

describe('只读入口的其余规矩', () => {
  it('撞上被独占的库：在事务体之前回滚、退避重来，事务体只执行一次', async () => {
    let busy = 2;
    const { client, sqls } = createClient(sql =>
      sql === READ_PRELUDE[1] && busy-- > 0 ? new Error('database is locked') : undefined
    );
    const body = vi.fn(async () => 'done');

    await expect(createAdapter(client).runInReadTransaction(body)).resolves.toBe('done');

    expect(body).toHaveBeenCalledOnce();
    expect(sqls).toEqual([READ_PRELUDE, 'ROLLBACK', READ_PRELUDE, 'ROLLBACK', READ_PRELUDE, 'COMMIT;'].flat());
  });

  it('进行中的写事务提交之前，外部的读一条语句都不发', async () => {
    const { client, sqls } = createClient();
    const adapter = createAdapter(client);
    const release = Promise.withResolvers<void>();

    const writing = adapter.transaction(async executor => {
      await executor.execute('INSERT INTO t VALUES (1)');
      await release.promise;
    }, false);
    const reading = adapter.readQuery('SELECT outside');
    await vi.waitFor(() => expect(sqls).toContain('INSERT INTO t VALUES (1)'));
    expect(sqls).not.toContain('BEGIN;');
    release.resolve();
    await Promise.all([writing, reading]);

    const readBegin = sqls.indexOf('BEGIN;');
    expect(readBegin).toBeGreaterThan(sqls.indexOf('COMMIT;'));
    expect(sqls.indexOf('SELECT outside')).toBeGreaterThan(readBegin);
  });

  it('客户端共用时，读也在跨标签页的锁里跑', async () => {
    const { client } = createClient();
    const lockName = `sqlite-core-read-${Math.random().toString(36).slice(2)}`;
    const adapter = new ReadTransactionAdapter(createAiaoRxMock(), client, lockName);
    adapter.completeBootstrap();
    const request = vi.spyOn(navigator.locks, 'request');

    await adapter.readQuery('SELECT 1');

    expect(request).toHaveBeenCalledWith(lockName, expect.any(Function));
  });

  it('断开之后报 adapter_disconnected', async () => {
    const { client } = createClient();
    const adapter = createAdapter(client);
    await adapter.connect();
    await adapter.disconnect();

    await expect(adapter.readQuery('SELECT 1')).rejects.toMatchObject({ code: 'adapter_disconnected' });
    await expect(adapter.runInReadTransaction(async () => undefined)).rejects.toMatchObject({
      code: 'adapter_disconnected'
    });
  });

  it('事务体出错：回滚，原样抛出', async () => {
    const { client, sqls } = createClient();
    const failure = new Error('stop');

    await expect(
      createAdapter(client).runInReadTransaction(async () => {
        throw failure;
      })
    ).rejects.toBe(failure);

    expect(sqls.at(-1)).toBe('ROLLBACK');
  });

  /** 读盘出错时 SQLite 自己结束事务，接着的 `ROLLBACK` 报没有进行中的事务。 */
  const failingRead = (failedSql: string, rollbackMessage = 'cannot rollback - no transaction is active') => {
    let failures = 1;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    return createClient(sql => {
      if (sql === failedSql && failures-- > 0) return new Error('disk I/O error');
      return sql === 'ROLLBACK' ? new Error(rollbackMessage) : undefined;
    });
  };

  it('第一次读就读盘出错、SQLite 已自己回滚：原样抛出，连接留着，下一次照常读写', async () => {
    const { client, sqls } = failingRead(READ_PRELUDE[1]);
    const adapter = createAdapter(client);
    const body = vi.fn(async () => undefined);

    await expect(adapter.runInReadTransaction(body)).rejects.toThrow('disk I/O error');

    expect(body).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
    await expect(adapter.runInReadTransaction(async () => 'read')).resolves.toBe('read');
    await expect(adapter.transaction(async () => 'written', false)).resolves.toBe('written');
    expect(sqls.at(-1)).toBe('COMMIT;');
  });

  it.each([
    ['事务体已经跑过', 'SELECT 1', undefined],
    ['回滚因别的原因失败', READ_PRELUDE[1], 'disk I/O error']
  ])('%s：连接的状态说不准，照旧关掉', async (_name, failedSql, rollbackMessage) => {
    const { client } = failingRead(failedSql, rollbackMessage);
    const adapter = createAdapter(client);

    await expect(adapter.readQuery('SELECT 1')).rejects.toThrow('disk I/O error');

    expect(client.disconnect).toHaveBeenCalledOnce();
    await expect(adapter.readQuery('SELECT 1')).rejects.toMatchObject({ code: 'adapter_disconnected' });
  });

  it('装了工作树捕获：读照样过事务挂载点，事务仍是延迟的', async () => {
    const { client, sqls } = createClient();
    const adapter = createAdapter(client);
    const interceptTransaction = vi.fn<WorkingTreeCaptureHook['interceptTransaction']>((_host, next, fun, log) =>
      next(fun, log)
    );
    adapter.setWorkingTreeCaptureHook({
      bindMountTarget: vi.fn(),
      interceptTransaction
    } as unknown as WorkingTreeCaptureHook);

    await expect(adapter.runInReadTransaction(async () => 'read')).resolves.toBe('read');

    expect(interceptTransaction).toHaveBeenCalledOnce();
    expect(interceptTransaction).toHaveBeenCalledWith(adapter, expect.any(Function), expect.any(Function), false);
    expect(sqls).toEqual([...READ_PRELUDE, 'COMMIT;']);
  });
});

describe('事务里的只读入口', () => {
  it('经门面调用时复用当前事务，不重新入队', async () => {
    const { client, sqls } = createClient();

    await createAdapter(client).transaction(async executor => {
      const { adapter, id } = executor as SqliteTransactionExecutor;
      await adapter.readQuery('SELECT inside');
      await expect(adapter.runInReadTransaction(async inner => inner.id)).resolves.toBe(id);
    }, false);

    expect(sqls).toEqual([WRITE_BEGIN, 'PRAGMA defer_foreign_keys = ON;', 'SELECT inside', 'COMMIT;']);
  });
});
