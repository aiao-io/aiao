import {
  assertEntityColumns,
  type DropColumnStatements,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityColumnName,
  getEntityStorageMetadata,
  MAIN_BRANCH_ID,
  type MigrationColumn,
  migrationColumnProperty,
  type MigrationExecutor,
  MigrationSchemaLog,
  resolveSchemaEntities,
  type SchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { check_entity_constraints_sqlite } from './check-entity-constraints.js';
import {
  add_column_sql,
  add_nullable_column_statements,
  add_nullable_property_sql,
  declared_indexes,
  new_column_index_sql,
  replace_index_sql
} from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { find_change_triggers } from './find-change-triggers.js';
import { has_table_column, read_entity_columns } from './read-entity-columns.js';
import { change_trigger_names } from './remove_trigger_sql.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 迁移途中重建变更触发器：表里的数据可能还是旧类型。 */
const DURING_MIGRATION = { duringMigration: true } as const;

/** 试跑删列语句用的保存点。 */
const DROP_TRIAL = 'rx_drop_column_trial';

/** 用到这一列的索引。归一化索引里是表达式，目录不给列名，只能看建索引语句括号里的部分。 */
const INDEXES_USING_COLUMN_SQL = `
  SELECT name FROM sqlite_master AS m
  WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL
    AND (instr(substr(sql, instr(sql, '(')), ?) > 0
      OR EXISTS (SELECT 1 FROM pragma_index_info(m.name) AS i WHERE i.name = ? COLLATE NOCASE))`;

/** 外键列里引用不到对端的行数。只有真的带着外键的列才查得出来。 */
const DANGLING_REFERENCES_SQL = `
  SELECT t.value, f."from", count(*)
  FROM json_each(?) AS t
  JOIN pragma_foreign_key_check(t.value) AS v
  JOIN pragma_foreign_key_list(t.value) AS f ON f.id = v.fkid
  GROUP BY t.value, f."from"`;

/** 一个实体与它那张表的现状；表还没建时是 `undefined`。 */
type TableState = readonly [EntityType, EntityTableColumns | undefined];

/** 一次升级里各步共用的东西。 */
interface Upgrade {
  readonly adapter: AiaoRxAdapterSqliteBase;
  readonly executor: SqliteTransactionExecutor;
  /** 全部业务实体 */
  readonly registered: readonly EntityType[];
  /** 迁移之前每张表的现状 */
  readonly before: ReadonlyMap<EntityType, EntityTableColumns | undefined>;
  readonly log: MigrationSchemaLog;
}

const read_table_states = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<TableState[]> => {
  const metadatas = EntityTypes.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  const columns = await read_entity_columns(executor, tableSet, metadatas);
  return EntityTypes.map((EntityType, index) => [EntityType, columns[index]]);
};

const missing_tables = (states: readonly TableState[]): EntityType[] =>
  states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);

/** 已有的表，与应用迁移这一次给它补上的列。 */
interface ExistingTable extends EntityTableColumns {
  readonly EntityType: EntityType;
  readonly migrated: readonly string[];
}

const existing_tables = ({ before, log }: Upgrade, states: readonly TableState[]): ExistingTable[] =>
  states.flatMap(([EntityType, columns]) =>
    columns ?
      [{ ...columns, EntityType, migrated: log.migratedColumns(EntityType, before.get(EntityType), columns) }]
    : []
  );

/**
 * 删掉一列的语句：SQLite 不让删触发器、索引还引用着的列，先摘掉它们；触发器在升级收尾时按新结构重建。
 *
 * 表级约束用到的列删不掉（建表时布尔、枚举、JSON 字段的取值检查就是表级的），目录里看不出来，所以在保存点里试跑
 * 一遍再还原，跑不通就没有语句可给。两列共用一个索引时两边都会列出它，所以带 `IF EXISTS`。
 *
 * 摘掉的索引里，实体仍用同一个名字声明着的，按现在的定义建回来：它不含这一列，收尾时不会再建。
 */
const drop_column_statements = async (
  executor: SqliteTransactionExecutor,
  { metadata, missing }: EntityTableColumns,
  column: string
): Promise<DropColumnStatements> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const quotedColumn = quote_sql_identifier(column);
  const { results } = await executor.execute(INDEXES_USING_COLUMN_SQL, [tableName, quotedColumn, column]);
  const indexes = results.flatMap(({ rows }) => rows).map(([name]) => String(name));
  // 这一次升级里表改过名的话，触发器还叫旧名字；别的设备上可能已经是新名字，两种都列出来
  const triggers = new Set([
    ...(metadata.log === false ? [] : change_trigger_names(metadata, tableSet)),
    ...(await find_change_triggers(executor, [tableName]))
  ]);
  const statements = [
    ...Array.from(triggers, name => `DROP TRIGGER IF EXISTS ${quote_sql_identifier(name)}`),
    ...indexes.map(name => `DROP INDEX IF EXISTS ${quote_sql_identifier(name)}`),
    `ALTER TABLE ${quote_sql_identifier(tableName)} DROP COLUMN ${quotedColumn}`
  ];
  const redeclared = declared_indexes(metadata, tableSet).filter(
    index => indexes.includes(index.name) && !index.columns.some(name => missing.includes(name))
  );
  await executor.execute(`SAVEPOINT ${DROP_TRIAL}`);
  try {
    for (const statement of statements) await executor.execute(statement);
    return { statements: [...statements, ...redeclared.map(({ create }) => create.replace(/;$/, ''))] };
  } catch (error) {
    return { statements: [], blockedBy: error instanceof Error ? error.message : String(error) };
  } finally {
    await executor.execute(`ROLLBACK TO ${DROP_TRIAL}`);
    await executor.execute(`RELEASE ${DROP_TRIAL}`);
  }
};

/**
 * 平台途中建的表，复合外键引用着的唯一索引里有迁移刚补上的列时，先建好它。
 *
 * 迁移补列之后，索引本来等全部迁移跑完才建；可是外键在对端找不到唯一索引，两头的表都写不了。列没有补齐的先不建。
 *
 * @param created - 平台途中建的表，包括马上要建的
 * @param changed - 只看与它们有关的外键：刚补了列的、马上要建的，或者迁移点了名的
 */
const referenced_index_sql = (
  { adapter }: Upgrade,
  tables: readonly ExistingTable[],
  created: readonly EntityType[],
  changed: readonly EntityType[]
): string[] => {
  const references = created.flatMap(EntityType =>
    (getEntityStorageMetadata(adapter.rx, EntityType).foreignKeys ?? []).map(foreignKey => ({ EntityType, foreignKey }))
  );
  return references.flatMap(({ EntityType, foreignKey: { mappedNamespace, mappedEntity, mappedProperties } }) => {
    const target = tables.find(
      ({ metadata }) => metadata.namespace === mappedNamespace && metadata.name === mappedEntity
    );
    if (!target || !changed.some(entity => entity === EntityType || entity === target.EntityType)) return [];
    const key = new Set(mappedProperties.map(field => getEntityColumnName(target.metadata, field)));
    return declared_indexes(target.metadata, tableSet)
      .filter(({ unique, normalized }) => unique && !normalized)
      .filter(({ columns }) => columns.length === key.size && columns.every(column => key.has(column)))
      .filter(({ columns }) => columns.some(column => target.migrated.includes(column)))
      .filter(({ columns }) => !columns.some(column => target.missing.includes(column)))
      .flatMap(replace_index_sql);
  });
};

/**
 * 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只建还没有的表，已有的表不比对。
 *
 * 应用点名要建的表，复合外键引用的列还没补上就报错：不拦的话写第一行才失败，而且看不出缺哪一列。`addColumn` 顺带
 * 建的对端表（`requested` 是空的）不拦，应用没说要往里写，缺的列等迁移跑完由平台补；之后再点名它，照样要查。
 */
const ensure_entity_tables = async (upgrade: Upgrade, { requested, referenced }: SchemaEntities): Promise<void> => {
  const { adapter, executor, registered, log } = upgrade;
  const wanted = new Set([...requested, ...referenced]);
  const states = await read_table_states(adapter, executor, [...new Set([...registered, ...wanted])]);
  const missing = missing_tables(states).filter(EntityType => wanted.has(EntityType));
  const tables = existing_tables(upgrade, states);
  const earlier = log.createdTables();
  if (requested.length > 0) {
    await log.assertReferencedColumns(
      executor,
      [...missing, ...requested.filter(EntityType => earlier.includes(EntityType))].map(EntityType =>
        getEntityStorageMetadata(adapter.rx, EntityType)
      ),
      tables
    );
  }
  const statements = referenced_index_sql(upgrade, tables, [...earlier, ...missing], [...requested, ...missing]);
  // 触发器先记到根分支，紧接着就按库此刻停着的分支重建
  if (missing.length > 0) statements.push(await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID));
  if (statements.length > 0) await executor.execute(statements.join('\n'));
  if (missing.length > 0) await log.tablesCreated(executor, missing);
  await adapter.rebuildChangeTriggers([...new Set([...requested, ...missing])], executor, DURING_MIGRATION);
};

/**
 * 补一列的语句：实体现在把它声明成外键的按关系补，其余照迁移里写明的定义补。
 *
 * SQLite 不能给已有的列加外键，只能在补列时带上；对端的表还没建的话，之后每次写这一列都会报错，所以先建好它。
 */
const migration_column_sql = async (
  upgrade: Upgrade,
  metadata: EntityMetadata,
  column: MigrationColumn
): Promise<string> => {
  if (!metadata.foreignKeyColumnNames.includes(column.name)) {
    return add_nullable_property_sql(metadata, migrationColumnProperty(column), tableSet);
  }
  const target = upgrade.log.referencedEntity(metadata, column.name);
  if (target) await ensure_entity_tables(upgrade, { requested: [], referenced: [target] });
  return add_nullable_column_statements(upgrade.adapter, metadata, column.name, tableSet)[0];
};

/** 应用迁移里的 `addColumn`（契约见 `MigrationExecutor.addColumn`）。 */
const add_entity_column = async (
  upgrade: Upgrade,
  EntityType: EntityType,
  column: MigrationColumn
): Promise<boolean> => {
  const { adapter, executor, log } = upgrade;
  const registered = log.registeredEntity(EntityType);
  const metadata = getEntityStorageMetadata(adapter.rx, registered ?? EntityType);
  const existed = await has_table_column(executor, tableSet, metadata, column.name);
  if (existed === undefined && registered) await log.columnSkipped(executor, registered, column.name);
  if (existed !== false) return false;
  if (!registered) {
    await executor.execute(add_nullable_property_sql(metadata, migrationColumnProperty(column), tableSet));
    return true;
  }
  await executor.execute(await migration_column_sql(upgrade, metadata, column));
  log.columnAdded(registered, column.name);
  const tables = existing_tables(upgrade, await read_table_states(adapter, executor, upgrade.registered));
  const indexes = referenced_index_sql(upgrade, tables, log.createdTables(), [registered]);
  if (indexes.length > 0) await executor.execute(indexes.join('\n'));
  await adapter.rebuildChangeTriggers([registered], executor, DURING_MIGRATION);
  return true;
};

/** 在普通事务的执行器上加上只有应用迁移能用的方法；返回的是同一个对象。 */
const with_schema_changes = (upgrade: Upgrade): MigrationExecutor => {
  const methods: Pick<MigrationExecutor, 'addColumn' | 'ensureSchema'> = {
    addColumn: async (EntityType, column) => add_entity_column(upgrade, EntityType, column),
    ensureSchema: async EntityTypes =>
      ensure_entity_tables(upgrade, resolveSchemaEntities(EntityTypes, upgrade.registered))
  };
  return Object.assign(upgrade.executor, methods);
};

/** 迁移补上的外键列里引用不到对端的：提交时 SQLite 也会拦下，但只说外键不对，不说是哪张表。 */
const assert_references_exist = async (
  { executor, log }: Upgrade,
  tables: readonly (EntityTableColumns & { readonly migrated: readonly string[] })[]
): Promise<void> => {
  const changed = tables.filter(({ metadata, migrated }) =>
    migrated.some(column => metadata.foreignKeyColumnNames.includes(column))
  );
  if (changed.length === 0) return;
  const names = changed.map(({ metadata }) => get_table_name_by_metadata(metadata, tableSet));
  const { results } = await executor.execute(DANGLING_REFERENCES_SQL, [JSON.stringify(names)]);
  log.assertReferencesExist(
    results
      .flatMap(({ rows }) => rows)
      .map(([table, column, rows]) => ({
        ...changed[names.indexOf(String(table))],
        column: String(column),
        rows: Number(rows)
      }))
      .filter(({ migrated, column }) => migrated.includes(column))
  );
};

/**
 * 在调用方的事务里跑完应用迁移，再把已有的业务表升级到实体现在的结构（契约见 `AiaoRxAdapterLocalBase.upgradeEntityTables`）。
 *
 * @param adapter - 适配器实例
 * @param executor - 本适配器上一个事务的执行器
 * @param EntityTypes - 全部业务实体
 * @param migrate - 执行应用迁移
 * @throws AiaoRxColumnDriftError 有平台处理不了的列；抛出前平台自己的改表语句一条都没执行
 * @throws AiaoRxConstraintDriftError 存储约束对不上
 * @throws AiaoRxError 有迁移的 `addColumn` 因为表后来改了名而被跳过，补上的外键列引用不到对端，或者迁移撞上了平台途中建的表
 *
 * @remarks
 * 新表的变更触发器先记到根分支：引导收尾会按库此刻停着的分支重建它们。
 */
export const upgrade_entity_tables = async (
  adapter: AiaoRxAdapterSqliteBase,
  executor: SqliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  migrate: (executor: MigrationExecutor) => Promise<void>
): Promise<void> => {
  const before = new Map(await read_table_states(adapter, executor, EntityTypes));
  const log = new MigrationSchemaLog(EntityTypes);
  const upgrade: Upgrade = { adapter, executor, registered: EntityTypes, before, log };
  await log.runMigrations(() => migrate(with_schema_changes(upgrade)));
  const states = await read_table_states(adapter, executor, EntityTypes);
  const existing = existing_tables(upgrade, states);
  log.assertNothingLost(new Set(existing.map(({ EntityType }) => EntityType)));
  const missing = missing_tables(states);
  await assertEntityColumns(
    existing,
    {
      add: (metadata, column) => add_nullable_column_statements(adapter, metadata, column, tableSet),
      drop: (table, column) => drop_column_statements(executor, table, column)
    },
    missing
  );
  const statements = [
    ...existing.flatMap(table =>
      table.missing.map(column => add_column_sql(adapter, table.metadata, column, tableSet))
    ),
    ...(missing.length > 0 ? [await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID)] : []),
    ...existing.flatMap(table => new_column_index_sql(table.metadata, table.missing, table.migrated, tableSet))
  ];
  if (statements.length > 0) await executor.execute(statements.join('\n'));
  await assert_references_exist(upgrade, existing);
  await check_entity_constraints_sqlite(executor, tableSet, EntityTypes, EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
