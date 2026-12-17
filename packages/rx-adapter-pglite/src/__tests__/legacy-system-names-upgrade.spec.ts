/**
 * 旧名库（`@aiao/rxdb` 时代：schema `rxdb`、表 `rxdb.rxdb_*`）经新代码 `connect()` 就地升级成现名的端到端用例。
 *
 * @remarks
 * 只在 Node 下跑（磁盘库，断开再重开）。旧库由 `legacy-pglite-fixture.ts` 从一份现名库降级得到，**本文件与夹具里的旧名是
 * 故意的**——它们是升级的输入。判据以「升级库的目录与同配置新建库逐项相同（墓碑 schema 除外）」为主：漏改一个派生名、
 * 多一条重复索引或通知触发器，都会在这里显形。
 */
import {
  AiaoRx,
  AiaoRxSystemMigrationLockError,
  Entity,
  EntityBase,
  PropertyType,
  RX_SYSTEM_SCHEMA_WATERMARK,
  SyncType,
  type AiaoRxIdentity,
  type EntityType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import {
  adapterQueryable,
  captureLegacyFixture,
  downgradeToLegacyDatabase,
  readCatalogSnapshot,
  withoutTombstone,
  type CatalogSnapshot,
  type LegacySystemSchemaVersion
} from './legacy-pglite-fixture.js';

@Entity({
  name: 'LegacyUpgradeTodo',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'counter', type: PropertyType.bigint, nullable: true }
  ]
})
class LegacyUpgradeTodo extends EntityBase {
  title!: string;
  counter!: bigint | null;
}

@Entity({
  name: 'LegacyUpgradeSecret',
  properties: [{ name: 'secret', type: PropertyType.string, encrypted: true }]
})
class LegacyUpgradeSecret extends EntityBase {
  secret!: string;
}

const IDENTITY: AiaoRxIdentity = { scope: 'https://legacy-upgrade.example', subject: 'anon' };
const PASSPHRASE = 'legacy-upgrade-passphrase';

interface DatabaseOptions {
  readonly entities?: EntityType[];
  readonly identity?: AiaoRxIdentity;
}

const databases = new Set<AiaoRx>();
const directories = new Set<string>();
let databaseIndex = 0;

afterEach(async () => {
  const pending = [...databases];
  databases.clear();
  await Promise.all(pending.map(database => database.disconnectAll().catch(() => undefined)));
  const dirs = [...directories];
  directories.clear();
  await Promise.all(dirs.map(directory => rm(directory, { recursive: true, force: true })));
});

const createDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'aiao-pglite-legacy-names-'));
  directories.add(directory);
  return directory;
};

const createDatabase = (dataDir: string, dbName: string, options: DatabaseOptions = {}): AiaoRx => {
  const rx = new AiaoRx({
    dbName,
    entities: options.entities ?? [LegacyUpgradeTodo],
    identity: options.identity,
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', database => new AiaoRxAdapterPGlite(database, { dataDir }));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginWorkingTree);
  databases.add(rx);
  return rx;
};

const connect = async (rx: AiaoRx): Promise<AiaoRxAdapterPGlite> =>
  (await rx.connect('pglite')) as unknown as AiaoRxAdapterPGlite;

const close = async (rx: AiaoRx): Promise<void> => {
  await rx.disconnectAll();
  databases.delete(rx);
};

/** 直接开在数据目录上的 PGlite：降级与断言用，用完即关，不与适配器同时开着。 */
const withRawDatabase = async <T>(dataDir: string, run: (pg: PGlite) => Promise<T>): Promise<T> => {
  const pg = new PGlite(dataDir);
  await pg.waitReady;
  try {
    return await run(pg);
  } finally {
    await pg.close();
  }
};

/** 同配置新建一个库，取它的目录快照作对照。 */
const freshCatalog = async (options: DatabaseOptions = {}): Promise<CatalogSnapshot> => {
  const rx = createDatabase(await createDirectory(), `legacy-names-fresh-${++databaseIndex}`, options);
  const adapter = await connect(rx);
  const snapshot = await readCatalogSnapshot(adapterQueryable(adapter));
  await close(rx);
  return snapshot;
};

const changeRows = (pg: PGlite | AiaoRxAdapterPGlite, table: string) => {
  const sql = `SELECT "id", "type", "entityId", "branchId", "transactionId", "patch"::text AS "patch"
    FROM ${table} ORDER BY "id"`;
  return pg instanceof PGlite ? pg.query(sql) : pg.internalQuery(sql);
};

const migrationNames = async (adapter: AiaoRxAdapterPGlite, table = '"rx"."rx_migration"'): Promise<string[]> =>
  (await adapter.internalQuery<{ name: string }>(`SELECT "name" FROM ${table} ORDER BY "name"`)).rows.map(
    row => row.name
  );

interface LegacyDatabase {
  readonly dataDir: string;
  readonly dbName: string;
  readonly changes: unknown[];
  readonly sequence: number;
}

/**
 * 用现在的代码建库、写几笔、断开，再降级成指定版本的旧库。
 *
 * @param version - 旧库标成哪个系统 schema 版本
 * @param options - 实体与身份
 * @param seed - 连着现名库时写数据
 */
const createLegacyDatabase = async (
  version: LegacySystemSchemaVersion,
  options: DatabaseOptions = {},
  seed: (rx: AiaoRx, adapter: AiaoRxAdapterPGlite) => Promise<void> = seedTodos
): Promise<LegacyDatabase> => {
  const dataDir = await createDirectory();
  const dbName = `legacy-names-${++databaseIndex}`;
  const rx = createDatabase(dataDir, dbName, options);
  const adapter = await connect(rx);
  await seed(rx, adapter);
  const capture = await captureLegacyFixture(adapter);
  const changes = (await changeRows(adapter, '"rx"."rx_change"')).rows;
  const sequence = await adapter.getAiaoRxChangeSequence();
  await close(rx);
  await withRawDatabase(dataDir, pg => downgradeToLegacyDatabase(pg, capture, version));
  return { dataDir, dbName, changes, sequence };
};

const seedTodos = async (rx: AiaoRx): Promise<void> => {
  const first = rx.entityManager.instantiate(LegacyUpgradeTodo);
  first.title = 'first';
  first.counter = 9007199254740993n;
  await first.save();
  const second = rx.entityManager.instantiate(LegacyUpgradeTodo);
  second.title = 'second';
  second.counter = null;
  await second.save();
  first.title = 'first, edited';
  await first.save();
  await second.remove();
};

const legacyTables = async (dataDir: string): Promise<string[]> =>
  withRawDatabase(dataDir, async pg =>
    (
      await pg.query<{ name: string }>(
        `SELECT schemaname || '.' || tablename AS name FROM pg_tables
         WHERE schemaname IN ('rx', 'rxdb') ORDER BY 1`
      )
    ).rows.map(row => row.name)
  );

describe('PGlite legacy system names upgrade', () => {
  it.each([7, 8, 9] as const)('系统 schema %i 的旧库：connect() 改成现名，目录与新建库逐项相同', async version => {
    const fresh = await freshCatalog();
    const legacy = await createLegacyDatabase(version);
    const before = await legacyTables(legacy.dataDir);
    expect(before).toContain('rxdb.rxdb_change');
    expect(before.some(name => name.startsWith('rx.'))).toBe(false);

    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    const adapter = await connect(rx);

    expect(withoutTombstone(await readCatalogSnapshot(adapterQueryable(adapter)))).toEqual(fresh);
    expect(await migrationNames(adapter, '"rxdb"."rxdb_migration"')).toEqual([
      '__rxdb_change_codec__:1',
      '__rxdb_system_schema__:10'
    ]);
    const names = await migrationNames(adapter);
    expect(names).toContain(RX_SYSTEM_SCHEMA_WATERMARK);
    expect(names).toContain('__rx_capability__:workingTree:1:@aiao/rx-plugin-working-tree');
    expect(names.filter(name => name.startsWith('__rxdb'))).toEqual([]);
    // 业务行与日志逐行未动，序列从旧值往后走，不回到 1
    const todos = await adapter.internalQuery<{ title: string; counter: string | null }>(
      `SELECT "title", "counter"::text AS "counter" FROM "public"."LegacyUpgradeTodo" ORDER BY "title"`
    );
    expect(todos.rows).toEqual([{ title: 'first, edited', counter: '9007199254740993' }]);
    expect((await changeRows(adapter, '"rx"."rx_change"')).rows).toEqual(legacy.changes);
    expect(await adapter.getAiaoRxChangeSequence()).toBe(legacy.sequence);

    // 一个事务里两笔写入：变更触发器写进现名日志表，事务 ID 经 `rx.transaction_id` 分到同一组
    await adapter.transaction(async executor => {
      const third = rx.entityManager.instantiate(LegacyUpgradeTodo);
      third.title = 'third';
      third.counter = 1n;
      const fourth = rx.entityManager.instantiate(LegacyUpgradeTodo);
      fourth.title = 'fourth';
      fourth.counter = 2n;
      await executor.saveMany([third, fourth]);
    });
    const after = (await changeRows(adapter, '"rx"."rx_change"')).rows as Array<{ transactionId: string | null }>;
    const written = after.slice(legacy.changes.length);
    expect(written).toHaveLength(2);
    expect(written[0]?.transactionId).toEqual(expect.any(String));
    expect(written[1]?.transactionId).toBe(written[0]?.transactionId);
    await close(rx);

    // 再开一次：什么都不做，目录不变（没有重复索引、没有第二条通知触发器）
    const reopened = createDatabase(legacy.dataDir, legacy.dbName);
    const reopenedAdapter = await connect(reopened);
    expect(withoutTombstone(await readCatalogSnapshot(adapterQueryable(reopenedAdapter)))).toEqual(fresh);
  });

  it('身份绑定随旧行名一起改名：同一身份照常打开，换一个身份被拒', async () => {
    const legacy = await createLegacyDatabase(9, { identity: IDENTITY });
    const rx = createDatabase(legacy.dataDir, legacy.dbName, { identity: IDENTITY });
    const adapter = await connect(rx);
    const names = await migrationNames(adapter);
    expect(names).toContain('__rx_identity_claim__');
    expect(names.filter(name => name.startsWith('__rx_identity__:'))).toHaveLength(1);
    await close(rx);

    const stranger = createDatabase(legacy.dataDir, legacy.dbName, {
      identity: { scope: IDENTITY.scope, subject: 'someone-else' }
    });
    await expect(connect(stranger)).rejects.toMatchObject({ name: 'AiaoRxIdentityMismatchError' });
  });

  it('加密库 7 → 10：密钥环表随之改名，原口令解锁后旧密文可读', async () => {
    const entities = [LegacyUpgradeSecret];
    const legacy = await createLegacyDatabase(7, { entities }, async (rx, adapter) => {
      await adapter.encryption.unlock({ passphrase: PASSPHRASE });
      const note = rx.entityManager.instantiate(LegacyUpgradeSecret);
      note.secret = 'top secret';
      await note.save();
    });
    expect(
      await withRawDatabase(legacy.dataDir, async pg => (await pg.query(`SELECT * FROM rxdb_db_keyring`)).rows)
    ).toHaveLength(1);

    const rx = createDatabase(legacy.dataDir, legacy.dbName, { entities });
    const adapter = await connect(rx);
    const tables = await adapter.internalQuery<{ legacy: boolean; current: boolean }>(
      `SELECT to_regclass('rxdb_db_keyring') IS NOT NULL AS legacy, to_regclass('rx_db_keyring') IS NOT NULL AS current`
    );
    expect(tables.rows[0]).toEqual({ legacy: false, current: true });
    await adapter.encryption.unlock({ passphrase: PASSPHRASE });
    const notes = await adapter.getRepository(LegacyUpgradeSecret).find({ where: { combinator: 'and', rules: [] } });
    expect(notes.map(note => note.secret)).toEqual(['top secret']);
  });

  it('旧客户端被墓碑拒绝之前留下的残渣：下一次连接清掉，墓碑复原', async () => {
    const fresh = await freshCatalog();
    const legacy = await createLegacyDatabase(7);
    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await connect(rx);
    await close(rx);
    // 照 0.0.28 重开时做的事：补建缺的旧名系统表、往工作树表写初始行、往墓碑写认领行，再给墓碑挂通知触发器
    await withRawDatabase(legacy.dataDir, async pg => {
      await pg.exec(`
        CREATE TABLE "rxdb"."rxdb_branch" ("id" varchar PRIMARY KEY, "activated" boolean NOT NULL DEFAULT false);
        CREATE TABLE "rxdb"."rxdb_change" ("id" serial PRIMARY KEY, "branchId" varchar REFERENCES "rxdb"."rxdb_branch"("id"));
        CREATE TABLE "rxdb"."rxdb_working_tree_activation" ("id" varchar PRIMARY KEY, "activationRevision" integer NOT NULL);
        INSERT INTO "rxdb"."rxdb_working_tree_activation" VALUES ('singleton', 0);
        INSERT INTO "rxdb"."rxdb_migration" ("name", "executedAt") VALUES
          ('__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree', now()),
          ('0004-working-tree-commits', now());
        CREATE TRIGGER "rxdb_migration_notify_trigger" AFTER INSERT OR UPDATE OR DELETE ON "rxdb"."rxdb_migration"
          FOR EACH ROW EXECUTE FUNCTION notify_change();
      `);
    });

    const reopened = createDatabase(legacy.dataDir, legacy.dbName);
    const adapter = await connect(reopened);
    expect(withoutTombstone(await readCatalogSnapshot(adapterQueryable(adapter)))).toEqual(fresh);
    expect(await migrationNames(adapter, '"rxdb"."rxdb_migration"')).toEqual([
      '__rxdb_change_codec__:1',
      '__rxdb_system_schema__:10'
    ]);
    const tombstone = await adapter.internalQuery<{ name: string }>(
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'rxdb'`
    );
    expect(tombstone.rows).toEqual([{ name: 'rxdb_migration' }]);
  });

  it('墓碑旁边的旧名日志表里有行：两份都是真数据，拒绝，库未动', async () => {
    const legacy = await createLegacyDatabase(7);
    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await connect(rx);
    await close(rx);
    await withRawDatabase(legacy.dataDir, async pg => {
      await pg.exec(`
        CREATE TABLE "rxdb"."rxdb_change" ("id" serial PRIMARY KEY, "entityId" text);
        INSERT INTO "rxdb"."rxdb_change" ("entityId") VALUES ('written-by-an-old-client');
      `);
    });
    const before = await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg));

    const reopened = createDatabase(legacy.dataDir, legacy.dbName);
    await expect(connect(reopened)).rejects.toMatchObject({ code: 'LEGACY_SYSTEM_NAMES_CONFLICT' });
    await close(reopened);
    expect(await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg))).toEqual(before);
  });

  it('旧名迁移表里是真水位、现名库也在：拒绝，不择一', async () => {
    const legacy = await createLegacyDatabase(7);
    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await connect(rx);
    await close(rx);
    await withRawDatabase(legacy.dataDir, async pg => {
      await pg.exec(`DELETE FROM "rxdb"."rxdb_migration"`);
      await pg.exec(
        `INSERT INTO "rxdb"."rxdb_migration" ("name", "executedAt") VALUES ('__rxdb_system_schema__:7', now())`
      );
    });

    const reopened = createDatabase(legacy.dataDir, legacy.dbName);
    await expect(connect(reopened)).rejects.toMatchObject({ code: 'LEGACY_SYSTEM_NAMES_CONFLICT' });
  });

  it('现名 schema 已被接入方占用：拒绝，库未动', async () => {
    const legacy = await createLegacyDatabase(7);
    await withRawDatabase(legacy.dataDir, pg =>
      pg.exec(`CREATE SCHEMA "rx"; CREATE TABLE "rx"."customer_owned" ("id" integer PRIMARY KEY);`)
    );
    const before = await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg));

    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await expect(connect(rx)).rejects.toMatchObject({ code: 'LEGACY_SYSTEM_SCHEMA_OCCUPIED' });
    await close(rx);
    expect(await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg))).toEqual(before);
  });

  it('旧 schema 里混着接入方自己的表：拒绝，不连带搬走', async () => {
    const legacy = await createLegacyDatabase(7);
    await withRawDatabase(legacy.dataDir, pg => pg.exec(`CREATE TABLE "rxdb"."customer_notes" ("id" integer)`));

    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await expect(connect(rx)).rejects.toMatchObject({ code: 'LEGACY_SYSTEM_SCHEMA_UNEXPECTED_TABLES' });
  });

  it('改名之后注入失败：整体回滚，库停在旧名完整状态；去掉故障后重试成功', async () => {
    const fresh = await freshCatalog();
    const legacy = await createLegacyDatabase(8);
    // 行名改写排在 schema、表、派生对象改名之后：在那一步炸，验的是前面那些 DDL 一起回滚
    await withRawDatabase(legacy.dataDir, pg =>
      pg.exec(`
        CREATE FUNCTION public.inject_rename_failure() RETURNS trigger AS $$
        BEGIN
          IF NEW."name" LIKE '\\_\\_rx\\_%' THEN RAISE EXCEPTION 'injected legacy upgrade failure'; END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER inject_rename_failure BEFORE UPDATE ON "rxdb"."rxdb_migration"
          FOR EACH ROW EXECUTE FUNCTION public.inject_rename_failure();
      `)
    );
    const before = await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg));

    const rx = createDatabase(legacy.dataDir, legacy.dbName);
    await expect(connect(rx)).rejects.toThrow('injected legacy upgrade failure');
    await close(rx);
    expect(await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg))).toEqual(before);

    await withRawDatabase(legacy.dataDir, pg =>
      pg.exec(
        `DROP TRIGGER inject_rename_failure ON "rxdb"."rxdb_migration"; DROP FUNCTION public.inject_rename_failure();`
      )
    );
    const retried = createDatabase(legacy.dataDir, legacy.dbName);
    const adapter = await connect(retried);
    expect(withoutTombstone(await readCatalogSnapshot(adapterQueryable(adapter)))).toEqual(fresh);
  });

  it('对端持有同一份存储：抛 AiaoRxSystemMigrationLockError，库未动', async () => {
    const legacy = await createLegacyDatabase(7);
    const before = await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg));
    const peerRx = {
      config: { dbName: legacy.dbName, entities: [] },
      context: {},
      connect: vi.fn(async () => undefined),
      dispatchEvent: vi.fn(),
      schemaManager: { getEntityMetadata: vi.fn(), getEntityTypeByTableName: vi.fn() }
    } as unknown as AiaoRx;
    const peer = new AiaoRxAdapterPGlite(peerRx, { dataDir: legacy.dataDir });
    await peer.connect();
    try {
      const rx = createDatabase(legacy.dataDir, legacy.dbName);
      await expect(connect(rx)).rejects.toBeInstanceOf(AiaoRxSystemMigrationLockError);
      await close(rx);
    } finally {
      await peer.disconnect();
    }
    expect(await withRawDatabase(legacy.dataDir, pg => readCatalogSnapshot(pg))).toEqual(before);
  });
});
