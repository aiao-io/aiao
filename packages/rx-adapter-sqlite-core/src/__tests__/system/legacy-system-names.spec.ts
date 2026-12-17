/**
 * 旧名换算（`system/legacy-system-names.ts`）的纯函数单测。
 *
 * @remarks
 * 本文件是「模拟旧库」的测试输入，里面的旧名字面量是断言的对照物，故意不从被测模块取——
 * 取了就成了拿被测代码验证被测代码。账本（`requirements/legacy-name-ledger.json`）把它登记为旧库夹具。
 */
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxMigration,
  AiaoRxSync,
  EXCLUSION_VIOLATION_MESSAGE_PREFIX,
  getEntityMetadata,
  RX_CAPABILITY_WATERMARK_PREFIX,
  RX_CHANGE_CODEC_VERSION,
  RX_CHANGE_CODEC_WATERMARK_PREFIX,
  RX_SYSTEM_SCHEMA_VERSION,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  WorktreeTableSet,
  type EntityType
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { FTS_BIGRAM_SQL_FUNCTION, FTS_BIGRAM_SQL_FUNCTION_NAMES } from '../../fts5/cjk-bigram.js';
import { SQLITE_KEYRING_TABLE } from '../../keyring/keyring-table.js';
import {
  currentIndexName,
  currentMigrationRowName,
  currentSystemTableName,
  currentTriggerSql,
  decideLegacyUpgrade,
  isCanonicalLegacyTombstone,
  isLegacyTombstone,
  LEGACY_FTS_BIGRAM_SQL_FUNCTION,
  LEGACY_KEYRING_TABLE,
  LEGACY_MIGRATION_TABLE,
  LEGACY_SYSTEM_TABLES,
  legacyIndexName,
  legacyMigrationRowName,
  legacySchemaSql,
  legacySystemTableName,
  legacyTombstoneRowNames,
  renameIndexSql
} from '../../system/legacy-system-names.js';
import { get_table_name_by_metadata } from '../../table-name-resolver.js';

const physical = (EntityClass: EntityType): string =>
  get_table_name_by_metadata(getEntityMetadata(EntityClass), WorktreeTableSet.MAIN);

describe('legacy system names', () => {
  describe('系统表', () => {
    it('核心系统表的现名与实体元数据推出的物理名一致', () => {
      expect(currentSystemTableName('rxdb$rxdb_migration')).toBe(physical(AiaoRxMigration));
      expect(currentSystemTableName('rxdb$rxdb_change')).toBe(physical(AiaoRxChange));
      expect(currentSystemTableName('rxdb$rxdb_branch')).toBe(physical(AiaoRxBranch));
      expect(currentSystemTableName('rxdb$rxdb_sync')).toBe(physical(AiaoRxSync));
    });

    it('旧名清单是 20 张不重复的表，迁移表在内；密钥环单列，现名取密钥环模块的常量', () => {
      expect(LEGACY_SYSTEM_TABLES).toHaveLength(20);
      expect(new Set(LEGACY_SYSTEM_TABLES).size).toBe(20);
      expect(LEGACY_SYSTEM_TABLES).toContain(LEGACY_MIGRATION_TABLE);
      expect(LEGACY_MIGRATION_TABLE).toBe('rxdb$rxdb_migration');
      expect(LEGACY_KEYRING_TABLE).toBe('rxdb_db_keyring');
      expect(currentSystemTableName(LEGACY_KEYRING_TABLE)).toBe(SQLITE_KEYRING_TABLE);
    });

    it('每张旧名表的现名去掉旧前缀后缀不变，且换算可逆', () => {
      for (const legacy of [...LEGACY_SYSTEM_TABLES, LEGACY_KEYRING_TABLE]) {
        const current = currentSystemTableName(legacy);
        expect(current).not.toMatch(/rxdb/);
        expect(legacySystemTableName(current)).toBe(legacy);
      }
      expect(currentSystemTableName('rxdb$rxdb_working_tree_materialization_page')).toBe(
        'rx$rx_working_tree_materialization_page'
      );
    });

    it('不是旧名系统表的名字直接报错；没有旧名的现名表反查为 undefined', () => {
      expect(() => currentSystemTableName('public$todo')).toThrow(/不是已知的旧名系统表/);
      expect(legacySystemTableName('public$todo')).toBeUndefined();
    });
  });

  describe('触发器正文', () => {
    it('换掉引用的旧名系统表，冻结的 entityId 前缀与值信封键原样保留', () => {
      const legacy =
        `CREATE TRIGGER "public$todo_insert" AFTER INSERT ON "public$todo" BEGIN ` +
        `INSERT INTO "rxdb$rxdb_change" ("entityId", "patch") VALUES ('__rxdb_change_id__:' || NEW."id", ` +
        `json_object('$rxdbChangeValue', 1)); END`;
      const current = currentTriggerSql(legacy);
      expect(current).toContain(`INSERT INTO "${physical(AiaoRxChange)}"`);
      expect(current).toContain(`'__rxdb_change_id__:'`);
      expect(current).toContain(`'$rxdbChangeValue'`);
      expect(current).not.toContain('rxdb$rxdb_change');
    });

    it('只换完整标识符：短名不会命中长名的前半截', () => {
      const sql = `SELECT * FROM "rxdb$rxdb_sync_bucket_row", "rxdb$rxdb_sync", rxdb$rxdb_sync_bucket_progress`;
      expect(currentTriggerSql(sql)).toBe(
        `SELECT * FROM "rx$rx_sync_bucket_row", "rx$rx_sync", rx$rx_sync_bucket_progress`
      );
    });

    it('排他触发器的违约前缀与已有行别名换成现名', () => {
      const legacy =
        `CREATE TRIGGER "ex_todo_window_i" AFTER INSERT ON "public$todo" BEGIN ` +
        `SELECT RAISE(ABORT, 'rxdb:exclusion_violation:ex_todo_window:' || json_array(NEW."start")) ` +
        `FROM "public$todo" AS "rxdb_existing" WHERE "rxdb_existing"."id" != NEW."id" LIMIT 1; END`;
      const current = currentTriggerSql(legacy);
      expect(current).toContain(`'${EXCLUSION_VIOLATION_MESSAGE_PREFIX}ex_todo_window:'`);
      expect(current).toContain('AS "rx_existing" WHERE "rx_existing"."id"');
      expect(current).not.toMatch(/rxdb/);
    });

    it('FTS 触发器调用的 bigram 旧函数名不换（靠客户端双注册），没有旧名的触发器原样返回', () => {
      const fts = `CREATE TRIGGER "_fts_public$todo_ai" AFTER INSERT ON "public$todo" BEGIN INSERT INTO "_fts_public$todo" VALUES (rxdb_fts_bigram(NEW."title")); END`;
      expect(currentTriggerSql(fts)).toBe(fts);
    });

    it('反向换算把现名库的建表文本换回旧名，bigram 函数也换回旧名', () => {
      const current = `CREATE TRIGGER "t" AFTER INSERT ON "public$todo" BEGIN INSERT INTO "rx$rx_change" VALUES (${FTS_BIGRAM_SQL_FUNCTION}(NEW."title"), '${EXCLUSION_VIOLATION_MESSAGE_PREFIX}x'); END`;
      expect(legacySchemaSql(current, FTS_BIGRAM_SQL_FUNCTION)).toBe(
        `CREATE TRIGGER "t" AFTER INSERT ON "public$todo" BEGIN INSERT INTO "rxdb$rxdb_change" VALUES (rxdb_fts_bigram(NEW."title"), 'rxdb:exclusion_violation:x'); END`
      );
    });
  });

  describe('索引', () => {
    it('索引名里嵌的物理表名换成现名，反向可逆', () => {
      expect(currentIndexName('idx_rxdb$rxdb_migration_name', 'rxdb$rxdb_migration')).toBe('idx_rx$rx_migration_name');
      expect(legacyIndexName('idx_rx$rx_migration_name', 'rx$rx_migration')).toBe('idx_rxdb$rxdb_migration_name');
      expect(currentIndexName('custom_index', 'rxdb$rxdb_migration')).toBe('custom_index');
      expect(legacyIndexName('idx_public$todo_title', 'public$todo')).toBe('idx_public$todo_title');
    });

    it('只换建索引文本里的名字，表、列、条件原样保留', () => {
      expect(
        renameIndexSql(`CREATE UNIQUE INDEX "idx_rxdb$rxdb_branch_activeKey" ON "rx$rx_branch"("activeKey")`, 'idx_new')
      ).toBe(`CREATE UNIQUE INDEX "idx_new" ON "rx$rx_branch"("activeKey")`);
      expect(renameIndexSql(`CREATE INDEX old_name ON t (a) WHERE a > 0`, 'idx_new')).toBe(
        `CREATE INDEX "idx_new" ON t (a) WHERE a > 0`
      );
      expect(() => renameIndexSql('CREATE TABLE t (a)', 'x')).toThrow(/认不出建索引语句/);
    });
  });

  describe('迁移表行名', () => {
    it('水位、身份与认领行换成现前缀，认领行里的旧包名换成现包名', () => {
      expect(currentMigrationRowName('__rxdb_system_schema__:7')).toBe(`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}7`);
      expect(currentMigrationRowName('__rxdb_change_codec__:1')).toBe(`${RX_CHANGE_CODEC_WATERMARK_PREFIX}1`);
      expect(currentMigrationRowName('__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree')).toBe(
        `${RX_CAPABILITY_WATERMARK_PREFIX}workingTree:1:@aiao/rx-plugin-working-tree`
      );
      expect(currentMigrationRowName('__rxdb_capability__:third:2:npm:@acme/plugin')).toBe(
        `${RX_CAPABILITY_WATERMARK_PREFIX}third:2:npm:@acme/plugin`
      );
      expect(currentMigrationRowName('__rxdb_identity__:abc')).toBe('__rx_identity__:abc');
      expect(currentMigrationRowName('__rxdb_identity_claim__')).toBe('__rx_identity_claim__');
    });

    it('旧引导指纹行删掉（null），不带旧名的行原样保留（undefined）', () => {
      expect(currentMigrationRowName('__rxdb_bootstrap__f00d')).toBeNull();
      expect(currentMigrationRowName('0001-user-migration')).toBeUndefined();
      expect(currentMigrationRowName('fts5__public$todo__v1__install__sig')).toBeUndefined();
      expect(currentMigrationRowName('__rxdb_unknown_family__')).toBeUndefined();
    });

    it('反向换算把现名行换回旧名，旧名再正向换回来不变', () => {
      for (const name of [
        `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}9`,
        `${RX_CAPABILITY_WATERMARK_PREFIX}workingTree:1:@aiao/rx-plugin-working-tree`,
        '__rx_identity__:k',
        '__rx_identity_claim__'
      ]) {
        const legacy = legacyMigrationRowName(name);
        expect(legacy.startsWith('__rxdb_')).toBe(true);
        expect(currentMigrationRowName(legacy)).toBe(name);
      }
      expect(legacyMigrationRowName('__rx_bootstrap__f00d')).toBe('__rxdb_bootstrap__f00d');
      expect(legacyMigrationRowName('0001-user-migration')).toBe('0001-user-migration');
    });
  });

  describe('墓碑与判定', () => {
    it('墓碑只放当前系统 schema 与变更编码的旧前缀水位行', () => {
      expect(legacyTombstoneRowNames()).toEqual([
        `__rxdb_system_schema__:${RX_SYSTEM_SCHEMA_VERSION}`,
        `__rxdb_change_codec__:${RX_CHANGE_CODEC_VERSION}`
      ]);
      expect(isCanonicalLegacyTombstone(legacyTombstoneRowNames())).toBe(true);
    });

    it('旧水位 7 / 8 / 9 不是墓碑；被旧客户端重开过的墓碑仍是墓碑，但不干净', () => {
      for (const version of [7, 8, 9]) {
        expect(isLegacyTombstone([`__rxdb_system_schema__:${version}`, '__rxdb_change_codec__:1'])).toBe(false);
      }
      const reopened = [
        ...legacyTombstoneRowNames(),
        '__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree'
      ];
      expect(isLegacyTombstone(reopened)).toBe(true);
      expect(isCanonicalLegacyTombstone(reopened)).toBe(false);
      expect(isLegacyTombstone([])).toBe(false);
    });

    it('探测四种情形：只有旧名升级、只有新名不动、都有且旧名空清理、都有且都非空报冲突', () => {
      const legacyRows = ['__rxdb_system_schema__:7', '__rxdb_change_codec__:1'];
      expect(decideLegacyUpgrade(legacyRows, false)).toBe('upgrade');
      expect(decideLegacyUpgrade(undefined, true)).toBe('none');
      expect(decideLegacyUpgrade(undefined, false)).toBe('none');
      expect(decideLegacyUpgrade([], true)).toBe('cleanup-empty');
      expect(decideLegacyUpgrade(legacyRows, true)).toBe('conflict');
    });

    it('墓碑加现名迁移表是已升级的库；墓碑却没有现名迁移表不当旧库升级', () => {
      expect(decideLegacyUpgrade(legacyTombstoneRowNames(), true)).toBe('cleanup-tombstone');
      expect(decideLegacyUpgrade(legacyTombstoneRowNames(), false)).toBe('conflict');
    });
  });

  it('bigram 函数现名与旧名都要注册', () => {
    expect(FTS_BIGRAM_SQL_FUNCTION_NAMES).toEqual([FTS_BIGRAM_SQL_FUNCTION, LEGACY_FTS_BIGRAM_SQL_FUNCTION]);
    expect(LEGACY_FTS_BIGRAM_SQL_FUNCTION).toBe('rxdb_fts_bigram');
  });
});
