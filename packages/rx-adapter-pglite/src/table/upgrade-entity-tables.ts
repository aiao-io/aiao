import {
  AiaoRxError,
  assertEntityColumns,
  type DanglingReferences,
  type DropColumnStatements,
  type EntityMetadata,
  type EntityTableColumns,
  type EntityType,
  getEntityStorageMetadata,
  type MigrationColumn,
  migrationColumnProperty,
  type MigrationExecutor,
  MigrationSchemaLog,
  referencedColumnDrop,
  resolveSchemaEntities,
  type SchemaEntities,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { asStoredIdentifier } from '../stored-identifier.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { listTableSetSuffixes } from '../worktree/worktree-table-set.js';
import { check_entity_constraints_pglite } from './check-entity-constraints.js';
import { columnDependents } from './column-dependents.js';
import {
  addColumnStatements,
  addNullableColumnStatements,
  addNullablePropertySql,
  currentTimestampDefaultStatements,
  danglingReferencesSql,
  declaredForeignKeys,
  type DeclaredIndex,
  foreignKeyTypeSql,
  newColumnIndexes
} from './create_table_sql.js';
import { create_tables_statements } from './create_tables_sql.js';
import { plaintextEnumCheckStatements } from './encrypted-enum-checks.js';
import { foreignKeyConstraintStatements } from './foreign-key-constraints.js';
import { hasTableColumn, readEntityColumns } from './read-entity-columns.js';
import { rebuildIndexes } from './rebuild-indexes.js';
import { planReferencedIndexStatements } from './referenced-index.js';
import { triggersUsingColumn } from './triggers-using-column.js';

/** 引导只补主表集：可写检出位的第二套表在挂上时整套重建。 */
const tableSet = WorktreeTableSet.MAIN;

/** 试跑删列语句的保存点。 */
const DROP_TRIAL = 'rx_drop_column_trial';

/** 事务里的外键检查推迟到提交；迁移写过的表有没检查完的外键时，PostgreSQL 不让改它的结构。 */
const CHECK_CONSTRAINTS_NOW = 'SET CONSTRAINTS ALL IMMEDIATE';
const CHECK_CONSTRAINTS_AT_COMMIT = 'SET CONSTRAINTS ALL DEFERRED';

/** 一个实体与它那张表的现状；表还没建时是 `undefined`。 */
type TableState = readonly [EntityType, EntityTableColumns | undefined];

/** 已有的表，以及应用迁移这一次给它补上的列。 */
interface ExistingTable extends EntityTableColumns {
  readonly EntityType: EntityType;
  readonly migrated: readonly string[];
}

/** 一次升级里各步共用的东西。 */
interface Upgrade {
  readonly adapter: AiaoRxAdapterPGlite;
  readonly executor: PGliteTransactionExecutor;
  /** 全部业务实体 */
  readonly registered: readonly EntityType[];
  /** 迁移之前每张表的现状 */
  readonly before: ReadonlyMap<EntityType, EntityTableColumns | undefined>;
  readonly log: MigrationSchemaLog;
}

const readTableStates = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[]
): Promise<TableState[]> => {
  const metadatas = EntityTypes.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  const columns = await readEntityColumns(executor.adapter, tableSet, metadatas);
  return EntityTypes.map((EntityType, index) => [EntityType, columns[index]]);
};

const missingTables = (states: readonly TableState[]): EntityType[] =>
  states.filter(([, columns]) => columns === undefined).map(([EntityType]) => EntityType);

const existingTables = ({ before, log }: Upgrade, states: readonly TableState[]): ExistingTable[] =>
  states.flatMap(([EntityType, columns]) =>
    columns ?
      [{ ...columns, EntityType, migrated: log.migratedColumns(EntityType, before.get(EntityType), columns) }]
    : []
  );

const execute = async (executor: PGliteTransactionExecutor, statements: readonly string[]): Promise<void> => {
  for (const statement of statements) await executor.queryRaw(statement);
};

/**
 * 在迁移途中改表结构：先把推迟的外键检查做完再改，改完还给迁移，后面的写入仍可以先写子行、再写父行。
 *
 * 中途出错不用还原：这个后端上任何一条语句失败，没有保存点的话，整个事务都不能再用了。
 */
const alterDuringMigration = async (executor: PGliteTransactionExecutor, alter: () => Promise<void>): Promise<void> => {
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  await alter();
  await executor.queryRaw(CHECK_CONSTRAINTS_AT_COMMIT);
};

/** 给应用抄进迁移的改表语句，也要像 {@link alterDuringMigration} 那样先检查外键、改完还原；不带分号。 */
const statementsForMigration = (statements: readonly string[]): string[] => [
  CHECK_CONSTRAINTS_NOW,
  ...statements.map(sql => sql.replace(/;$/, '')),
  CHECK_CONSTRAINTS_AT_COMMIT
];

/** 引用着这一列的外键在哪些表上。列名按 `name` 类型比，超长的按同一条规则截短。 */
const REFERENCING_TABLES_SQL = `
  SELECT DISTINCT k.conrelid::pg_catalog.regclass::text AS "table"
  FROM pg_catalog.pg_constraint AS k
  JOIN pg_catalog.pg_class AS t ON t.oid = k.confrelid AND t.relname = $2::text::name
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  JOIN pg_catalog.pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = ANY (k.confkey) AND a.attname = $3::text::name
  WHERE k.contype = 'f'
  ORDER BY 1
`;

/**
 * 给应用抄进迁移的补列语句：没有常量默认值，取值检查和新建的表一样。
 *
 * 外键约束不写名字：平台用的那个名字，有的设备上可能还被改过名的旧关系占着。唯一索引不给，理由见
 * `ColumnDriftStatements.add`。
 */
const nullableColumnStatements = (adapter: AiaoRxAdapterPGlite, metadata: EntityMetadata, column: string): string[] =>
  statementsForMigration([
    ...addNullableColumnStatements(adapter, metadata, column, tableSet),
    ...declaredForeignKeys(adapter, metadata, [column], tableSet).map(({ createUnnamed }) => createUnnamed)
  ]);

/** 在保存点里跑一遍再还原；跑不通时返回数据库的原话。 */
const tryAndUndo = async (
  executor: PGliteTransactionExecutor,
  statements: readonly string[]
): Promise<string | undefined> => {
  await executor.queryRaw(`SAVEPOINT ${DROP_TRIAL}`);
  try {
    await execute(executor, statements);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await executor.queryRaw(`ROLLBACK TO SAVEPOINT ${DROP_TRIAL}`);
    await executor.queryRaw(`RELEASE SAVEPOINT ${DROP_TRIAL}`);
  }
};

/**
 * 删掉一列的语句。触发器的函数里点着列名，不先摘掉它，之后写这张表就会报没有这一列。
 *
 * 平台自己的触发器在语句里一起摘掉。别的表的外键引用着的列，PostgreSQL 不让删；应用自己的触发器还用着的列，
 * 平台不替应用删触发器：这两种都不给语句。视图、生成列用着的也删不掉，先试跑一遍，跑不通就把
 * 数据库的原话和用着它的东西给应用。
 */
const dropColumnStatements = async (
  executor: PGliteTransactionExecutor,
  metadata: EntityMetadata,
  column: string
): Promise<DropColumnStatements> => {
  const bindings = [getSchemaName(metadata, tableSet), metadata.tableName, column];
  const { rows } = await executor.adapter.query<{ table: string }>(REFERENCING_TABLES_SQL, bindings);
  if (rows.length > 0) return referencedColumnDrop(rows.map(({ table }) => table));
  const { platform, others } = await triggersUsingColumn(executor.adapter, metadata, column, tableSet);
  if (others.length > 0) return { statements: [], blockedBy: `used by trigger ${others.join(', ')}` };
  const tableName = getTableNameByMetadata(metadata, tableSet);
  const statements = statementsForMigration([
    ...platform.map(name => `DROP TRIGGER IF EXISTS ${quoteIdentifier(name)} ON ${tableName}`),
    `ALTER TABLE ${tableName} DROP COLUMN ${quoteIdentifier(column)}`
  ]);
  const failure = await tryAndUndo(executor, statements);
  if (failure === undefined) return { statements };
  const dependents = await columnDependents(executor.adapter, metadata, column, tableSet);
  return { statements: [], blockedBy: [failure, ...dependents].join('; ') };
};

/**
 * 补一列的语句，照迁移里写明的定义补。实体现在给它的默认值是当前时刻、类型又没变的，默认值一起设上，
 * 之后在迁移里新增的行才不会缺它。
 *
 * 实体现在把它声明成外键的也一样：回填是照迁移里的类型写的，换成对端主键的类型、建约束与索引都等全部迁移跑完。
 */
const migrationColumnStatements = (metadata: EntityMetadata, column: MigrationColumn): string[] => {
  const declared = Array.from(metadata.propertyMap.values()).find(({ columnName }) => columnName === column.name);
  return [
    addNullablePropertySql(metadata, migrationColumnProperty(column), tableSet),
    ...(declared?.type === column.type ? currentTimestampDefaultStatements(metadata, [column.name], tableSet) : [])
  ];
};

/** 应用迁移里的 `addColumn`（契约见 `MigrationExecutor.addColumn`）。 */
const addEntityColumn = async (
  { adapter, executor, log }: Upgrade,
  EntityType: EntityType,
  column: MigrationColumn
): Promise<boolean> => {
  const registered = log.registeredEntity(EntityType);
  const metadata = getEntityStorageMetadata(adapter.rx, registered ?? EntityType);
  const existed = await hasTableColumn(executor.adapter, tableSet, metadata, column.name);
  if (existed === undefined && registered) await log.columnSkipped(executor, registered, column.name);
  if (existed !== false) return false;
  await alterDuringMigration(executor, async () => {
    if (!registered) {
      await executor.queryRaw(addNullablePropertySql(metadata, migrationColumnProperty(column), tableSet));
      return;
    }
    await execute(executor, migrationColumnStatements(metadata, column));
    log.columnAdded(registered, column.name);
    await adapter.rebuildChangeTriggers([registered], executor);
  });
  return true;
};

/**
 * 马上要建的表，复合外键引用着的旧列上缺的唯一索引：对端没有这个索引，PostgreSQL 不让建外键。
 *
 * 索引不管是迁移刚补上的列要用的，还是早就有那几列、后来才声明的，都在这里建；建不了就报错。
 *
 * @param tables - 旧表的现状
 * @param migrating - 迁移所在的事务，报错时用来查是哪条迁移；迁移都跑完了就不给
 */
const referencedIndexStatements = async (
  { adapter, executor, log }: Upgrade,
  tables: readonly EntityTableColumns[],
  created: readonly EntityType[],
  migrating?: PGliteTransactionExecutor
): Promise<string[]> => {
  const referencing = created.map(EntityType => getEntityStorageMetadata(adapter.rx, EntityType));
  if (migrating) await log.assertReferencedColumns(migrating, referencing, tables);
  const { build, blocked } = await planReferencedIndexStatements(
    adapter,
    executor.adapter,
    tableSet,
    referencing,
    tables
  );
  await log.assertReferencesIndexed(blocked, migrating);
  const wanted = new Map<EntityMetadata, DeclaredIndex[]>();
  for (const { target, index } of build) wanted.set(target, [...(wanted.get(target) ?? []), index]);
  const statements: string[] = [];
  for (const [target, indexes] of wanted) {
    const rebuilt = await rebuildIndexes(adapter, executor.adapter, target, indexes, tableSet);
    statements.push(...rebuilt.statements);
    if (!migrating) continue;
    const built = rebuilt.indexes.map(index => ({ target, index: { ...index, name: asStoredIdentifier(index.name) } }));
    await log.indexesBuilt(built, migrating);
  }
  return statements;
};

/** 应用迁移里的 `ensureSchema`（契约见 `MigrationExecutor.ensureSchema`）：只建还没有的表，已有的表不比对。 */
const ensureEntityTables = async (upgrade: Upgrade, { requested, referenced }: SchemaEntities): Promise<void> => {
  const { adapter, executor, registered, log } = upgrade;
  const wanted = new Set([...requested, ...referenced]);
  const states = await readTableStates(adapter, executor, [...new Set([...registered, ...wanted])]);
  const missing = missingTables(states).filter(EntityType => wanted.has(EntityType));
  await alterDuringMigration(executor, async () => {
    if (missing.length > 0) {
      await execute(
        executor,
        await referencedIndexStatements(upgrade, existingTables(upgrade, states), missing, executor)
      );
      // 触发器先记到根分支，紧接着就按库此刻停着的分支重建
      await execute(executor, await create_tables_statements(adapter, tableSet, missing));
      await log.tablesCreated(executor, missing);
    }
    await adapter.rebuildChangeTriggers([...new Set([...requested, ...missing])], executor);
  });
};

/** 在普通事务的执行器上加上只有应用迁移能用的方法；返回的是同一个对象。 */
const withSchemaChanges = (upgrade: Upgrade): MigrationExecutor => {
  const methods: Pick<MigrationExecutor, 'addColumn' | 'ensureSchema'> = {
    addColumn: async (EntityType, column) => addEntityColumn(upgrade, EntityType, column),
    ensureSchema: async EntityTypes =>
      ensureEntityTables(upgrade, resolveSchemaEntities(EntityTypes, upgrade.registered))
  };
  return Object.assign(upgrade.executor, methods);
};

/** `addColumn` 补上的外键列，按物理列名。 */
const addedForeignKeys = ({ log }: Upgrade, table: ExistingTable): string[] =>
  log.addedColumns(table.EntityType, table).filter(column => table.metadata.foreignKeyColumnNames.includes(column));

/** `addColumn` 照迁移里的类型补的外键列，与对端主键类型不同的换过来：类型不同建不了约束。 */
const alignForeignKeyTypes = async (upgrade: Upgrade, table: ExistingTable): Promise<void> => {
  const { adapter, executor } = upgrade;
  const { metadata } = table;
  for (const column of addedForeignKeys(upgrade, table)) {
    const { type, differs, convert } = foreignKeyTypeSql(adapter, metadata, column, tableSet);
    if ((await executor.queryRaw(differs)).rows.length === 0) continue;
    try {
      await executor.queryRaw(convert);
    } catch (cause) {
      throw new AiaoRxError(
        `迁移补上的外键列 ${metadata.namespace}/${metadata.name}.${column} 里有值换不成对端主键的类型 ${type}，库停在升级之前。` +
          `在迁移里先把这些值改对或者改成空，再重新连接。`,
        { cause }
      );
    }
  }
};

/**
 * 给补上的外键列建约束：平台自动补的，与迁移里 `addColumn` 补的；后一种先查有没有引用不到对端的值。
 *
 * 手写语句补的外键列，约束由那些语句自己建。
 */
const addForeignKeyConstraints = async (upgrade: Upgrade, tables: readonly ExistingTable[]): Promise<void> => {
  const { adapter, executor, log } = upgrade;
  const dangling: DanglingReferences[] = [];
  const statements: string[] = [];
  for (const table of tables) {
    const { metadata } = table;
    const columns = addedForeignKeys(upgrade, table);
    for (const column of columns) {
      const sql = danglingReferencesSql(adapter, metadata, column, tableSet);
      const [{ rows }] = (await executor.queryRaw<{ rows: number }>(sql)).rows;
      if (rows > 0) dangling.push({ metadata, column, rows });
    }
    const added = [...columns, ...table.missing];
    statements.push(...(await foreignKeyConstraintStatements(adapter, executor.adapter, metadata, added, tableSet)));
  }
  log.assertReferencesExist(dangling);
  await execute(executor, statements);
};

/**
 * 删掉加密枚举列上以前的明文取值检查，可写检出位的那几套表也删。
 *
 * 那几套表平时在挂上时按表集指纹重建，但指纹只看声明：声明没变，它们就一直带着这条检查。
 */
const dropPlaintextEnumChecks = async (
  { adapter, executor }: Upgrade,
  tables: readonly ExistingTable[]
): Promise<void> => {
  const EntityTypes = tables.map(({ EntityType }) => EntityType);
  const suffixes = await listTableSetSuffixes(adapter, executor);
  for (const checked of [tableSet, ...suffixes.map(suffix => WorktreeTableSet.of(suffix, EntityTypes))]) {
    for (const { metadata } of tables) {
      await execute(executor, await plaintextEnumCheckStatements(executor.adapter, metadata, checked));
    }
  }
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
export const upgradeEntityTables = async (
  adapter: AiaoRxAdapterPGlite,
  executor: PGliteTransactionExecutor,
  EntityTypes: readonly EntityType[],
  migrate: (executor: MigrationExecutor) => Promise<void>
): Promise<void> => {
  const before = new Map(await readTableStates(adapter, executor, EntityTypes));
  const log = new MigrationSchemaLog(EntityTypes);
  const upgrade: Upgrade = { adapter, executor, registered: EntityTypes, before, log };
  await log.runMigrations(() => migrate(withSchemaChanges(upgrade)));
  await executor.queryRaw(CHECK_CONSTRAINTS_NOW);
  const states = await readTableStates(adapter, executor, EntityTypes);
  const existing = existingTables(upgrade, states);
  log.assertNothingLost(new Set(existing.map(({ EntityType }) => EntityType)));
  const missing = missingTables(states);
  await assertEntityColumns(
    existing,
    {
      add: (metadata, column) => nullableColumnStatements(adapter, metadata, column),
      drop: ({ metadata }, column) => dropColumnStatements(executor, metadata, column)
    },
    missing
  );
  // 已经有的列先看一遍：等下面给新列建索引时才撞上重复的值，就看不出是哪条外键要用它
  if (missing.length > 0) await referencedIndexStatements(upgrade, existing, missing);
  await execute(
    executor,
    existing.flatMap(({ metadata, missing: columns }) => addColumnStatements(adapter, metadata, columns, tableSet))
  );
  // 排在建缺的表之前：新实体的复合外键可能引用这里的唯一索引，PostgreSQL 要求它先存在
  for (const table of existing) {
    const { metadata, migrated } = table;
    await alignForeignKeyTypes(upgrade, table);
    const indexes = newColumnIndexes(adapter, metadata, [...table.missing, ...migrated], tableSet);
    const { statements } = await rebuildIndexes(adapter, executor.adapter, metadata, indexes, tableSet);
    await execute(executor, [...currentTimestampDefaultStatements(metadata, migrated, tableSet), ...statements]);
  }
  await dropPlaintextEnumChecks(upgrade, existing);
  if (missing.length > 0) {
    const tables = existing.map(table => ({ ...table, missing: [] }));
    await execute(executor, await referencedIndexStatements(upgrade, tables, missing));
    await execute(executor, await create_tables_statements(adapter, tableSet, missing));
  }
  await addForeignKeyConstraints(upgrade, existing);
  await check_entity_constraints_pglite(executor, tableSet, [...EntityTypes], EntityType =>
    getEntityStorageMetadata(adapter.rx, EntityType)
  );
};
