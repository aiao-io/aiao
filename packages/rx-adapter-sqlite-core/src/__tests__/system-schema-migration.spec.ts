import {
  AiaoRx,
  AiaoRxChange,
  AiaoRxMigration,
  AiaoRxSystemMigrationLockError,
  RX_CHANGE_CODEC_WATERMARK,
  RX_SYSTEM_SCHEMA_VERSION,
  RX_SYSTEM_SCHEMA_WATERMARK,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  UnsupportedAiaoRxSystemVersionError,
  type EntityType
} from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../AiaoRxAdapterSqliteBase.js';
import { AiaoRxAdapterDesktopError } from '../desktop/desktop-error.js';
import { PRELUDE_BUSY_BACKOFF_MS } from '../sqlite-busy.js';
import type { SQLiteCompatibleType, SqliteResult } from '../sqlite-core.interface.js';
import { Todo } from './fixtures/Todo.js';

class MigrationTestAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'migration-test-sqlite';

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

interface MigrationClientState {
  readonly committedWatermarks: Set<string>;
  readonly sql: string[];
  /** 已存在的列，键为 `表名.列名`；`pragma_table_info` 按它回答，`ALTER TABLE … ADD COLUMN` 往里加 */
  readonly columns: Set<string>;
  /** 还要让几次 `BEGIN EXCLUSIVE` 报错 */
  failLocks: number;
  /** 每次 `BEGIN EXCLUSIVE` 报错之前先等多少毫秒，像桌面宿主那样 */
  lockWaitMs: number;
  lockError: Error;
  failCodecWatermarkOnce: boolean;
}

const result = (sql: string, rows: SQLiteCompatibleType[][] = [], rowsAffected = 0): SqliteResult => ({
  sql,
  rowsAffected,
  elapsed: 0,
  results: rows.length > 0 ? [{ columns: ['name'], rows }] : []
});

const ADD_COLUMN_PATTERN = /^ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)"/;

/**
 * 模拟 `migrateSystemSchema()` 面对的库：水位停在旧版本（6 / 7 / 8），表与水位行**已经是现名**。
 *
 * @remarks
 * 现名在这里是对的，不是改名遗漏：连接引导先跑 `upgradeLegacySystemNames()` 把改名之前的旧名库就地改成现名，
 * 之后才轮到 `migrateSystemSchema()` 补列、重建触发器、写水位，它永远只见到现名。旧名库本身的形状与升级
 * 见 `system/legacy-system-upgrade.spec.ts` 与 `shared-legacy-upgrade.suite.ts`。
 */
const createMigrationClient = (
  initialWatermarks: Iterable<string> = [],
  initialColumns: Iterable<string> = []
): { client: SqliteClientLike; state: MigrationClientState } => {
  const state: MigrationClientState = {
    committedWatermarks: new Set(initialWatermarks),
    sql: [],
    columns: new Set(initialColumns),
    failLocks: 0,
    lockWaitMs: 0,
    lockError: new Error('SQLITE_BUSY'),
    failCodecWatermarkOnce: false
  };
  let pendingWatermarks = new Set<string>();
  let transactionStarted = false;

  const execute = vi.fn(async (sql: string, bindings: SQLiteCompatibleType[] = []): Promise<SqliteResult> => {
    state.sql.push(sql);
    if (sql.length === 0) throw new Error('execute() requires a non-empty SQL string');
    if (sql.includes('BEGIN EXCLUSIVE')) {
      if (state.failLocks-- > 0) {
        if (state.lockWaitMs > 0) await new Promise(resolve => setTimeout(resolve, state.lockWaitMs));
        throw state.lockError;
      }
      transactionStarted = true;
      pendingWatermarks = new Set(state.committedWatermarks);
      return result(sql);
    }
    if (sql.includes('SELECT "name" FROM')) {
      return result(
        sql,
        Array.from(transactionStarted ? pendingWatermarks : state.committedWatermarks, watermark => [watermark])
      );
    }
    if (sql.includes('sqlite_master')) return result(sql, [[1]]);
    if (sql.includes('pragma_table_info')) {
      return result(sql, state.columns.has(`${String(bindings[0])}.${String(bindings[1])}`) ? [[1]] : []);
    }
    const addColumn = ADD_COLUMN_PATTERN.exec(sql);
    if (addColumn) {
      state.columns.add(`${addColumn[1]}.${addColumn[2]}`);
      return result(sql);
    }
    if (sql.includes('INSERT INTO') && typeof bindings[0] === 'string') {
      if (bindings[0] === RX_CHANGE_CODEC_WATERMARK && state.failCodecWatermarkOnce) {
        state.failCodecWatermarkOnce = false;
        throw new Error('injected watermark failure');
      }
      pendingWatermarks.add(bindings[0]);
      return result(sql);
    }
    if (sql === 'COMMIT;') {
      state.committedWatermarks.clear();
      for (const watermark of pendingWatermarks) state.committedWatermarks.add(watermark);
      transactionStarted = false;
      return result(sql);
    }
    if (sql === 'ROLLBACK;') {
      pendingWatermarks = new Set(state.committedWatermarks);
      transactionStarted = false;
      return result(sql);
    }
    return result(sql);
  });

  return {
    state,
    client: {
      execute,
      disconnect: vi.fn(async () => undefined),
      version: vi.fn(async () => '3.46.0'),
      addEventListener: vi.fn()
    }
  };
};

const createAiaoRx = (entities: EntityType[] = [Todo]): AiaoRx =>
  ({
    config: { dbName: 'migration-test', entities },
    context: {},
    connect: vi.fn(async () => undefined),
    dispatchEvent: vi.fn(),
    schemaManager: { getEntityMetadata: vi.fn(), getEntityTypeByTableName: vi.fn() }
  }) as unknown as AiaoRx;

const adapters = new Set<MigrationTestAdapter>();

const trackAdapter = (adapter: MigrationTestAdapter): MigrationTestAdapter => {
  adapters.add(adapter);
  return adapter;
};

afterEach(async () => {
  const pending = Array.from(adapters);
  adapters.clear();
  await Promise.all(pending.map(adapter => adapter.disconnect()));
});

describe('SQLite system schema migration', () => {
  it('全 log:false 实体升级时不执行空 trigger SQL', async () => {
    const { client } = createMigrationClient();
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx([AiaoRxChange, AiaoRxMigration]), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();
  });

  it('升级 legacy schema、重建业务 trigger，并且重复执行不改写历史', async () => {
    const { client, state } = createMigrationClient();
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await adapter.migrateSystemSchema();

    expect(state.committedWatermarks).toEqual(new Set([RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]));
    expect(state.sql.some(sql => sql.includes('CREATE TRIGGER'))).toBe(true);
    const writesAfterFirstMigration = state.sql.filter(sql => sql.includes('INSERT INTO')).length;
    const triggerCreatesAfterFirstMigration = state.sql.filter(sql => sql.includes('CREATE TRIGGER')).length;

    await adapter.migrateSystemSchema();

    expect(state.sql.filter(sql => sql.includes('INSERT INTO'))).toHaveLength(writesAfterFirstMigration);
    expect(state.sql.filter(sql => sql.includes('CREATE TRIGGER'))).toHaveLength(triggerCreatesAfterFirstMigration);
  });

  it('高版本在任何 trigger DDL 或 watermark DML 前 fail-fast', async () => {
    // 由当前版本推算「未来版本」，而不是写死数字 —— 写死的话下一次版本号 bump
    // 会让这个 fixture 变成「当前版本」，fail-fast 契约被悄悄跳过而测试仍然绿
    const { client, state } = createMigrationClient([
      `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}${RX_SYSTEM_SCHEMA_VERSION + 1}`
    ]);
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(UnsupportedAiaoRxSystemVersionError);

    expect(state.sql).toContain('ROLLBACK;');
    expect(state.sql.some(sql => sql.includes('CREATE TRIGGER') || sql.includes('INSERT INTO'))).toBe(false);
  });

  it('watermark DML 失败时回滚，下一次可完整重试', async () => {
    const { client, state } = createMigrationClient();
    state.failCodecWatermarkOnce = true;
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).rejects.toThrow('injected watermark failure');
    expect(state.committedWatermarks).toEqual(new Set());
    expect(state.sql).toContain('ROLLBACK;');

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();
    expect(state.committedWatermarks).toEqual(new Set([RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]));
  });

  const lockAttempts = (state: MigrationClientState) => state.sql.filter(sql => sql.includes('BEGIN EXCLUSIVE')).length;

  it('开事务时独占锁被别的连接占着：退避后重发 BEGIN，迁移只跑一遍（US-249）', async () => {
    const { client, state } = createMigrationClient();
    state.failLocks = 2;
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();

    expect(lockAttempts(state)).toBe(3);
    expect(state.sql).not.toContain('ROLLBACK;');
    expect(state.sql.filter(sql => sql === 'COMMIT;')).toHaveLength(1);
    expect(state.committedWatermarks).toEqual(new Set([RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]));
  });

  it('开事务报的不是忙：不重试，当场中止', async () => {
    const { client, state } = createMigrationClient();
    state.failLocks = 1;
    state.lockError = new Error('disk I/O error');
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).rejects.toMatchObject({
      name: 'AiaoRxSystemMigrationLockError',
      cause: state.lockError
    });
    expect(lockAttempts(state)).toBe(1);
  });

  it('独占锁一直拿不到：退避用尽后中止，业务 trigger 不启动', async () => {
    const { client, state } = createMigrationClient();
    state.failLocks = Infinity;
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).rejects.toBeInstanceOf(AiaoRxSystemMigrationLockError);

    expect(state.sql.at(-1)).toContain('BEGIN EXCLUSIVE');
    expect(lockAttempts(state)).toBe(PRELUDE_BUSY_BACKOFF_MS.length + 1);
    expect(state.sql.some(sql => sql.includes('CREATE TRIGGER') || sql.includes(RX_SYSTEM_SCHEMA_WATERMARK))).toBe(
      false
    );
  }, 20_000);

  it('桌面宿主每次都等满 5 秒再报忙：等过的算在内，不再从头等一遍', async () => {
    const { client, state } = createMigrationClient();
    state.failLocks = Infinity;
    state.lockWaitMs = 5_000;
    state.lockError = new AiaoRxAdapterDesktopError('database_busy', 'database is locked');
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();
    vi.useFakeTimers();
    try {
      const startedAt = performance.now();
      const migrating = adapter.migrateSystemSchema().catch((cause: unknown) => cause);
      await vi.runAllTimersAsync();

      await expect(migrating).resolves.toMatchObject({
        name: 'AiaoRxSystemMigrationLockError',
        cause: state.lockError
      });
      expect(lockAttempts(state)).toBe(1);
      expect(performance.now() - startedAt).toBe(state.lockWaitMs);
    } finally {
      vi.useRealTimers();
    }
  });

  // US-218 FR-021：模式 7 给 AiaoRxChange 加 rejectedAt / rejection 两列（可空、无默认值，旧行自然为 NULL）。
  it('模式 6 的库升级后给 AiaoRxChange 补上可空的 rejectedAt、rejection', async () => {
    const { client, state } = createMigrationClient([
      `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}6`,
      RX_CHANGE_CODEC_WATERMARK
    ]);
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await adapter.migrateSystemSchema();

    const addColumns = state.sql.filter(sql =>
      /^ALTER TABLE "rx\$rx_change" ADD COLUMN "(rejectedAt|rejection)"/.test(sql)
    );
    expect(addColumns).toHaveLength(2);
    for (const sql of addColumns) expect(sql).not.toMatch(/NOT NULL|DEFAULT/i);
    expect(state.committedWatermarks).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });

  it('模式 7 升级时先补表集来源列，再重建触发器；重复迁移不重复加列', async () => {
    const { client, state } = createMigrationClient(
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}7`, RX_CHANGE_CODEC_WATERMARK],
      ['rx$rx_change.rejectedAt', 'rx$rx_change.rejection']
    );
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();
    await adapter.migrateSystemSchema();

    const addition = state.sql.findIndex(sql => sql.includes('ADD COLUMN "tableSetSuffix"'));
    const trigger = state.sql.findIndex(sql => sql.includes('CREATE TRIGGER'));
    expect(addition).toBeGreaterThanOrEqual(0);
    expect(state.sql[addition]).not.toMatch(/NOT NULL|DEFAULT/i);
    expect(trigger).toBeGreaterThan(addition);
    expect(state.committedWatermarks).toContain(RX_SYSTEM_SCHEMA_WATERMARK);

    await adapter.migrateSystemSchema();
    expect(state.sql.filter(sql => sql.includes('ADD COLUMN "tableSetSuffix"'))).toHaveLength(1);
  });

  it('模式 8 的库升级后给 AiaoRxSync 补上可空的 remoteBackendId', async () => {
    const { client, state } = createMigrationClient(
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}8`, RX_CHANGE_CODEC_WATERMARK],
      ['rx$rx_change.rejectedAt', 'rx$rx_change.rejection', 'rx$rx_change.tableSetSuffix']
    );
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await adapter.migrateSystemSchema();

    const additions = state.sql.filter(sql => /^ALTER TABLE "rx\$rx_sync" ADD COLUMN "remoteBackendId"/.test(sql));
    expect(additions).toHaveLength(1);
    expect(additions[0]).not.toMatch(/NOT NULL|DEFAULT/i);
    expect(state.sql.some(sql => /ADD COLUMN "(rejectedAt|rejection|tableSetSuffix)"/.test(sql))).toBe(false);
    expect(state.committedWatermarks).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });

  it('remoteBackendId 已在、水位线仍停在模式 8 时不重复加列', async () => {
    const { client, state } = createMigrationClient(
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}8`, RX_CHANGE_CODEC_WATERMARK],
      ['rx$rx_change.rejectedAt', 'rx$rx_change.rejection', 'rx$rx_change.tableSetSuffix', 'rx$rx_sync.remoteBackendId']
    );
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();

    expect(state.sql.some(sql => /ADD COLUMN "(remoteBackendId|rejectedAt|rejection|tableSetSuffix)"/.test(sql))).toBe(
      false
    );
    expect(state.committedWatermarks).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });

  it('两列已在、水位线仍停在模式 6 时重复迁移不报错也不重复加列', async () => {
    const { client, state } = createMigrationClient(
      [`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}6`, RX_CHANGE_CODEC_WATERMARK],
      ['rx$rx_change.rejectedAt', 'rx$rx_change.rejection']
    );
    const adapter = trackAdapter(new MigrationTestAdapter(createAiaoRx(), client));
    await adapter.connect();

    await expect(adapter.migrateSystemSchema()).resolves.toBeUndefined();

    expect(state.sql.some(sql => /ADD COLUMN "(rejectedAt|rejection)"/.test(sql))).toBe(false);
    expect(state.committedWatermarks).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
  });
});
