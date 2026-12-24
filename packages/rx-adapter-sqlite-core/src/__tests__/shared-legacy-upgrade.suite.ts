/**
 * `rx` 改名的旧名升级在真实后端上的端到端（落盘标识符改名迁移方案 §6.2 的 U1 / U4 / U5 / U6 / U10）。
 *
 * @remarks
 * 旧库用「降级成旧库」夹具造（`legacy/legacy-database-fixture.ts`）：先用新代码建库写数据，再按旧名映射改写全部建表文本、
 * 在持久化位置重放并拷贝数据，补上旧水位（系统 schema 7）。然后用新代码 `connect()`，断言它被就地升级成现名。
 *
 * 源库放在与持久化目标同库名的另一个位置（能开内存库的后端用内存库，桌面后端用 `createRelocatedAdapter`）：
 * 加密列的认证域就是库名，换了库名旧密文本来就解不开，测不出密钥环有没有被搬对。
 *
 * 套件里的旧名（墓碑、旧函数名、旧包名）都是断言的对照物，本文件登记在旧名账本的旧库夹具里。
 */
import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxGrantState,
  AiaoRxIdentityMismatchError,
  AiaoRxMigration,
  AiaoRxSync,
  getEntityMetadata,
  RX_BACKUP_FORMAT,
  RX_CAPABILITY_WATERMARK_PREFIX,
  RX_SYSTEM_SCHEMA_WATERMARK,
  SyncType,
  WorktreeTableSet,
  type AiaoRxIdentity,
  type AiaoRxSystemContribution,
  type EntityType,
  type Plugin
} from '@aiao/rx';
import { cloneEntityClasses } from '@aiao/rx/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { indexTextForFts } from '../fts5/cjk-bigram.js';
import { SQLITE_KEYRING_TABLE } from '../keyring/keyring-table.js';
import type { SQLiteCompatibleType } from '../sqlite-core.interface.js';
import type { SqliteClientLike } from '../sqlite-core.types.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import {
  LEGACY_FTS_BIGRAM_SQL_FUNCTION,
  LEGACY_KEYRING_TABLE,
  LEGACY_MIGRATION_TABLE,
  LEGACY_RESTORE_MARKER_TABLE,
  LEGACY_SYSTEM_TABLES,
  legacySystemTableName,
  legacyTombstoneRowNames,
  SYSTEM_TABLES_BORN_AFTER_RENAME
} from '../system/legacy-system-names.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { LegacyUpgradeSuiteOptions, SqliteBackupHarness } from '../testing.js';
import {
  BACKUP_PASSPHRASE,
  backupErrorCode,
  chunkedSource,
  collectingSink,
  ENCRYPTED_ENTITIES,
  makeNote,
  PLAIN_ENTITIES,
  readNotes,
  rowsOf,
  scratchLocation,
  SEEDED_NOTES,
  seedNotes,
  uniqueDbName,
  withRawClient,
  type BackupLocation,
  type BackupSecret
} from './backup/sqlite-backup-fixture.js';
import {
  legacyBackupArchive,
  replayAsLegacyDatabase,
  snapshotDatabase,
  type DatabaseSnapshot
} from './legacy/legacy-database-fixture.js';

/** 0.0.28 发布时的系统 schema 版本：旧库水位停在这里。 */
const LEGACY_SYSTEM_SCHEMA_VERSION = 7;

/** 0.0.29 发布时的系统 schema 版本：第一个会把身份绑定写进库里的版本。 */
const IDENTITY_BINDING_SYSTEM_SCHEMA_VERSION = 9;

const OWNER: AiaoRxIdentity = { scope: 'https://legacy-upgrade.example', subject: 'anon' };
const STRANGER: AiaoRxIdentity = { scope: OWNER.scope, subject: 'someone-else' };

/**
 * {@link OWNER} 的两种身份摘要，写死的真实值：前者由 npm 上的 0.0.29 算出，后者是 0.0.30 起落盘的值。
 *
 * @remarks
 * 不用现在的代码算：摘要的算法变了，用同一份代码造出来的旧库与被测代码一起变，用例照样绿。
 */
const OWNER_LEGACY_KEY = '8f011970b3fc75941735bb22c8a2b0ecb1e953e91cd0810ccadb6d146ce9656a';
const OWNER_CURRENT_KEY = 'bd034c8e668364aa96cbbc24c36cc9e7ce9b77af0ac802725046fcd97d03b148';

/** 绑定给一个身份摘要的库里，现名迁移表应有的身份行：竞争行与绑定行。 */
const boundTo = (...keys: readonly string[]): string[] => [
  '__rx_identity_claim__',
  ...keys.map(key => `__rx_identity__:${key}`)
];

/** 一条用例里要开关好几次持久库：官方 sqlite-wasm 在忙的机器上会超过默认的 5 秒。 */
const MANY_OPENS_TIMEOUT = 30_000;

/** 往迁移表追加几行，执行时间照抄已有的行。 */
const insertMigrationRowsSql = (table: string, names: readonly string[]): string[] => {
  const target = quote_sql_identifier(table);
  return names.map(
    name => `INSERT INTO ${target} ("name", "executedAt") SELECT '${name}', max("executedAt") FROM ${target}`
  );
};

/** 0.0.29 带身份建库时写下的两行。 */
const legacyIdentityRowsSql = (): string[] =>
  insertMigrationRowsSql(LEGACY_MIGRATION_TABLE, ['__rxdb_identity_claim__', `__rxdb_identity__:${OWNER_LEGACY_KEY}`]);

/** 假的能力插件：只认领一个能力，用来验证认领行里的包说明符被换成现包名。 */
const PROBE_CAPABILITY = 'legacyProbe';
const PROBE_PACKAGE = '@aiao/rx-plugin-legacy-probe';

const PROBE_CONTRIBUTION: AiaoRxSystemContribution = {
  capability: PROBE_CAPABILITY,
  version: 1,
  packageSpecifier: PROBE_PACKAGE,
  entities: [],
  createInitialRows: () => [],
  createMigrations: () => [],
  bootstrapExisting: async () => undefined,
  writeBranchRows: async () => undefined,
  removeBranchRows: async () => undefined,
  prepareBranchSwitch: async () => undefined,
  takeOverBranchSwitch: async () => 'not_applicable',
  settleBranchSwitchFailure: async () => undefined
};

const legacyProbePlugin: Plugin = () => ({
  name: PROBE_CAPABILITY,
  lifecycle: 'scoped',
  system: PROBE_CONTRIBUTION,
  install: () => undefined
});

/** 核心的系统实体；插件贡献的由调用方经选项给（本包拿不到插件包）。 */
const CORE_SYSTEM_ENTITIES: readonly EntityType[] = [
  AiaoRxMigration,
  AiaoRxChange,
  AiaoRxBranch,
  AiaoRxSync,
  AiaoRxGrantState
];

const physical = (EntityClass: EntityType): string =>
  get_table_name_by_metadata(getEntityMetadata(EntityClass), WorktreeTableSet.MAIN);

/** 已注册 adapter 与假能力插件、尚未连接的实例。 */
interface LegacyAiaoRx {
  readonly rx: AiaoRx;
  readonly entities: EntityType[];
  adapter(): Promise<AiaoRxAdapterSqliteBase>;
  connect(): Promise<AiaoRxAdapterSqliteBase>;
  close(): Promise<void>;
}

const adapterAt = (harness: SqliteBackupHarness, rx: AiaoRx, location: BackupLocation): AiaoRxAdapterSqliteBase => {
  if (location !== 'relocated') return harness.createAdapter(rx, location);
  if (!harness.createRelocatedAdapter) {
    throw new Error(`${harness.adapterName} backup harness declares no memory storage but no relocated location`);
  }
  return harness.createRelocatedAdapter(rx);
};

const createLegacyAiaoRx = (
  harness: SqliteBackupHarness,
  dbName: string,
  entities: EntityType[],
  location: BackupLocation,
  identity?: AiaoRxIdentity
): LegacyAiaoRx => {
  const cloned = cloneEntityClasses(entities);
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'legacy-upgrade' },
    entities: cloned,
    identity,
    sync: { local: { adapter: harness.adapterName }, type: SyncType.None }
  });
  rx.adapter(harness.adapterName, db => adapterAt(harness, db, location));
  rx.use(legacyProbePlugin);
  const adapter = async () => (await rx.getAdapter(harness.adapterName)) as AiaoRxAdapterSqliteBase;
  let closed = false;
  return {
    rx,
    entities: cloned,
    adapter,
    async connect() {
      const connected = await adapter();
      await rx.connect(harness.adapterName);
      return connected;
    },
    async close() {
      if (closed) return;
      closed = true;
      await rx.disconnectAll();
      await harness.release?.(rx);
    }
  };
};

/** 目录里的一个对象（名字与建表文本）。 */
interface CatalogEntry {
  readonly type: string;
  readonly name: string;
  readonly sql: string;
}

const CATALOG_SQL = `SELECT type, name, coalesce(sql, '') FROM sqlite_master
  WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name`;

const catalogOf = (rows: unknown[][]): CatalogEntry[] =>
  rows.map(([type, name, sql]) => ({ type: String(type), name: String(name), sql: String(sql) }));

const rawCatalog = async (client: SqliteClientLike): Promise<CatalogEntry[]> =>
  catalogOf(rowsOf(await client.execute(CATALOG_SQL)));

const adapterCatalog = async (adapter: AiaoRxAdapterSqliteBase): Promise<CatalogEntry[]> =>
  catalogOf(rowsOf(await adapter.query(CATALOG_SQL)));

/** 名字或正文里还引用着旧名系统表（或旧名密钥环）的对象；墓碑本身除外。 */
const legacyReferences = (catalog: readonly CatalogEntry[]): CatalogEntry[] =>
  catalog.filter(
    entry =>
      entry.name !== LEGACY_MIGRATION_TABLE &&
      [...LEGACY_SYSTEM_TABLES, LEGACY_KEYRING_TABLE].some(
        legacy => entry.name.includes(legacy) || entry.sql.includes(legacy)
      )
  );

const readColumn = async (adapter: AiaoRxAdapterSqliteBase, sql: string): Promise<string[]> =>
  rowsOf(await adapter.query(sql)).map(row => String(row[0]));

/** 现名迁移表里的身份行（竞争行与绑定行），按写入先后。 */
const identityRowsOf = (names: readonly string[]): string[] => names.filter(name => name.startsWith('__rx_identity'));

const CURRENT_MIGRATION_NAMES_SQL = `SELECT "name" FROM ${quote_sql_identifier('rx$rx_migration')} ORDER BY "id"`;

const rawIdentityRows = async (client: SqliteClientLike): Promise<string[]> =>
  identityRowsOf(rowsOf(await client.execute(CURRENT_MIGRATION_NAMES_SQL)).map(row => String(row[0])));

/** 旧库专有的 FTS 触发器：按 bigram 的旧函数名调用，写进一张旁路表（npm 的 wa-sqlite 没有编进 FTS5）。 */
const legacyFtsProbeSql = (entities: EntityType[]): string[] => {
  const notes = quote_sql_identifier(physical(entities[1]));
  return [
    `CREATE TABLE "legacy_fts_probe" ("v" TEXT)`,
    `CREATE TRIGGER "legacy_fts_probe_ai" AFTER INSERT ON ${notes}
     BEGIN INSERT INTO "legacy_fts_probe" ("v") VALUES (${LEGACY_FTS_BIGRAM_SQL_FUNCTION}(NEW."title")); END`
  ];
};

/**
 * 旧名升级的端到端共享套件。
 *
 * @param harness - 后端（与备份套件共用同一份契约：持久化位置、同库名的另一个位置、释放）
 * @param options - 插件贡献的系统实体，用来核对旧名清单
 */
export const legacyUpgradeSuite = (harness: SqliteBackupHarness, options: LegacyUpgradeSuiteOptions = {}): void => {
  const scratch = scratchLocation(harness);

  describe(`${harness.adapterName} legacy system name upgrade`, () => {
    const opened: LegacyAiaoRx[] = [];

    afterEach(async () => {
      await Promise.all(opened.splice(0).map(db => db.close()));
    });

    const open = (
      dbName: string,
      entities: EntityType[],
      location: BackupLocation = 'persistent',
      identity?: AiaoRxIdentity
    ): LegacyAiaoRx => {
      const db = createLegacyAiaoRx(harness, dbName, entities, location, identity);
      opened.push(db);
      return db;
    };

    const openAs = (dbName: string, identity: AiaoRxIdentity): LegacyAiaoRx =>
      open(dbName, PLAIN_ENTITIES, 'persistent', identity);

    /**
     * 新代码在临时位置建库写数据，降级成旧库重放进同库名的持久化位置。
     *
     * @returns 库名与源库快照
     */
    const legacyDatabase = async (
      entities: EntityType[],
      seed: (db: LegacyAiaoRx, adapter: AiaoRxAdapterSqliteBase) => Promise<void>,
      extraSql: (db: LegacyAiaoRx) => readonly string[] = () => [],
      systemSchemaVersion = LEGACY_SYSTEM_SCHEMA_VERSION
    ): Promise<{ dbName: string; snapshot: DatabaseSnapshot }> => {
      const dbName = uniqueDbName('legacy');
      const source = open(dbName, entities, scratch);
      const adapter = await source.connect();
      await seed(source, adapter);
      const snapshot = await snapshotDatabase({
        execute: (sql: string, bindings?: SQLiteCompatibleType[]) => adapter.internalQuery(sql, bindings)
      });
      const extra = extraSql(source);
      await source.close();
      await withRawClient(harness, dbName, client =>
        replayAsLegacyDatabase(client, snapshot, { systemSchemaVersion, extraSql: extra })
      );
      return { dbName, snapshot };
    };

    /** 0.0.29 以 {@link OWNER} 的身份建的库。 */
    const identityBoundLegacyDatabase = async (): Promise<string> => {
      const { dbName } = await legacyDatabase(
        PLAIN_ENTITIES,
        db => seedNotes(db.entities),
        legacyIdentityRowsSql,
        IDENTITY_BINDING_SYSTEM_SCHEMA_VERSION
      );
      return dbName;
    };

    /** 系统表已是现名、身份行是指定几种摘要的库：0.0.30 / 0.0.31 不声明身份打开过旧库之后就是这样。 */
    const databaseBoundTo = async (keys: readonly string[]): Promise<string> => {
      const dbName = uniqueDbName('legacy-identity');
      const source = open(dbName, PLAIN_ENTITIES);
      await source.connect();
      await seedNotes(source.entities);
      await source.close();
      const rows = insertMigrationRowsSql(physical(AiaoRxMigration), boundTo(...keys));
      await withRawClient(harness, dbName, async client => {
        for (const sql of rows) await client.execute(sql);
      });
      return dbName;
    };

    const expectStrangerRefused = async (dbName: string): Promise<void> => {
      const stranger = openAs(dbName, STRANGER);
      await expect(stranger.connect()).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
      await stranger.close();
    };

    const adapterIdentityRows = async (adapter: AiaoRxAdapterSqliteBase): Promise<string[]> =>
      identityRowsOf(await readColumn(adapter, CURRENT_MIGRATION_NAMES_SQL));

    it('旧库首次 connect() 就地升级：表、索引、触发器全是现名，数据与变更日志完整，墓碑只剩两行水位', async () => {
      const { dbName, snapshot } = await legacyDatabase(PLAIN_ENTITIES, db => seedNotes(db.entities));
      const legacyCatalog = await withRawClient(harness, dbName, rawCatalog);
      expect(legacyCatalog.map(entry => entry.name)).toContain(LEGACY_MIGRATION_TABLE);
      expect(legacyCatalog.map(entry => entry.name)).not.toContain(physical(AiaoRxMigration));

      const target = open(dbName, PLAIN_ENTITIES);
      const adapter = await target.connect();

      const catalog = await adapterCatalog(adapter);
      expect(legacyReferences(catalog)).toEqual([]);
      for (const Entity of [AiaoRxMigration, AiaoRxChange, AiaoRxBranch, AiaoRxSync]) {
        expect(catalog).toContainEqual(expect.objectContaining({ type: 'table', name: physical(Entity) }));
      }
      const tombstone = quote_sql_identifier(LEGACY_MIGRATION_TABLE);
      expect(await readColumn(adapter, `SELECT "name" FROM ${tombstone} ORDER BY "id"`)).toEqual(
        legacyTombstoneRowNames()
      );

      const migrationTable = quote_sql_identifier(physical(AiaoRxMigration));
      const names = await readColumn(adapter, `SELECT "name" FROM ${migrationTable} ORDER BY "id"`);
      expect(names.filter(name => name.startsWith('__rxdb_'))).toEqual([]);
      expect(names).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
      expect(names.filter(name => name.startsWith(RX_CAPABILITY_WATERMARK_PREFIX))).toEqual([
        `${RX_CAPABILITY_WATERMARK_PREFIX}${PROBE_CAPABILITY}:1:${PROBE_PACKAGE}`
      ]);

      expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
      const changeTable = quote_sql_identifier(physical(AiaoRxChange));
      const changesBefore = snapshot.rows.get(physical(AiaoRxChange))?.rows ?? [];
      expect(changesBefore.length).toBeGreaterThan(0);
      expect(rowsOf(await adapter.query(`SELECT * FROM ${changeTable} ORDER BY "id"`))).toEqual(changesBefore);

      // 改写过的变更触发器照常记日志：写一行业务表，现名变更表多一行
      await makeNote(target.entities, 'after-upgrade').save();
      expect(rowsOf(await adapter.query(`SELECT count(*) FROM ${changeTable}`))[0][0]).toBe(changesBefore.length + 1);
    });

    it.skipIf(options.ftsBigramUnsupported !== undefined)(
      `旧库里按 bigram 旧函数名调用的 FTS 触发器：升级后写入业务表不报 no such function${
        options.ftsBigramUnsupported === undefined ? '' : ` — not applicable: ${options.ftsBigramUnsupported}`
      }`,
      async () => {
        const { dbName } = await legacyDatabase(
          PLAIN_ENTITIES,
          db => seedNotes(db.entities),
          db => legacyFtsProbeSql(db.entities)
        );
        const target = open(dbName, PLAIN_ENTITIES);
        const adapter = await target.connect();

        await makeNote(target.entities, '全文搜索').save();
        expect(await readColumn(adapter, `SELECT "v" FROM "legacy_fts_probe"`)).toEqual([indexTextForFts('全文搜索')]);
      }
    );

    it('连跑两次：升级过的库再连接一次，目录与迁移表一行不变', async () => {
      const { dbName } = await legacyDatabase(PLAIN_ENTITIES, db => seedNotes(db.entities));
      const first = open(dbName, PLAIN_ENTITIES);
      const firstAdapter = await first.connect();
      const migrationTable = quote_sql_identifier(physical(AiaoRxMigration));
      const catalog = await adapterCatalog(firstAdapter);
      const names = await readColumn(firstAdapter, `SELECT "name" FROM ${migrationTable} ORDER BY "id"`);
      await first.close();

      const second = open(dbName, PLAIN_ENTITIES);
      const secondAdapter = await second.connect();
      expect(await adapterCatalog(secondAdapter)).toEqual(catalog);
      expect(await readColumn(secondAdapter, `SELECT "name" FROM ${migrationTable} ORDER BY "id"`)).toEqual(names);
      expect(await readNotes(secondAdapter, second.entities)).toEqual(SEEDED_NOTES);
    });

    it('加密库：升级后用原口令解锁，旧密文照常读出，密钥环只剩现名一张', async () => {
      const { dbName } = await legacyDatabase(ENCRYPTED_ENTITIES, async (db, adapter) => {
        await adapter.encryption.unlock({ passphrase: BACKUP_PASSPHRASE });
        const Secret = db.entities[0] as typeof BackupSecret;
        const secret = new Secret();
        secret.label = 'only';
        secret.secret = 'legacy-secret';
        await secret.save();
      });
      const legacyTables = (await withRawClient(harness, dbName, rawCatalog)).map(entry => entry.name);
      expect(legacyTables).toContain(LEGACY_KEYRING_TABLE);
      expect(legacyTables).not.toContain(SQLITE_KEYRING_TABLE);

      const target = open(dbName, ENCRYPTED_ENTITIES);
      const adapter = await target.connect();
      await adapter.encryption.unlock({ passphrase: BACKUP_PASSPHRASE });
      const Secret = target.entities[0] as typeof BackupSecret;
      const secrets = await adapter.getRepository(Secret).find({ where: { combinator: 'and', rules: [] } });
      expect(secrets.map(secret => secret.secret)).toEqual(['legacy-secret']);
      const tables = (await adapterCatalog(adapter)).filter(entry => entry.type === 'table').map(entry => entry.name);
      expect(tables).toContain(SQLITE_KEYRING_TABLE);
      expect(tables).not.toContain(LEGACY_KEYRING_TABLE);
    });

    it('升级在改名之后失败：整段回滚，库停在旧名完整状态；去掉故障后重连升级成功', async () => {
      const { dbName } = await legacyDatabase(
        PLAIN_ENTITIES,
        db => seedNotes(db.entities),
        () => [
          `CREATE TRIGGER "legacy_inject_failure" BEFORE UPDATE ON ${quote_sql_identifier(LEGACY_MIGRATION_TABLE)}
           BEGIN SELECT RAISE(ABORT, 'injected upgrade failure'); END`
        ]
      );
      const before = await withRawClient(harness, dbName, rawCatalog);

      const failing = open(dbName, PLAIN_ENTITIES);
      await expect(failing.connect()).rejects.toThrow(/injected upgrade failure/);
      await failing.close();
      expect(await withRawClient(harness, dbName, rawCatalog)).toEqual(before);

      await withRawClient(harness, dbName, client => client.execute(`DROP TRIGGER "legacy_inject_failure"`));
      const target = open(dbName, PLAIN_ENTITIES);
      const adapter = await target.connect();
      expect(legacyReferences(await adapterCatalog(adapter))).toEqual([]);
      expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
    });

    it(
      '0.0.29 绑定过身份的库：别人被拒，绑定不变；原主人打开，旧摘要换成现行摘要，数据完整',
      async () => {
        const dbName = await identityBoundLegacyDatabase();
        await expectStrangerRefused(dbName);
        expect(await withRawClient(harness, dbName, rawIdentityRows)).toEqual(boundTo(OWNER_LEGACY_KEY));

        const owner = openAs(dbName, OWNER);
        const adapter = await owner.connect();
        expect(await readNotes(adapter, owner.entities)).toEqual(SEEDED_NOTES);
        expect(await adapterIdentityRows(adapter)).toEqual(boundTo(OWNER_CURRENT_KEY));
      },
      MANY_OPENS_TIMEOUT
    );

    it.each([
      ['0.0.30 起写的现行摘要', [OWNER_CURRENT_KEY]],
      ['0.0.29 的旧摘要', [OWNER_LEGACY_KEY]],
      ['同一身份的旧、新两行', [OWNER_LEGACY_KEY, OWNER_CURRENT_KEY]]
    ])(
      '系统表已是现名、绑定行是%s：别人被拒且库不变，原主人打开后只留现行摘要一行',
      async (_label, keys) => {
        const dbName = await databaseBoundTo(keys);
        const before = await withRawClient(harness, dbName, snapshotDatabase);
        await expectStrangerRefused(dbName);
        expect(await withRawClient(harness, dbName, snapshotDatabase)).toEqual(before);

        const owner = openAs(dbName, OWNER);
        const adapter = await owner.connect();
        expect(await readNotes(adapter, owner.entities)).toEqual(SEEDED_NOTES);
        expect(await adapterIdentityRows(adapter)).toEqual(boundTo(OWNER_CURRENT_KEY));
        await owner.close();
        await expectStrangerRefused(dbName);
      },
      MANY_OPENS_TIMEOUT
    );

    it(
      '原主人的两个标签页同时首次打开：都连上，绑定行只有现行摘要一行',
      async () => {
        const dbName = await databaseBoundTo([OWNER_LEGACY_KEY]);
        const tabs = [openAs(dbName, OWNER), openAs(dbName, OWNER)];

        const adapters = await Promise.all(tabs.map(tab => tab.connect()));

        for (const adapter of adapters) {
          expect(await adapterIdentityRows(adapter)).toEqual(boundTo(OWNER_CURRENT_KEY));
        }
      },
      MANY_OPENS_TIMEOUT
    );

    it(
      '改写身份摘要失败：整笔回滚、连接失败；去掉故障后重连成功',
      async () => {
        const dbName = await databaseBoundTo([OWNER_LEGACY_KEY]);
        await withRawClient(harness, dbName, client =>
          client.execute(
            `CREATE TRIGGER "inject_identity_failure" AFTER DELETE ON ${quote_sql_identifier(physical(AiaoRxMigration))}
             WHEN OLD."name" GLOB '__rx_identity__:*'
             BEGIN SELECT RAISE(ABORT, 'injected identity rewrite failure'); END`
          )
        );
        const failing = openAs(dbName, OWNER);
        await expect(failing.connect()).rejects.toThrow(/injected identity rewrite failure/);
        await failing.close();
        await withRawClient(harness, dbName, async client => {
          expect(await rawIdentityRows(client)).toEqual(boundTo(OWNER_LEGACY_KEY));
          await client.execute(`DROP TRIGGER "inject_identity_failure"`);
        });

        const adapter = await openAs(dbName, OWNER).connect();
        expect(await adapterIdentityRows(adapter)).toEqual(boundTo(OWNER_CURRENT_KEY));
      },
      MANY_OPENS_TIMEOUT
    );

    it(
      '0.0.29 绑定过身份的归档：别人恢复被拒，原主人恢复成功，首次 connect() 换成现行摘要',
      async () => {
        const dbName = uniqueDbName('legacy-id-bak');
        const source = open(dbName, PLAIN_ENTITIES, scratch);
        const sourceAdapter = await source.connect();
        await seedNotes(source.entities);
        const rows = insertMigrationRowsSql(physical(AiaoRxMigration), boundTo(OWNER_LEGACY_KEY));
        for (const sql of rows) await sourceAdapter.internalQuery(sql);
        const out = collectingSink();
        await sourceAdapter.backup(out.sink);
        await source.close();
        const archive = await legacyBackupArchive(out.bytes(), IDENTITY_BINDING_SYSTEM_SCHEMA_VERSION);

        const stranger = openAs(dbName, STRANGER);
        const refused = (await stranger.adapter()).restore(chunkedSource(archive).stream);
        expect(await backupErrorCode(refused)).toBe('incompatible_archive');
        await stranger.close();

        const owner = openAs(dbName, OWNER);
        await (await owner.adapter()).restore(chunkedSource(archive).stream);
        const adapter = await owner.connect();
        expect(await readNotes(adapter, owner.entities)).toEqual(SEEDED_NOTES);
        expect(await adapterIdentityRows(adapter)).toEqual(boundTo(OWNER_CURRENT_KEY));
      },
      MANY_OPENS_TIMEOUT
    );

    it('旧客户端写的归档（旧格式与版本段键、系统 schema 7、旧名结构）恢复成功，首次 connect() 后升级到现名', async () => {
      const dbName = uniqueDbName('legacy-archive');
      const source = open(dbName, PLAIN_ENTITIES, scratch);
      const sourceAdapter = await source.connect();
      await seedNotes(source.entities);
      const out = collectingSink();
      await sourceAdapter.backup(out.sink);
      await source.close();
      const archive = await legacyBackupArchive(out.bytes(), LEGACY_SYSTEM_SCHEMA_VERSION);

      const target = open(dbName, PLAIN_ENTITIES);
      const result = await (await target.adapter()).restore(chunkedSource(archive).stream);
      expect(result.manifest.format).toBe(RX_BACKUP_FORMAT);
      expect(result.manifest.rx.systemSchemaVersion).toBe(LEGACY_SYSTEM_SCHEMA_VERSION);
      const restored = (await withRawClient(harness, dbName, rawCatalog)).map(entry => entry.name);
      expect(restored).toContain(LEGACY_MIGRATION_TABLE);
      expect(restored).not.toContain(physical(AiaoRxMigration));

      const adapter = await target.connect();
      expect(legacyReferences(await adapterCatalog(adapter))).toEqual([]);
      expect(await readNotes(adapter, target.entities)).toEqual(SEEDED_NOTES);
      expect(
        await readColumn(adapter, `SELECT "name" FROM ${quote_sql_identifier(LEGACY_MIGRATION_TABLE)} ORDER BY "id"`)
      ).toEqual(legacyTombstoneRowNames());
    });

    it('旧客户端恢复到一半留下的旧名标记：连接报 restore_incomplete，cleanupIncompleteRestore() 能清掉', async () => {
      const dbName = uniqueDbName('legacy-marker');
      await withRawClient(harness, dbName, async client => {
        await client.execute(
          `CREATE TABLE ${quote_sql_identifier(LEGACY_RESTORE_MARKER_TABLE)} (started_at TEXT NOT NULL)`
        );
        await client.execute(`CREATE TABLE "half_restored" ("id" TEXT)`);
      });

      expect(await backupErrorCode(open(dbName, PLAIN_ENTITIES).connect())).toBe('restore_incomplete');

      expect(await (await open(dbName, PLAIN_ENTITIES).adapter()).cleanupIncompleteRestore()).toBe(true);
      const tables = (await withRawClient(harness, dbName, rawCatalog)).map(entry => entry.name);
      expect(tables).not.toContain(LEGACY_RESTORE_MARKER_TABLE);
      expect(tables).not.toContain('half_restored');
      const target = open(dbName, PLAIN_ENTITIES);
      await target.connect();
    });

    it('旧名清单与现名实体元数据逐张对得上', async () => {
      // 插件只 use() 到一个不连接的实例上，读它登记的系统实体（核心五张 + 插件贡献的）
      const probe = new AiaoRx({
        dbName: uniqueDbName('legacy-names'),
        context: { userId: 'legacy-upgrade' },
        entities: [],
        sync: { local: { adapter: harness.adapterName }, type: SyncType.None }
      });
      try {
        for (const plugin of options.systemPlugins ?? []) probe.use(plugin);
        expect(probe.systemEntities).toEqual(expect.arrayContaining([...CORE_SYSTEM_ENTITIES]));
        const tables = probe.systemEntities.map(physical);
        // 改名之后才有的表没有旧名；登记在那份清单里的必须真是现在的系统表，清单不能比现状多
        expect(tables).toEqual(
          expect.arrayContaining(options.systemPlugins ? [...SYSTEM_TABLES_BORN_AFTER_RENAME] : [])
        );
        const legacy = tables
          .filter(table => !SYSTEM_TABLES_BORN_AFTER_RENAME.includes(table))
          .map(table => legacySystemTableName(table));
        expect(legacy).not.toContain(undefined);
        // 调用方把贡献系统实体的插件都给全了，两份清单必须完全相等：旧名清单漏一张，那张表升级后就成了孤儿
        if (options.systemPlugins) expect(new Set(legacy)).toEqual(new Set(LEGACY_SYSTEM_TABLES));
      } finally {
        await probe.destroy();
      }
    });
  });
};
