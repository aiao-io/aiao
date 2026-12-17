/**
 * 旧名模块的对照用例：规则与三处系统实体（核心、同步插件、工作树插件）的元数据逐项相等。
 *
 * @remarks
 * 本文件里的 `rxdb` 旧名是故意的——它们是规则的输入。
 */
import {
  AiaoRx,
  getEntityMetadata,
  isAdvancedIndex,
  isConditionalUniqueIndex,
  RelationKind,
  RX_CAPABILITY_WATERMARK_PREFIX,
  RX_CHANGE_CODEC_WATERMARK_PREFIX,
  RX_CHANGE_ENTITY_ID_PREFIX,
  RX_CHANGE_VALUE_ENVELOPE_KEY,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  SyncType,
  type EntityMetadata
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { describe, expect, it } from 'vitest';
import { PGLITE_KEYRING_TABLE } from '../../keyring/pglite-keyring-storage.js';
import { getTableColumnIndexName } from '../../pglite.utils.js';
import {
  clipIdentifierBytes,
  CURRENT_SYSTEM_TABLE_NAMES,
  isLegacyTombstoneWatermark,
  LEGACY_KEYRING_TABLE,
  LEGACY_TOMBSTONE_ROWS,
  LEGACY_TRIGGER_BODY_REWRITES,
  LEGACY_TRUNCATED_INDEX_RENAMES,
  makePostgresObjectName,
  planLegacyMigrationRowRewrite,
  toCurrentIndexName,
  toCurrentSystemName,
  toLegacySystemName,
  upgradeLegacyMigrationName,
  upgradeLegacyMigrationNames,
  upgradeLegacyPackageSpecifier
} from '../../system/legacy_system_names.js';
import { entityIndexName } from '../../table/create_table_sql.js';

/** 装了三个带系统表的插件的实例：它的 `systemEntities` 就是全部系统实体。 */
const allSystemMetadata = (): EntityMetadata[] => {
  const rx = new AiaoRx({
    dbName: 'legacy-system-names-spec',
    entities: [],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginWorkingTree);
  return rx.systemEntities.map(EntityType => getEntityMetadata(EntityType));
};

/** 系统表上由我们拼名字的索引（未截短），每项给出现名与「把命名空间、表名换回旧名」之后的旧名。 */
const generatedIndexNames = (metadata: EntityMetadata): Array<{ current: string; legacy: string }> => {
  const legacy = { ...metadata, namespace: 'rxdb' as const, tableName: toLegacySystemName(metadata.tableName) };
  const names: Array<{ current: string; legacy: string }> = [];
  for (const property of metadata.propertyMap.values()) {
    if (!property.unique || Reflect.get(property, 'primary') === true) continue;
    names.push({
      current: getTableColumnIndexName(metadata, property),
      legacy: getTableColumnIndexName(legacy, property)
    });
  }
  for (const relation of metadata.relationMap.values()) {
    const oneToOne = relation.kind === RelationKind.ONE_TO_ONE;
    if (!oneToOne && !(relation.kind === RelationKind.MANY_TO_ONE && relation.unique)) continue;
    names.push({
      current: getTableColumnIndexName(metadata, relation),
      legacy: getTableColumnIndexName(legacy, relation)
    });
  }
  for (const index of metadata.indexMap.values()) {
    names.push({ current: entityIndexName(metadata, index), legacy: entityIndexName(legacy, index) });
  }
  return names;
};

describe('legacy system names', () => {
  it('现名系统表清单与三处系统实体逐张相等，旧名由现名反推且规则可逆', () => {
    const metadata = allSystemMetadata();
    expect([...CURRENT_SYSTEM_TABLE_NAMES].sort()).toEqual(metadata.map(item => item.tableName).sort());
    expect(new Set(metadata.map(item => item.namespace))).toEqual(new Set(['rx']));
    for (const table of [...CURRENT_SYSTEM_TABLE_NAMES, PGLITE_KEYRING_TABLE]) {
      const legacy = toLegacySystemName(table);
      expect(legacy).toMatch(/^rxdb_/);
      expect(toCurrentSystemName(legacy)).toBe(table);
    }
    expect(toLegacySystemName(PGLITE_KEYRING_TABLE)).toBe(LEGACY_KEYRING_TABLE);
  });

  it('规则覆盖派生名：索引、外键，不碰不含旧段的名字', () => {
    expect(toCurrentSystemName('idx_rxdb_rxdb_migration_name')).toBe('idx_rx_rx_migration_name');
    expect(toCurrentSystemName('idx_rxdb_sync_idx_repo_sync_branch')).toBe('idx_rx_sync_idx_repo_sync_branch');
    expect(toCurrentSystemName('rxdb.rxdb_change_branchId_fk')).toBe('rx.rx_change_branchId_fk');
    expect(toCurrentSystemName('ExploreTodo_pkey')).toBe('ExploreTodo_pkey');
    expect(toCurrentSystemName('my_rxdbish_table')).toBe('my_rxdbish_table');
  });

  it('截短过的旧索引名登记表与三处系统实体的全部索引逐条相等', () => {
    const metadata = allSystemMetadata();
    for (const item of metadata) {
      // 条件唯一、高级索引的名字不走下面这几种拼法；系统表今天一条都没有，有了要先扩展本用例与登记表
      expect([...item.indexMap.values()].filter(index => isConditionalUniqueIndex(index))).toEqual([]);
      expect([...item.indexMap.values()].filter(index => isAdvancedIndex(item, index))).toEqual([]);
    }
    const mismatched = metadata
      .flatMap(generatedIndexNames)
      .map(({ current, legacy }) => ({ current: clipIdentifierBytes(current), legacy: clipIdentifierBytes(legacy) }))
      .filter(({ current, legacy }) => toCurrentSystemName(legacy) !== current);
    expect(new Map(mismatched.map(({ legacy, current }) => [legacy, current]))).toEqual(LEGACY_TRUNCATED_INDEX_RENAMES);
    for (const { legacy, current } of mismatched) expect(toCurrentIndexName(legacy)).toBe(current);
  });

  it('PostgreSQL 的隐式取名：与 PGlite 新建库目录里的真实名字逐字相同', () => {
    // 期望值取自新建库的 pg_constraint / pg_class（PostgreSQL 18），不是由本实现推出来的
    expect(makePostgresObjectName('rx_change', null, 'pkey')).toBe('rx_change_pkey');
    expect(makePostgresObjectName('rx_change', 'id', 'seq')).toBe('rx_change_id_seq');
    expect(makePostgresObjectName('rx_branch', 'activated', 'not_null')).toBe('rx_branch_activated_not_null');
    expect(makePostgresObjectName('rx_working_tree_materialization_stage', 'frozenRemoteWatermark', 'not_null')).toBe(
      'rx_working_tree_materialization__frozenRemoteWatermark_not_null'
    );
    expect(makePostgresObjectName('rx_working_tree_restore_session', 'expectedWorkingTreeRevision', 'not_null')).toBe(
      'rx_working_tree_restore_ses_expectedWorkingTreeRevisio_not_null'
    );
    // 多字节字符不切半
    expect(clipIdentifierBytes('表'.repeat(30), 63)).toBe('表'.repeat(21));
  });

  it('迁移表行名：只换前缀，能力行的包名一并改，引导指纹删掉，别人的行不动', () => {
    expect(upgradeLegacyMigrationName('__rxdb_system_schema__:7')).toBe(`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}7`);
    expect(upgradeLegacyMigrationName('__rxdb_change_codec__:1')).toBe(`${RX_CHANGE_CODEC_WATERMARK_PREFIX}1`);
    expect(upgradeLegacyMigrationName('__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree')).toBe(
      `${RX_CAPABILITY_WATERMARK_PREFIX}workingTree:1:@aiao/rx-plugin-working-tree`
    );
    expect(upgradeLegacyMigrationName('__rxdb_capability__:custom:2:npm:@acme/plugin')).toBe(
      `${RX_CAPABILITY_WATERMARK_PREFIX}custom:2:npm:@acme/plugin`
    );
    expect(upgradeLegacyMigrationName('__rxdb_identity__:abc')).toBe('__rx_identity__:abc');
    expect(upgradeLegacyMigrationName('__rxdb_identity_claim__')).toBe('__rx_identity_claim__');
    expect(upgradeLegacyMigrationName('__rxdb_bootstrap__0123')).toBeNull();
    expect(upgradeLegacyMigrationName('0004-working-tree-commits')).toBe('0004-working-tree-commits');
    expect(upgradeLegacyMigrationName('2024-add-index')).toBe('2024-add-index');
    expect(upgradeLegacyPackageSpecifier('@aiao/rxdb')).toBe('@aiao/rx');
    expect(upgradeLegacyPackageSpecifier('@aiao/rxdbx')).toBe('@aiao/rxdbx');
    expect(upgradeLegacyMigrationNames(['__rxdb_system_schema__:7', '__rxdb_bootstrap__x', 'mine'])).toEqual([
      `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}7`,
      'mine'
    ]);
  });

  it('改写计划：先删后改；改名后撞名的认领行留最早的那一行', () => {
    const plan = planLegacyMigrationRowRewrite([
      { id: 5, name: '__rxdb_capability__:workingTree:1:@aiao/rx-plugin-working-tree' },
      { id: 2, name: '__rxdb_capability__:workingTree:1:@aiao/rxdb-plugin-working-tree' },
      { id: 1, name: '__rxdb_system_schema__:7' },
      { id: 3, name: '__rxdb_bootstrap__abc' },
      { id: 4, name: '0004-working-tree-commits' }
    ]);
    expect(plan.deletes).toEqual([3, 5]);
    expect(plan.updates).toEqual([
      { id: 1, name: `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}7` },
      { id: 2, name: `${RX_CAPABILITY_WATERMARK_PREFIX}workingTree:1:@aiao/rx-plugin-working-tree` }
    ]);
    expect(planLegacyMigrationRowRewrite([{ id: 1, name: `${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}10` }])).toEqual({
      deletes: [],
      updates: []
    });
  });

  it('墓碑水位：只认改名那一版及以后的旧前缀系统 schema 水位', () => {
    expect(LEGACY_TOMBSTONE_ROWS).toEqual(['__rxdb_system_schema__:10', '__rxdb_change_codec__:1']);
    expect(isLegacyTombstoneWatermark('__rxdb_system_schema__:10')).toBe(true);
    expect(isLegacyTombstoneWatermark('__rxdb_system_schema__:11')).toBe(true);
    expect(isLegacyTombstoneWatermark('__rxdb_system_schema__:9')).toBe(false);
    expect(isLegacyTombstoneWatermark('__rxdb_change_codec__:10')).toBe(false);
    expect(isLegacyTombstoneWatermark(`${RX_SYSTEM_SCHEMA_WATERMARK_PREFIX}10`)).toBe(false);
  });

  it('函数体改写只换系统表名与 GUC，不碰冻结的变更编码魔数', () => {
    const body =
      `INSERT INTO "rxdb"."rxdb_change" VALUES (current_setting('rxdb.transaction_id', true), ` +
      `'${RX_CHANGE_ENTITY_ID_PREFIX}', '${RX_CHANGE_VALUE_ENVELOPE_KEY}')`;
    const rewritten = LEGACY_TRIGGER_BODY_REWRITES.reduce(
      (text, [legacy, current]) => text.replaceAll(legacy, current),
      body
    );
    expect(rewritten).toBe(
      `INSERT INTO "rx"."rx_change" VALUES (current_setting('rx.transaction_id', true), ` +
        `'${RX_CHANGE_ENTITY_ID_PREFIX}', '${RX_CHANGE_VALUE_ENVELOPE_KEY}')`
    );
    expect(RX_CHANGE_ENTITY_ID_PREFIX).toBe('__rxdb_change_id__:');
    expect(RX_CHANGE_VALUE_ENVELOPE_KEY).toBe('$rxdbChangeValue');
  });
});
