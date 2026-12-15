/**
 * @fileoverview 把改名前的系统对象就地升级成现名（SQLite 家族），名字与换算规则在 `legacy-system-names.ts`。
 *
 * @remarks
 * 入口是 `AiaoRxAdapterSqliteBase.upgradeLegacySystemNames()`：它负责排队、`BEGIN EXCLUSIVE`、提交与回滚，
 * 本文件只负责「在一个已经开着的写事务里该执行哪些语句」。整段要么全做、要么一行不动，所以这里任何一步失败都直接抛，
 * 由调用方回滚。
 *
 * 按目录探测、不看版本号（见 `decideLegacyUpgrade`）：同一条路径吃 0.0.28 的 7、0.0.29 的 9 与开发分支的 8。
 * 系统 schema 水位 10 不在这里写，由随后的 `migrateSystemSchema()` 写——水位最后写，整段可重试。
 *
 * 改名顺序：
 * 1. 先删引用旧名系统表的触发器（变更触发器、挂在系统表上的触发器）与正文带旧排他前缀的触发器，记下改写后的正文；
 * 2. 逐表 `ALTER TABLE … RENAME`；
 * 3. 旧名索引删掉按新名重建（SQLite 没有 `RENAME INDEX`；不删的话现名 `IF NOT EXISTS` 会再建一份）；
 * 4. 按改写后的正文重建第 1 步删掉的触发器；
 * 5. 迁移表里的旧行名改写成现名、旧引导指纹行删掉；
 * 6. 在旧名迁移表的位置留一张墓碑，只放旧前缀水位行，让旧客户端按版本号拒绝打开。
 *
 * 第 1 步先删后建，而不是指望 `ALTER TABLE RENAME` 顺带改写触发器正文：SQLite 3.25 起它确实会改写，但前提是连接没开
 * `legacy_alter_table`，而且改写出来的是旧形状的触发器；先删后建在任何宿主上都得到同一个结果。
 */

import { AiaoRxBackupError, AiaoRxMigration, getEntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { EncryptedConfigurationError } from '@aiao/rx-adapter-encrypted';
import { SQLITE_RESTORE_MARKER_TABLE } from '../backup/sqlite-backup-sql.js';
import { SQLITE_KEYRING_TABLE } from '../keyring/keyring-table.js';
import type { SQLiteCompatibleType, SqliteResult } from '../sqlite-core.interface.js';
import { AiaoRxAdapterSqliteError, quote_sql_identifier, SQLITE_NOW_ISO_SQL } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import {
  currentIndexName,
  currentMigrationRowName,
  currentSystemTableName,
  currentTriggerSql,
  decideLegacyUpgrade,
  isCanonicalLegacyTombstone,
  isLegacyTombstoneResidueRow,
  LEGACY_KEYRING_TABLE,
  LEGACY_MIGRATION_TABLE,
  LEGACY_RESTORE_MARKER_TABLE,
  LEGACY_SYSTEM_TABLES,
  legacyTombstoneRowNames,
  renameIndexSql,
  type LegacyUpgradeAction
} from './legacy-system-names.js';

/** 升级步骤执行 SQL 的最小接口：客户端与事务执行器都满足。 */
export interface LegacyUpgradeExecutor {
  execute(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult>;
}

/** 一条要按新正文重建的触发器。 */
interface RewrittenTrigger {
  readonly name: string;
  /** 触发器挂在哪张表上（删之前的目录值） */
  readonly table: string;
  readonly sql: string;
}

const rowsOf = (result: SqliteResult): SQLiteCompatibleType[][] => result.results.flatMap(item => item.rows);

const currentMigrationTable = (): string =>
  get_table_name_by_metadata(getEntityMetadata(AiaoRxMigration), WorktreeTableSet.MAIN);

/**
 * 目录里在不在这些表。
 *
 * @param executor - 执行器
 * @param names - 要问的表名
 * @returns 其中存在的那些
 */
const presentTables = async (executor: LegacyUpgradeExecutor, names: readonly string[]): Promise<Set<string>> => {
  const result = await executor.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join(', ')})`,
    [...names]
  );
  return new Set(rowsOf(result).map(row => String(row[0])));
};

const readMigrationRowNames = async (executor: LegacyUpgradeExecutor, table: string): Promise<string[]> =>
  rowsOf(await executor.execute(`SELECT "name" FROM ${quote_sql_identifier(table)}`)).map(row => String(row[0]));

const isEmptyTable = async (executor: LegacyUpgradeExecutor, table: string): Promise<boolean> =>
  rowsOf(await executor.execute(`SELECT 1 FROM ${quote_sql_identifier(table)} LIMIT 1`)).length === 0;

const conflict = (detail: string): AiaoRxAdapterSqliteError =>
  new AiaoRxAdapterSqliteError(
    `库里同时有改名前后的两套系统对象且都有内容，升级不替你挑一套：${detail}。数据未改动，请人工确认保留哪一套后删掉另一套再连接。`,
    { code: 'legacy_system_names_conflict' }
  );

/**
 * 热路径：这个库要不要进事务做旧名升级。
 *
 * @param executor - 执行器（不需要在事务里）
 * @returns 有活要干时为 `true`
 *
 * @remarks
 * 新库与已经是现名的库只问一次目录就返回；升级过的库多读一次墓碑（两行）确认它是干净的。
 * 判定只用于「要不要开事务」：开了事务之后 {@link upgradeLegacySystemNamesInTransaction} 会在锁里重新看一遍目录，
 * 两次之间别的连接改过库也不会做错事。
 */
export const needsLegacySystemNameUpgrade = async (executor: LegacyUpgradeExecutor): Promise<boolean> => {
  const current = currentMigrationTable();
  const present = await presentTables(executor, [
    ...LEGACY_SYSTEM_TABLES,
    LEGACY_KEYRING_TABLE,
    LEGACY_RESTORE_MARKER_TABLE,
    current
  ]);
  const legacy = [...present].filter(name => name !== current);
  if (legacy.length === 0) return false;
  if (legacy.length > 1 || legacy[0] !== LEGACY_MIGRATION_TABLE || !present.has(current)) return true;
  return !isCanonicalLegacyTombstone(await readMigrationRowNames(executor, LEGACY_MIGRATION_TABLE));
};

/**
 * 删掉要改写的触发器，交回改写后的正文：引用旧名系统表的、带旧排他违约前缀的。
 *
 * @param executor - 执行器
 * @returns 要在改名之后按新正文重建的触发器
 */
const dropLegacyTriggers = async (executor: LegacyUpgradeExecutor): Promise<RewrittenTrigger[]> => {
  const triggers = rowsOf(
    await executor.execute(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL`)
  ).map(([name, table, sql]) => ({ name: String(name), table: String(table), sql: String(sql) }));
  const rewritten: RewrittenTrigger[] = [];
  for (const trigger of triggers) {
    const sql = currentTriggerSql(trigger.sql);
    if (sql === trigger.sql) continue;
    await executor.execute(`DROP TRIGGER ${quote_sql_identifier(trigger.name)}`);
    rewritten.push({ ...trigger, sql });
  }
  return rewritten;
};

const recreateTriggers = async (executor: LegacyUpgradeExecutor, triggers: readonly RewrittenTrigger[]) => {
  for (const trigger of triggers) await executor.execute(trigger.sql);
};

/**
 * 旧名表上、名字里嵌着旧表名的显式索引（自动索引跟着表改名，不在其列）。
 *
 * @param executor - 执行器
 * @param tables - 要改名的旧名表
 * @returns 索引名与所在的旧名表
 */
const listLegacyIndexes = async (
  executor: LegacyUpgradeExecutor,
  tables: readonly string[]
): Promise<Array<{ readonly name: string; readonly table: string }>> => {
  const result = await executor.execute(
    `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
     AND tbl_name IN (${tables.map(() => '?').join(', ')})`,
    [...tables]
  );
  return rowsOf(result)
    .map(([name, table]) => ({ name: String(name), table: String(table) }))
    .filter(index => currentIndexName(index.name, index.table) !== index.name);
};

/**
 * 改名之后按新名重建旧名索引：此时它的建索引文本已经指向现名表（改表名会同步改写），只差名字。
 *
 * @param executor - 执行器
 * @param indexes - {@link listLegacyIndexes} 的结果（改名之前取的）
 */
const renameLegacyIndexes = async (
  executor: LegacyUpgradeExecutor,
  indexes: ReadonlyArray<{ readonly name: string; readonly table: string }>
): Promise<void> => {
  for (const index of indexes) {
    const result = await executor.execute(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`, [
      index.name
    ]);
    const sql = String(rowsOf(result)[0]?.[0] ?? '');
    await executor.execute(`DROP INDEX ${quote_sql_identifier(index.name)}`);
    await executor.execute(renameIndexSql(sql, currentIndexName(index.name, index.table)));
  }
};

/**
 * 迁移表里的旧行名改写成现名，旧引导指纹行删掉。
 *
 * @param executor - 执行器
 * @param table - 已经改成现名的迁移表
 *
 * @remarks
 * 改写之前先看目标名在不在：`name` 上有唯一索引，新旧两行并存时（比如同一个能力的新旧认领行）只留新的，删掉旧的，
 * 而不是撞索引让整段回滚。
 */
const rewriteMigrationRows = async (executor: LegacyUpgradeExecutor, table: string): Promise<void> => {
  const quoted = quote_sql_identifier(table);
  const rows = rowsOf(await executor.execute(`SELECT "id", "name" FROM ${quoted} ORDER BY "id"`));
  const names = new Set(rows.map(row => String(row[1])));
  for (const [id, name] of rows) {
    const next = currentMigrationRowName(String(name));
    if (next === undefined) continue;
    if (next === null || names.has(next)) {
      await executor.execute(`DELETE FROM ${quoted} WHERE "id" = ?`, [id]);
      continue;
    }
    await executor.execute(`UPDATE ${quoted} SET "name" = ? WHERE "id" = ?`, [next, id]);
    names.add(next);
  }
};

/**
 * 在旧名迁移表的位置建墓碑，写进旧前缀水位行。
 *
 * @param executor - 执行器
 * @param legacyMigrationSql - 改名之前旧名迁移表自己的建表文本
 *
 * @remarks
 * 按旧表原样的结构建（直接重放它的建表文本），旧客户端按自己的实体读写它都对得上列。只放两行水位、不建唯一索引：
 * 它唯一的用途是让旧客户端读到更高的版本号后拒绝打开。
 */
const createTombstone = async (executor: LegacyUpgradeExecutor, legacyMigrationSql: string): Promise<void> => {
  await executor.execute(legacyMigrationSql);
  for (const name of legacyTombstoneRowNames()) {
    await executor.execute(
      `INSERT INTO ${quote_sql_identifier(LEGACY_MIGRATION_TABLE)} ("name", "executedAt") VALUES (?, ${SQLITE_NOW_ISO_SQL})`,
      [name]
    );
  }
};

/**
 * 就地改名：系统表、索引、触发器、迁移表行名，最后留墓碑。
 *
 * @param executor - 执行器（写事务内）
 * @param tables - 目录里的全部表名
 * @throws {@link AiaoRxAdapterSqliteError} `legacy_system_names_conflict`：某张旧名表的现名已经被占了
 */
const renameLegacySystemObjects = async (executor: LegacyUpgradeExecutor, tables: ReadonlySet<string>) => {
  const legacyTables = LEGACY_SYSTEM_TABLES.filter(table => tables.has(table));
  const occupied = legacyTables.filter(table => tables.has(currentSystemTableName(table)));
  if (occupied.length > 0) {
    throw conflict(occupied.map(table => `${table} 与 ${currentSystemTableName(table)}`).join('、'));
  }
  const migrationSql = rowsOf(
    await executor.execute(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, [LEGACY_MIGRATION_TABLE])
  )[0]?.[0];
  if (typeof migrationSql !== 'string') throw new Error(`${LEGACY_MIGRATION_TABLE} 没有建表文本，无法按原样建墓碑`);
  const triggers = await dropLegacyTriggers(executor);
  const indexes = await listLegacyIndexes(executor, legacyTables);
  for (const table of legacyTables) {
    await executor.execute(
      `ALTER TABLE ${quote_sql_identifier(table)} RENAME TO ${quote_sql_identifier(currentSystemTableName(table))}`
    );
  }
  await renameLegacyIndexes(executor, indexes);
  await recreateTriggers(executor, triggers);
  await rewriteMigrationRows(executor, currentMigrationTable());
  await createTombstone(executor, migrationSql);
};

/**
 * 库已经是现名：清掉旧名残渣。
 *
 * @param executor - 执行器（写事务内）
 * @param tables - 目录里的全部表名
 * @param tombstone - 旧名迁移表是不是墓碑
 * @throws {@link AiaoRxAdapterSqliteError} `legacy_system_names_conflict`：不是墓碑、却有非空的旧名系统表
 *
 * @remarks
 * 有墓碑时，别的旧名系统表只能是升级之后旧客户端重开留下的：它按旧名问到墓碑、把缺的系统表补建出来、跑了系统迁移，
 * 然后在 `migrateSystemSchema()` 里被版本号拒绝——拒绝发生在任何应用写入之前，所以这些表里只有它引导时写的初始行，
 * 连同非空的一起删掉。它还可能已经把业务表的变更触发器按旧名重建过，一并改写回现名。墓碑里它写下的认领行、迁移名也清掉，
 * 下一个旧客户端看到的仍是只有水位的墓碑。
 *
 * 没有墓碑的空旧名迁移表来历不明，只删空表；碰到非空的旧名系统表就停下，不替人挑。
 */
const dropLegacyResidue = async (
  executor: LegacyUpgradeExecutor,
  tables: ReadonlySet<string>,
  tombstone: boolean
): Promise<void> => {
  const residue = LEGACY_SYSTEM_TABLES.filter(table => table !== LEGACY_MIGRATION_TABLE && tables.has(table));
  if (!tombstone) {
    for (const table of residue) {
      if (!(await isEmptyTable(executor, table))) throw conflict(`${table} 不是空表`);
    }
    await executor.execute(`DROP TABLE ${quote_sql_identifier(LEGACY_MIGRATION_TABLE)}`);
  }
  // 挂在残渣表自己身上的触发器随表一起删掉，不重建；别处引用了残渣表的（业务表的变更触发器）按现名重建
  const residueTables = new Set(residue);
  const triggers = await dropLegacyTriggers(executor);
  for (const table of residue) await executor.execute(`DROP TABLE ${quote_sql_identifier(table)}`);
  await recreateTriggers(
    executor,
    triggers.filter(trigger => !residueTables.has(trigger.table))
  );
  if (!tombstone) return;
  const leftovers = (await readMigrationRowNames(executor, LEGACY_MIGRATION_TABLE)).filter(isLegacyTombstoneResidueRow);
  for (const name of leftovers) {
    await executor.execute(`DELETE FROM ${quote_sql_identifier(LEGACY_MIGRATION_TABLE)} WHERE "name" = ?`, [name]);
  }
};

/**
 * 密钥环单例表的新旧名收拢成现名一张：旧名在、现名不在就改名；一边是空表就删空的那边；两边都有内容就报冲突。
 *
 * @param executor - 执行器（写事务内）
 * @throws {@link EncryptedConfigurationError} `keyring_singleton_conflict`：两张表都有单例行
 *
 * @remarks
 * 密钥环是唯一一张改名不当就丢数据的表：读空即被当成「还没有密钥环」，解锁时会用新盐另起一个，已加密的列从此解不开。
 * 所以**永不在旧名在的时候建现名表**，也永不删一张有内容的密钥环。升级事务与密钥环的读路径都调它，谁先到谁收拢。
 */
export const settleLegacyKeyringTable = async (executor: LegacyUpgradeExecutor): Promise<void> => {
  const present = await presentTables(executor, [LEGACY_KEYRING_TABLE, SQLITE_KEYRING_TABLE]);
  if (!present.has(LEGACY_KEYRING_TABLE)) return;
  const legacy = quote_sql_identifier(LEGACY_KEYRING_TABLE);
  const current = quote_sql_identifier(SQLITE_KEYRING_TABLE);
  if (!present.has(SQLITE_KEYRING_TABLE)) {
    await executor.execute(`ALTER TABLE ${legacy} RENAME TO ${current}`);
    return;
  }
  if (await isEmptyTable(executor, LEGACY_KEYRING_TABLE)) {
    await executor.execute(`DROP TABLE ${legacy}`);
    return;
  }
  if (await isEmptyTable(executor, SQLITE_KEYRING_TABLE)) {
    await executor.execute(`DROP TABLE ${current}`);
    await executor.execute(`ALTER TABLE ${legacy} RENAME TO ${current}`);
    return;
  }
  throw new EncryptedConfigurationError({
    code: 'keyring_singleton_conflict',
    message: `${LEGACY_KEYRING_TABLE} 与 ${SQLITE_KEYRING_TABLE} 各有一个密钥环单例，不替你挑；数据未改动，请确认保留哪一个后删掉另一张表`
  });
};

/**
 * 在调用方已经开着的写事务里做完旧名升级（或残渣清理）。
 *
 * @param executor - 执行器（调用方已 `BEGIN EXCLUSIVE`）
 * @param storageLabel - 写进 `restore_incomplete` 报错里的存储名
 * @returns 实际做了什么，见 {@link LegacyUpgradeAction}
 * @throws {@link AiaoRxBackupError} `restore_incomplete`：库里留着恢复进行中标记（新旧名任一）
 * @throws {@link AiaoRxAdapterSqliteError} `legacy_system_names_conflict`：新旧两套都有内容
 * @throws {@link EncryptedConfigurationError} `keyring_singleton_conflict`：新旧两张密钥环都有单例行
 */
export const upgradeLegacySystemNamesInTransaction = async (
  executor: LegacyUpgradeExecutor,
  storageLabel: string
): Promise<LegacyUpgradeAction> => {
  const tables = new Set(
    rowsOf(await executor.execute(`SELECT name FROM sqlite_master WHERE type = 'table'`)).map(row => String(row[0]))
  );
  if (tables.has(LEGACY_RESTORE_MARKER_TABLE) || tables.has(SQLITE_RESTORE_MARKER_TABLE)) {
    throw new AiaoRxBackupError(
      'restore_incomplete',
      `A previous restore into "${storageLabel}" did not finish; call cleanupIncompleteRestore()`,
      { details: { field: 'storage', actual: storageLabel } }
    );
  }
  // 改名与删残渣的中途，表之间的外键引用会短暂悬空（父表先改名或先删）；推迟到提交时再查，提交时它们已经对上了。
  await executor.execute('PRAGMA defer_foreign_keys = ON');
  const legacyRows =
    tables.has(LEGACY_MIGRATION_TABLE) ? await readMigrationRowNames(executor, LEGACY_MIGRATION_TABLE) : undefined;
  const currentExists = tables.has(currentMigrationTable());
  const action = decideLegacyUpgrade(legacyRows, currentExists);
  if (action === 'conflict') {
    throw conflict(
      currentExists ?
        `${LEGACY_MIGRATION_TABLE} 有 ${legacyRows?.length ?? 0} 行，${currentMigrationTable()} 也在`
      : `${LEGACY_MIGRATION_TABLE} 是升级留下的墓碑，${currentMigrationTable()} 却不在`
    );
  }
  if (action === 'upgrade') await renameLegacySystemObjects(executor, tables);
  if (action === 'cleanup-tombstone' || action === 'cleanup-empty') {
    await dropLegacyResidue(executor, tables, action === 'cleanup-tombstone');
  }
  await settleLegacyKeyringTable(executor);
  return action;
};
