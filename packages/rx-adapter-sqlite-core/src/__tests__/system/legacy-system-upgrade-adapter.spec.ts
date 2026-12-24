/**
 * `AiaoRxAdapterSqliteBase.upgradeLegacySystemNames()` 的接线：热路径不开事务、拿不到独占锁时库不动、
 * 回滚本身失败时作废连接。判据与改名步骤在真实引擎上的覆盖见 `legacy-system-upgrade.spec.ts`。
 */
import { AiaoRx, AiaoRxSystemMigrationLockError } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import type { SQLiteCompatibleType, SqliteResult } from '../../sqlite-core.interface.js';
import { LEGACY_MIGRATION_TABLE } from '../../system/legacy-system-names.js';
import { Todo } from '../fixtures/Todo.js';

class UpgradeTestAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'legacy-upgrade-test-sqlite';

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

const result = (sql: string, rows: SQLiteCompatibleType[][] = []): SqliteResult => ({
  sql,
  rowsAffected: 0,
  elapsed: 0,
  results: [{ columns: ['name'], rows }]
});

interface ClientScript {
  /** 目录里在的表（热路径与事务里的目录查询按它回答） */
  readonly tables: readonly string[];
  readonly failBegin?: boolean;
  /** 第几条目录查询报忙（从 1 数） */
  readonly busyCatalogRead?: number;
  readonly failAlter?: boolean;
  readonly failRollback?: boolean;
}

const createClient = (script: ClientScript) => {
  const sql: string[] = [];
  let catalogReads = 0;
  const execute = vi.fn(async (statement: string, bindings: SQLiteCompatibleType[] = []): Promise<SqliteResult> => {
    sql.push(statement);
    if (statement.includes('BEGIN EXCLUSIVE') && script.failBegin) throw new Error('SQLITE_BUSY');
    if (statement.includes('sqlite_master') && ++catalogReads === script.busyCatalogRead) {
      throw new Error('database is locked');
    }
    if (statement.startsWith('ALTER TABLE') && script.failAlter) throw new Error('injected alter failure');
    if (statement === 'ROLLBACK;' && script.failRollback) throw new Error('injected rollback failure');
    if (statement.includes(`sqlite_master WHERE type = 'table' AND name IN (`)) {
      return result(
        statement,
        bindings.filter(name => script.tables.includes(String(name))).map(name => [name])
      );
    }
    if (statement.includes(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
      return result(
        statement,
        script.tables.map(name => [name])
      );
    }
    if (statement.includes(`SELECT sql FROM sqlite_master WHERE type = 'table'`)) {
      return result(statement, [[`CREATE TABLE "${LEGACY_MIGRATION_TABLE}" ("id" INTEGER PRIMARY KEY, "name" TEXT)`]]);
    }
    return result(statement);
  });
  const disconnect = vi.fn(async () => undefined);
  const client: SqliteClientLike = {
    execute,
    disconnect,
    version: vi.fn(async () => '3.47.0'),
    addEventListener: vi.fn()
  };
  return { client, sql, disconnect };
};

const createAiaoRx = (): AiaoRx =>
  ({
    config: { dbName: 'legacy-upgrade-test', entities: [Todo] },
    context: {},
    connect: vi.fn(async () => undefined),
    dispatchEvent: vi.fn(),
    schemaManager: { getEntityMetadata: vi.fn(), getEntityTypeByTableName: vi.fn() }
  }) as unknown as AiaoRx;

const adapters = new Set<UpgradeTestAdapter>();

const connectAdapter = async (client: SqliteClientLike): Promise<UpgradeTestAdapter> => {
  const adapter = new UpgradeTestAdapter(createAiaoRx(), client);
  adapters.add(adapter);
  await adapter.connect();
  return adapter;
};

afterEach(async () => {
  const pending = [...adapters];
  adapters.clear();
  await Promise.all(pending.map(adapter => adapter.disconnect().catch(() => undefined)));
});

describe('AiaoRxAdapterSqliteBase.upgradeLegacySystemNames', () => {
  it('没有旧名的库只问一次目录：不开事务、不写一行', async () => {
    const { client, sql } = createClient({ tables: ['rx$rx_migration'] });
    const adapter = await connectAdapter(client);
    sql.length = 0;

    await adapter.upgradeLegacySystemNames();

    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('sqlite_master');
  });

  it('问目录时撞上别的连接占着的锁：退避后重问（US-249）', async () => {
    const { client, sql } = createClient({ tables: ['rx$rx_migration'], busyCatalogRead: 1 });
    const adapter = await connectAdapter(client);
    sql.length = 0;

    await adapter.upgradeLegacySystemNames();

    expect(sql).toHaveLength(2);
    expect(sql[1]).toBe(sql[0]);
  });

  it('拿不到独占锁：退避用尽后抛 AiaoRxSystemMigrationLockError，一条改名语句都没发', async () => {
    const { client, sql } = createClient({ tables: [LEGACY_MIGRATION_TABLE], failBegin: true });
    const adapter = await connectAdapter(client);

    await expect(adapter.upgradeLegacySystemNames()).rejects.toBeInstanceOf(AiaoRxSystemMigrationLockError);
    expect(sql.at(-1)).toContain('BEGIN EXCLUSIVE');
    expect(sql.some(statement => statement.startsWith('ALTER TABLE'))).toBe(false);
  });

  it('改名失败时回滚；回滚本身也失败就作废连接，原错误照常抛出', async () => {
    const { client, sql, disconnect } = createClient({
      tables: [LEGACY_MIGRATION_TABLE],
      failAlter: true,
      failRollback: true
    });
    const adapter = await connectAdapter(client);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(adapter.upgradeLegacySystemNames()).rejects.toThrow('injected alter failure');
    } finally {
      consoleError.mockRestore();
    }

    expect(sql).toContain('ROLLBACK;');
    expect(sql).not.toContain('COMMIT;');
    expect(disconnect).toHaveBeenCalled();
  });
});
