import {
  assertEntityColumns,
  type DanglingReferences,
  type DropColumnStatements,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  MAIN_BRANCH_ID,
  type MigrationColumn,
  migrationColumnProperty,
  type MigrationExecutor,
  MigrationSchemaLog,
  referencedColumnDrop,
  type ReferencedIndexBuild,
  type ReferencedIndexPlan,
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
  add_nullable_column_sql,
  add_nullable_property_sql,
  declared_indexes,
  type DeclaredIndex,
  new_column_indexes
} from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { find_change_triggers } from './find-change-triggers.js';
import { has_table_column, read_entity_columns } from './read-entity-columns.js';
import { can_rebuild_index, rebuild_indexes } from './rebuild-indexes.js';
import {
  has_foreign_keys,
  plan_constraint_indexes,
  plan_referenced_indexes,
  read_referencing_tables
} from './referenced-index.js';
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

/**
 * 这几列里真的带着外键的：列、对端的表、对端的列；没写对端的列就是引用主键。
 *
 * 对端的表或列不存在的不列：手写的外键可能指着一张后来改了名的表，这样的库照样打得开、读得到。
 */
const FOREIGN_KEY_COLUMNS_SQL = `
  SELECT c.value, f."table", p.name
  FROM json_each(?) AS c JOIN pragma_foreign_key_list(?) AS f ON f."from" = c.value COLLATE NOCASE
  JOIN pragma_table_info(f."table") AS p
    ON CASE WHEN f."to" IS NULL THEN p.pk = 1 ELSE p.name = f."to" COLLATE NOCASE END
  WHERE NOT EXISTS (SELECT 1 FROM pragma_foreign_key_list(?) AS o WHERE o.id = f.id AND o.seq > 0)`;

/** 一个实体与它那张表的现状；表还没建时是 `undefined`。 */
type TableState = readonly [EntityType, EntityTableColumns | undefined];

type IndexBuild = ReferencedIndexBuild<DeclaredIndex>;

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
 * 别的表的外键引用着的列不给语句：SQLite 让删，删完外键两头的表都写不了。
 *
 * 摘掉的索引里，实体仍用同一个名字声明着的，按现在的定义建回来：它不含这一列，收尾时不会再建。
 */
const drop_column_statements = async (
  executor: SqliteTransactionExecutor,
  { metadata, missing }: EntityTableColumns,
  column: string
): Promise<DropColumnStatements> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const referencing = await read_referencing_tables(executor, tableName, column);
  if (referencing.length > 0) return referencedColumnDrop(referencing);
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

/** 建好这些索引；返回真的建了哪些，名字被占着时会多出让开的那几个。 */
const build_indexes = async (
  executor: SqliteTransactionExecutor,
  build: readonly IndexBuild[]
): Promise<IndexBuild[]> => {
  const wanted = new Map<EntityMetadata, DeclaredIndex[]>();
  for (const { target, index } of build) wanted.set(target, [...(wanted.get(target) ?? []), index]);
  const built: IndexBuild[] = [];
  for (const [target, declared] of wanted) {
    const { indexes, statements } = await rebuild_indexes(executor, target, declared, tableSet);
    await executor.execute(statements.join('\n'));
    built.push(...indexes.map(index => ({ target, index })));
  }
  return built;
};

/** 补上的列要用的索引，以及怎么建。 */
const new_column_index_statements = async (
  executor: SqliteTransactionExecutor,
  { metadata, missing, migrated }: ExistingTable
): Promise<readonly string[]> => {
  const indexes = new_column_indexes(metadata, [...missing, ...migrated], tableSet);
  return (await rebuild_indexes(executor, metadata, indexes, tableSet)).statements;
};

/**
 * 平台这次建的表，复合外键引用着的旧列上缺哪些唯一索引：外键在对端找不到唯一索引，两头的表都写不了。
 *
 * 索引不管是迁移刚补上的列要用的，还是早就有那几列、后来才声明的，都在这里建。列没有补齐的先不建。
 *
 * 被引用的表也是途中建的，照样要看：后来的迁移可能已经把它换成了改过名的旧表。只有没声明唯一索引的不算建不了：
 * 两张都是新表，与全新的库一样，不在这里查。
 *
 * @param creating - 马上要建表的实体；途中建过的不用给
 */
const plan_created_references = async (
  { adapter, executor, log }: Upgrade,
  tables: readonly ExistingTable[],
  creating: readonly EntityType[] = []
): Promise<ReferencedIndexPlan<DeclaredIndex>> => {
  const metadatasOf = (EntityTypes: readonly EntityType[]): EntityMetadata[] =>
    EntityTypes.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  const created = metadatasOf(log.createdTables().filter(EntityType => !creating.includes(EntityType)));
  const { build, blocked } = await plan_referenced_indexes(executor, tableSet, metadatasOf(creating), created, tables);
  return {
    build,
    blocked: blocked.filter(({ target, reason }) => reason.kind !== 'undeclared' || !created.includes(target))
  };
};

/**
 * 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只建还没有的表，已有的表不比对。
 *
 * 应用点名要建的表，复合外键引用的列还没补上、或者那几列上建不了唯一索引，就报错：不拦的话写第一行才失败，而且看不出
 * 原因。`addColumn` 顺带建的对端表（`requested` 是空的）不拦，应用没说要往里写，等迁移跑完再补、再查；之后再点名它，
 * 照样要查。
 */
const ensure_entity_tables = async (upgrade: Upgrade, { requested, referenced }: SchemaEntities): Promise<void> => {
  const { adapter, executor, registered, log } = upgrade;
  const wanted = new Set([...requested, ...referenced]);
  const states = await read_table_states(adapter, executor, [...new Set([...registered, ...wanted])]);
  const missing = missing_tables(states).filter(EntityType => wanted.has(EntityType));
  const tables = existing_tables(upgrade, states);
  const earlier = log.createdTables();
  const { build, blocked } = await plan_created_references(upgrade, tables, missing);
  if (requested.length > 0) {
    const named = missing.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
    for (const EntityType of requested.filter(candidate => earlier.includes(candidate))) {
      const metadata = getEntityStorageMetadata(adapter.rx, EntityType);
      // 没有外键的，是后来的迁移把它换成了改过名的旧表
      if (await has_foreign_keys(executor, get_table_name_by_metadata(metadata, tableSet))) named.push(metadata);
    }
    await log.assertReferencedColumns(executor, named, tables);
    await log.assertReferencesIndexed(
      blocked.filter(({ metadata }) => named.includes(metadata)),
      executor
    );
  }
  await log.indexesBuilt(await build_indexes(executor, build), executor);
  if (missing.length > 0) {
    // 触发器先记到根分支，紧接着就按库此刻停着的分支重建
    await executor.execute(await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID));
    await log.tablesCreated(executor, missing);
  }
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
  return add_nullable_column_sql(upgrade.adapter, metadata, column.name, tableSet);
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
  const { build } = await plan_created_references(upgrade, tables);
  await log.indexesBuilt(await build_indexes(executor, build), executor);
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

/**
 * 建好平台这次建的表要用的唯一索引；有建不了的就报错。
 *
 * 要做两次：先是已经有的列，再是刚补齐的列。前一次要在建表、给新列建索引之前：表建好了，它的外键就靠着同名的旧索引，
 * 换不掉了；给新列建索引时先撞上重复的值，也看不出是哪条外键要用它。
 */
const build_referenced_indexes = async (
  upgrade: Upgrade,
  tables: readonly ExistingTable[],
  missing: readonly EntityType[]
): Promise<void> => {
  const { executor, log } = upgrade;
  const { build, blocked } = await plan_created_references(upgrade, tables, missing);
  await log.assertReferencesIndexed(blocked);
  await build_indexes(executor, build);
};

/**
 * 迁移补上的外键列里引用不到对端的：提交时 SQLite 也会拦下，但只说外键不对，不说是哪张表。
 *
 * 只查补上的列。`pragma_foreign_key_check` 会连这张表别的外键一起查，以前的版本留下的外键对不上时，一查就报错。
 */
const assert_references_exist = async ({ executor, log }: Upgrade, tables: readonly ExistingTable[]): Promise<void> => {
  const dangling: DanglingReferences[] = [];
  for (const { metadata, migrated } of tables) {
    const added = migrated.filter(column => metadata.foreignKeyColumnNames.includes(column));
    if (added.length === 0) continue;
    const table = get_table_name_by_metadata(metadata, tableSet);
    const keys = await executor.execute(FOREIGN_KEY_COLUMNS_SQL, [JSON.stringify(added), table, table]);
    for (const row of keys.results.flatMap(({ rows }) => rows)) {
      const [column, targetTable, targetColumn] = row.map(String);
      const value = `c.${quote_sql_identifier(column)}`;
      const { results } = await executor.execute(
        `SELECT count(*) FROM ${quote_sql_identifier(table)} AS c WHERE ${value} IS NOT NULL AND NOT EXISTS ` +
          `(SELECT 1 FROM ${quote_sql_identifier(targetTable)} AS p WHERE p.${quote_sql_identifier(targetColumn)} = ${value})`
      );
      const rows = Number(results[0].rows[0][0]);
      if (rows > 0) dangling.push({ metadata, column, rows });
    }
  }
  log.assertReferencesExist(dangling);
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
 * @throws AiaoRxError 有迁移的 `addColumn` 因为表后来改了名而被跳过，补上的外键列引用不到对端，新表的复合外键引用的旧列上
 * 建不了唯一索引，或者迁移撞上了平台途中建的表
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
      add: (metadata, column) => [add_nullable_column_sql(adapter, metadata, column, tableSet)],
      drop: (table, column) => drop_column_statements(executor, table, column)
    },
    missing
  );
  // 换不掉的先报错，再动别的；下面建好引用的索引之后，占着名字的可能变了，到时候再算一遍
  for (const table of existing) await new_column_index_statements(executor, table);
  await build_referenced_indexes(upgrade, existing, missing);
  const indexes: string[] = [];
  for (const table of existing) indexes.push(...(await new_column_index_statements(executor, table)));
  const statements = [
    ...existing.flatMap(table =>
      table.missing.map(column => add_column_sql(adapter, table.metadata, column, tableSet))
    ),
    ...(missing.length > 0 ? [await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID)] : []),
    ...indexes
  ];
  if (statements.length > 0) await executor.execute(statements.join('\n'));
  const complete = existing.map(table => ({ ...table, missing: [] }));
  await build_referenced_indexes(upgrade, complete, missing);
  // 名字让不开的跳过，不报错：这样的库一直打得开、读得出
  const { build } = await plan_constraint_indexes(executor, tableSet, complete);
  const repairs: IndexBuild[] = [];
  for (const repair of build) {
    if (await can_rebuild_index(executor, repair.target, repair.index, tableSet)) repairs.push(repair);
  }
  await build_indexes(executor, repairs);
  await assert_references_exist(upgrade, existing);
  await check_entity_constraints_sqlite(executor, tableSet, EntityTypes, EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
