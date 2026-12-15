/**
 * 旧名升级步骤（`system/legacy-system-upgrade.ts`）在真实 SQLite 引擎上的单测：探测的各种情形、改名后注入失败的回滚、幂等。
 *
 * @remarks
 * 旧库按 0.0.28 的形状手写（物理名、索引名、触发器正文、迁移表行名都是旧名），是迁移的输入，故意不从被测模块推出来。
 * 本文件因此登记在旧名账本的旧库夹具里。适配器层的接线（排队、独占事务、作废连接）与真实后端的端到端在
 * `shared-legacy-upgrade.suite.ts`。
 */
import { AiaoRxBackupError, RX_CHANGE_CODEC_VERSION, RX_SYSTEM_SCHEMA_VERSION } from '@aiao/rx';
import { EncryptedConfigurationError } from '@aiao/rx-adapter-encrypted';
import { afterEach, describe, expect, it } from 'vitest';
import type { SQLiteCompatibleType } from '../../sqlite-core.interface.js';
import { AiaoRxAdapterSqliteError } from '../../sqlite-core.utils.js';
import {
  needsLegacySystemNameUpgrade,
  settleLegacyKeyringTable,
  upgradeLegacySystemNamesInTransaction,
  type LegacyUpgradeExecutor
} from '../../system/legacy-system-upgrade.js';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../fixtures/real-sqlite.js';

/** 0.0.28 形状的旧库：核心系统表、一张同步插件表、业务表、变更触发器、排他触发器，以及迁移表里各族旧行名。 */
const LEGACY_SCHEMA = `
  CREATE TABLE "rxdb$rxdb_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
  CREATE UNIQUE INDEX "idx_rxdb$rxdb_migration_name" ON "rxdb$rxdb_migration"("name");
  CREATE TABLE "rxdb$rxdb_change" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "type" TEXT, "entity" TEXT, "branchId" TEXT, "entityId" TEXT, "patch" TEXT);
  CREATE INDEX "idx_rxdb$rxdb_change_entityId" ON "rxdb$rxdb_change"("entityId");
  CREATE TABLE "rxdb$rxdb_branch" ("id" TEXT PRIMARY KEY NOT NULL, "activated" INTEGER, "activeKey" TEXT, "parentId" TEXT REFERENCES "rxdb$rxdb_branch"("id"));
  CREATE UNIQUE INDEX "idx_rxdb$rxdb_branch_activeKey" ON "rxdb$rxdb_branch"("activeKey");
  CREATE TABLE "rxdb$rxdb_sync" ("id" TEXT PRIMARY KEY NOT NULL, "cursor" TEXT);
  CREATE TABLE "rxdb$rxdb_sync_bucket_row" ("id" TEXT PRIMARY KEY NOT NULL, "syncId" TEXT REFERENCES "rxdb$rxdb_sync"("id"));
  CREATE TABLE "public$todo" ("id" TEXT PRIMARY KEY NOT NULL, "title" TEXT, "slot" TEXT);
  CREATE TRIGGER "public$todo_insert" AFTER INSERT ON "public$todo" BEGIN
    INSERT INTO "rxdb$rxdb_change" ("type", "entity", "branchId", "entityId", "patch")
    VALUES ('INSERT', 'Todo', 'main', '__rxdb_change_id__:' || NEW."id", json_object('$rxdbChangeValue', NEW."title"));
  END;
  CREATE TRIGGER "ex_todo_slot_i" AFTER INSERT ON "public$todo" BEGIN
    SELECT RAISE(ABORT, 'rxdb:exclusion_violation:ex_todo_slot:' || json_array(NEW."slot"))
    FROM "public$todo" AS "rxdb_existing" WHERE "rxdb_existing"."id" != NEW."id" AND "rxdb_existing"."slot" = NEW."slot" LIMIT 1;
  END;
  INSERT INTO "rxdb$rxdb_migration" ("name", "executedAt") VALUES
    ('__rxdb_system_schema__:7', 't'), ('__rxdb_change_codec__:1', 't'),
    ('__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree', 't'), ('__rxdb_bootstrap__f00d', 't'),
    ('0001-user-migration', 't'), ('fts5__public$todo__v1__install__sig', 't');
  INSERT INTO "rxdb$rxdb_branch" ("id", "activated", "activeKey", "parentId") VALUES ('main', 1, '*active*', NULL);
  INSERT INTO "rxdb$rxdb_sync" ("id", "cursor") VALUES ('s1', 'c1');
  INSERT INTO "rxdb$rxdb_sync_bucket_row" ("id", "syncId") VALUES ('r1', 's1');
  INSERT INTO "public$todo" ("id", "title", "slot") VALUES ('a', 'first', 'x');
`;

const databases: RealSqliteDatabase[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const open = async (sql: string): Promise<RealSqliteDatabase> => {
  const db = await createRealSqliteDatabase();
  databases.push(db);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(sql);
  return db;
};

const executorOf = (db: RealSqliteDatabase): LegacyUpgradeExecutor => ({
  execute: async (sql: string, bindings: SQLiteCompatibleType[] = []) => ({
    sql,
    rowsAffected: 0,
    elapsed: 0,
    results: [{ columns: [], rows: db.all(sql, bindings) as SQLiteCompatibleType[][] }]
  })
});

/** 与适配器同一种收尾：独占事务里跑完，失败回滚。 */
const upgrade = async (db: RealSqliteDatabase) => {
  db.exec('BEGIN EXCLUSIVE;');
  try {
    const action = await upgradeLegacySystemNamesInTransaction(executorOf(db), 'test-storage');
    db.exec('COMMIT;');
    return action;
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
};

const catalog = (db: RealSqliteDatabase): unknown[][] =>
  db.all(
    `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name`
  );

const names = (db: RealSqliteDatabase, type: string): string[] =>
  db.all(`SELECT name FROM sqlite_master WHERE type = ? ORDER BY name`, [type]).map(row => String(row[0]));

const migrationNames = (db: RealSqliteDatabase, table: string): string[] =>
  db.all(`SELECT "name" FROM "${table}" ORDER BY "id"`).map(row => String(row[0]));

const tombstoneRows = [
  `__rxdb_system_schema__:${RX_SYSTEM_SCHEMA_VERSION}`,
  `__rxdb_change_codec__:${RX_CHANGE_CODEC_VERSION}`
];

describe('legacy system name upgrade (real SQLite)', () => {
  it('只有旧名：表、索引、触发器、行名就地改成现名，数据与自增序号不动，留下只有水位的墓碑', async () => {
    const db = await open(LEGACY_SCHEMA);
    const changesBefore = db.all(`SELECT * FROM "rxdb$rxdb_change" ORDER BY "id"`);
    const sequenceBefore = db.all(`SELECT seq FROM sqlite_sequence WHERE name = 'rxdb$rxdb_change'`);

    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(true);
    expect(await upgrade(db)).toBe('upgrade');

    expect(names(db, 'table')).toEqual([
      'public$todo',
      'rx$rx_branch',
      'rx$rx_change',
      'rx$rx_migration',
      'rx$rx_sync',
      'rx$rx_sync_bucket_row',
      'rxdb$rxdb_migration',
      'sqlite_sequence'
    ]);
    expect(names(db, 'index').filter(name => !name.startsWith('sqlite_'))).toEqual([
      'idx_rx$rx_branch_activeKey',
      'idx_rx$rx_change_entityId',
      'idx_rx$rx_migration_name'
    ]);
    // 除了墓碑，目录里没有任何对象的名字或正文还带着旧名系统表
    const leftovers = catalog(db).filter(
      ([, name, , sql]) => name !== 'rxdb$rxdb_migration' && /rxdb\$rxdb_/.test(`${name} ${sql}`)
    );
    expect(leftovers).toEqual([]);
    expect(db.all(`SELECT sql FROM sqlite_master WHERE name = 'rx$rx_sync_bucket_row'`)[0][0]).toContain(
      'REFERENCES "rx$rx_sync"'
    );

    expect(db.all(`SELECT * FROM "rx$rx_change" ORDER BY "id"`)).toEqual(changesBefore);
    expect(db.all(`SELECT seq FROM sqlite_sequence WHERE name = 'rx$rx_change'`)).toEqual(sequenceBefore);
    expect(migrationNames(db, 'rx$rx_migration')).toEqual([
      '__rx_system_schema__:7',
      '__rx_change_codec__:1',
      '__rx_capability__:workingTree:1:@aiao/rx-plugin-working-tree',
      '0001-user-migration',
      'fts5__public$todo__v1__install__sig'
    ]);
    expect(migrationNames(db, 'rxdb$rxdb_migration')).toEqual(tombstoneRows);
    expect(db.all(`SELECT "id", "cursor" FROM "rx$rx_sync"`)).toEqual([['s1', 'c1']]);
  });

  it('改名后的变更触发器写进现名变更表，冻结的 entityId 前缀原样；排他触发器报现名违约前缀', async () => {
    const db = await open(LEGACY_SCHEMA);
    await upgrade(db);

    db.exec(`INSERT INTO "public$todo" ("id", "title", "slot") VALUES ('b', 'second', 'y')`);
    expect(db.all(`SELECT "entityId", "patch" FROM "rx$rx_change" ORDER BY "id" DESC LIMIT 1`)).toEqual([
      ['__rxdb_change_id__:b', '{"$rxdbChangeValue":"second"}']
    ]);
    expect(() => db.exec(`INSERT INTO "public$todo" ("id", "title", "slot") VALUES ('c', 'third', 'y')`)).toThrow(
      /rx:exclusion_violation:ex_todo_slot:/
    );
  });

  it('幂等：升级过的库再跑一次一行不动，热路径判定为不用进事务', async () => {
    const db = await open(LEGACY_SCHEMA);
    await upgrade(db);
    const after = catalog(db);
    const rows = migrationNames(db, 'rx$rx_migration');

    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(false);
    expect(await upgrade(db)).toBe('cleanup-tombstone');
    expect(catalog(db)).toEqual(after);
    expect(migrationNames(db, 'rx$rx_migration')).toEqual(rows);
    expect(migrationNames(db, 'rxdb$rxdb_migration')).toEqual(tombstoneRows);
  });

  it('只有新名：热路径直接返回，事务里也是空操作', async () => {
    const db = await open(`
      CREATE TABLE "rx$rx_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      INSERT INTO "rx$rx_migration" ("name", "executedAt") VALUES ('__rx_system_schema__:10', 't');
    `);
    const before = catalog(db);
    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(false);
    expect(await upgrade(db)).toBe('none');
    expect(catalog(db)).toEqual(before);
  });

  it('都有且旧名迁移表为空：删掉旧名空表', async () => {
    const db = await open(`
      CREATE TABLE "rx$rx_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      INSERT INTO "rx$rx_migration" ("name", "executedAt") VALUES ('__rx_system_schema__:10', 't');
      CREATE TABLE "rxdb$rxdb_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      CREATE TABLE "rxdb$rxdb_change" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "entityId" TEXT);
    `);
    expect(await upgrade(db)).toBe('cleanup-empty');
    expect(names(db, 'table')).toEqual(['rx$rx_migration', 'sqlite_sequence']);
  });

  it('都有且都非空：报冲突，不替人挑，库一行不动', async () => {
    const db = await open(`
      CREATE TABLE "rx$rx_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      INSERT INTO "rx$rx_migration" ("name", "executedAt") VALUES ('__rx_system_schema__:10', 't');
      CREATE TABLE "rxdb$rxdb_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      INSERT INTO "rxdb$rxdb_migration" ("name", "executedAt") VALUES ('__rxdb_system_schema__:7', 't');
    `);
    const before = catalog(db);
    const error = await upgrade(db).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiaoRxAdapterSqliteError);
    expect(error).toMatchObject({ code: 'legacy_system_names_conflict' });
    expect(catalog(db)).toEqual(before);
  });

  it('没有墓碑的空旧名迁移表旁边有非空旧名系统表：报冲突', async () => {
    const db = await open(`
      CREATE TABLE "rx$rx_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      CREATE TABLE "rxdb$rxdb_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      CREATE TABLE "rxdb$rxdb_change" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "entityId" TEXT);
      INSERT INTO "rxdb$rxdb_change" ("entityId") VALUES ('x');
    `);
    await expect(upgrade(db)).rejects.toMatchObject({ code: 'legacy_system_names_conflict' });
    expect(names(db, 'table')).toContain('rxdb$rxdb_change');
  });

  it('旧名迁移表还在、某张旧名表的现名却已被占：报冲突', async () => {
    const db = await open(`${LEGACY_SCHEMA}
      CREATE TABLE "rx$rx_change" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "entityId" TEXT);
    `);
    await expect(upgrade(db)).rejects.toMatchObject({ code: 'legacy_system_names_conflict' });
  });

  it('只剩墓碑、没有现名迁移表：不当旧库升级，报冲突', async () => {
    const db = await open(`
      CREATE TABLE "rxdb$rxdb_migration" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "executedAt" TEXT NOT NULL);
      INSERT INTO "rxdb$rxdb_migration" ("name", "executedAt") VALUES ('${tombstoneRows[0]}', 't'), ('${tombstoneRows[1]}', 't');
    `);
    await expect(upgrade(db)).rejects.toMatchObject({ code: 'legacy_system_names_conflict' });
    expect(names(db, 'table')).toEqual(['rxdb$rxdb_migration', 'sqlite_sequence']);
  });

  it('改名之后注入失败：整段回滚，库停在旧名完整状态；去掉故障后重试通过', async () => {
    const db = await open(`${LEGACY_SCHEMA}
      CREATE TRIGGER "inject_failure" BEFORE UPDATE ON "rxdb$rxdb_migration" BEGIN SELECT RAISE(ABORT, 'injected failure'); END;
    `);
    const before = catalog(db);
    const rowsBefore = migrationNames(db, 'rxdb$rxdb_migration');
    const changesBefore = db.all(`SELECT * FROM "rxdb$rxdb_change" ORDER BY "id"`);

    // 故障点在迁移表行名改写那一步：此时表、索引都已改名、触发器已按新正文重建
    await expect(upgrade(db)).rejects.toThrow(/injected failure/);

    expect(catalog(db)).toEqual(before);
    expect(migrationNames(db, 'rxdb$rxdb_migration')).toEqual(rowsBefore);
    expect(db.all(`SELECT * FROM "rxdb$rxdb_change" ORDER BY "id"`)).toEqual(changesBefore);

    db.exec(`DROP TRIGGER "inject_failure"`);
    expect(await upgrade(db)).toBe('upgrade');
    expect(migrationNames(db, 'rxdb$rxdb_migration')).toEqual(tombstoneRows);
  });

  it('墓碑被旧客户端重开过：删掉它补建的旧名表（空或不空）、清回干净墓碑、业务触发器改回现名', async () => {
    const db = await open(LEGACY_SCHEMA);
    await upgrade(db);
    // 旧客户端按旧名问到墓碑 → 补建缺的系统表 → 跑系统迁移（重建了业务触发器、写了认领行与初始行）→ 被版本号拒绝
    db.exec(`
      CREATE TABLE "rxdb$rxdb_change" ("id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, "entityId" TEXT);
      CREATE INDEX "idx_rxdb$rxdb_change_entityId" ON "rxdb$rxdb_change"("entityId");
      CREATE TABLE "rxdb$rxdb_branch" ("id" TEXT PRIMARY KEY NOT NULL);
      CREATE TABLE "rxdb$rxdb_commit_capability" ("id" TEXT PRIMARY KEY NOT NULL, "branchId" TEXT REFERENCES "rxdb$rxdb_branch"("id"));
      INSERT INTO "rxdb$rxdb_branch" ("id") VALUES ('main');
      INSERT INTO "rxdb$rxdb_commit_capability" ("id", "branchId") VALUES ('singleton', 'main');
      INSERT INTO "rxdb$rxdb_migration" ("name", "executedAt") VALUES
        ('0004-working-tree-commits', 't'), ('__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree', 't');
      DROP TRIGGER "public$todo_insert";
      CREATE TRIGGER "public$todo_insert" AFTER INSERT ON "public$todo" BEGIN
        INSERT INTO "rxdb$rxdb_change" ("entityId") VALUES (NEW."id");
      END;
    `);

    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(true);
    expect(await upgrade(db)).toBe('cleanup-tombstone');

    expect(names(db, 'table').filter(name => name.startsWith('rxdb'))).toEqual(['rxdb$rxdb_migration']);
    expect(migrationNames(db, 'rxdb$rxdb_migration')).toEqual(tombstoneRows);
    expect(db.all(`SELECT sql FROM sqlite_master WHERE name = 'public$todo_insert'`)[0][0]).toContain('"rx$rx_change"');
    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(false);
  });

  it('旧名或现名的恢复进行中标记都按 restore_incomplete 拒绝，库不动', async () => {
    for (const marker of ['rxdb$restore_in_progress', 'rx$restore_in_progress']) {
      const db = await open(`${LEGACY_SCHEMA} CREATE TABLE "${marker}" (started_at TEXT NOT NULL);`);
      const before = catalog(db);
      expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(true);
      const error = await upgrade(db).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AiaoRxBackupError);
      expect(error).toMatchObject({ code: 'restore_incomplete' });
      expect(catalog(db)).toEqual(before);
    }
  });

  it('只有旧名恢复标记（旧客户端恢复刚开始就崩溃）也进事务并拒绝', async () => {
    const db = await open(`CREATE TABLE "rxdb$restore_in_progress" (started_at TEXT NOT NULL);`);
    expect(await needsLegacySystemNameUpgrade(executorOf(db))).toBe(true);
    await expect(upgrade(db)).rejects.toMatchObject({ code: 'restore_incomplete' });
  });

  describe('密钥环', () => {
    const KEYRING_DDL = (table: string) =>
      `CREATE TABLE ${table} (id TEXT PRIMARY KEY, createdAt INTEGER NOT NULL, kdf TEXT NOT NULL, salt TEXT NOT NULL, kid TEXT NOT NULL, verifier TEXT NOT NULL);`;
    const KEYRING_ROW = (table: string, salt: string) =>
      `INSERT INTO ${table} VALUES ('singleton', 1, 'pbkdf2-sha256-600000', '${salt}', 'kid', 'verifier');`;
    const salts = (db: RealSqliteDatabase): unknown[][] => db.all(`SELECT salt FROM rx_db_keyring`);

    it('升级时旧名密钥环与系统表同一个事务改名，单例行原样', async () => {
      const db = await open(
        `${LEGACY_SCHEMA} ${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_ROW('rxdb_db_keyring', 'old-salt')}`
      );
      await upgrade(db);
      expect(names(db, 'table')).not.toContain('rxdb_db_keyring');
      expect(salts(db)).toEqual([['old-salt']]);
    });

    it('旧名在、现名不在：改名', async () => {
      const db = await open(`${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_ROW('rxdb_db_keyring', 'old-salt')}`);
      await settleLegacyKeyringTable(executorOf(db));
      expect(names(db, 'table')).toEqual(['rx_db_keyring']);
      expect(salts(db)).toEqual([['old-salt']]);
    });

    it('旧名是空表：删掉旧名，现名不动', async () => {
      const db = await open(
        `${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_DDL('rx_db_keyring')} ${KEYRING_ROW('rx_db_keyring', 'new-salt')}`
      );
      await settleLegacyKeyringTable(executorOf(db));
      expect(names(db, 'table')).toEqual(['rx_db_keyring']);
      expect(salts(db)).toEqual([['new-salt']]);
    });

    it('现名是空表（读路径先建了空表）：删空的现名表，旧名改名过来', async () => {
      const db = await open(
        `${KEYRING_DDL('rx_db_keyring')} ${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_ROW('rxdb_db_keyring', 'old-salt')}`
      );
      await settleLegacyKeyringTable(executorOf(db));
      expect(names(db, 'table')).toEqual(['rx_db_keyring']);
      expect(salts(db)).toEqual([['old-salt']]);
    });

    it('两张都有单例行：keyring_singleton_conflict，两张都不动', async () => {
      const db = await open(
        `${KEYRING_DDL('rx_db_keyring')} ${KEYRING_ROW('rx_db_keyring', 'new-salt')} ` +
          `${KEYRING_DDL('rxdb_db_keyring')} ${KEYRING_ROW('rxdb_db_keyring', 'old-salt')}`
      );
      const error = await settleLegacyKeyringTable(executorOf(db)).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(EncryptedConfigurationError);
      expect(error).toMatchObject({ code: 'keyring_singleton_conflict' });
      expect(names(db, 'table')).toEqual(['rx_db_keyring', 'rxdb_db_keyring']);
    });
  });
});
