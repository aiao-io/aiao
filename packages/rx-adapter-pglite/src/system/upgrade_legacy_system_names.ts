/**
 * @fileoverview 把 `@aiao/rxdb` 时代的 PGlite 库（schema `rxdb`、表 `rxdb.rxdb_*`）就地升级成现名（schema `rx`、表 `rx.rx_*`）。
 *
 * @remarks
 * `AiaoRx.connect()` 在读迁移表**之前**调本模块（经 `AiaoRxAdapterPGlite.upgradeLegacySystemNames()`）：先问「现名迁移表在不在」
 * 会得到「不在」，于是走建新库的分支，旧库里的数据就看不见了。
 *
 * 约定见 `requirements/persisted-identifiers.json` 的系统标识条目和
 * `website/docs/migration/persisted-identifiers.md`：
 * - **按目录探测，不看版本号**：0.0.28（系统 schema 7）、0.0.29（系统 schema 9）与开发分支上标成 8 的库走同一条路径。
 * - **原子**：全部改名、触发器重建、行名改写与墓碑在一个事务里；PostgreSQL 的 DDL 是事务性的，失败即整体回滚，
 *   库停在旧名完整状态。对端持有同一份存储或锁不到表时抛 `AiaoRxSystemMigrationLockError`，一行没动。
 * - **水位最后写**：本模块只把旧水位行改成现名前缀（停在 7 / 8 / 9），系统 schema 10 的水位由随后的
 *   `migrateSystemSchema()` 写；中途失败下次连接整段重来。
 * - **墓碑**：改完之后重建一个只含迁移表的 `rxdb` schema，表里只有 `__rxdb_system_schema__:10` 与
 *   `__rxdb_change_codec__:1` 两行。0.0.28、0.0.29 的客户端重开时读到它，按版本号拒绝，而不是把库当成新库。
 *
 * 目录的四种状态：
 * | 旧名迁移表 | 现名迁移表 | 处理 |
 * | --- | --- | --- |
 * | 不在 | — | 什么都不做（热路径：一次目录查询） |
 * | 在 | 不在 | 升级；现名 schema 被接入方占着则拒绝 |
 * | 在（墓碑，可能带旧客户端被拒前建的残渣） | 在 | 残渣清掉、墓碑复原；已经干净就什么都不做 |
 * | 在（真数据） | 在 | 两份都是真的，拒绝，不择一 |
 */
import {
  AiaoRxBranch,
  AiaoRxMigration,
  AiaoRxSystemMigrationLockError,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  WorktreeTableSet,
  type EntityMetadata
} from '@aiao/rx';
import type { PGliteQueryable } from '../backup/pglite-backup-compat.js';
import { upgradeLegacyKeyringTable } from '../keyring/pglite-keyring-storage.js';
import { AiaoRxAdapterPGliteError, quoteIdentifier } from '../pglite.utils.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import { generateNotifyFunctionSQL, generateNotifyTriggerSQL } from '../table/notify_function_sql.js';
import { readEntityColumns } from '../table/read-entity-columns.js';
import { remove_trigger_sql } from '../table/remove_trigger_sql.js';
import generate_trigger_sql from '../table/trigger_sql.js';
import {
  isLegacyTombstoneWatermark,
  LEGACY_BRANCH_TABLE,
  LEGACY_CHANGE_TABLE,
  LEGACY_KEYRING_TABLE,
  LEGACY_MIGRATION_TABLE,
  LEGACY_MIGRATION_TABLE_REFERENCE,
  LEGACY_SYSTEM_SCHEMA,
  LEGACY_TOMBSTONE_DDL,
  LEGACY_TOMBSTONE_INSERT_SQL,
  LEGACY_TOMBSTONE_ROWS,
  LEGACY_TRIGGER_BODY_REWRITES,
  planLegacyMigrationRowRewrite,
  toCurrentSystemName,
  type LegacyMigrationRow
} from './legacy_system_names.js';
import { renameDerivedObjects } from './legacy_table_renames.js';
import type { SystemSchemaMigrationHost } from './migrate_system_schema.js';

/** 生成器用来分隔多条语句的哨兵（函数体里含分号，不能按分号切）。 */
const STATEMENT_SEPARATOR = '---STATEMENT_SEPARATOR---';

/** 现名系统 schema 与迁移表，从实体元数据取，不另写字面量。 */
const migrationMetadata = (): EntityMetadata => getEntityMetadata(AiaoRxMigration);
const currentSystemSchema = (): string => getSchemaName(migrationMetadata(), WorktreeTableSet.MAIN);

/** 目录探测的结果。 */
interface LegacyLayout {
  /** 旧 schema 里的表（不在时为空）。 */
  readonly legacyTables: readonly string[];
  /** 现名 schema 在不在。 */
  readonly currentSchema: boolean;
  /** 现名迁移表在不在。 */
  readonly currentMigration: boolean;
  /** 旧名密钥环表在不在（按 `search_path` 解析）。 */
  readonly legacyKeyring: boolean;
}

type UpgradeOutcome = 'done' | 'storage-peer';

const PROBE_SQL = `
  SELECT
    ARRAY(
      SELECT c.relname::text
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = $1::text AND c.relkind IN ('r', 'p')
      ORDER BY c.relname
    ) AS "legacyTables",
    EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $2::text) AS "currentSchema",
    to_regclass($3::text) IS NOT NULL AS "currentMigration",
    to_regclass($4::text) IS NOT NULL AS "legacyKeyring"
`;

const probeLayout = async (tx: PGliteQueryable): Promise<LegacyLayout> => {
  const metadata = migrationMetadata();
  const result = await tx.query<LegacyLayout>(PROBE_SQL, [
    LEGACY_SYSTEM_SCHEMA,
    currentSystemSchema(),
    getTableNameByMetadata(metadata, WorktreeTableSet.MAIN),
    LEGACY_KEYRING_TABLE
  ]);
  const [layout] = result.rows;
  if (!layout) throw new AiaoRxAdapterPGliteError('The legacy system name probe returned no row.');
  return layout;
};

const hasLegacyMigration = (layout: LegacyLayout): boolean => layout.legacyTables.includes(LEGACY_MIGRATION_TABLE);

const readLegacyMigrationNames = async (tx: PGliteQueryable): Promise<string[]> => {
  const result = await tx.query<{ name: string }>(`SELECT "name" FROM ${LEGACY_MIGRATION_TABLE_REFERENCE}`);
  return result.rows.map(row => row.name);
};

/** 墓碑干净：旧 schema 里只剩那张迁移表，表里恰好是那两行水位。 */
const isPristineTombstone = (layout: LegacyLayout, legacyNames: readonly string[]): boolean =>
  layout.legacyTables.length === 1 &&
  legacyNames.length === LEGACY_TOMBSTONE_ROWS.length &&
  LEGACY_TOMBSTONE_ROWS.every(name => legacyNames.includes(name));

/**
 * 热路径：要不要进事务。
 *
 * @returns 没有旧名对象、或墓碑已经干净时为 `false`
 *
 * @remarks
 * 新库只做这一次目录查询；升级过的库多读一次墓碑表（两行）。墓碑状态下留着的旧名密钥环表不归这里管：
 * 它只可能是旧客户端被拒之前新建的，交给密钥环的读路径护栏按「两张都在」报错，不在这里替用户删钥匙材料。
 */
const needsUpgrade = async (client: PGliteQueryable): Promise<boolean> => {
  const layout = await probeLayout(client);
  if (!hasLegacyMigration(layout)) return layout.legacyKeyring;
  if (!layout.currentMigration) return true;
  return !isPristineTombstone(layout, await readLegacyMigrationNames(client));
};

const runStatements = async (tx: PGliteQueryable, sql: string): Promise<void> => {
  for (const statement of sql.split(STATEMENT_SEPARATOR)) {
    if (statement.trim()) await tx.query(statement.trim());
  }
};

/** 锁住旧 schema 里的全部表；锁不到说明还有别的写者，抛 {@link AiaoRxSystemMigrationLockError}，库未动。 */
const lockLegacyTables = async (tx: PGliteQueryable, tables: readonly string[]): Promise<void> => {
  const relations = tables.map(table => `${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)}.${quoteIdentifier(table)}`);
  try {
    await tx.query(`LOCK TABLE ${relations.join(', ')} IN ACCESS EXCLUSIVE MODE NOWAIT`);
  } catch (cause) {
    throw new AiaoRxSystemMigrationLockError(cause);
  }
};

/**
 * 旧 schema 里只能有 `rxdb_` 开头的系统表。
 *
 * @throws {@link AiaoRxAdapterPGliteError} `LEGACY_SYSTEM_SCHEMA_UNEXPECTED_TABLES`：有别的表——接入方把自己的表放进了 `rxdb`
 *   命名空间。整个 schema 改名会把它们一起搬走，接入方的实体从此找不到自己的表，所以拒绝，库未动。
 */
const assertOnlySystemTables = (layout: LegacyLayout): void => {
  const unexpected = layout.legacyTables.filter(table => toCurrentSystemName(table) === table);
  if (unexpected.length === 0) return;
  throw new AiaoRxAdapterPGliteError(
    `Schema "${LEGACY_SYSTEM_SCHEMA}" holds tables that are not AiaoRX system tables (${unexpected.join(', ')}); ` +
      'renaming the schema would move them away from their entities. The database was left untouched.',
    'LEGACY_SYSTEM_SCHEMA_UNEXPECTED_TABLES'
  );
};

/**
 * 删掉旧系统表上的旧名触发器（即通知触发器 `rxdb_*_notify_trigger`）。
 *
 * @remarks
 * 改名之后按现名重建；不删就是同一张表两条通知触发器、每次写入双通知。排在改写迁移表行名之前：那几条 UPDATE / DELETE
 * 不再发 NOTIFY，升级不往调用方的事件流里漏事件。名字里没有旧段的触发器（接入方自己挂的）跟着表走，不碰。
 */
const dropLegacyNotifyTriggers = async (tx: PGliteQueryable): Promise<void> => {
  const result = await tx.query<{ trigger: string; table: string }>(
    `SELECT t.tgname::text AS "trigger", c.relname::text AS "table"
     FROM pg_catalog.pg_trigger AS t
     JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
     JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
     WHERE n.nspname = $1::text AND NOT t.tgisinternal
     ORDER BY c.relname, t.tgname`,
    [LEGACY_SYSTEM_SCHEMA]
  );
  const legacyTriggers = result.rows.filter(({ trigger }) => toCurrentSystemName(trigger) !== trigger);
  for (const { trigger, table } of legacyTriggers) {
    await tx.query(
      `DROP TRIGGER ${quoteIdentifier(trigger)} ON ${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)}.${quoteIdentifier(table)}`
    );
  }
};

/** schema 整体改名，再把其中每张 `rxdb_` 表与它的派生对象改到现名。 */
const renameSystemSchema = async (tx: PGliteQueryable, tables: readonly string[]): Promise<void> => {
  const schema = currentSystemSchema();
  await tx.query(`ALTER SCHEMA ${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)} RENAME TO ${quoteIdentifier(schema)}`);
  for (const legacyTable of tables) {
    const table = toCurrentSystemName(legacyTable);
    await tx.query(
      `ALTER TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(legacyTable)} RENAME TO ${quoteIdentifier(table)}`
    );
    await renameDerivedObjects(tx, schema, table);
  }
};

/** 迁移表里的旧行名改成现名（水位停在原版本号）；旧引导指纹删掉，下一次连接完整走一遍引导。 */
const rewriteMigrationRows = async (tx: PGliteQueryable): Promise<void> => {
  const table = getTableNameByMetadata(migrationMetadata(), WorktreeTableSet.MAIN);
  const result = await tx.query<LegacyMigrationRow>(`SELECT "id", "name" FROM ${table} ORDER BY "id"`);
  const plan = planLegacyMigrationRowRewrite(result.rows);
  if (plan.deletes.length > 0) {
    await tx.query(`DELETE FROM ${table} WHERE "id" = ANY($1::int[])`, [plan.deletes]);
  }
  for (const row of plan.updates) {
    await tx.query(`UPDATE ${table} SET "name" = $1::text WHERE "id" = $2::int`, [row.name, row.id]);
  }
};

const readExistingTables = async (tx: PGliteQueryable): Promise<Set<string>> => {
  const result = await tx.query<{ table_schema: string; table_name: string }>(
    `SELECT table_schema, table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE'`
  );
  return new Set(result.rows.map(row => `${row.table_schema}\u0000${row.table_name}`));
};

const readActiveBranchId = async (tx: PGliteQueryable): Promise<string> => {
  const result = await tx.query<{ id: string }>(
    `SELECT "id" FROM ${getTableNameByMetadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN)}
     WHERE "activated" IS TRUE ORDER BY "id" LIMIT 1`
  );
  return result.rows[0]?.id ?? MAIN_BRANCH_ID;
};

/**
 * 按生成器重建主表集上业务表的变更触发器（与 `migrate_system_schema.ts` 同一条路径），函数体改写成现名。
 *
 * @remarks
 * 函数体是文本：表与 schema 改名都不会改写它，旧函数照旧 `INSERT INTO "rxdb"."rxdb_change"`、读 `rxdb.transaction_id`。
 * 分支取当前 active 的那一条，与系统迁移一致。影子表集与配置里已经没有的实体由 {@link rewriteLegacyFunctionBodies} 兜底。
 */
const rebuildMainTableSetTriggers = async (tx: PGliteQueryable, host: SystemSchemaMigrationHost): Promise<void> => {
  const existingTables = await readExistingTables(tx);
  const branchId = await readActiveBranchId(tx);
  const logged = host.entities
    .map(EntityType => getEntityMetadata(EntityType))
    .filter(metadata => {
      const key = `${getSchemaName(metadata, WorktreeTableSet.MAIN)}\u0000${metadata.tableName}`;
      return metadata.log !== false && existingTables.has(key);
    });
  // 业务表这时还没升级：新版本才声明的列不写进触发器，否则应用迁移一写这张表就报没有这一列
  const tables = await readEntityColumns(tx, WorktreeTableSet.MAIN, logged);
  for (const [index, metadata] of logged.entries()) {
    await runStatements(tx, remove_trigger_sql(metadata, WorktreeTableSet.MAIN));
    await runStatements(
      tx,
      generate_trigger_sql(metadata, {
        branchId,
        tableSet: WorktreeTableSet.MAIN,
        missingColumns: tables[index]?.missing,
        resolveEntityMetadata: host.encryptionContext.resolveEntityMetadata
      })
    );
  }
};

const LEGACY_FUNCTION_BODIES_SQL = `
  SELECT pg_get_functiondef(p.oid) AS "definition"
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE p.prokind = 'f'
    AND n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND (strpos(p.prosrc, $1::text) > 0 OR strpos(p.prosrc, $2::text) > 0)
`;

const legacyBodyTokens = (): unknown[] => LEGACY_TRIGGER_BODY_REWRITES.map(([legacy]) => legacy);

/**
 * 把仍写着旧名的函数体逐个改写成现名：影子表集的变更触发器、配置里已经移除的实体留下的触发器。
 *
 * @remarks
 * 这些函数没有元数据可以重新生成（影子表集的分支字面量、已移除实体的列），但它们的旧名只有两个记号：变更日志表与事务 ID GUC。
 * 取 `pg_get_functiondef` 的原文只换这两个记号再执行，其余逐字不变。不改写的话往这些表写入会报「表不存在」，
 * 而它们改名前是能写的。随后的 `migrateSystemSchema()` 还会按元数据把影子表集整套重建一遍。
 */
const rewriteLegacyFunctionBodies = async (tx: PGliteQueryable): Promise<void> => {
  const result = await tx.query<{ definition: string }>(LEGACY_FUNCTION_BODIES_SQL, legacyBodyTokens());
  for (const { definition } of result.rows) {
    const rewritten = LEGACY_TRIGGER_BODY_REWRITES.reduce(
      (text, [legacy, current]) => text.replaceAll(legacy, current),
      definition
    );
    await tx.query(rewritten);
  }
};

/** 升级的收尾自检：再没有函数体写着旧名。漏了就整体回滚，不交出一个写入会悄悄失败的库。 */
const assertNoLegacyFunctionBodies = async (tx: PGliteQueryable): Promise<void> => {
  const result = await tx.query<{ definition: string }>(LEGACY_FUNCTION_BODIES_SQL, legacyBodyTokens());
  if (result.rows.length === 0) return;
  throw new AiaoRxAdapterPGliteError(
    `${result.rows.length} function bodies still reference the pre-rename system names after the upgrade.`,
    'LEGACY_SYSTEM_NAMES_UPGRADE_INCOMPLETE'
  );
};

/** 按现名重建系统表上的通知触发器与 `notify_change()`；本事务里此前的写入因此一条通知都不发。 */
const installNotifyTriggers = async (tx: PGliteQueryable): Promise<void> => {
  await tx.query(generateNotifyFunctionSQL());
  for (const table of ['rx_change', 'rx_branch', 'rx_migration']) {
    await tx.query(generateNotifyTriggerSQL(table));
  }
};

const createTombstone = async (tx: PGliteQueryable): Promise<void> => {
  for (const statement of LEGACY_TOMBSTONE_DDL) await tx.query(statement);
  await tx.query(LEGACY_TOMBSTONE_INSERT_SQL, [LEGACY_TOMBSTONE_ROWS]);
};

/**
 * 旧库升级成现名：通知触发器 → schema 与表 → 派生对象 → 密钥环 → 迁移表行名 → 业务触发器 → 通知触发器 → 墓碑。
 *
 * @throws {@link AiaoRxAdapterPGliteError} `LEGACY_SYSTEM_SCHEMA_OCCUPIED`：现名 schema 已被接入方占着
 */
const upgradeLegacyDatabase = async (
  tx: PGliteQueryable,
  host: SystemSchemaMigrationHost,
  layout: LegacyLayout
): Promise<void> => {
  if (layout.currentSchema) {
    throw new AiaoRxAdapterPGliteError(
      `Schema "${currentSystemSchema()}" already exists but is not an AiaoRX system schema; ` +
        `the pre-rename schema "${LEGACY_SYSTEM_SCHEMA}" cannot be renamed onto it. The database was left untouched.`,
      'LEGACY_SYSTEM_SCHEMA_OCCUPIED'
    );
  }
  assertOnlySystemTables(layout);
  await lockLegacyTables(tx, layout.legacyTables);
  await dropLegacyNotifyTriggers(tx);
  await renameSystemSchema(tx, layout.legacyTables);
  await upgradeLegacyKeyringTable(tx);
  await rewriteMigrationRows(tx);
  await rebuildMainTableSetTriggers(tx, host);
  await rewriteLegacyFunctionBodies(tx);
  await installNotifyTriggers(tx);
  await createTombstone(tx);
  await assertNoLegacyFunctionBodies(tx);
};

/**
 * 旧客户端被墓碑拒绝之前建下的残渣清掉，墓碑复原。
 *
 * @remarks
 * 0.0.28、0.0.29 重开升级后的库：读到旧名迁移表即当作既有库，补建缺的旧名系统表、跑插件的系统迁移（往墓碑写认领行、
 * 往工作树表写初始行），然后才在版本检查处被拒。这些都是它被拒之前留下的，没有用户数据——变更日志与分支表必须是空的，
 * 有行就说明旧客户端真的在这库上写过，两份数据都是真的，拒绝。
 *
 * @throws {@link AiaoRxAdapterPGliteError} `LEGACY_SYSTEM_NAMES_CONFLICT`：残渣里有变更或分支行
 */
const restoreTombstone = async (tx: PGliteQueryable, layout: LegacyLayout): Promise<void> => {
  assertOnlySystemTables(layout);
  await lockLegacyTables(tx, layout.legacyTables);
  for (const table of [LEGACY_CHANGE_TABLE, LEGACY_BRANCH_TABLE].filter(name => layout.legacyTables.includes(name))) {
    const result = await tx.query(
      `SELECT 1 FROM ${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)}.${quoteIdentifier(table)} LIMIT 1`
    );
    if (result.rows.length > 0) throw legacyConflict();
  }
  // 一条 DROP 带走全部旧表（彼此的外键一并解掉）；schema 用默认的 RESTRICT 删，残渣之外还有别的对象就报错回滚，不连带删。
  const relations = layout.legacyTables.map(
    table => `${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)}.${quoteIdentifier(table)}`
  );
  await tx.query(`DROP TABLE ${relations.join(', ')}`);
  await tx.query(`DROP SCHEMA ${quoteIdentifier(LEGACY_SYSTEM_SCHEMA)}`);
  await createTombstone(tx);
};

const legacyConflict = (): AiaoRxAdapterPGliteError =>
  new AiaoRxAdapterPGliteError(
    `Both the pre-rename system schema "${LEGACY_SYSTEM_SCHEMA}" and "${currentSystemSchema()}" hold AiaoRX data; ` +
      'refusing to pick one. The database was left untouched.',
    'LEGACY_SYSTEM_NAMES_CONFLICT'
  );

/** 在事务里重新探测并按目录状态处理（见文件头的表）。 */
const upgradeInTransaction = async (tx: PGliteQueryable, host: SystemSchemaMigrationHost): Promise<void> => {
  const layout = await probeLayout(tx);
  if (!hasLegacyMigration(layout)) {
    await upgradeLegacyKeyringTable(tx);
    return;
  }
  if (!layout.currentMigration) {
    await upgradeLegacyDatabase(tx, host, layout);
    return;
  }
  const legacyNames = await readLegacyMigrationNames(tx);
  const residue = legacyNames.length === 0 || legacyNames.some(isLegacyTombstoneWatermark);
  if (!residue) throw legacyConflict();
  if (!isPristineTombstone(layout, legacyNames)) await restoreTombstone(tx, layout);
};

/**
 * 把旧名系统对象就地升级成现名（入口，见文件头）。
 *
 * @param host - 实体清单、加密上下文、串行队列与客户端
 * @throws {@link AiaoRxSystemMigrationLockError} 对端持有同一份持久化存储，或锁不到旧系统表；库未动
 * @throws {@link AiaoRxAdapterPGliteError} 现名 schema 被占用、旧 schema 里有非系统表、新旧两份都是真数据；库未动
 * @throws `EncryptedConfigurationError` `keyring_singleton_conflict`：新旧两张密钥环表同时存在；库未动
 */
export async function upgradeLegacySystemNames(host: SystemSchemaMigrationHost): Promise<void> {
  const client = await host.getClient();
  if (!(await needsUpgrade(client))) return;
  await host.queue.addTask(async () => {
    const outcome = await client.transaction<UpgradeOutcome>(async tx => {
      // 对端（别的标签页 / Worker）各有一份内存文件系统，本进程改 schema 它看不见，提交后两边互相覆盖。
      if (client.hasStoragePeer?.() === true) return 'storage-peer';
      await upgradeInTransaction(tx, host);
      return 'done';
    });
    if (outcome === 'storage-peer') {
      throw new AiaoRxSystemMigrationLockError(new Error('Another PGlite client owns the same persistent storage.'));
    }
  });
}
