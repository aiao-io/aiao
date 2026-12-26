import {
  assertEntityColumns,
  assertUniqueValues,
  type DanglingReferences,
  declaredColumnNames,
  type EntityMetadata,
  type EntityPropertyMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  lostIndexes,
  MAIN_BRANCH_ID,
  type MigrationColumn,
  migrationColumnDefault,
  migrationColumnProperty,
  type MigrationExecutor,
  MigrationSchemaLog,
  type RebuiltIndexes,
  referencedColumnReason,
  type ReferencedIndexBuild,
  type ReferencedIndexPlan,
  resolveSchemaEntities,
  type SchemaEntities,
  type StoredNames,
  undroppableColumnError,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata, get_table_name_info } from '../table-name-resolver.js';
import type { SqliteTransactionExecutor } from '../transaction/SqliteTransactionExecutor.js';
import { check_entity_constraints_sqlite } from './check-entity-constraints.js';
import { read_broken_objects, read_column_users } from './column-users.js';
import {
  add_column_sql,
  add_nullable_column_sql,
  add_nullable_property_sql,
  declared_indexes,
  type DeclaredIndex,
  new_column_indexes
} from './create_table_sql.js';
import { create_tables_sql } from './create_tables_sql.js';
import { has_table_column, read_entity_columns } from './read-entity-columns.js';
import { lost_under_other_names, read_stored_names, type SqliteStoredNames } from './read-stored-names.js';
import { can_rebuild_index, rebuild_indexes } from './rebuild-indexes.js';
import {
  count_duplicates,
  has_foreign_keys,
  plan_constraint_indexes,
  plan_referenced_indexes,
  read_referencing_tables
} from './referenced-index.js';

/** 引导只动主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 迁移途中重建变更触发器：表里的数据可能还是旧类型。 */
const DURING_MIGRATION = { duringMigration: true } as const;

/** 删列用的保存点：删不掉时，先摘掉的索引与触发器要还原。 */
const DROP_COLUMN = 'rx_drop_column';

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

/** 挂在一张表上的触发器，按建的先后。 */
const TABLE_TRIGGERS_SQL = `
  SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? COLLATE NOCASE ORDER BY rowid`;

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
 * 删掉一列。SQLite 不让删触发器、索引还引用着的列，先摘掉用到它的索引与平台自己的触发器。
 *
 * 表级约束用到的列删不掉（建表时布尔、枚举、JSON 字段的取值检查就是表级的），生成列用到的也是；目录里看不出来，跑一遍才知道。
 * 别的表的外键引用着的，应用自己的触发器、视图用着的，SQLite 不一定拦，删完就写不了表、读不了视图，所以先查；
 * 看不出来的（抄整行的），删完编译一遍，坏了就退回去。平台不替应用删触发器与视图。
 *
 * @param mode - `trial` 是只看删不删得掉，不改库
 * @returns 删不掉的原因，这时什么都没动；删得掉就是 `undefined`
 */
const drop_column = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  column: string,
  mode: 'drop' | 'trial'
): Promise<string | undefined> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const referencing = await read_referencing_tables(executor, tableName, column);
  if (referencing.length > 0) return referencedColumnReason(referencing);
  await executor.execute(`SAVEPOINT ${DROP_COLUMN}`);
  let failure: string | undefined;
  try {
    const { indexes, platformTriggers, ...users } = await read_column_users(executor, tableName, column);
    const others = [...users.others];
    const statements = [
      ...platformTriggers.map(name => `DROP TRIGGER ${quote_sql_identifier(name)}`),
      ...indexes.map(name => `DROP INDEX ${quote_sql_identifier(name)}`),
      `ALTER TABLE ${quote_sql_identifier(tableName)} DROP COLUMN ${quote_sql_identifier(column)}`
    ];
    if (others.length === 0) {
      const before = await read_broken_objects(executor);
      for (const statement of statements) await executor.execute(statement);
      const after = await read_broken_objects(executor);
      others.push(...new Set([...after].filter(([use]) => !before.has(use)).map(([, object]) => object)));
    }
    if (others.length > 0) failure = `used by ${others.join(', ')}`;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (mode === 'trial' || failure !== undefined) await executor.execute(`ROLLBACK TO ${DROP_COLUMN}`);
  await executor.execute(`RELEASE ${DROP_COLUMN}`);
  return failure;
};

/** 建好一个实体的这些索引；旧数据里有重复的值就报错。 */
const create_indexes = async (
  executor: SqliteTransactionExecutor,
  metadata: EntityMetadata,
  rebuilt: RebuiltIndexes<DeclaredIndex>
): Promise<void> => {
  await assertUniqueValues(metadata, rebuilt, index => count_duplicates(executor, metadata, index, tableSet));
  await executor.execute(rebuilt.statements.join('\n'));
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
    const rebuilt = await rebuild_indexes(executor, target, declared, tableSet);
    await create_indexes(executor, target, rebuilt);
    built.push(...rebuilt.indexes.map(index => ({ target, index })));
  }
  return built;
};

/** 迁移前后库里的表与索引。 */
interface NamesAround {
  readonly before: SqliteStoredNames;
  readonly after: SqliteStoredNames;
}

/**
 * 迁移跑完之后这张表要建的索引：补上的列要用的，以及途中不见了、仍声明着的。
 *
 * 只出计划，不查旧数据：新列这时还没有补上。
 */
const plan_table_indexes = async (
  executor: SqliteTransactionExecutor,
  { metadata, missing, migrated }: ExistingTable,
  { before, after }: NamesAround
): Promise<RebuiltIndexes<DeclaredIndex>> => {
  const indexes_on = (table: string): DeclaredIndex[] => {
    const [namespace, tableName] = get_table_name_info(table);
    // 元数据的字段可能在原型上，不能展开
    const former: EntityMetadata = Object.create(metadata, {
      namespace: { value: namespace },
      tableName: { value: tableName }
    });
    return declared_indexes(former, tableSet);
  };
  const table = get_table_name_by_metadata(metadata, tableSet).toLowerCase();
  const declared = declared_indexes(metadata, tableSet);
  const names = new Set(
    [
      ...lostIndexes(table, indexes_on, before, after),
      ...lost_under_other_names(table, declared, before, after),
      ...new_column_indexes(metadata, [...missing, ...migrated], tableSet)
    ].map(({ name }) => name.toLowerCase())
  );
  const wanted = declared.filter(({ name }) => names.has(name.toLowerCase()));
  return rebuild_indexes(executor, metadata, wanted, tableSet);
};

/** 这些实体的表，与表改名之后也不变的标识。 */
const table_ids = (
  adapter: AiaoRxAdapterSqliteBase,
  tables: StoredNames['tables'],
  EntityTypes: readonly EntityType[]
): Map<EntityType, number | undefined> =>
  new Map(
    EntityTypes.map(EntityType => {
      const metadata = getEntityStorageMetadata(adapter.rx, EntityType);
      return [EntityType, tables.get(get_table_name_by_metadata(metadata, tableSet).toLowerCase())];
    })
  );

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
    const { tables: stored } = await read_stored_names(executor);
    await log.tablesCreated(executor, table_ids(adapter, stored, missing));
  }
  await adapter.rebuildChangeTriggers([...new Set([...requested, ...missing])], executor, DURING_MIGRATION);
};

/**
 * 加一列，列上带着默认值，旧行仍是空。
 *
 * SQLite 只有加列时能写默认值，旧行会一起得到它，回填写着「还空着的才填」的就不填了，所以加完再改回空。这不是应用的改动：
 * 表上的触发器先全部摘掉，之后照原来的先后建回来。
 */
const add_defaulted_column = async (
  { executor }: Upgrade,
  metadata: EntityMetadata,
  column: MigrationColumn,
  defaulted: EntityPropertyMetadata
): Promise<void> => {
  const tableName = get_table_name_by_metadata(metadata, tableSet);
  const { results } = await executor.execute(TABLE_TRIGGERS_SQL, [tableName]);
  const triggers = results.flatMap(({ rows }) => rows).map(([name, sql]) => ({ name: String(name), sql: String(sql) }));
  for (const { name } of triggers) await executor.execute(`DROP TRIGGER ${quote_sql_identifier(name)}`);
  await executor.execute(add_nullable_property_sql(metadata, migrationColumnProperty(column), tableSet, defaulted));
  await executor.execute(`UPDATE ${quote_sql_identifier(tableName)} SET ${quote_sql_identifier(column.name)} = NULL`);
  for (const { sql } of triggers) await executor.execute(sql);
};

/**
 * 补一列：实体现在把它声明成外键的按关系补，其余照迁移里写明的定义补，默认值见 `migrationColumnDefault`。
 *
 * SQLite 不能给已有的列加外键，只能在补列时带上；对端的表还没建的话，之后每次写这一列都会报错，所以先建好它。
 */
const add_migration_column = async (
  upgrade: Upgrade,
  metadata: EntityMetadata,
  column: MigrationColumn
): Promise<void> => {
  const { adapter, executor, log } = upgrade;
  if (metadata.foreignKeyColumnNames.includes(column.name)) {
    const target = log.referencedEntity(metadata, column.name);
    if (target) await ensure_entity_tables(upgrade, { requested: [], referenced: [target] });
    await executor.execute(add_nullable_column_sql(adapter, metadata, column.name, tableSet));
    return;
  }
  const defaulted = migrationColumnDefault(metadata, column);
  if (defaulted) await add_defaulted_column(upgrade, metadata, column, defaulted);
  else await executor.execute(add_nullable_property_sql(metadata, migrationColumnProperty(column), tableSet));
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
  if (existed === undefined && registered) await log.columnSkipped(executor, registered, column.name, 'addColumn');
  if (existed !== false) return false;
  if (!registered) {
    await executor.execute(add_nullable_property_sql(metadata, migrationColumnProperty(column), tableSet));
    return true;
  }
  await add_migration_column(upgrade, metadata, column);
  log.columnAdded(registered, column.name);
  const tables = existing_tables(upgrade, await read_table_states(adapter, executor, upgrade.registered));
  const { build } = await plan_created_references(upgrade, tables);
  await log.indexesBuilt(await build_indexes(executor, build), executor);
  await adapter.rebuildChangeTriggers([registered], executor, DURING_MIGRATION);
  return true;
};

/**
 * 表是平台途中照最新的实体建的，实体又声明着这一列：迁移要删的是更早那个同名的，这张表里从来没有过。
 *
 * 不跳过的话，跳过几版直接升级的用户打不开：现在这一列带着表级的取值检查，SQLite 不让删。
 */
const is_created_with = async (
  { adapter, executor, log }: Upgrade,
  EntityType: EntityType,
  column: string
): Promise<boolean> => {
  const declared = declaredColumnNames(getEntityStorageMetadata(adapter.rx, EntityType));
  if (!declared.some(name => name.toLowerCase() === column.toLowerCase())) return false;
  const { tables } = await read_stored_names(executor);
  return log.isCreatedTable(EntityType, table_ids(adapter, tables, [EntityType]).get(EntityType));
};

/** 应用迁移里的 `dropColumn`（契约见 `MigrationExecutor.dropColumn`）。 */
const drop_entity_column = async (upgrade: Upgrade, EntityType: EntityType, column: string): Promise<boolean> => {
  const { adapter, executor, log } = upgrade;
  const registered = log.registeredEntity(EntityType);
  const metadata = getEntityStorageMetadata(adapter.rx, registered ?? EntityType);
  const existed = await has_table_column(executor, tableSet, metadata, column);
  if (existed === undefined && registered) await log.columnSkipped(executor, registered, column, 'dropColumn');
  if (existed === false && registered) log.columnDropped(registered, column);
  if (!existed) return false;
  if (registered && (await is_created_with(upgrade, registered, column))) return false;
  const reason = await drop_column(executor, metadata, column, 'drop');
  if (reason !== undefined) throw undroppableColumnError(metadata, column, reason);
  if (registered) {
    log.columnDropped(registered, column);
    await adapter.rebuildChangeTriggers([registered], executor, DURING_MIGRATION);
  }
  return true;
};

/** 在普通事务的执行器上加上只有应用迁移能用的方法；返回的是同一个对象。 */
const with_schema_changes = (upgrade: Upgrade): MigrationExecutor => {
  const methods: Pick<MigrationExecutor, 'addColumn' | 'dropColumn' | 'ensureSchema'> = {
    addColumn: async (EntityType, column) => add_entity_column(upgrade, EntityType, column),
    dropColumn: async (EntityType, column) => drop_entity_column(upgrade, EntityType, column),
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
 * 确认没有哪条迁移的 `addColumn`、`dropColumn` 是被表名晃过去的。
 *
 * 要补的列，表里已经有了的不算：更早的版本发布过这个字段，那时迁移找得到表，也只是什么都不做。实体不再声明的也不算。
 * 要删的列，表里已经没有了的不算。
 */
const assert_nothing_skipped = async (
  { adapter, executor, log }: Upgrade,
  existing: readonly ExistingTable[],
  { tables }: SqliteStoredNames
): Promise<void> => {
  const states = new Map(existing.map(table => [table.EntityType, table]));
  const lost: ReturnType<MigrationSchemaLog['skippedColumns']> = [];
  for (const skipped of log.skippedColumns(table_ids(adapter, tables, [...states.keys()]))) {
    const { metadata, missing } = states.get(skipped.EntityType)!;
    const isLost =
      skipped.method === 'addColumn' ?
        missing.some(column => column.toLowerCase() === skipped.column.toLowerCase())
      : await has_table_column(executor, tableSet, metadata, skipped.column);
    if (isLost) lost.push(skipped);
  }
  log.assertNothingLost(lost);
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
 * @throws AiaoRxError 有迁移的 `addColumn`、`dropColumn` 因为表后来改了名而被跳过，补上的外键列引用不到对端，新表的复合外键引用的旧列上
 * 建不了唯一索引，补上的列、删掉的列用到的唯一索引在旧数据里有重复的值，`dropColumn` 删不掉一列，或者迁移撞上了平台途中建的表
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
  const namesBefore = await read_stored_names(executor);
  const log = new MigrationSchemaLog(EntityTypes);
  const upgrade: Upgrade = { adapter, executor, registered: EntityTypes, before, log };
  await log.runMigrations(() => migrate(with_schema_changes(upgrade)));
  const states = await read_table_states(adapter, executor, EntityTypes);
  const names: NamesAround = { before: namesBefore, after: await read_stored_names(executor) };
  const existing = existing_tables(upgrade, states);
  await assert_nothing_skipped(upgrade, existing, names.after);
  const missing = missing_tables(states);
  await assertEntityColumns(
    existing,
    {
      add: (metadata, column) => [add_nullable_column_sql(adapter, metadata, column, tableSet)],
      undroppable: (metadata, column) => drop_column(executor, metadata, column, 'trial')
    },
    EntityTypes
  );
  // 换不掉的先报错，再动别的；下面建好引用的索引之后，占着名字的可能变了，到时候再算一遍
  for (const table of existing) await plan_table_indexes(executor, table, names);
  await build_referenced_indexes(upgrade, existing, missing);
  // 先算好再建缺的表：表建好了，它的外键就靠着同名的旧索引，换不掉了
  const indexes: [EntityMetadata, RebuiltIndexes<DeclaredIndex>][] = [];
  for (const table of existing) {
    const rebuilt = await plan_table_indexes(executor, table, names);
    if (rebuilt.indexes.length > 0) indexes.push([table.metadata, rebuilt]);
  }
  const statements = [
    ...existing.flatMap(table =>
      table.missing.map(column => add_column_sql(adapter, table.metadata, column, tableSet))
    ),
    ...(missing.length > 0 ? [await create_tables_sql(adapter, tableSet, missing, MAIN_BRANCH_ID)] : [])
  ];
  if (statements.length > 0) await executor.execute(statements.join('\n'));
  for (const [metadata, rebuilt] of indexes) await create_indexes(executor, metadata, rebuilt);
  const complete = existing.map(table => ({ ...table, missing: [] }));
  await build_referenced_indexes(upgrade, complete, missing);
  // 名字让不开、旧数据不满足的跳过，不报错：这样的库一直打得开、读得出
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
