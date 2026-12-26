import type {
  AiaoRxBackupHeldLock,
  AiaoRxBackupOptions,
  AiaoRxBackupResult,
  AiaoRxRestoreResult,
  AiaoRxStorageState,
  ColumnDefaults,
  EntityMetadata,
  EntityType,
  IAiaoRxAdapter,
  IRepository,
  LocalAiaoRxAdapter,
  MigrationExecutor,
  TransactionExecutor,
  WorktreeSnapshotCursor,
  WorktreeSnapshotImport,
  WorktreeSnapshotPage,
  WorktreeTableSetSeed
} from '@aiao/rx';
import {
  ACTIVE_BRANCH_KEY,
  AiaoRx,
  AiaoRxAdapterLocalBase,
  AiaoRxBackupError,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxMigration,
  AiaoRxMutationsMap,
  AiaoRxSync,
  AiaoRxSystemMigrationLockError,
  AmbiguousActiveBranchError,
  assertMutationsTableSet,
  assertSupportedAiaoRxSystemVersions,
  declaresStorageConstraints,
  gateRawWrite,
  getAiaoRxSystemVersionState,
  getEntityMetadata,
  getEntityMutations,
  getEntityStorageMetadata,
  hasAiaoRxBackupWebLocks,
  isCurrentAiaoRxSystemVersion,
  MAIN_BRANCH_ID,
  RX_CHANGE_CODEC_WATERMARK,
  RX_CHANGE_CODEC_WATERMARK_PREFIX,
  RX_SYSTEM_SCHEMA_WATERMARK,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  SwitchBranchOptions,
  SwitchVersionActions,
  TransactionBeginEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  tryAcquireAiaoRxBackupLock,
  uuid,
  WorktreeBranchHeldError,
  WorktreeTableSet
} from '@aiao/rx';
import {
  createKeyring,
  EncryptedConfigurationError,
  isEnvelope,
  type Keyring,
  type UnlockOptions,
  validateEncryptedPropertyMetadata
} from '@aiao/rx-adapter-encrypted';
import { AsyncQueueExecutor } from '@aiao/utils';
import { proxy } from 'comlink';
import { defer, from, Observable, of } from 'rxjs';
import {
  cleanupIncompleteSqliteRestore,
  hasSqliteRestoreMarker,
  restoreSqliteDatabase,
  type SqliteRestoreInput
} from './backup/restore-sqlite-database.js';
import {
  type SqliteBackupStorage,
  type SqliteRestoreOptions,
  sqliteStorageLockName,
  type SqliteSupportedBackupStorage
} from './backup/sqlite-backup.interface.js';
import { writeSqliteBackup } from './backup/sqlite-backup.js';
import { releaseComlinkProxy } from './create_sqlite_client.js';
import { generate_upsert_clause } from './entity/insert_sql.js';
import { handle_rx_change } from './handle_rx_change.js';
import { SqliteCoreKeyringStorage } from './keyring/sqlite-core-keyring-storage.js';
import {
  dispatchQueryCacheRemoveEvents,
  dispatchQueryCacheUpsertEvents,
  type QueryCacheRowImage,
  type QueryCacheRowImages
} from './query-cache-events.js';
import {
  assertQueryCacheRowContract,
  queryCacheForeignKeyColumns,
  readQueryCacheRowId
} from './query-cache-row-contract.js';
import { generate_sql } from './query/query_sql.js';
import { SqliteRepository } from './repository/SqliteRepository.js';
import { SqliteTreeRepository } from './repository/SqliteTreeRepository.js';
import { SQLiteChangeType } from './sqlite-backend.interface.js';
import { isSqliteBusy, openingReader, retryWhileSqliteBusy, SqliteBusyBackoff } from './sqlite-busy.js';
import type {
  RowId,
  SqliteChangeErrorEvent,
  SqliteChangeErrorListener,
  SqliteChangeEvent,
  SQLiteCompatibleType,
  SqliteResult
} from './sqlite-core.interface.js';
import type { AdapterEncryptionFacade, SqliteBaseOptions, SqliteClientLike } from './sqlite-core.types.js';
import {
  AiaoRxAdapterSqliteError,
  aiaoRxColumnTypeToSqliteType,
  build_set_sequence_statements,
  chunkBySqliteBindLimit,
  type EncryptionContext,
  get_primary_key_column,
  getEntityObjectFromResult,
  isSqlResultEmpty,
  isTableExistedSql,
  quote_sql_identifier,
  SQLITE_NOW_ISO_SQL
} from './sqlite-core.utils.js';
import { needsLegacySystemNameUpgrade, upgradeLegacySystemNamesInTransaction } from './system/legacy-system-upgrade.js';
import { assertSqliteHostVersion } from './system/sqlite-version.js';
import {
  get_table_name_by_entity_type,
  get_table_name_by_metadata,
  get_worktree_table_names,
  getTableColumnIndexName
} from './table-name-resolver.js';
import { check_entity_constraints_sqlite } from './table/check-entity-constraints.js';
import { create_tables_sql } from './table/create_tables_sql.js';
import { find_change_triggers } from './table/find-change-triggers.js';
import { read_column_defaults } from './table/read-column-defaults.js';
import { read_entity_columns } from './table/read-entity-columns.js';
import { remove_all_triggers_sql } from './table/remove_trigger_sql.js';
import { generate_table_set_trigger_sql, generate_table_trigger_sql } from './table/trigger_sql.js';
import { upgrade_entity_tables } from './table/upgrade-entity-tables.js';
import { SqliteTransactionExecutor } from './transaction/SqliteTransactionExecutor.js';
import { remove_entity_ids_from_cache, transaction_sqlite_result } from './transaction_sqlite_result.js';
import { applySwitchActions, execute_switch_actions } from './version/execute_switch_actions.js';
import { read_current_branch_id } from './version/read_current_branch_id.js';
import { convertSwitchResultToSql } from './version/switch-result.utils.js';
import { switch_branch } from './version/switch_branch.js';
import { type SqlExecutor, withTriggersDisabled } from './version/with_triggers_disabled.js';
import { importSnapshotTable, readSnapshotPage } from './worktree/worktree-snapshot.js';
import { createSeededTableSet, dropTableSet, listTableSetSuffixes } from './worktree/worktree-table-set.js';
export type { AdapterEncryptionFacade, SqliteBaseOptions, SqliteClientLike } from './sqlite-core.types.js';

/**
 * 读出当前库该把变更触发器挂到哪条分支上：优先取真实激活分支，读不到时回退根分支。
 *
 * @param tx - 当前事务的执行器（调用方已 `BEGIN`，或等价的引导期事务）
 * @returns 活动分支 id；分支表还不存在、或一行 active 都没有时返回根分支
 *
 * @remarks
 * 两处调用：{@link AiaoRxAdapterSqliteBase.migrateSystemSchema} 迁移收尾重建触发器时用它决定挂到
 * 哪条分支；{@link AiaoRxAdapterSqliteBase.createTables} 建表前同样用它决定新表的触发器要挂到
 * 哪条分支——两处问的是同一个问题「这条连接此刻停在哪条分支」，写成两份的风险与
 * `readCurrentBranchId`（`version/read_current_branch_id.ts`）的 TSDoc 描述的是同一种：判定逻辑
 * 漂移只会落在改到的那一份上。
 *
 * 与 PGlite 侧 `system/migrate_system_schema.ts` 的同一步逐语义对齐——触发器把 `branchId`
 * 烙成 SQL 字面量，两端读法不一致就意味着同一个库换个后端打开，窗口期的裸写会记到不同分支名下。
 *
 * 只读 `activated`，不读 `activeKey`：后者是迁移**稍后**才补出来的列
 * （见 {@link ensureBranchActiveKey}），而 `activated` 在所有受支持的旧版本里都在——
 * 迁移里的那一步也正是靠读它来决定点亮谁，所以这次读在迁移的任何中途、以及迁移完成后的
 * 建表路径上都成立。
 *
 * 三种「读不到」都归根分支，且都不是兜底——它们问的不是「出错了怎么办」，而是「库里此刻有没有
 * 这个答案」：分支表还不存在（迁移中途的旧库、或全新库第一次 `createTables` 正在建它自己）；
 * 分支表在但是空的；有行但零 active——零 active 的恢复目标本就是根分支，与
 * {@link ensureBranchActiveKey} 的同名分支是同一个判断。
 *
 * 多行 active 不在这里判：迁移路径上紧随其后的 {@link ensureBranchActiveKey} 会抛
 * `AmbiguousActiveBranchError`，按 `LIMIT 1` 取到的那一行重建的触发器随整段迁移一起回滚；
 * 迁移完成之后，`activeKey` 那条唯一索引按写点约定把 active 行压到至多一行（改由 schema 表达
 * 是 roadmap 顺延项，判据见 `AiaoRxBranch` 的 `@remarks`）。PGlite 建表侧的
 * `readBranchIdForNewTables` 同样 `LIMIT 1` 取一行。
 *
 * 没有直接用 {@link read_current_branch_id}：那一份读不到激活分支、也没有 `main` 行时会抛错
 * （见其 TSDoc），语义是「事务内必须要有答案」；这里的两处调用方都可能撞见「分支表还不存在」这种
 * 更早的库状态（全新库建表、旧库迁移中途），读不到是合法结果，要回退根分支而不是抛错中断整条
 * 引导链路。
 */
const readActiveBranchIdOrMain = async (tx: SqlExecutor): Promise<string> => {
  const branchTableName = get_table_name_by_metadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);
  const tableResult = await tx.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`, [
    branchTableName
  ]);
  if (!tableResult.results.some(result => result.rows.length > 0)) return MAIN_BRANCH_ID;

  const activeResult = await tx.execute(
    `SELECT "id" FROM ${quote_sql_identifier(branchTableName)} WHERE "activated" = 1 LIMIT 1`
  );
  const activeBranchId = activeResult.results.flatMap(result => result.rows)[0]?.[0];
  return typeof activeBranchId === 'string' ? activeBranchId : MAIN_BRANCH_ID;
};

/**
 * 只读事务的第一条语句：读一次库头，把共享锁和快照定在事务体之前。
 *
 * @remarks
 * 延迟事务在 `BEGIN;` 时什么锁都不拿。不先读一次，撞锁就会落进事务体，而事务体不能重跑。
 */
const OPEN_SNAPSHOT_SQL = 'PRAGMA schema_version;';

/**
 * 升级业务表的事务在事务体之前拿写锁：一行都不改的写。
 *
 * @remarks
 * 延迟事务要到第一次写才拿写锁。升级先读「缺哪些列」再改表，两个标签页同时打开时会各自读到旧结构，
 * 后写的那个撞锁，而事务体不能重跑。
 */
const TAKE_WRITE_LOCK_SQL = `UPDATE ${quote_sql_identifier(
  get_table_name_by_metadata(getEntityMetadata(AiaoRxMigration), WorktreeTableSet.MAIN)
)} SET "name" = "name" WHERE 0;`;

/** `ROLLBACK` 报没有进行中的事务：读盘出错这类失败，SQLite 已经自己回滚。 */
const isAlreadyRolledBack = (error: unknown): boolean =>
  /no transaction is active/i.test(error instanceof Error ? error.message : String(error));

/** 系统模式 7、8 新增的可空日志列；旧行保持为空。 */
const CHANGE_ADDITIONAL_PROPERTY_NAMES = ['rejectedAt', 'rejection', 'tableSetSuffix'] as const;

/** 系统模式 9 新增的可空同步记录列；旧行保持为空，首次同步时绑定。 */
const SYNC_ADDITIONAL_PROPERTY_NAMES = ['remoteBackendId'] as const;

/** 给既有系统表幂等补可空列；日志表的列必须先于变更触发器重建。 */
const ensureAdditionalColumns = async (
  client: SqliteClientLike,
  EntityClass: EntityType,
  propertyNames: readonly string[]
): Promise<void> => {
  const metadata = getEntityMetadata(EntityClass);
  const tableName = get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN);
  const tableResult = await client.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`, [
    tableName
  ]);
  if (!tableResult.results.some(result => result.rows.length > 0)) return;

  const table = quote_sql_identifier(tableName);
  for (const propertyName of propertyNames) {
    const property = metadata.properties.find(candidate => candidate.name === propertyName);
    if (!property) {
      throw new AiaoRxAdapterSqliteError(`${metadata.name} metadata is missing the "${propertyName}" property.`);
    }
    const columnResult = await client.execute(`SELECT 1 FROM pragma_table_info(?) WHERE "name" = ? LIMIT 1`, [
      tableName,
      property.columnName
    ]);
    if (columnResult.results.some(result => result.rows.length > 0)) continue;
    await client.execute(
      `ALTER TABLE ${table} ADD COLUMN ${quote_sql_identifier(property.columnName)} ${aiaoRxColumnTypeToSqliteType(property)}`
    );
  }
};

/**
 * 在既有库上补出 `rx_branch.activeKey` 与它那条唯一索引，并把基数收敛到「至多一个 active」。
 *
 * @param client - 迁移事务所在的客户端（调用方已 `BEGIN`）
 * @throws {@link AmbiguousActiveBranchError} 库里有多行 `activated` 时；一行都不改，由调用方回滚整条迁移
 * @throws {@link WorktreeBranchHeldError} 主检出位要持有的那一行（停着的分支，零 active 时是 `main`）
 *   在可写检出位手里时；同样一行都不改
 *
 * @remarks
 * 与 PGlite 侧 `system/migrate_system_schema.ts` 的同名步骤逐语义对齐——两端形状必须一致，
 * 否则同一个库换个后端打开就是另一套约束。**两份没有合一的判据写在那一端的 @remarks 里**
 * （客户端协议与 DDL 方言都不同，抽完只剩骨架）；在合一之前，这里的任何改动都必须两端同改。
 * 顺序同样是**先建索引、后回填**：
 * Postgres 在关系上有未触发的 AFTER 触发器事件时会拒绝 `CREATE INDEX`，SQLite 虽无此限制，
 * 但两端走不同顺序等于给自己留两条要分别验证的路径。
 *
 * 探列在 SQLite 这边是**必需的而非优化**：`ALTER TABLE ... ADD COLUMN` 没有 `IF NOT EXISTS`，
 * 重复执行会直接报错。
 *
 * 回填写成「先清旧哨兵、再点亮」两条语句，而不是一条 `CASE`：唯一索引是**逐行立即**检查的，
 * 把哨兵值从一行搬到另一行会按行处理顺序瞬时自撞。
 *
 * 清的只是**哨兵**，不是所有非空键：这一列上别的非空值是可写检出位的持有键（US-314 B1.2，
 * 口径见 `WorktreeBranchHeldError`），按「非空」清会把检出位手里的分支悄悄放掉。点亮之前先看
 * 目标行在不在可写检出位手里——在的话两边都认为分支是自己的，回填就是在抢，只能整条回滚。
 *
 * 两条语句都必须在库态已经正确时**一行都不写**。本步骤不只跑在旧库上：水位线是
 * `migrateSystemSchema()` 最后才写的，所以新库第一次 connect() 同样会走完这里。把同一个值
 * 原样写回去仍然是一次 UPDATE，会沿变更派发链路冒出一条谁都没做过的 `AiaoRxBranch` 更新，
 * 而且没有任何东西会报错。
 *
 * **零 active 且库里连 `main` 行都没有时，这里什么都不建。** 迁移 0004 的不变量是「新库与
 * 升级库逐字段相同」——一个分支行必须连带 `rx_commit_branch_ref` 与 `rx_working_tree_state`
 * 两行（见 `commit/branch-commit-rows.ts`），而这里是裸 SQL，造不出那两行。凭空插一行
 * `main` 等于亲手制造一个原本不存在的不一致；这种库交给实体层的 `resolve_current_branch`
 * 去建，它走的是能连带写全的那条路。空表本身不违反「至多一个」，索引照建不误。
 */
const ensureBranchActiveKey = async (client: SqliteClientLike): Promise<void> => {
  const branchMetadata = getEntityMetadata(AiaoRxBranch);
  const branchTableName = get_table_name_by_metadata(branchMetadata, WorktreeTableSet.MAIN);
  const tableResult = await client.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`, [
    branchTableName
  ]);
  if (!tableResult.results.some(result => result.rows.length > 0)) return;

  const activeKeyProperty = branchMetadata.properties.find(property => property.name === 'activeKey');
  if (!activeKeyProperty) {
    throw new AiaoRxAdapterSqliteError('AiaoRxBranch metadata is missing the "activeKey" property.');
  }
  const branchTable = quote_sql_identifier(branchTableName);
  const activeKeyColumn = quote_sql_identifier(activeKeyProperty.columnName);

  const columnResult = await client.execute(`SELECT 1 FROM pragma_table_info(?) WHERE "name" = ? LIMIT 1`, [
    branchTableName,
    activeKeyProperty.columnName
  ]);
  if (!columnResult.results.some(result => result.rows.length > 0)) {
    // 列类型走与建表同一个 helper：新库与升级库的形状必须逐字节一致，各写一份字面量
    // 不会有编译错误，只会让两条路径悄悄分叉。
    await client.execute(
      `ALTER TABLE ${branchTable} ADD COLUMN ${activeKeyColumn} ${aiaoRxColumnTypeToSqliteType(activeKeyProperty)}`
    );
  }

  const activeResult = await client.execute(`SELECT "id" FROM ${branchTable} WHERE "activated" = 1 ORDER BY "id"`);
  const activeBranchIds = activeResult.results.flatMap(result => result.rows).map(row => String(row[0]));
  if (activeBranchIds.length > 1) throw new AmbiguousActiveBranchError(activeBranchIds);

  const activeBranchId = activeBranchIds[0];
  // 主检出位要持有的那一行：停着的那条；零 active 时是恢复目标 main（行不在也照问，读出来是空）。
  const holdingBranchId = activeBranchId ?? MAIN_BRANCH_ID;
  const holderResult = await client.execute(`SELECT ${activeKeyColumn} FROM ${branchTable} WHERE "id" = ?`, [
    holdingBranchId
  ]);
  const holderKey = holderResult.results.flatMap(result => result.rows)[0]?.[0];
  WorktreeBranchHeldError.throwIfHeld(holdingBranchId, typeof holderKey === 'string' ? holderKey : null);

  await client.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS ${quote_sql_identifier(
      getTableColumnIndexName(branchMetadata, activeKeyProperty, WorktreeTableSet.MAIN)
    )} ON ${branchTable}(${activeKeyColumn})`
  );

  // 两条 UPDATE 都带着「已经对了就别碰」的谓词。清空那条顺便把目标行排除在外——它本来就要被
  // 点亮，先清再写等于凭空重写一次。排除它不会削弱两条语句拆开的初衷：哨兵值从 A 行搬到 B 行时
  // A 仍在清空范围内，索引照样不会瞬时自撞。
  await client.execute(
    `UPDATE ${branchTable} SET ${activeKeyColumn} = NULL
     WHERE ${activeKeyColumn} = ? AND "id" != ?`,
    [ACTIVE_BRANCH_KEY, holdingBranchId]
  );

  if (activeBranchId !== undefined) {
    // 持有键在上面已经拒了，目标行的键此刻只会是 NULL 或哨兵：`IS NULL` 就是「还没回填」。
    await client.execute(
      `UPDATE ${branchTable} SET ${activeKeyColumn} = ? WHERE "id" = ? AND ${activeKeyColumn} IS NULL`,
      [ACTIVE_BRANCH_KEY, activeBranchId]
    );
    return;
  }
  // 零 active 这一支不需要守卫：`activated` 此刻必然为假（否则不会走到这里），这条 UPDATE
  // 一定是真变更。
  await client.execute(`UPDATE ${branchTable} SET "activated" = 1, ${activeKeyColumn} = ? WHERE "id" = ?`, [
    ACTIVE_BRANCH_KEY,
    MAIN_BRANCH_ID
  ]);
};

/**
 * 系统迁移给每一套现存的影子表集按持有分支重建变更触发器（US-314 B1.3）。
 *
 * @param client - 迁移事务所在的客户端（调用方已 `BEGIN`）
 * @param adapter - 用来认实体、生成触发器
 * @throws {@link AiaoRxAdapterSqliteError} 分支表上有认不出的持有键时；一行都不改，由调用方回滚整条迁移
 *
 * @remarks
 * 主表集的触发器在迁移前段按主检出位的分支重建；影子表集的触发器同样是旧形状，要按各自的持有分支重建。
 * 迁移跑在插件装好之前，读不到检出位登记表，靠的是持有键本身就是表集后缀（`WorktreeTableSet.holderKey`）。
 * 认不出的持有键不跳过：跳过就是让那套表带着旧触发器继续收写入，而且没有任何报错。
 *
 * 成员按物理表认：建出来的成员表才重建，建到一半就中断的表集不会在这里撞「表不存在」。
 * 排在 {@link ensureBranchActiveKey} 之后：持有键所在的列是它补出来的。
 *
 * 与 PGlite 侧 `system/migrate_system_schema.ts` 的同名步骤逐语义对齐，改动两端同改。
 */
const rebuildWorktreeTableSetTriggers = async (
  client: SqliteClientLike,
  adapter: AiaoRxAdapterSqliteBase
): Promise<void> => {
  const branchTableName = get_table_name_by_metadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN);
  const tableResult = await client.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`, [
    branchTableName
  ]);
  if (!tableResult.results.some(result => result.rows.length > 0)) return;

  const holderResult = await client.execute(
    `SELECT "id", "activeKey" FROM ${quote_sql_identifier(branchTableName)}
     WHERE "activeKey" IS NOT NULL AND "activeKey" != ? ORDER BY "id"`,
    [ACTIVE_BRANCH_KEY]
  );
  for (const [branchId, holderKey] of holderResult.results.flatMap(result => result.rows)) {
    const suffix = WorktreeTableSet.suffixOfHolderKey(String(holderKey));
    if (suffix === null) {
      throw new AiaoRxAdapterSqliteError(`分支 ${String(branchId)} 上的持有键 ${String(holderKey)} 认不出是哪一套表`);
    }
    const candidates = WorktreeTableSet.of(suffix, adapter.rx.config.entities);
    const logged = adapter.rx.config.entities
      .map(EntityType => getEntityMetadata(EntityType))
      .filter(({ log }) => log !== false);
    // 这套表还是旧结构：新版本才声明的列不写进触发器，数据也可能还是旧类型
    const members = (await read_entity_columns(client, candidates, logged)).filter(columns => columns !== undefined);
    const rebuildTriggers = members.map(({ metadata, missing }) =>
      generate_table_trigger_sql(metadata, {
        branchId: String(branchId),
        tableSet: candidates,
        missingColumns: missing,
        duringMigration: true,
        resolveEntityMetadata: adapter.encryptionContext.resolveEntityMetadata
      })
    );
    if (rebuildTriggers.length > 0) await client.execute(rebuildTriggers.join('\n'));
  }
};

/**
 * 事务回调。
 *
 * @remarks
 * 参数是本次事务的 {@link SqliteTransactionExecutor} —— 持有它才算「在本事务内」。
 * 它保留 `execute()` 透传，因此既有的 `transaction(async tx => tx.execute(sql))` 写法不受影响；
 * 跨适配器可移植的入口是 `tx.query()` / `tx.getRepository()`。
 */
export type TransactionFun = (executor: SqliteTransactionExecutor) => Promise<unknown>;

/**
 * QueryCache 写入口解析出的表名 / 列名视图。
 *
 * @remarks
 * `metadata` 为 `undefined` 表示调用方传的是物理表名（元数据里查不到该实体），
 * 此时列名不做任何映射与过滤 —— 没有可对照的元数据，「过滤」只剩下猜。
 */
type QueryCacheTarget = {
  tableName: string;
  idColumn: string;
  updatedAtColumn: string;
  columnNames: ReadonlyMap<string, string>;
  metadata: EntityMetadata | undefined;
};

/**
 * 适配器生命周期状态。
 *
 * @remarks
 * `bootstrap` 是**引导窗**：`AiaoRx.connect()` 自身的 promise 尚未 settle，此窗内的
 * `query()` / `rawQuery()` / `createTables()` 必须跳过 `ready()` 就绪门 —— 等它就是等自己。
 * `AiaoRx.connect()` 建表完成后调 {@link AiaoRxAdapterSqliteBase.completeBootstrap} 翻到 `ready`。
 */
type AdapterLifecycleState = 'bootstrap' | 'ready' | 'closing' | 'closed';

/**
 * 一张表「认得的列」：字段名（关系名 / 物理列名 / 外键别名三种口径）→ 物理列名。
 *
 * @remarks
 * 与 `create_table_sql` 同源：物理列 = `propertyMap` 的全部属性 + 有外键列的关系
 * （`ONE_TO_ONE` / `MANY_TO_ONE`）；`ONE_TO_MANY` 等没有本表列，不收。
 *
 * 外键列的三种写法直接取自 {@link queryCacheForeignKeyColumns} —— 与契约
 * （`assertQueryCacheRowContract`）判「这一列带没带」用的是同一张表。少收哪一种，
 * 那种写法的远端行就会被契约放行、再被这里静默滤成「未知列」：值不落地、SQL 不报错、
 * 没有任何一处抛异常，正是 US-024 要消灭的失败形态。
 *
 * 外键三种写法最后写入：与 `transformEntityToSql` 同序（那边先查 `foreignKeyNames`
 * 再查 `propertyMap`），属性名与外键写法撞车时以外键为准，两条路径不会翻译到不同的列。
 *
 * `id` / `updatedAt` 无条件收：调用方已按它们解析出 `idColumn` / `updatedAtColumn`
 * 并写进 `ON CONFLICT` 子句，白名单再把它们滤掉就自相矛盾了。
 */
const query_cache_column_names = (
  metadata: EntityMetadata,
  idColumn: string,
  updatedAtColumn: string
): ReadonlyMap<string, string> => {
  const columnNames = new Map<string, string>([
    ['id', idColumn],
    [idColumn, idColumn],
    ['updatedAt', updatedAtColumn],
    [updatedAtColumn, updatedAtColumn]
  ]);
  for (const [name, property] of metadata.propertyMap.entries()) {
    columnNames.set(name, property.columnName);
    columnNames.set(property.columnName, property.columnName);
  }
  for (const [spelling, column] of queryCacheForeignKeyColumns(metadata)) {
    columnNames.set(spelling, column);
  }
  return columnNames;
};

/**
 * 一行里同一个物理列只允许一种写法。
 *
 * @remarks
 * 属性名与物理列名（`nickName` / `nick_name`）、外键的三种写法（`owner` / `ownerId` /
 * `owner_id`）都映到同一个物理列。一行里同时给两种，`#writeQueryCacheRows` 会把那个列
 * 在 INSERT 的列清单里排两遍 —— 而 SQLite **不报重复列**，它默默取第一次出现的那个值，
 * 第二个静默丢弃。库里于是留下一个「写入成功」的错值，没有任何信号（PGlite 侧同款判据在
 * `upsert_many_sql.ts` 的 `assertSingleSpellingPerColumn`，消息骨架一致）。
 *
 * 逐行判，不只判 `data[0]`。列清单确实取自首行，且契约的批内一致判据今天也保证了
 * 同批每行键集相同 —— 但那是**另一个文件里**的一条不变量，靠它就等于把本函数的正确性
 * 押在上游判据的措辞上。全批遍历是 O(行数 × 键数)，与紧接着的写入同量级。
 *
 * 不做「取其一」的兜底（铁律「无 fallback 兜底」）：挑哪个都是猜，猜错的那次会以
 * 「写入成功」的形态留在缓存里。
 *
 * @param entityName - 实体名，用于诊断消息
 * @param rows - 本批全部远端行
 * @param columnNames - {@link query_cache_column_names} 的写法 → 物理列名表
 * @throws {AiaoRxAdapterSqliteError} 某一行里同一个物理列被两种写法同时占用
 */
const assert_single_spelling_per_column = (
  entityName: string,
  rows: readonly object[],
  columnNames: ReadonlyMap<string, string>
): void => {
  for (const row of rows) assert_row_single_spelling(entityName, row, columnNames);
};

/** {@link assert_single_spelling_per_column} 的单行判定。 */
const assert_row_single_spelling = (
  entityName: string,
  row: object,
  columnNames: ReadonlyMap<string, string>
): void => {
  const claimedBy = new Map<string, string>();
  for (const key of Object.keys(row)) {
    // 未知键解析成自己：它由 `#writeQueryCacheRows` 的白名单负责滤掉，这里不抢它的话
    const column = columnNames.get(key) ?? key;
    const claimer = claimedBy.get(column);
    if (claimer !== undefined) {
      throw new AiaoRxAdapterSqliteError(
        `QueryCache: entity "${entityName}" row gives column "${column}" twice, as "${claimer}" and "${key}"; use exactly one spelling per column`
      );
    }
    claimedBy.set(column, key);
  }
};

/**
 * 库里在用的字节数（US-242）：`(page_count - freelist_count) × page_size`。
 *
 * @param client - 已打开的连接
 * @returns 字节数
 */
const readStorageUsage = async (client: SqliteClientLike): Promise<number> => {
  const pragma = async (name: string): Promise<number> =>
    Number((await client.execute(`PRAGMA ${name}`)).results[0]?.rows[0]?.[0] ?? 0);
  const pages = (await pragma('page_count')) - (await pragma('freelist_count'));
  return pages * (await pragma('page_size'));
};

/**
 * 接入方声明的实体（US-243 的「业务表」）：`config.entities` 去掉系统表。
 *
 * @param rx - 实例
 * @returns 业务实体
 *
 * @remarks
 * 连过一次的实例，`init()` 已把系统表补进 `config.entities`，它们一建库就有行（分支、迁移水位），不算数据。
 */
const businessEntitiesOf = (rx: AiaoRx): EntityType[] =>
  rx.config.entities.filter(EntityType => !rx.systemEntities.includes(EntityType));

/**
 * 主表集上的业务表里有没有行（US-243）。
 *
 * @param client - 已打开的连接
 * @param entities - `rx.config.entities`
 * @returns 任一张已建出的业务表里有行时为 `true`
 */
const hasBusinessRows = async (client: SqliteClientLike, entities: readonly EntityType[]): Promise<boolean> => {
  const listed = await client.execute(`SELECT "name" FROM "sqlite_master" WHERE "type" = 'table'`);
  const existing = new Set((listed.results[0]?.rows ?? []).map(row => String(row[0])));
  const tables = entities
    .map(EntityType => get_table_name_by_metadata(getEntityMetadata(EntityType), WorktreeTableSet.MAIN))
    .filter(table => existing.has(table));
  for (const table of tables) {
    const probe = await client.execute(`SELECT 1 FROM ${quote_sql_identifier(table)} LIMIT 1`);
    if ((probe.results[0]?.rows.length ?? 0) > 0) return true;
  }
  return false;
};

/**
 * 与后端无关的 SQLite adapter 基类。
 *
 * 子类负责实现 `createClient()` 与 `adapterName`。
 */
export abstract class AiaoRxAdapterSqliteBase extends AiaoRxAdapterLocalBase implements IAiaoRxAdapter {
  #cached_client?: SqliteClientLike;
  /** 恢复到内存目标得到的连接，下一次建连时代替 `createClient()` 被接管。 */
  #adopted_client?: SqliteClientLike;
  #restoring = false;
  /** 持久化存储的共享锁：挡住连接期间的恢复与清理。 */
  #storage_lock?: AiaoRxBackupHeldLock;
  #row_id_map = new Map<EntityType, Map<RowId, InstanceType<EntityType>>>();
  readonly #knownTableNames = new Set<string>();
  #entity_row_id_map = new WeakMap<InstanceType<EntityType>, RowId>();
  #queue = new AsyncQueueExecutor(1);
  #client_promise?: Promise<SqliteClientLike>;
  #is_disconnected = false;
  #listeners_registered = false;
  #keyring: Keyring | null = null;
  #encryption_facade?: AdapterEncryptionFacade;
  #lifecycle_state: AdapterLifecycleState = 'bootstrap';
  /** 这条连接已 `PRAGMA query_only = 1`，见 {@link AiaoRxAdapterSqliteBase.sealWorktreeReadOnly}。 */
  #read_only_sealed = false;
  /** 宿主版本门槛只查一次（`SELECT sqlite_version()` 一次连接查一次即可）。 */
  #sqlite_host_version_checked = false;
  #change_error_listeners = new Set<SqliteChangeErrorListener>();
  readonly #change_tasks = new Set<Promise<void>>();
  #sqlite_change_handler = proxy((event: SqliteChangeEvent) => {
    if (this.#is_disconnected) return;
    const task = handle_rx_change(this, event);
    this.#change_tasks.add(task);
    void task.then(
      () => this.#change_tasks.delete(task),
      error => {
        this.#change_tasks.delete(task);
        this.emitChangeError({ error, tableName: event.tableName, rowIds: event.rowIds, phase: 'process' });
      }
    );
  });

  /**
   * 本适配器在客户端上的持有者键：`createClient()` 里 `init` 时交给客户端，登记监听、断开时交还都带它（US-314 B2.3b）。
   *
   * @remarks
   * SharedWorker 里只有一个客户端，每个标签页的适配器都连着它；断开时按这个键只交还自己那一份、只摘自己的监听
   *（{@link SqliteClientLike.release}）。不共用客户端的后端可以不理它。
   */
  protected readonly clientOwner: string = uuid();

  abstract readonly name: string;

  /**
   * 创建或获取 SQLite 客户端。
   * 具体 adapter 用各自后端的逻辑实现此方法。
   */
  protected abstract createClient(): Promise<SqliteClientLike>;

  get encryptionContext(): EncryptionContext {
    return {
      keyring: this.#keyring,
      namespace: this.rx.config.dbName,
      resolveEntityMetadata: (entity, namespace) => this.rx.schemaManager.getEntityMetadata(entity, namespace)
    };
  }

  get encryption(): AdapterEncryptionFacade {
    if (this.#encryption_facade) return this.#encryption_facade;
    const getKeyring = (operation: string): Keyring => {
      if (!this.#keyring) throw this.#noEncryptedColumnsError(operation);
      return this.#keyring;
    };
    const facade: AdapterEncryptionFacade = {
      unlock: async (opts: UnlockOptions): Promise<void> => getKeyring('unlock').unlock(opts),
      lock: (): void => getKeyring('lock').lock(),
      isInitialized: (): Promise<boolean> => getKeyring('isInitialized').isInitialized(),
      get isLocked(): boolean {
        return getKeyring('isLocked').isLocked;
      },
      get lockChange$(): Observable<boolean> {
        return getKeyring('lockChange$').lockChange$;
      }
    };
    this.#encryption_facade = facade;
    return facade;
  }

  constructor(rx: AiaoRx, options?: SqliteBaseOptions) {
    super(rx);
    if (options?.repositories) {
      Object.keys(options.repositories).forEach(name => {
        this.repository(name, options.repositories![name]);
      });
    }
    this.repository('Repository', SqliteRepository);
    this.repository('TreeRepository', SqliteTreeRepository);
  }

  /**
   * 判定一个落库值是否已处于加密后的 at-rest 形态（FR-038）。
   *
   * @param value - 落库列里的值
   * @returns 是信封串时为 `true`
   *
   * @remarks
   * 权威判定器只有一份，就是 `@aiao/rx-adapter-encrypted` 的 `isEnvelope`——本方法是
   * 核心那个可选槽位（{@link AiaoRxAdapterLocalBase.isEncryptedAtRest}）到它的一句转发，
   * 不在这里另认一套形状。`@aiao/rx` 不能依赖加密包（依赖方向是反的），所以这一句
   * 只能落在适配器侧。
   */
  override isEncryptedAtRest(value: unknown): boolean {
    return isEnvelope(value);
  }

  /**
   * 读一页存储形态的行（只读检出位建快照，US-313）。
   *
   * @param executor - 主库事务的执行器
   * @param EntityType - 主实例上的实体类
   * @param after - 上一页的游标；`null` 从头读
   * @param limit - 本页最多几行
   * @returns SQLite 原值的行，按 rowid 分页
   */
  override readWorktreeSnapshotPage(
    executor: TransactionExecutor,
    EntityType: EntityType,
    after: WorktreeSnapshotCursor | null,
    limit: number
  ): Promise<WorktreeSnapshotPage> {
    return readSnapshotPage(executor, EntityType, after, limit);
  }

  /**
   * 把主库读出的行与增量写进本库（只读检出位建快照，US-313）。
   *
   * @param snapshot - 要复制的表与叠在上面的增量
   * @throws {@link AiaoRxAdapterSqliteError} 本库装着捕获运行时
   *
   * @remarks
   * 一个事务，不派发事件：快照实例的实体都是 `log: false`，没有变更日志可推出事件。
   * 增量与切分支同一份 SQL 生成，只是加密列走信封直通。
   */
  override async importWorktreeSnapshot(snapshot: WorktreeSnapshotImport): Promise<void> {
    if (this.workingTreeCaptureHook) {
      throw new AiaoRxAdapterSqliteError(
        'importWorktreeSnapshot: 装着捕获运行时的库不能导入快照，快照写不进受信写矩阵'
      );
    }
    const switchAction = await convertSwitchResultToSql(this, snapshot.actions, {
      envelopePassthrough: true,
      columnDefaults: snapshot.columnDefaults
    });
    await this.transaction(async executor => {
      for (const table of snapshot.tables) await importSnapshotTable(executor, table);
      await applySwitchActions(executor, switchAction);
    }, false);
  }

  /**
   * 沿用主库适配器的密钥环（只读检出位，US-313）。
   *
   * @param source - 主库的 SQLite 系适配器
   * @throws {@link AiaoRxAdapterSqliteError} `source` 不是 SQLite 系适配器
   */
  override adoptWorktreeEncryption(source: LocalAiaoRxAdapter): void {
    if (!(source instanceof AiaoRxAdapterSqliteBase)) {
      throw new AiaoRxAdapterSqliteError(`adoptWorktreeEncryption: 主库适配器 ${source.name} 不是 SQLite 系`);
    }
    this.#keyring = source.#keyring;
  }

  /**
   * 把本库封成只读（只读检出位，US-313）：此后这条连接上的写语句被 SQLite 拒绝。
   */
  override async sealWorktreeReadOnly(): Promise<void> {
    await this.transaction(executor => executor.execute('PRAGMA query_only = 1'), false);
    this.#read_only_sealed = true;
  }

  /**
   * 订阅变更处理失败。
   *
   * @param listener - 收到 {@link SqliteChangeErrorEvent} 的回调，异常会被隔离
   *
   * @remarks
   * 只要注册了监听器，默认的 `console.error` 降级就交给监听器接管（SQLC-012）。
   */
  addChangeErrorListener(listener: SqliteChangeErrorListener): void {
    this.#change_error_listeners.add(listener);
  }

  /**
   * 取消 {@link addChangeErrorListener} 的订阅。
   *
   * @param listener - 注册时传入的同一个函数引用
   */
  removeChangeErrorListener(listener: SqliteChangeErrorListener): void {
    this.#change_error_listeners.delete(listener);
  }

  /**
   * 报告一次变更处理失败。
   *
   * @param event - 失败详情
   *
   * @remarks
   * 由变更处理管线（`handle_rx_change`）调用，不面向应用代码。本方法**永不抛出**：
   * 它所在的路径没有调用方能接住异常，抛出只会变成 unhandled rejection。
   */
  emitChangeError(event: SqliteChangeErrorEvent): void {
    if (this.#change_error_listeners.size === 0) {
      const reason =
        event.phase === 'query' ?
          `Failed to query ${event.tableName} change (rowIds: ${event.rowIds})`
        : `Error processing ${event.tableName} change event`;
      console.error(`[rx-adapter-sqlite-core] ${reason}:`, event.error);
      return;
    }
    // 快照迭代：监听器里增删监听器不影响本次派发
    for (const listener of Array.from(this.#change_error_listeners)) {
      try {
        listener(event);
      } catch (listenerError) {
        console.error('[rx-adapter-sqlite-core] change-error listener threw:', listenerError);
      }
    }
  }

  getRepository<T extends EntityType, RT = SqliteRepository<T>>(EntityType: T): RT {
    if (!this.repository_cache.has(EntityType)) {
      const meta = getEntityMetadata(EntityType);
      const RepositoryClass = this.repository_map.get(meta.repository);
      if (!RepositoryClass) {
        throw new AiaoRxAdapterSqliteError(`Repository '${meta.repository}' not found`);
      }
      const repository = this.transactionalRepository(EntityType, new RepositoryClass(this, EntityType));
      this.repository_cache.set(EntityType, repository);
      return repository as RT;
    }
    return this.repository_cache.get(EntityType) as RT;
  }

  /**
   * 新建一个绑定到 `host` 的仓库，**不写入** `repository_cache`。
   *
   * @param EntityType - 实体类型
   * @param host - 仓库要绑定到的适配器（事务场景下是 executor 的门面）
   *
   * @remarks
   * 供 {@link SqliteTransactionExecutor.getRepository} 使用。之所以必须绕开缓存：缓存里的仓库
   * 生命周期与适配器一样长，若把事务作用域的仓库写进去，事务结束后它仍留在缓存里指向一个
   * 已提交/已回滚的事务上下文，之后的**外部**写会打到那上面。
   *
   * @internal
   */
  createUncachedRepository<T extends EntityType>(EntityType: T, host: AiaoRxAdapterSqliteBase): IRepository<T> {
    const meta = getEntityMetadata(EntityType);
    const RepositoryClass = this.repository_map.get(meta.repository);
    if (!RepositoryClass) {
      throw new AiaoRxAdapterSqliteError(`Repository '${meta.repository}' not found`);
    }
    // RepositoryClass 的形参声明是 `this`，这里要传的是事务门面（结构等价但不是同一标称类型）
    const construct = RepositoryClass as unknown as new (
      adapter: AiaoRxAdapterSqliteBase,
      EntityType: EntityType
    ) => unknown;
    return new construct(host, EntityType) as IRepository<T>;
  }

  public async connect() {
    if (this.#lifecycle_state === 'closed') this.#lifecycle_state = 'bootstrap';
    this.#is_disconnected = false;
    try {
      this.#initEncryption();
      const client = await this.#client();
      await this.#assert_sqlite_host_version(client);
    } catch (err) {
      // 初始化失败时恢复 disconnected 状态，避免后续操作误判为已连接
      this.#is_disconnected = true;
      throw err;
    }
    return this as IAiaoRxAdapter;
  }

  override completeBootstrap(): void {
    if (this.#lifecycle_state === 'bootstrap') this.#lifecycle_state = 'ready';
  }

  /**
   * 只读漂移检查：元数据声明的存储约束与 `sqlite_master` 里的实际对象比对（US-030 AC#10）。
   *
   * @remarks
   * 由核心在 `AiaoRx.connect()` 里、`reconcileEntityIndexes` 同一时机调用（用户迁移与
   * 缺表补建之后）。比对 `ck_` CHECK、`uq_` 条件唯一索引、`ex_` 区间排他触发器；
   * 不一致抛 {@link AiaoRxConstraintDriftError}。
   */
  override async checkEntityConstraints(EntityTypes: EntityType[]): Promise<void> {
    // 必须走 bootstrapTransaction：connect() 引导期内 ready() 等的是当前 connect
    // promise，直接 query() 会等自己、永久挂起（与 rawQuery 引导窗分支同口径）。
    await this.bootstrapTransaction(
      executor =>
        check_entity_constraints_sqlite(executor, WorktreeTableSet.MAIN, EntityTypes, entity =>
          getEntityStorageMetadata(this.rx, entity)
        ),
      false
    );
  }

  /**
   * 打开旧库时，把业务表升级到实体现在的结构（契约见 {@link AiaoRxAdapterLocalBase.upgradeEntityTables}）。
   *
   * @remarks
   * 一个事务，开头就拿写锁：两个标签页同时打开时，后拿到锁的那个读到的是已经升级好的表。
   */
  override async upgradeEntityTables(
    EntityTypes: EntityType[],
    migrate: (executor: MigrationExecutor) => Promise<void>
  ): Promise<void> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    await this.#enqueue(() =>
      this.#run_transaction(
        (executor: SqliteTransactionExecutor) => upgrade_entity_tables(this, executor, EntityTypes, migrate),
        false,
        'upgrade'
      )
    );
  }

  /**
   * 按实体现在的结构重建主表集的变更触发器（契约见 {@link AiaoRxAdapterLocalBase.rebuildChangeTriggers}）。
   *
   * @remarks
   * 记日志的事务首尾本来就重挂触发器，但单条保存不开那种事务：迁移改完表之后只有单条保存的话，一直用着旧触发器。
   *
   * 迁移进行到一半时，后来版本才加的列还不在表里，触发器先不写它们；数据也可能还是旧类型，所以另外说明
   * `duringMigration`。收尾再调用一次时列与类型都已经是新的。
   */
  override async rebuildChangeTriggers(
    EntityTypes: EntityType[],
    transaction: TransactionExecutor,
    options: { readonly duringMigration?: boolean } = {}
  ): Promise<void> {
    const executor = transaction as SqliteTransactionExecutor;
    const logged = EntityTypes.map(EntityType => getEntityMetadata(EntityType)).filter(({ log }) => log !== false);
    const tables = await read_entity_columns(executor, WorktreeTableSet.MAIN, logged);
    const outdated = await find_change_triggers(
      executor,
      EntityTypes.map(EntityType => get_table_name_by_entity_type(EntityType, WorktreeTableSet.MAIN))
    );
    const branchId = await readActiveBranchIdOrMain(executor);
    const statements = [
      ...outdated.map(trigger => `DROP TRIGGER ${quote_sql_identifier(trigger)};`),
      ...logged.map((metadata, index) =>
        generate_table_trigger_sql(metadata, {
          branchId,
          tableSet: WorktreeTableSet.MAIN,
          missingColumns: tables[index]?.missing,
          duringMigration: options.duringMigration,
          resolveEntityMetadata: this.encryptionContext.resolveEntityMetadata
        })
      )
    ];
    if (statements.length > 0) await executor.execute(statements.join('\n'));
  }

  public async disconnect() {
    this.#lifecycle_state = 'closing';
    this.#is_disconnected = true;
    // client.disconnect() 失败也必须清掉缓存：不清的话这个（可能已部分拆卸的）死实例会一直
    // 留在 #cached_client 里，重连时 #client() 直接复用它而不是走工厂重建，
    // 后续每次 disconnect 重试也会对同一个实例反复调用（SQLC-020）
    try {
      await this.#client_promise?.catch(() => undefined);
      await this.#waitForChangeTasks();
      await this.#queue.waitForAll();
      if (this.#cached_client) {
        await this.#closeClient(this.#cached_client);
      }
    } finally {
      await this.#releaseAdoptedClient();
      await this.#releaseStorageLock();
      // client 是 Comlink 远端代理时必须显式释放根代理的 MessagePort：
      // 不释放则每轮断开/重连都留下一个活端口和 Worker 侧引用（SQLC-041）。
      // 排在 client.disconnect() 之后 —— 先释放代理，后续 RPC 会直接 reject。
      releaseComlinkProxy(this.#cached_client);
      this.#cached_client = undefined;
      this.#client_promise = undefined;
      this.#listeners_registered = false;
      this.#lifecycle_state = 'closed';
    }
  }

  public async version(): Promise<string> {
    const client = await this.#client();
    return await client.version();
  }

  /**
   * 把整个数据库写成一份可恢复的归档。
   *
   * @remarks
   * 归档是逻辑转储：全部结构语句与行字面量，在 adapter 的串行队列里、同一个读事务中取得，所以与某一次
   * 事务提交边界一致，WAL 里已提交的数据都在其中。**整个写出过程都占着数据库**：输出流有背压时，
   * 这段时间内的读写都会排队。在本 adapter 的事务回调里调用会等待自己，直到 `lockTimeoutMs` 后报 `lock_timeout`。
   *
   * 归档包含业务表、系统表、变更历史与 keyring 的密文，加密列保持密文，不需要解锁；
   * 外置文件不在其中（`scope.externalFiles === 'excluded'`）。支持的存储见各 adapter 的 README。
   *
   * @param sink - 输出流；成功时被 close，失败时被 abort
   * @param options - 取消信号与排队时限
   * @returns 结束标记（条目数、字节数、SHA-256）与 manifest；输出流 close 已完成
   * @throws AiaoRxBackupError `unsupported_combination` / `lock_timeout` / `aborted` / `io_error` / `storage_full`
   *
   * @example
   * ```typescript
   * const handle = await showSaveFilePicker({ suggestedName: 'notes.rx-backup' });
   * const result = await adapter.backup(await handle.createWritable());
   * console.log(result.sha256);
   * ```
   */
  async backup(sink: WritableStream<Uint8Array>, options: AiaoRxBackupOptions = {}): Promise<AiaoRxBackupResult> {
    const storage = this.#supportedBackupStorage('backup');
    if (options.signal?.aborted) {
      throw new AiaoRxBackupError('aborted', 'SQLite backup was aborted', { cause: options.signal.reason });
    }
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    await this.ready();
    const client = await this.#client();
    return writeSqliteBackup(
      {
        rx: this.rx,
        adapterName: this.name,
        client,
        storage,
        queue: this.#queue,
        shadowTablesWritable: this.shadowTablesWritable()
      },
      sink,
      options
    );
  }

  /**
   * 把 {@link backup} 产出的归档恢复进本 adapter 配置的空存储。
   *
   * @remarks
   * 必须在 `rx.connect()` 之前调用（经 `rx.getAdapter(name)` 拿到尚未连接的实例）：已连接或正在恢复时
   * 报 `target_busy`。只写入**空**目标，兼容性（adapter、引擎大版本、虚表模块、系统表 / 变更编码版本、
   * 实体结构指纹、加密认证域）在写入第一条语句之前判定，全部核对通过后才提交。默认要求源适配器同名；
   * 已知的 SQLite 迁移可显式指定 `options.sourceAdapterName`，不会放宽其余校验。
   *
   * - 持久化存储：恢复完成后正常 `rx.connect()` 即可；恢复中途页面被关，之后的连接报 `restore_incomplete`，
   *   需先 {@link cleanupIncompleteRestore}。
   * - 内存存储：恢复出来的库只活在本实例里，由下一次 `rx.connect()` 接管；不连接时 {@link disconnect} 释放它。
   *
   * 恢复出来的行不产生变更历史；加密库保持锁定。输入流在失败时被取消，成功时只释放读锁。
   *
   * @param source - 归档字节流
   * @param options - 取消信号、阶段回调和可选的 SQLite 迁移源
   * @returns 结束标记与 manifest
   * @throws AiaoRxBackupError 见 {@link AiaoRxBackupErrorCode}；`cleanup_pending` 表示失败后连清理也没做完
   *
   * @example
   * ```typescript
   * rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS' }));
   * const adapter = await rx.getAdapter('wa-sqlite');
   * await adapter.restore(file.stream());
   * await rx.connect('wa-sqlite');
   * ```
   */
  async restore(source: ReadableStream<Uint8Array>, options: SqliteRestoreOptions = {}): Promise<AiaoRxRestoreResult> {
    let storage: SqliteSupportedBackupStorage;
    try {
      storage = this.#supportedBackupStorage('restore');
      this.#assertRestoreIdle();
    } catch (error) {
      await source.cancel(error).catch(() => undefined);
      throw error;
    }
    this.#restoring = true;
    try {
      const outcome = await restoreSqliteDatabase(source, this.#restoreInput(storage), options);
      this.#adopted_client = outcome.client;
      return outcome.result;
    } finally {
      this.#restoring = false;
    }
  }

  /**
   * 清理一次没做完的恢复（页面在恢复中途关闭、或恢复失败后清理本身也失败）。
   *
   * @remarks
   * 必须在连接之前调用。拿不到独占锁说明目标正被连接或正在恢复，报 `target_busy`；
   * 没有未完成标记时什么都不做。内存存储没有残留可言，恒为 `false`。
   *
   * @returns 确实清理了残留时为 `true`
   * @throws AiaoRxBackupError `target_busy` / `unsupported_combination` / `cleanup_pending`
   */
  async cleanupIncompleteRestore(): Promise<boolean> {
    return cleanupIncompleteSqliteRestore(this.#restoreInput(this.#supportedBackupStorage('restore cleanup')));
  }

  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    const options = getEntityMutations({
      needSaveEntities: entities,
      needRemoveEntities: []
    });
    return this.mutations(options);
  }

  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    const options = getEntityMutations({
      needSaveEntities: [],
      needRemoveEntities: entities
    });
    return this.mutations(options);
  }

  async mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    // C2：不再按环境态分流。外部调用一律开自己的事务并重新排队 —— 事务窗口内的外部写
    // 被卷进他人事务、跟着 ROLLBACK 一起消失，正是 `SQLC-001`。
    // 事务体内的嵌套写要走 `executor.mutations()`（持有 executor 才算在本事务内）。
    return this.transaction(executor => {
      assertMutationsTableSet(this.rx, options);
      return executor.mutations(options);
    }) as Promise<InstanceType<T>[]>;
  }

  public async isTableExisted<T extends EntityType>(EntityType: T): Promise<boolean> {
    const metadata = getEntityMetadata(EntityType);
    const tableName = get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN);
    const { sql, params } = isTableExistedSql(tableName);
    const result = await openingReader(await this.#client()).execute(sql, params);
    return isSqlResultEmpty(result) === false;
  }

  async createTables<T extends EntityType>(EntityTypes: T[], entities?: InstanceType<T>[]): Promise<boolean> {
    // 建表也在引导链路上（AiaoRx.#ensureEntityTables 补建缺失的实体表），同样不能等就绪门；
    // 何况「表就绪」正是本方法要建立的前提，让它反过来等就绪是循环依赖。
    await this.bootstrapTransaction(async executor => {
      // 建表前先读一次真实活动分支，把结果直接传给 create_tables_sql 去拼「建表 + 建触发器」——
      // 库创建新表时可能已经停在非 main 分支上（AiaoRx.#ensureEntityTables 补建缺失表时尤其常见），
      // 触发器要从一开始就烙对分支，而不是先写占位分支、指望别的机制回头纠正：不经
      // transaction() 的裸写根本等不到「下一个默认事务重建全部触发器」的自愈时机。
      //
      // 触发器只在这里烙一次：先读分支再拼 SQL，不走「先按占位分支建、建完在同一事务里
      // 对刚建出的同一批表再做一遍 DROP+CREATE 重建」的两阶段写法——省掉一次重复 DDL，
      // 也不会让触发器在事务内出现过写着错误分支的中间状态（哪怕最终会被覆盖）。
      const branchId = await readActiveBranchIdOrMain(executor);
      const sql = await create_tables_sql(this, WorktreeTableSet.MAIN, EntityTypes, branchId, entities);
      await executor.execute(sql);
    }, false);
    return true;
  }

  /**
   * 在调用方的事务里建一套可写检出位的表并播种（US-314 B1.5），做法见 `worktree/worktree-table-set.ts`。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @param tableSet - 要建的表集；成员由调用方定（版本化域里的实体）
   * @param seed - 持有分支与要叠上的增量
   * @throws {@link AiaoRxAdapterSqliteError} 给的是主表集、成员里有不记变更日志的实体、增量落在表集之外，或主表缺列时
   *
   * @remarks
   * 不写持有键：打开检出位的流程在同一笔事务里自己写。主表集随建库建表（{@link AiaoRxAdapterSqliteBase.createTables}），不经这里。
   */
  override async createWorktreeTableSet(
    executor: TransactionExecutor,
    tableSet: WorktreeTableSet,
    seed: WorktreeTableSetSeed
  ): Promise<void> {
    for (const EntityType of this.rx.config.entities) {
      const metadata = getEntityMetadata(EntityType);
      if (tableSet.has(metadata)) this.#knownTableNames.add(get_table_name_by_metadata(metadata, tableSet));
    }
    await createSeededTableSet(this, executor as SqliteTransactionExecutor, tableSet, seed);
  }

  /**
   * 在调用方的事务里删掉一套可写检出位的表（US-314 B1.5）：按目录找，先摘触发器再删表。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @param tableSet - 要删的表集
   * @throws {@link AiaoRxAdapterSqliteError} 给的是主表集时
   *
   * @remarks
   * 分支表上的持有键不归这里放，关闭检出位的流程在同一笔事务里自己放。
   */
  override async dropWorktreeTableSet(executor: TransactionExecutor, tableSet: WorktreeTableSet): Promise<void> {
    const mainTables = new Set(
      this.rx.config.entities.map(EntityType =>
        get_table_name_by_metadata(getEntityMetadata(EntityType), WorktreeTableSet.MAIN)
      )
    );
    await dropTableSet(executor as SqliteTransactionExecutor, tableSet, mainTables);
  }

  /**
   * 按目录列出现存的可写检出位表集（US-314 B2.6）：表名末尾是 `$<后缀>` 的表各属于哪一套。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @returns 表集后缀，排好序、不重复；配置里实体的主表恰好长成这个形状时不算
   */
  override listWorktreeTableSetSuffixes(executor: TransactionExecutor): Promise<readonly string[]> {
    return listTableSetSuffixes(this, executor as SqliteTransactionExecutor);
  }

  /**
   * 把改名之前（`rx` 改名、系统 schema 10 之前）落盘的系统对象就地升级成现名。
   *
   * @remarks
   * 由 `AiaoRx.connect()` 在读迁移表之前调用。新库与已经是现名的库只问一次目录就返回（升级过的库再读一次两行的墓碑），
   * 不开事务。要干活时在与 {@link migrateSystemSchema} 同一种独占事务里做完：拿不到锁抛
   * {@link AiaoRxSystemMigrationLockError}、库一行未动；任一步失败整段回滚，库停在改名前的完整状态，下次连接重来。
   * 系统 schema 水位不在这里写，由随后的 {@link migrateSystemSchema} 写。
   *
   * 判据（按目录、不看版本号）与改名步骤见 `system/legacy-system-upgrade.ts`，旧名清单见 `system/legacy-system-names.ts`。
   *
   * @throws {@link AiaoRxSystemMigrationLockError} 拿不到独占锁时
   * @throws AiaoRxBackupError `restore_incomplete`：库里留着恢复进行中标记
   * @throws {@link AiaoRxAdapterSqliteError} `legacy_system_names_conflict`：新旧两套系统表都有内容
   * @throws EncryptedConfigurationError `keyring_singleton_conflict`：新旧两张密钥环表都有单例行
   */
  override async upgradeLegacySystemNames(): Promise<void> {
    const client = await this.#client();
    await this.#enqueue(async () => {
      if (!(await needsLegacySystemNameUpgrade(openingReader(client)))) return;
      const storage = this.backupStorage();
      const storageLabel = storage.kind === 'persistent' ? storage.storageKey : this.name;
      await this.#inSystemMigrationTransaction(client, async () => {
        await upgradeLegacySystemNamesInTransaction(client, storageLabel);
      });
    });
  }

  override async migrateSystemSchema(): Promise<void> {
    const client = await this.#client();
    await this.#enqueue(() =>
      this.#inSystemMigrationTransaction(client, async () => {
        const migrationMetadata = getEntityMetadata(AiaoRxMigration);
        const migrationTable = quote_sql_identifier(
          get_table_name_by_metadata(migrationMetadata, WorktreeTableSet.MAIN)
        );
        const watermarkResult = await client.execute(
          `SELECT "name" FROM ${migrationTable}
           WHERE substr("name", 1, ?) = ? OR substr("name", 1, ?) = ?`,
          [
            RX_SYSTEM_SCHEMA_WATERMARK_PREFIX.length,
            RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
            RX_CHANGE_CODEC_WATERMARK_PREFIX.length,
            RX_CHANGE_CODEC_WATERMARK_PREFIX
          ]
        );
        const watermarkNames = watermarkResult.results
          .flatMap(result => result.rows)
          .map(row => row[0])
          .filter((name): name is string => typeof name === 'string');
        const state = getAiaoRxSystemVersionState(watermarkNames);
        assertSupportedAiaoRxSystemVersions(state);

        if (!isCurrentAiaoRxSystemVersion(state)) {
          await ensureAdditionalColumns(client, AiaoRxChange, CHANGE_ADDITIONAL_PROPERTY_NAMES);
          await ensureAdditionalColumns(client, AiaoRxSync, SYNC_ADDITIONAL_PROPERTY_NAMES);
          const existingLoggedMetadata: EntityMetadata[] = [];
          for (const EntityType of this.rx.config.entities) {
            const metadata = getEntityMetadata(EntityType);
            if (metadata.log === false) continue;
            const tableName = get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN);
            const tableResult = await client.execute(
              `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`,
              [tableName]
            );
            if (tableResult.results.some(result => result.rows.length > 0)) {
              existingLoggedMetadata.push(metadata);
            }
          }

          // 重建的触发器必须按库此刻停在的分支写。自愈只能兜住一部分：下一个默认事务 COMMIT 时
          // `#run_transaction` → `generate_table_set_trigger_sql` 会按真实分支重建全部触发器，但在那之前，
          // 迁移刚结束这段窗口里的裸写（不经 `transaction()`）会被永久记到错误的分支名下，且不报错。
          const migrationBranchId = await readActiveBranchIdOrMain(client);
          const removeTriggersSql = remove_all_triggers_sql(this, WorktreeTableSet.MAIN);
          if (removeTriggersSql) await client.execute(removeTriggersSql);
          // 业务表这时还没升级：新版本才声明的列不写进触发器，换过类型的列照旧数据记，否则应用迁移一写这张表就报错
          const tables = await read_entity_columns(client, WorktreeTableSet.MAIN, existingLoggedMetadata);
          for (const [index, metadata] of existingLoggedMetadata.entries()) {
            await client.execute(
              generate_table_trigger_sql(metadata, {
                branchId: migrationBranchId,
                tableSet: WorktreeTableSet.MAIN,
                missingColumns: tables[index]?.missing,
                duringMigration: true,
                resolveEntityMetadata: this.encryptionContext.resolveEntityMetadata
              })
            );
          }

          // RXD-036：给 rx_migration."name" 补唯一索引 —— 它是「同一条迁移只跑一次」的仲裁者。
          // 老库在旧实现下可能已经存了重名行（并发实例各写一条），不先去重，建索引这一步会直接失败
          // 并把整个升级卡死。保留最小 id 的那条：它是最先落库的，`executedAt` 也最接近真实执行时刻。
          const nameProperty = migrationMetadata.properties.find(property => property.name === 'name');
          if (!nameProperty) {
            throw new AiaoRxAdapterSqliteError('AiaoRxMigration metadata is missing the "name" property.');
          }
          await client.execute(
            `DELETE FROM ${migrationTable}
             WHERE "id" NOT IN (SELECT MIN("id") FROM ${migrationTable} GROUP BY "name")`
          );
          await client.execute(
            `CREATE UNIQUE INDEX IF NOT EXISTS ${quote_sql_identifier(
              getTableColumnIndexName(migrationMetadata, nameProperty, WorktreeTableSet.MAIN)
            )} ON ${migrationTable}("name")`
          );

          await ensureBranchActiveKey(client);
          await rebuildWorktreeTableSetTriggers(client, this);

          for (const watermark of [RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]) {
            await client.execute(
              `INSERT INTO ${migrationTable} ("name", "executedAt")
               SELECT ?, ${SQLITE_NOW_ISO_SQL}
               WHERE NOT EXISTS (SELECT 1 FROM ${migrationTable} WHERE "name" = ?)`,
              [watermark, watermark]
            );
          }
        }

        await this.#discoverTableNames(client);
      })
    );
  }

  /**
   * SQLite 家族把命名空间折进表名：`public$todos`。
   *
   * @param metadata - 实体元数据
   * @returns 逻辑名（基类那一份）加上本家族真正建出来的那个名字
   *
   * @remarks
   * 覆写的全部意义是**让规则只有一份**：名字由 {@link get_table_name_by_metadata} 给出，
   * 与建表、查询、触发器用的是同一个函数。在它之前，`@aiao/rx-plugin-working-tree` 的
   * 版本化域按 `'$'` 自己拼了一份；拼法一改，那份不会报错，只会开始认不出这张表，于是
   * raw 写门禁对它静默放行。
   *
   * 保留基类给的逻辑名而不是只交折叠名：raw 判定宁可**多认**一个名字——多认只是多挡下
   * 一条在本后端本来也跑不通的语句；少认的那一个恰好是绕过捕获的写会用的名字。
   */
  override physicalTableNames(metadata: EntityMetadata): readonly string[] {
    return [
      ...new Set([
        ...super.physicalTableNames(metadata),
        get_table_name_by_metadata(metadata, WorktreeTableSet.MAIN),
        get_table_name_by_metadata(metadata, this.tableSet),
        ...get_worktree_table_names(metadata, this.#knownTableNames)
      ])
    ];
  }

  async switchBranch(options: SwitchBranchOptions): Promise<void> {
    return switch_branch(this, options);
  }

  /**
   * 主表各列给旧行的值；在事务里经门面调用时每张表只读一次。
   *
   * @param metadata - 实体元数据
   *
   * @internal
   */
  columnDefaults(metadata: EntityMetadata): Promise<ColumnDefaults> {
    return read_column_defaults(this, metadata);
  }

  async mergeChanges(
    actions: SwitchVersionActions,
    localChanges?: Omit<AiaoRxChange, 'id'>[],
    disableTriggers = false
  ): Promise<void> {
    const switchAction = await convertSwitchResultToSql(this, actions);
    await execute_switch_actions(this, switchAction, disableTriggers, localChanges);
  }

  cacheRowIdEntity(rowId: bigint, entity: InstanceType<EntityType>) {
    this.#get_row_id_cache_map(entity.constructor as EntityType).set(rowId, entity);
    this.#entity_row_id_map.set(entity, rowId);
  }

  removeCacheEntity(entity: InstanceType<EntityType>) {
    const rowId = this.#entity_row_id_map.get(entity);
    if (rowId !== undefined) {
      const map = this.#get_row_id_cache_map(entity.constructor as EntityType);
      map.delete(rowId);
      this.#entity_row_id_map.delete(entity);
    }
  }

  getEntityByRowId(rowId: bigint, EntityType: EntityType) {
    return this.#get_row_id_cache_map(EntityType).get(rowId);
  }

  getRowIdByEntity(entity: InstanceType<EntityType>): bigint | undefined {
    return this.#entity_row_id_map.get(entity);
  }

  cleanAllCache() {
    this.#row_id_map.clear();
    this.#entity_row_id_map = new WeakMap<InstanceType<EntityType>, RowId>();
  }

  /**
   * 本实例换挂表集之后清掉行号缓存（US-314 B1.4）：行号按物理表记，换了一套表，同一个行号指的是另一行。
   *
   * @internal
   */
  override worktreeTableSetMounted(): void {
    this.cleanAllCache();
  }

  public query(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    if (this.#is_disconnected) {
      return Promise.reject(new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' }));
    }
    // C2：**永远重新排队**。事务内的读写必须经 executor（其门面把 query 直发到事务连接），
    // 未持有 executor 的调用一律是外部调用，不得被进行中的事务卷走。
    //
    // 就绪等待在**入队之前**完成；把它留在队列任务里会占用唯一槽位等一个只能由队列后方
    // 任务完成的 promise（首装死锁）。代价是「调用顺序」变成「就绪顺序」——已就绪时两者一致。
    //
    // 收到什么语句都可能（包括写），所以按写处理。知道自己只读的调用方用 readQuery()，不去抢写锁。
    if (this.#lifecycle_state !== 'bootstrap') return this.writeQuery(sql, bindings);
    return this.ready().then(() => this.#enqueue(() => this.#exec(sql, bindings)));
  }

  public writeQuery(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    // C2 全量翻转后，真实适配器上的 writeQuery 一律新开事务（经 runInTransaction → transaction 入队）。
    // 事务体内的写必须经 executor 门面（门面把 writeQuery 直发到事务连接）；未持有 executor 的
    // 调用在事务窗口内再入队会占队列唯一槽位后永久等待。
    // 仓库 create/update/remove 经 entityManager 的活 Repository 时拿不到门面，因此「裸
    // entity.save() 包在 adapter.transaction() 里」是死锁路径——正确写法是：
    // `adapter.transaction(async executor => executor.getRepository(X).create(...))`。
    return this.runInTransaction(executor => (executor as SqliteTransactionExecutor).execute(sql, bindings), false);
  }

  /**
   * 执行一条只读语句：照样排队，但不拿写锁。
   *
   * @param sql - 只读语句
   * @param bindings - 绑定参数
   * @returns 语句的执行结果
   *
   * @remarks
   * 存储允许边写边读时，不必等另一条正在写的连接，读到的是已提交的数据（见 {@link runInReadTransaction}）。
   * 「只读」由调用方保证，这里不看语句；会写的语句用 {@link writeQuery}。
   *
   * @example
   * ```ts
   * const { results } = await adapter.readQuery('SELECT count(*) FROM "public$todos"');
   * ```
   */
  public readQuery(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    // 引导窗内 query() 本就只发这一条语句、不开事务
    if (this.#lifecycle_state === 'bootstrap') return this.query(sql, bindings);
    return this.runInReadTransaction(executor => (executor as SqliteTransactionExecutor).execute(sql, bindings));
  }

  /**
   * 原始 SQL。
   *
   * @remarks
   * **judgment 由核心包出，这里只负责接上**（adapter-contract.md §2）。`rawQuery?()` 在
   * `IAiaoRxAdapter` 上是可选方法，核心包没法像四个捕获挂载点那样替适配器包住它，于是这一句
   * `gateRawWrite` 是本类唯一要写对的地方。判定本身一个字都不在这里重写——六份实现里只要有一份
   * 把词法归一化写松，整条防线就有洞，而那个洞不会在任何一个后端自己的测试里现形。
   *
   * 这一句覆盖 **5 个 v1 适配器**（wa-sqlite / sqlite-wasm / sqlite / sqliteai / electron）：
   * 它们都继承本类且都不覆写 `rawQuery`。在五个子类里各写一遍是 T064「不各写一份」明确排除的
   * 形态；哪天某个子类真的覆写了 `rawQuery`，它就得自己接上，这一点由 T068 的 6 个一致性调用点兜住。
   *
   * 已登记的业务表在开事务前拒绝；原本会放行的调用在执行事务内重读物理目录，再过同一道门禁，
   * 防止漏掉别的实例新建的影子表。两次判定都在业务语句下发之前。引导窗内未装捕获时保持原行为。
   */
  public async rawQuery(sql: string, params?: unknown[]) {
    return gateRawWrite(sql, this.workingTreeRawWriteContext, () => {
      // 引导窗内的探测/DDL 不得再等 AiaoRx.connect()：
      // adapter.connect() 刚返回、建表尚未完成时，等就绪门就是等自己。
      // 引导完成后仍走 transaction，保证正式写入等表就绪。
      const query = (executor: TransactionExecutor) => this.#queryWithCurrentTableNames(executor, sql, params);
      if (this.#lifecycle_state === 'bootstrap') {
        return this.bootstrapTransaction(query, false);
      }
      return this.transaction(query, false);
    });
  }

  // transaction() 与 query() 共用 #queue（并发度 1）串行通道。真实适配器入口总是重新入队，
  // 事务体内只有 callback executor 直接使用当前连接，因此外部调用不会被卷入当前事务。
  // 客户端被多个标签页共用时，别的标签页的队列管不到，每个任务另在跨标签页的锁里跑（见 #enqueue）。
  public async transaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    await this.ready(); // 与 query() 同口径：就绪等待必须在入队之前
    return this.#enqueue(() => this.#run_transaction(transactionFun, transactionLog));
  }

  /**
   * 引导期事务：与 {@link transaction} 相同，但**跳过就绪门**。
   *
   * @param transactionFun - 事务工作，参数是当前事务 executor
   * @param transactionLog - 是否写事务日志
   *
   * @remarks
   * 仅限 `AiaoRx.connect()` 的引导链路（水位线、建表、迁移）与本类内部的引导步骤调用 ——
   * 它们本身就跑在 `AiaoRx.connect()` 的 promise 里，等就绪门就是等自己。
   *
   * 表在这一刻可能尚未建出，顺序由引导链路自己保证。事务体内**不要**调它：门面不改写此方法，
   * 会落到真实适配器上再入队，持槽时二次入队即永久挂起。
   *
   * @internal
   */
  override async bootstrapTransaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    return this.#enqueue(() => this.#run_transaction(transactionFun, transactionLog));
  }

  /**
   * 执行事务工作。
   *
   * @param transactionFun - 事务工作，参数是当前事务 executor
   * @returns 事务工作的返回值
   *
   * @remarks
   * 真实适配器入口总是新开事务；executor 门面会把事务内的 `runInTransaction()` 映射为
   * `executor.run()`，复用当前事务且不重新入队。
   */
  public override async runInTransaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    // C2：真实适配器上的 runInTransaction 一律新开事务。「已在事务中就复用」由
    // executor 门面接管（见 SqliteTransactionExecutor 的 facade：runInTransaction → executor.run），
    // 因此事务体内的调用方拿到的是门面，永远走不到这里。
    return this.transaction(transactionFun, transactionLog);
  }

  /**
   * 在延迟事务（`BEGIN;`）里跑一段只读的工作。
   *
   * @param transactionFun - 只发读语句的工作，参数是当前事务 executor
   * @returns 工作的返回值
   * @throws {@link AiaoRxAdapterSqliteError} 适配器已断开；或库一直被独占，退避用尽
   *
   * @remarks
   * 与 {@link runInTransaction} 走同一条队列、同一把跨标签页的锁，本连接上的事务互不卷入。
   * 差别只有写锁：WAL 库上别的连接写它的，这里读已提交的那份快照；回滚日志的库上只在对方提交的瞬间等一下，
   * 等待都落在事务体之前，由序幕退避重来。客户端被多个标签页共用、或 VFS 独占文件句柄（`OPFSCoopSyncVFS`）时，
   * 读仍要等对方的事务结束。
   *
   * 这里不看语句。误在里面写也不会留下半笔：第一条写语句才去拿写锁，撞锁不重试，出错整体回滚；
   * 装了工作树捕获时同样过挂载点 1，不会漏记。
   */
  public override async runInReadTransaction<T extends TransactionFun>(
    transactionFun: T
  ): Promise<Awaited<ReturnType<T>>> {
    const hook = this.workingTreeCaptureHook;
    if (!hook) return (await this.#read_transaction(transactionFun)) as Awaited<ReturnType<T>>;
    const next = (fun: TransactionFun): Promise<unknown> => this.#read_transaction(fun);
    const body = (executor: TransactionExecutor) => transactionFun(executor as SqliteTransactionExecutor);
    return (await hook.interceptTransaction(this, next, body, false)) as Awaited<ReturnType<T>>;
  }

  internalQuery(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    return this.#internal_exec(sql, bindings);
  }

  async getAiaoRxChangeSequence() {
    const tableName = get_table_name_by_entity_type(AiaoRxChange, WorktreeTableSet.MAIN);
    const result = await this.#internal_exec(`SELECT seq FROM sqlite_sequence WHERE name = ?`, [tableName]);
    return (result.results[0]?.rows?.[0]?.[0] ?? 0) as number;
  }

  async setAiaoRxChangeSequence(sequence: number) {
    const tableName = get_table_name_by_entity_type(AiaoRxChange, WorktreeTableSet.MAIN);
    await this.transaction(async executor => {
      for (const stmt of build_set_sequence_statements(tableName, sequence)) {
        await executor.execute(stmt.sql, stmt.params);
      }
    }, false);
  }

  // QueryCache 方法
  //
  // 三个方法一律走 query() 而非 internalQuery()：它们是 QueryCacheEngine 的真实数据
  // 读写路径，由 RxJS Observable 驱动、落地时机不可控。internalQuery 旁路队列并复用同一连接，
  // 落在事务窗口内会被该事务的 ROLLBACK 一并回滚，或反向污染尚未提交的事务。
  // query() 通过 #queue 串行化，事务体内则由 executor 门面直接使用当前连接。
  // internalQuery 仅保留给真正的内部建表/探测路径（它们本就运行在 connect 内）。
  //
  // 两个写方法都裹在 withTriggersDisabled 里：它们抄的是**远端副本**，不是本地变更。
  // QueryCache 同步的实体只在主表集，所以摘、挂的是主表集的触发器，挂在可写检出位上也一样（US-314 B2.1）。
  // 表上的 AFTER INSERT/UPDATE/DELETE 触发器不区分写入来源，不摘掉的话每次拉取回填都会
  // 往 rx_change 里堆一批伪本地改动 —— 一旦离线写把那张表当出站队列用，
  // 这些行就会被当成待推变更再发回远端，形成 pull → log → push → pull 的回声环。
  //
  // 但变更行同时也是实时查询**唯一**的通知来源（触发器 → rx_change →
  // handle_rx_change → EntityLocal*Event → QueryManager 增量合并）。只摘触发器不补通知，
  // 缓存写就成了静默写：库里对了，屏幕不动 —— 删掉的行还挂在列表里直到刷新页面。
  // 因此两个方法都在同事务内先预读旧行，写完再照触发器的形状把实体级事件补发出去
  // （见 query-cache-events.ts）。

  getMetadataByIds(entityName: string, ids: string[]): Observable<Map<string, string>> {
    return defer(() => {
      if (ids.length === 0) {
        return of(new Map<string, string>());
      }
      return from(
        (async () => {
          const metadataMap = new Map<string, string>();
          const { tableName, idColumn, updatedAtColumn } = this.#resolveQueryCacheTarget(entityName);
          // 主键列名与 updatedAt 同样要经 propertyMap 解析：`@Property({ columnName: 'todo_id' }) id`
          // 的实体上，写死的字面量 `id` 换到的是一条 `no such column: id`，该实体从此拉不动（SQLC-014）。
          const idColumnSql = quote_sql_identifier(idColumn);

          for (const idsChunk of chunkBySqliteBindLimit(ids)) {
            const placeholders = idsChunk.map(() => '?').join(', ');
            const sql = `SELECT ${idColumnSql}, ${quote_sql_identifier(updatedAtColumn)} FROM ${quote_sql_identifier(tableName)} WHERE ${idColumnSql} IN (${placeholders})`;
            const result = await this.readQuery(sql, idsChunk);
            if (result.results?.[0]?.rows) {
              for (const row of result.results[0].rows) {
                metadataMap.set(row[0] as string, row[1] as string);
              }
            }
          }

          return metadataMap;
        })()
      );
    });
  }

  upsertMany<T>(entityName: string, data: T[]): Observable<void> {
    return defer(() => {
      if (data.length === 0) {
        return of(undefined);
      }
      // 判在事务之前，不是在事务里 —— 事务体里抛错要靠 ROLLBACK 才回到干净状态，
      // 而这一批本来一行都不该被尝试写入。判据只需要元数据与行的键集，是同步的。
      const target = this.#resolveQueryCacheTarget(entityName);
      assertQueryCacheRowContract(entityName, data as object[], target.metadata);
      assert_single_spelling_per_column(entityName, data as object[], target.columnNames);
      // 契约显式放行「行以物理列名为键」（`#writeQueryCacheRows` 的 columnNames 映射正为此存在），
      // 所以取 id 不能只认 JS 属性名：认错了拿到的是字符串 "undefined"，两次回读全落空，
      // 于是**写进去了但一个事件都不发** —— 库是新值、界面停在旧值，正是下面那段注释要防的静默写。
      const ids = data.map(item => String(readQueryCacheRowId(item as object, target.idColumn)));
      return from(
        this.transaction(async executor => {
          // 两次回读都必须与写同事务：前一次晚了就拿到新值、倒推不出 inversePatch，
          // 后一次早了就看不见刚写的行；拆成多个事务还会在嵌套事务下自死锁
          // （withTriggersDisabled 的同款约束）。
          const preImages = await this.#readQueryCacheRowImages(executor, target, ids);
          await withTriggersDisabled(
            this,
            executor,
            () => this.#writeQueryCacheRows(executor, target, data),
            WorktreeTableSet.MAIN
          );
          const postImages = await this.#readQueryCacheRowImages(executor, target, ids);
          return { preImages, postImages };
        }, false)
          .then(async ({ preImages, postImages }) => {
            // 先把实例刷成新值再发事件：事件的消费方（QueryManager）会顺着 id 去取实体，
            // 顺序反过来它取到的是尚未刷新的旧实例。
            await this.#refreshQueryCacheEntities(target, ids);
            if (target.metadata) dispatchQueryCacheUpsertEvents(this.rx, target.metadata, postImages, preImages);
          })
          .then(() => undefined)
      );
    });
  }

  deleteByIds(entityName: string, ids: string[]): Observable<void> {
    return defer(() => {
      if (ids.length === 0) {
        return of(undefined);
      }
      const target = this.#resolveQueryCacheTarget(entityName);
      return from(
        this.transaction(async executor => {
          const preImages = await this.#readQueryCacheRowImages(executor, target, ids);
          await withTriggersDisabled(
            this,
            executor,
            () => this.#deleteQueryCacheRows(executor, target, ids),
            WorktreeTableSet.MAIN
          );
          return preImages;
        }, false).then(preImages => {
          // 行没了，缓存里那个实例还标着 local=true。不标 removed 的话，
          // 它会以「仍然存在」的姿态活在任何还持有引用的视图里（SQLC-033 同款）。
          const EntityType = this.#queryCacheEntityType(target);
          if (EntityType) remove_entity_ids_from_cache(this, EntityType, ids);
          if (target.metadata) dispatchQueryCacheRemoveEvents(this.rx, target.metadata, preImages);
        })
      );
    });
  }

  /**
   * 读本库在本机占用的字节数（US-242）。
   *
   * @returns `(page_count - freelist_count) × page_size`：在用的页面，主表、影子表集、全文索引与系统表都在一个库文件里；
   *   没连着、本机也没有这个库时为 0
   * @throws {@link AiaoRxAdapterSqliteError} 没连着，而后端认不出本库的存储（见 {@link AiaoRxAdapterSqliteBase.storageExists}）
   *
   * @remarks
   * 空闲页不算：删掉检出位的表集或索引之后数值下降，文件本身要等 `VACUUM` 才缩小。
   * 按引擎看到的库算，与 VFS 无关；IndexedDB 系 VFS 按块存储，每块的键与记录开销不计在内。
   * 连着时在本适配器的串行队列里读，不与进行中的事务交错；没连着时与 `inspectStorage()` 一样临时开一条连接只读，
   * 不连接实例（不跑迁移、不装插件），本机没有这个库时不开连接、不建库。
   */
  override async storageUsage(): Promise<number> {
    if (this.#client_promise) return this.#enqueue(async () => readStorageUsage(await this.#client()));
    return this.#readDetached(readStorageUsage, 0);
  }

  /**
   * `inspectStorage()` 的共用部分（US-243）：库在不在由 {@link AiaoRxAdapterSqliteBase.storageExists} 判断，
   * 在的话临时开一条连接看业务表里有没有行。
   *
   * @returns 本库在本机的状态
   * @throws {@link AiaoRxAdapterSqliteError} 适配器还连着；后端认不出本库的存储
   *
   * @remarks
   * 存储不在就不开连接，什么都不会建出来。在的话开一条与正常连接同一种的连接，只发只读语句：
   * 列出 `sqlite_master` 里的表，逐张业务表（`rx.config.entities` 在主表集上的表）`SELECT 1 … LIMIT 1`。
   * 别的上下文连着同一个库时，SQLite 自己的锁让两边的读写互不干扰。系统表、能力水位行、身份绑定行都不算数据。
   * 公开的 `inspectStorage()` 落在各个具体适配器上而不是这里，理由与 `dropStorage()` 相同：库落在哪只有它们知道。
   */
  protected inspectSqliteStorage(): Promise<AiaoRxStorageState> {
    if (this.#client_promise) {
      return Promise.reject(new AiaoRxAdapterSqliteError('inspectStorage: 适配器还连着，先断开再判断'));
    }
    return this.#readDetached(
      async client => ((await hasBusinessRows(client, businessEntitiesOf(this.rx))) ? 'populated' : 'empty'),
      'missing'
    );
  }

  /**
   * 不建库地判断本库的存储在不在（US-242 / US-243）：IndexedDB 库或记录、OPFS 文件……
   *
   * @returns 存储在时为 `true`
   * @throws {@link AiaoRxAdapterSqliteError} 默认实现：本后端认不出本库的存储（库在宿主进程里，或位置由调用方给）
   *
   * @remarks
   * 知道库落在哪的子类覆写它；默认实现明确拒绝，不退回「连接一次」——连接会按库名建出存储。
   */
  protected storageExists(): Promise<boolean> {
    return Promise.reject(new AiaoRxAdapterSqliteError(`${this.name}: 判断不了本库的存储在不在，先连上再读`));
  }

  /**
   * `dropStorage()` 的前置守卫：还连着就拒绝（只读检出位回收快照库，US-313）。
   *
   * @throws {@link AiaoRxAdapterSqliteError} 适配器还连着
   *
   * @remarks
   * `dropStorage()` 落在各个具体适配器上而不是这里：库落在哪（IndexedDB 库名、OPFS 文件名、宿主上的文件）
   * 只有它们知道，基类实现一份会被小程序这类不知道怎么删的子类原样继承。
   */
  protected assertDisconnectedForDrop(): void {
    if (this.#client_promise) throw new AiaoRxAdapterSqliteError('dropStorage: 适配器还连着，先断开再删库');
  }

  /**
   * 当前配置对应的备份存储后端，决定 {@link backup} / {@link restore} 能否使用以及恢复走哪条路径。
   *
   * @remarks
   * 基类默认不支持；已交付的 adapter 按自己的存储选项覆盖。持久化后端的 `storageKey` 用
   * {@link persistentBackupStorage} 生成，保证同一份库在连接与恢复两侧用同一把锁。
   *
   * @returns 存储后端
   */
  protected backupStorage(): SqliteBackupStorage {
    return { kind: 'unsupported', field: 'adapter', actual: this.name };
  }

  /**
   * 生成持久化存储后端的描述。
   *
   * @param label - 写进 manifest 的存储名，例如 `idb` / `opfs`
   * @returns `storageKey` 为 `<adapter>:<label>:<dbName>` 的持久化后端
   */
  protected persistentBackupStorage(label: string): SqliteBackupStorage {
    return { kind: 'persistent', label, storageKey: `${this.name}:${label}:${this.rx.config.dbName}` };
  }

  /**
   * 本后端能否写虚表的影子表（FTS5 的 `_data`、`_idx` 等）。
   *
   * @remarks
   * 归档按行原样保存影子表，恢复时要整表改写它们。默认可以；以 defensive 模式运行 SQLite 的后端改不了影子表，
   * 覆盖为 `false`：含影子表的库备份与恢复都报 `unsupported_combination`，而不是产出一份自己恢复不了的归档，
   * 或写到一半才失败。
   *
   * @returns 能写为 `true`
   */
  protected shadowTablesWritable(): boolean {
    return true;
  }

  /**
   * 打开恢复或清理用的目标连接。
   *
   * @remarks
   * 默认就是 {@link createClient}：浏览器后端的库只会在同源上下文里被打开，恢复前拿到的独占 Web Lock
   * 已经挡住了其余所有连接。库文件还可能被别的进程打开的后端（桌面 host）覆盖它，在返回前让这条连接
   * 独占底层存储并一直持有到断开，保证从空状态检查到恢复结束都没有别人连得上。
   *
   * @returns 目标库的一条新连接
   */
  protected createRestoreTargetClient(): Promise<SqliteClientLike> {
    return this.createClient();
  }

  /**
   * 就绪门：**必须在获取队列槽位之前调用，绝不能在队列任务内部调用**。
   *
   * @remarks
   * 队列并发度为 1。在临界区里等 `AiaoRx.connect()` 会成环：`AiaoRx.connect()` 的首装路径要靠
   * 队列后方的水位线事务才能完成，而那个事务永远拿不到被占住的槽位（实测轨迹见设计文档 §1.2）。
   *
   * 门等的是**整个 `AiaoRx.connect()`**，不是「本适配器的 client 连上了没」。两者之间隔着建表、
   * 系统迁移与水位线；曾经按 client 状态放行，于是这段窗口内到达的外部写直接打在还没建出来的
   * 表上（`no such table`）。`AiaoRx.connect()` 自身按名字缓存 promise，已完成时这里只是多一次
   * 微任务跳转。
   *
   * 引导链路自己**不得**走这道门（那是等自己），一律经 {@link bootstrapTransaction}。
   */
  protected ready(): Promise<void> {
    return this.rx.connect(this.name).then(() => undefined);
  }

  /**
   * 客户端被多个标签页共用时，跨标签页串行事务用的 Web Lock 名；不共用返回 `undefined`（默认）。
   *
   * @returns 锁名；同一个共用连接上的适配器必须给出同一个名字
   *
   * @remarks
   * SharedWorker 传输下，每个标签页的适配器只串行自己的队列：一个标签页的事务开着时，另一个标签页的语句会落进
   * 这笔事务（US-314 B2.3b，修 main）。给了锁名，每个排队任务都在这把锁里跑，拿到锁先回滚死掉的标签页留下的事务
   *（{@link SqliteClientLike.rollbackOrphanTransaction}），断开改成交还自己那一份（{@link SqliteClientLike.release}）。
   */
  protected sharedClientLockName(): string | undefined {
    return undefined;
  }

  /** 写事务序幕或 `COMMIT` 的 SQLite 忙重试耗尽时，由适配器提供对应的错误。 */
  protected transactionBusyError(error: unknown): unknown {
    return error;
  }

  /**
   * 把一批远端行 UPSERT 进缓存表（按 SQLite 绑定上限分块）。
   *
   * @param executor - 当前事务的执行器
   * @param target - `#resolveQueryCacheTarget` 解析出的表名/列名视图
   * @param data - 远端行；列清单取自 `data[0]` 的键
   */
  async #writeQueryCacheRows<T>(
    executor: SqliteTransactionExecutor,
    target: QueryCacheTarget,
    data: T[]
  ): Promise<void> {
    const { tableName, idColumn, columnNames, metadata } = target;
    // 契约显式放行「远端多带本地没有的列」（AC#3），所以列清单不能照抄载荷的键：
    // 抄下来换到的是一条 `no such column: <远端字段名>` —— 契约文件存在的意义正是
    // 消灭这类把远端 schema 漂移翻译成本地 SQL 错误的报法。
    // metadata 查不到时一列都不滤：那条路径上调用方传的就是物理表名与物理列名，
    // 没有可对照的元数据，「过滤」只剩下猜（与表名回退同一口径）。
    const dataColumns =
      metadata ?
        Object.keys(data[0] as object).filter(column => columnNames.has(column))
      : Object.keys(data[0] as object);
    const placeholderGroup = `(${new Array(dataColumns.length).fill('?').join(', ')})`;
    const columns = dataColumns.map(column => columnNames.get(column) ?? column);
    const columnList = columns.map(quote_sql_identifier).join(', ');
    for (const dataChunk of chunkBySqliteBindLimit(data, columns.length)) {
      const valuePlaceholders = new Array(dataChunk.length).fill(placeholderGroup).join(', ');
      const sql = `INSERT INTO ${quote_sql_identifier(tableName)} (${columnList}) VALUES ${valuePlaceholders}${generate_upsert_clause(idColumn, columns)}`;
      const values = dataChunk.flatMap(item => dataColumns.map(column => (item as Record<string, unknown>)[column]));
      await executor.query(sql, values);
    }
  }

  /**
   * 从缓存表删除一批 id（按 SQLite 绑定上限分块）。
   *
   * @param executor - 当前事务的执行器
   * @param target - `#resolveQueryCacheTarget` 解析出的表名/列名视图
   * @param ids - 要删除的主键
   *
   * @remarks
   * 收整个 `target` 而不是单收 `tableName`：曾经窄化成 `tableName: string`，把调用点已经解析好的
   * `idColumn` 丢在门外，于是 WHERE 里只能写死字面量 `id` —— 自定义主键列的实体一删就
   * `no such column: id`，整个事务回滚，缓存行永远清不掉（SQLC-014）。参数收窄即失去守卫。
   */
  async #deleteQueryCacheRows(
    executor: SqliteTransactionExecutor,
    target: QueryCacheTarget,
    ids: string[]
  ): Promise<void> {
    const { tableName, idColumn } = target;
    const idColumnSql = quote_sql_identifier(idColumn);
    for (const idsChunk of chunkBySqliteBindLimit(ids)) {
      const placeholders = idsChunk.map(() => '?').join(', ');
      const sql = `DELETE FROM ${quote_sql_identifier(tableName)} WHERE ${idColumnSql} IN (${placeholders})`;
      await executor.query(sql, idsChunk);
    }
  }

  /**
   * 读一批 id 此刻在表里的整行快照。
   *
   * @param executor - 当前事务的执行器；必须与写操作同事务，否则读到的是别人提交后的状态
   * @param target - `#resolveQueryCacheTarget` 解析出的表名/列名视图
   * @param ids - 要读的主键
   * @returns id → 行；表里没有的 id 不出现在结果里
   *
   * @remarks
   * 触发器被摘掉后，写前写后各调一次就是实体级事件的全部素材：写前那次是 `inversePatch`，
   * 写后那次是 `patch`。`upsertMany` 还靠「id 在不在写前的结果里」区分 INSERT 与 UPDATE ——
   * UPSERT 语句本身不告诉调用方它走的是插入还是更新。
   *
   * 走 `getEntityObjectFromResult` 而不是直接拿裸行：一来加密列在库里是 TEXT 信封，
   * 原样塞进事件等于把密文交给 QueryManager/UI（SQLC-011 同款）；二来事件的 patch 最终会被
   * `Object.assign` 到实体上，不解码就等于把 SQLite 的存储形态（日期是字符串）钉进实体。
   *
   * metadata 查不到时直接返回空 Map：那条路径上调用方传的是物理表名，没有元数据就
   * 既解不了行也填不出事件的 namespace/entity，与 `#writeQueryCacheRows` 的回退同口径。
   */
  async #readQueryCacheRowImages(
    executor: SqliteTransactionExecutor,
    target: QueryCacheTarget,
    ids: string[]
  ): Promise<QueryCacheRowImages> {
    const images = new Map<string, QueryCacheRowImage>();
    const { metadata, tableName, idColumn } = target;
    if (!metadata) return images;

    const idColumnSql = quote_sql_identifier(idColumn);
    for (const idsChunk of chunkBySqliteBindLimit(ids)) {
      const sql = generate_sql({
        tableName,
        where: `${idColumnSql} IN (${idsChunk.map(() => '?').join(', ')})`,
        metadata
      });
      const { columns, rows } = await executor.query(sql, idsChunk);
      await this.#collectRowImages(images, metadata, columns, rows);
    }
    return images;
  }

  /**
   * 把一批结果行解成实体形状的快照，按 id 收进 `target`。
   *
   * @param target - 收集容器
   * @param metadata - 目标实体的元数据
   * @param columns - 结果集列名
   * @param rows - 结果集行；`RawQueryResult` 为跨适配器可移植把单元格声明成 `unknown`，
   *   而这里的行只可能来自本适配器发出的 SQLite 查询，因此在此收窄
   */
  async #collectRowImages(
    target: Map<string, QueryCacheRowImage>,
    metadata: EntityMetadata,
    columns: string[],
    rows: readonly unknown[][]
  ): Promise<void> {
    for (const row of rows) {
      const image = await getEntityObjectFromResult<QueryCacheRowImage>(
        metadata,
        columns,
        row as SQLiteCompatibleType[],
        this.encryptionContext
      );
      target.set(String(image['id']), image);
    }
  }

  /**
   * 把刚写下去的行同步回 identity cache 中**已存在**的实例。
   *
   * @remarks
   * `upsertMany` 是绕开仓储的裸 SQL 写（QueryCache 的拉取落地路径），因此它不像
   * `saveMany` / `mutations` 那样自带缓存维护。少了这一步的后果是**静默**的：
   * 远端更新确实落进了表，但调用方手里那个实体实例仍停在旧值 —— `SqliteRepository.find`
   * 走 `addQueryCache(result)`（`forcedUpdate = false`），命中缓存时只刷新计算属性，
   * 不会把列值盖回实例。于是「查询照常返回，只是内容停在第一次同步的那一刻」。
   *
   * 只回查**已被物化**的 id：没进过缓存的行本来就会在下次 `find` 时按新数据创建实例，
   * 多查一遍纯属浪费（首次同步的冷路径正是全部未缓存，此时一条 SQL 都不发）。
   * 合并语义用 `mergeExternalChanges`：本地有未保存改动时保留改动、只更新 origin，
   * 与 `findByRowIds(forceRefresh)` 的外部变更合并保持一致。
   */
  async #refreshQueryCacheEntities(target: QueryCacheTarget, ids: string[]): Promise<void> {
    const EntityType = this.#queryCacheEntityType(target);
    if (!EntityType) return;
    const cachedIds = ids.filter(id => this.rx.entityManager.hasEntityRef(EntityType, id));
    if (cachedIds.length === 0) return;

    const metadata = getEntityMetadata(EntityType);
    const idColumn = quote_sql_identifier(get_primary_key_column(metadata));
    for (const idsChunk of chunkBySqliteBindLimit(cachedIds)) {
      const sql = generate_sql({
        tableName: get_table_name_by_metadata(metadata, this.tableSet),
        where: `${idColumn} IN (${idsChunk.map(() => '?').join(', ')})`,
        metadata
      });
      await transaction_sqlite_result(this, EntityType, await this.readQuery(sql, idsChunk), false, true, true);
    }
  }

  /**
   * 把 QueryCache 传入的**逻辑实体名**解析为物理表名与 `updatedAt` 的实际列名。
   *
   * @remarks
   * 本包所有物理表名都由表名解析器（`table-name-resolver.ts`）给出，形如 `<命名空间>$<表名>`，
   * 而 `QueryCacheEngine` 传进来的是逻辑实体名（如 `'Todo'`）。直接把它当表名用，
   * 真机执行必然 `no such table: Todo`。`updatedAt` 同理要经 `propertyMap` 映射，
   * 否则自定义 `columnName` 的实体会再次失败。与 PGlite 适配器的同名方法保持一致。
   *
   * metadata 查不到时按原名回退（调用方可能直接传物理表名），不擅自拼 namespace 前缀。
   *
   * `columnNames` 是「这张表认得的列」的全集，兼作 `upsertMany` 的白名单，因此它的
   * 键集必须与 `create_table_sql` 建出来的列一一对应：属性列 + 有物理列的关系列
   * （`ONE_TO_ONE` / `MANY_TO_ONE`），逻辑名与物理列名都收进来 —— 远端两种口径都可能发。
   */
  #resolveQueryCacheTarget(entityName: string): QueryCacheTarget {
    const separator = entityName.indexOf(':');
    const namespace = separator < 0 ? 'public' : entityName.slice(0, separator);
    const name = separator < 0 ? entityName : entityName.slice(separator + 1);
    const metadata = this.rx.schemaManager.getEntityMetadata(name, namespace);
    if (!metadata) {
      return {
        tableName: entityName,
        idColumn: 'id',
        updatedAtColumn: 'updatedAt',
        columnNames: new Map(),
        metadata: undefined
      };
    }
    const idColumn = metadata.propertyMap?.get('id')?.columnName ?? 'id';
    const updatedAtColumn = metadata.propertyMap?.get('updatedAt')?.columnName ?? 'updatedAt';
    return {
      metadata,
      idColumn,
      updatedAtColumn,
      tableName: get_table_name_by_metadata(metadata, this.tableSet),
      columnNames: query_cache_column_names(metadata, idColumn, updatedAtColumn)
    };
  }

  /**
   * 按 `#resolveQueryCacheTarget` 已解析的命名空间找实体类。直接拿 QueryCache 传入的
   * `shop:Todo` 去 `public` 下查必然落空，写后的实例缓存维护会被静默跳过（RV-061）。
   */
  #queryCacheEntityType(target: QueryCacheTarget): EntityType | undefined {
    if (!target.metadata) return undefined;
    return this.rx.schemaManager.getEntityType(target.metadata.name, target.metadata.namespace);
  }

  #initEncryption(): void {
    let hasEncryptedColumns = false;
    const entities = this.rx.config.entities ?? [];
    for (const EntityType of entities) {
      const metadata = getEntityMetadata(EntityType);
      validateEncryptedPropertyMetadata(metadata);
      if (metadata.encryptedPropertyMap && metadata.encryptedPropertyMap.size > 0) {
        hasEncryptedColumns = true;
      }
    }
    if (hasEncryptedColumns && !this.#keyring) {
      this.#keyring = createKeyring({
        namespace: this.rx.config.dbName,
        storage: new SqliteCoreKeyringStorage(this)
      });
    }
  }

  #noEncryptedColumnsError(method: string): EncryptedConfigurationError {
    return new EncryptedConfigurationError({
      code: 'no_encrypted_columns',
      message: `adapter.encryption.${method} called but no entity declares an encrypted column`
    });
  }

  /**
   * 没连着时读一次库：存储不在就交回 `missing`，在的话临时开一条连接读完关掉。
   *
   * @param read - 在临时连接上做的只读工作
   * @param missing - 存储不在时的结果
   * @returns `read` 的结果，或 `missing`
   */
  async #readDetached<T>(read: (client: SqliteClientLike) => Promise<T>, missing: T): Promise<T> {
    if (!(await this.storageExists())) return missing;
    const client = await this.createClient();
    try {
      return await read(client);
    } finally {
      // 与断开同一个收尾：关掉连接，再放掉 Comlink 代理，Worker 传输才允许下一次连接租用它
      await this.#closeClient(client);
      releaseComlinkProxy(client);
    }
  }

  /**
   * 宿主版本门槛（US-030 AC#7）：`SELECT sqlite_version()` 只查一次，低于门槛
   * fail-fast 点名实际版本、门槛与声明了存储约束的实体。只在有实体声明存储约束（checks /
   * 条件唯一 where / exclusions / 生成列 / 高级索引）时生效——一项都不用的应用不被旧宿主拦在门外。
   * 区间排他的触发器消息要带冲突区间，靠的正是 `RAISE()` 接受表达式（3.47.0 起）。
   */
  async #assert_sqlite_host_version(client: SqliteClientLike): Promise<void> {
    if (this.#sqlite_host_version_checked) return;
    const declaring = this.rx.config.entities
      .map(entity => getEntityStorageMetadata(this.rx, entity))
      .filter(declaresStorageConstraints)
      .map(metadata => metadata.name);
    if (declaring.length === 0) return;
    const result = await client.execute('SELECT sqlite_version() AS version');
    const version = String(result.results[0]?.rows[0]?.[0] ?? '');
    assertSqliteHostVersion(version, declaring);
    this.#sqlite_host_version_checked = true;
  }

  #client(): Promise<SqliteClientLike> {
    if (!this.#client_promise) {
      this.#client_promise = (async () => {
        let client: SqliteClientLike | undefined;
        try {
          await this.#acquireStorageLock();
          client = this.#adopted_client ?? (await this.createClient());
          this.#adopted_client = undefined;
          await this.#assertNoRestoreMarker(client);
          await this.#ensureClientEventListeners(client);
          this.#cached_client = client;
          return client;
        } catch (err) {
          this.#cached_client = undefined;
          this.#listeners_registered = false;
          await this.#releaseStorageLock();
          if (client) {
            try {
              await this.#closeClient(client);
            } catch {
              // 忽略清理错误，保留原始失败信息
            }
          }
          this.#client_promise = undefined;
          throw err;
        }
      })();
    }
    return this.#client_promise;
  }

  /**
   * 不用了的客户端：共用的交还本适配器那一份（别的标签页还连着），独占的整个关掉。
   *
   * @param client - 要放下的客户端
   */
  async #closeClient(client: SqliteClientLike): Promise<void> {
    if (this.sharedClientLockName() === undefined) return client.disconnect();
    if (!client.release) {
      throw new AiaoRxAdapterSqliteError(
        `Adapter "${this.name}" shares its client but the client cannot release a holder`
      );
    }
    await client.release(this.clientOwner);
  }

  /**
   * 排一个任务进本适配器的串行队列；客户端被多个标签页共用时，任务另在跨标签页的锁里跑。
   *
   * @param task - 要串行执行的工作
   * @returns 任务的结果
   */
  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    return this.#queue.addTask(() => this.#withSharedClientLock(task));
  }

  /**
   * 在跨标签页的锁里跑一个任务（US-314 B2.3b）；客户端不共用时直接跑。
   *
   * @param task - 要跑的工作
   * @returns 任务的结果
   * @throws {@link AiaoRxAdapterSqliteError} 客户端共用、环境里却没有 Web Locks
   *
   * @remarks
   * 拿到锁先回滚死掉的标签页留下的事务：它的语句已经送到共用的连接上，`COMMIT` / `ROLLBACK` 再也不会来，
   * 而它拿的锁随标签页一起放开了。只能在锁里查——锁外查到的「事务开着」可能是别的标签页正在跑的事务。
   */
  async #withSharedClientLock<T>(task: () => Promise<T>): Promise<T> {
    const lockName = this.sharedClientLockName();
    if (lockName === undefined) return task();
    if (typeof navigator === 'undefined' || !navigator.locks) {
      throw new AiaoRxAdapterSqliteError(
        `Adapter "${this.name}" shares its client across tabs, which needs the Web Locks API (navigator.locks) to serialize transactions`
      );
    }
    return navigator.locks.request(lockName, async () => {
      const client = await this.#client();
      if (await client.rollbackOrphanTransaction?.()) {
        console.warn(
          `[rx-adapter-sqlite-core] ${this.name}: rolled back a transaction left open on the shared connection`
        );
      }
      return task();
    });
  }

  #supportedBackupStorage(operation: string): SqliteSupportedBackupStorage {
    const storage = this.backupStorage();
    if (storage.kind !== 'unsupported') return storage;
    throw new AiaoRxBackupError(
      'unsupported_combination',
      `SQLite ${operation} is not supported by "${this.name}" with ${storage.field} = ${storage.actual}`,
      { details: { field: storage.field, actual: storage.actual } }
    );
  }

  #assertRestoreIdle(): void {
    if (!this.#restoring && !this.#client_promise && !this.#adopted_client) return;
    throw new AiaoRxBackupError('target_busy', `Adapter "${this.name}" is already connected or restoring`, {
      details: { field: 'adapter', actual: this.name }
    });
  }

  #restoreInput(storage: SqliteSupportedBackupStorage): SqliteRestoreInput {
    return {
      rx: this.rx,
      adapterName: this.name,
      storage,
      createClient: () => this.createRestoreTargetClient(),
      shadowTablesWritable: this.shadowTablesWritable()
    };
  }

  /**
   * 连接持久化存储前取共享锁：恢复与清理要的是独占锁，拿不到共享锁说明正在恢复。
   * 没有 Web Locks 的环境本就不支持持久化恢复，也就没有要挡的操作。
   */
  async #acquireStorageLock(): Promise<void> {
    if (this.#restoring) {
      throw new AiaoRxBackupError('restore_in_progress', `Adapter "${this.name}" is restoring`, {
        details: { field: 'adapter', actual: this.name }
      });
    }
    const storage = this.backupStorage();
    if (this.#storage_lock || storage.kind !== 'persistent' || !hasAiaoRxBackupWebLocks()) return;
    const lock = await tryAcquireAiaoRxBackupLock(sqliteStorageLockName(storage.storageKey), 'shared');
    if (!lock) {
      throw new AiaoRxBackupError('restore_in_progress', `SQLite storage "${storage.storageKey}" is being restored`, {
        details: { field: 'storage', actual: storage.storageKey }
      });
    }
    this.#storage_lock = lock;
  }

  async #releaseStorageLock(): Promise<void> {
    const lock = this.#storage_lock;
    this.#storage_lock = undefined;
    await lock?.release();
  }

  /** 恢复中途被打断的库留着标记表，不能被当成正常库打开，更不能被引导链路在上面建表掩盖。 */
  async #assertNoRestoreMarker(client: SqliteClientLike): Promise<void> {
    const storage = this.backupStorage();
    if (storage.kind !== 'persistent' || !(await hasSqliteRestoreMarker(openingReader(client)))) return;
    throw new AiaoRxBackupError(
      'restore_incomplete',
      `A previous restore into "${storage.storageKey}" did not finish; call cleanupIncompleteRestore()`,
      { details: { field: 'storage', actual: storage.storageKey } }
    );
  }

  async #releaseAdoptedClient(): Promise<void> {
    const client = this.#adopted_client;
    this.#adopted_client = undefined;
    if (!client) return;
    // 没被接管的内存库随之丢弃，关闭失败不改变结论；吞掉它，别让它盖住 disconnect() 自身的清理
    await client.disconnect().catch(() => undefined);
    releaseComlinkProxy(client);
  }

  async #internal_exec(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    const client = await this.#client();
    return await client.execute(sql, bindings);
  }

  /**
   * 在独占事务里跑一段系统迁移：开事务、提交，失败回滚；回滚本身失败则作废连接。
   *
   * @param client - 当前客户端
   * @param work - 事务里要做的事
   * @throws {@link AiaoRxSystemMigrationLockError} 退避用尽或到总时限仍拿不到独占锁时（一行未动）
   *
   * @remarks
   * 每次开库都要走这里，开事务撞上别的连接占着的锁时退避重来（US-249）：`BEGIN EXCLUSIVE` 没拿到锁就没有事务，重发即可。
   * 提交不用：独占锁开事务时已经拿到。
   *
   * 调用方必须已经在 `#enqueue` 的任务里：这里不再排队。{@link migrateSystemSchema} 与
   * {@link upgradeLegacySystemNames} 共用这一份收尾，两条系统迁移对「回滚失败」的处置不会分叉。
   */
  async #inSystemMigrationTransaction(client: SqliteClientLike, work: () => Promise<void>): Promise<void> {
    let transactionStarted = false;
    let committed = false;
    try {
      const beginSql = (await client.beginSystemMigrationTransactionSql?.()) ?? 'BEGIN EXCLUSIVE;';
      try {
        await retryWhileSqliteBusy(() => client.execute(beginSql));
        transactionStarted = true;
      } catch (cause) {
        throw new AiaoRxSystemMigrationLockError(cause);
      }
      await work();
      await client.execute('COMMIT;');
      committed = true;
    } catch (error) {
      if (transactionStarted && !committed) {
        try {
          await client.execute('ROLLBACK;');
        } catch (rollbackError) {
          console.error('[rx-adapter-sqlite-core] system migration ROLLBACK failed:', rollbackError);
          await this.#invalidateClient(client).catch(disconnectError => {
            console.error('[rx-adapter-sqlite-core] failed to discard system migration client:', disconnectError);
          });
        }
      }
      throw error;
    }
  }

  async #invalidateClient(client: SqliteClientLike): Promise<void> {
    this.#is_disconnected = true;
    this.#cached_client = undefined;
    this.#client_promise = undefined;
    this.#listeners_registered = false;
    await this.#closeClient(client);
  }

  // query() 的实际执行体：client → execute。
  // 这里**不再** await rx.connect()：该等待已上移到 query()/transaction() 的入队之前
  // （见 ready()）。留在这里等价于在队列临界区内等待，会复现首装死锁。
  async #exec(sql: string, bindings?: SQLiteCompatibleType[]): Promise<SqliteResult> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    const client = await this.#client();
    return client.execute(sql, bindings);
  }

  /**
   * 记日志的事务在序幕里装上的触发器：开头一份带本事务 ID（变更日志按事务归组），收尾一份不带、装回常态；不记日志时都是空串。
   *
   * @param executor - 本事务的执行器（读当前分支必须经它，见下）
   * @param transactionLog - 是否记变更日志
   */
  async #transaction_log_triggers(
    executor: SqliteTransactionExecutor,
    transactionLog: boolean
  ): Promise<{ log_begin: string; log_commit: string }> {
    if (!transactionLog) return { log_begin: '', log_commit: '' };
    const transactionId = uuid();
    // 当前分支必须在 BEGIN 之后、在本事务里读（readCurrentBranchId 的契约）。先读后 BEGIN 时，
    // 同一个库文件的另一条连接可以在两步之间切走分支并提交：这次写入被永久记进旧分支，
    // 收尾还把旧分支的触发器装回去；BEGIN IMMEDIATE 的写锁护不到锁前的那次读。
    // 回退成延迟 `BEGIN;` 的客户端同样成立：事务内这次读开启读事务——回滚日志模式下持 SHARED 锁，
    // 别的连接提交不了；WAL 模式下别的连接若在本事务快照之后提交，本事务第一次写会以 `SQLITE_BUSY`
    // （快照过期）失败，不会写进旧分支。
    //
    // 这次读**必须**经 executor。`versionManager.getCurrentBranch()` 走
    // `branchRepository.find()` → `adapter.query()`，而本函数已经跑在 `#queue.addTask`
    // 的事务任务里（并发度 1）—— 翻转后 `query()` 一律重新入队，会排在自己身后永久挂起。
    // 而 `transactionLog` 默认 true，于是**每一个默认事务**都会挂，不是边缘场景。
    // 绊线门禁：`rx-adapter-sqlite-wasm/src/__tests__/transaction-log-prelude.spec.ts`。
    // 读失败走下面的回滚：事务此刻已开。
    const currentBranchId = await read_current_branch_id(executor, this.tableSet);
    return {
      log_begin: generate_table_set_trigger_sql(this, this.tableSet, currentBranchId, transactionId),
      log_commit: generate_table_set_trigger_sql(this, this.tableSet, currentBranchId)
    };
  }

  async #read_transaction(fun: TransactionFun): Promise<unknown> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    await this.ready(); // 与 transaction() 同口径：就绪等待必须在入队之前
    return this.#enqueue(() => this.#run_transaction(fun, false, 'read'));
  }

  // transaction() 与 runInReadTransaction() 的实际执行体，由 #queue 串行调度（见 transaction() 注释）。
  async #run_transaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean,
    mode: 'write' | 'read' | 'upgrade' = 'write'
  ): Promise<Awaited<ReturnType<T>>> {
    if (this.#is_disconnected) {
      throw new AiaoRxAdapterSqliteError('Adapter is disconnected', { code: 'adapter_disconnected' });
    }
    // 同 #exec：就绪等待已上移到 transaction() 的入队之前，不能留在临界区内
    const client = await this.#client();
    let transactionMayBeActive = false;
    let bodyStarted = false;
    let committed = false;
    let executor: SqliteTransactionExecutor | undefined;

    // 事务事件带上本次事务的身份（RXD-062）。此前用的是三个模块级单例事件，AiaoRx 侧
    // 只能靠一个全局深度计数认亲：两个适配器并发 BEGIN 会被当成嵌套，其中一个回滚就
    // 清空了另一个的挂起队列。身份必须在 BEGIN 之前定好，且 BEGIN/COMMIT/ROLLBACK 同用一个。
    const transactionEventId = uuid();

    let log_commit: string;
    try {
      this.rx.dispatchEvent(new TransactionBeginEvent(transactionEventId));

      executor = new SqliteTransactionExecutor(this, client, uuid());

      // 只读的事务与封成只读之后（只读检出位，US-313）开延迟事务：`BEGIN IMMEDIATE` 要拿写锁，`query_only` 下连读事务都开不了
      const deferred = mode === 'read' || this.#read_only_sealed;
      const beginSql = deferred ? 'BEGIN;' : ((await client.beginTransactionSql?.()) ?? 'BEGIN;');
      // 序幕撞上同一个库文件另一条连接的写锁时回滚、退避重来（见 SqliteBusyBackoff）：此刻事务体还没执行、一行没写
      const backoff = new SqliteBusyBackoff();
      for (;;) {
        backoff.begin();
        try {
          await client.execute(beginSql);
          transactionMayBeActive = true;
          await client.execute(mode === 'read' ? OPEN_SNAPSHOT_SQL : 'PRAGMA defer_foreign_keys = ON;');
          if (mode === 'upgrade') await client.execute(TAKE_WRITE_LOCK_SQL);
          const triggers = await this.#transaction_log_triggers(executor, transactionLog);
          log_commit = triggers.log_commit;
          if (triggers.log_begin) await client.execute(triggers.log_begin);
          break;
        } catch (error: unknown) {
          if (!isSqliteBusy(error)) throw error;
          const delay = backoff.next(error);
          if (delay === undefined) throw this.transactionBusyError(error);
          if (transactionMayBeActive) await client.execute('ROLLBACK');
          transactionMayBeActive = false;
          await new Promise(resolve => setTimeout(resolve, delay));
        }
      }

      // 传 executor 而非裸 client：持有它才算「在本事务内」。executor 保留 execute() 透传，
      // 既有的 `transaction(async tx => tx.execute(sql))` 写法不受影响。
      bodyStarted = true;
      const result = await transactionFun(executor);
      // 收尾装回触发器与 COMMIT 分开发：装触发器那批自己报忙时不接着发 COMMIT，照原错误回滚
      if (log_commit) await client.execute(log_commit);
      await this.#commit_with_busy_retry(client);
      committed = true;
      // 提交已成功落库，事务到此结束。监听器抛错属于监听器自身的缺陷，就地记录并继续 ——
      // 让它冒泡会触发下面的 ROLLBACK、并把已提交的事务报成失败（与 sqlite-wasm
      // 的 #dispatch_group 同一策略）。
      try {
        this.rx.dispatchEvent(new TransactionCommitEvent(transactionEventId));
      } catch (listenerError) {
        console.error('[rx-adapter-sqlite-core] TRANSACTION_COMMIT listener threw:', listenerError);
      }
      return result as Awaited<ReturnType<T>>;
    } catch (error: unknown) {
      // 必须带 !committed：COMMIT 之后再发 ROLLBACK 无事务可回滚，只会留下一行误导性日志
      if (transactionMayBeActive && !committed) {
        await this.#rollback_after_error(client, bodyStarted);
      }
      if (!committed) {
        try {
          this.rx.dispatchEvent(new TransactionRollbackEvent(transactionEventId));
        } catch (listenerError) {
          console.error('[rx-adapter-sqlite-core] TRANSACTION_ROLLBACK listener threw:', listenerError);
        }
      }
      // 事务体的错误**原样**冒泡。包装成 AiaoRxAdapterSqliteError 只保下文案，原型、`code`
      // 与 stack 一并丢掉：调用方再也 `instanceof` 不到自己抛的领域错误，只能拿字符串匹配
      // 错误消息。而 PGlite 那一端是原样抛的——同一段业务代码在两个后端上要走不同的 catch
      // 分支，这正是 workingTreeCommitConformanceSuite 存在的理由。
      //
      // 驱动层的 SQL 错误不靠这里补类型：executeHelper 在 client 层就已经包成了
      // AiaoRxAdapterSqliteError，再包一层只是把 cause 链拉长。
      //
      // 非 Error 拒绝（`Promise.reject('...')`）仍归一成 Error：调用方至少要拿到一个有
      // message、有 stack 的东西，而不是一个裸字符串。
      if (error instanceof Error) throw error;
      throw new AiaoRxAdapterSqliteError('Transaction Error', { cause: error });
    } finally {
      // executor 必须自持状态并在这里翻成终态：逃逸出事务体后再使用它要能立刻抛错，
      // 而不是静默落到一个已提交/已回滚的连接上继续写。
      executor?.settle(committed ? 'committed' : 'rolled-back');
      if (executor) this.settleRepositoryTransaction(executor, committed);
    }
  }

  /**
   * 事务失败后回滚；回滚也失败时关掉这条连接。
   *
   * @remarks
   * 事务体还没执行、`ROLLBACK` 又报没有进行中的事务时留着连接：一行没写，事务也已经结束。
   * 只读事务的第一次读在 `BEGIN;` 之后，读盘出错会走到这里；关掉连接的话，一次后台回查失败就让之后的读写全部报已断开。
   * 事务体执行过就不能这样判断：自动回滚之后的语句可能已经在事务之外生效。
   */
  async #rollback_after_error(client: SqliteClientLike, bodyStarted: boolean): Promise<void> {
    try {
      await client.execute('ROLLBACK');
    } catch (rollbackError) {
      if (!bodyStarted && isAlreadyRolledBack(rollbackError)) return;
      console.error('[rx-adapter-sqlite-core] ROLLBACK failed after transaction error:', rollbackError);
      await this.#invalidateClient(client).catch((disconnectError: unknown) =>
        console.error('[rx-adapter-sqlite-core] Failed to discard client after ROLLBACK failure:', disconnectError)
      );
    }
  }

  /**
   * 提交写事务；撞上写锁（`SQLITE_BUSY`）时用 {@link retryWhileSqliteBusy} 退避，只重发 `COMMIT`（US-249）。
   *
   * @param client - 事务所在的客户端（事务已开、事务体与收尾触发器都已执行）
   * @throws 退避用尽或到总时限时抛 {@link AiaoRxAdapterSqliteBase.transactionBusyError} 交回的错误；不是忙的错误原样抛出
   *
   * @remarks
   * SQLite 的 `COMMIT` 报 `SQLITE_BUSY` 时事务仍开着，重发 `COMMIT` 即可，事务体不重跑。
   * 主线程 IndexedDB 的跨连接锁等待有上限，主线程被长任务占住时，提交要的独占门锁会在上限之后才回调，`COMMIT` 因此报忙。
   * 抛错之后由调用方回滚：事务仍开着，`ROLLBACK` 有事务可回滚。
   */
  async #commit_with_busy_retry(client: SqliteClientLike): Promise<void> {
    try {
      await retryWhileSqliteBusy(() => client.execute('COMMIT;'));
    } catch (error: unknown) {
      throw isSqliteBusy(error) ? this.transactionBusyError(error) : error;
    }
  }

  async #ensureClientEventListeners(client: SqliteClientLike): Promise<void> {
    if (this.#listeners_registered || this.#is_disconnected) {
      return;
    }

    try {
      await client.addEventListener(SQLiteChangeType.SQLITE_INSERT, this.#sqlite_change_handler, this.clientOwner);
      await client.addEventListener(SQLiteChangeType.SQLITE_UPDATE, this.#sqlite_change_handler, this.clientOwner);
      await client.addEventListener(SQLiteChangeType.SQLITE_DELETE, this.#sqlite_change_handler, this.clientOwner);
      this.#listeners_registered = true;
    } catch (err) {
      throw new AiaoRxAdapterSqliteError('Failed to register SQLite change listeners', { cause: err });
    }
  }

  async #waitForChangeTasks(): Promise<void> {
    while (this.#change_tasks.size > 0) {
      await Promise.allSettled([...this.#change_tasks]);
    }
  }

  async #discoverTableNames(client: Pick<SqliteClientLike, 'execute'>): Promise<void> {
    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    const names = tables.results.flatMap(result => result.rows).map(row => String(row[0]));
    for (const name of names) this.#knownTableNames.add(name);
  }

  async #queryWithCurrentTableNames(executor: TransactionExecutor, sql: string, params?: unknown[]) {
    if (this.workingTreeCaptureHook && !this.#read_only_sealed) {
      await this.#discoverTableNames(executor as SqliteTransactionExecutor);
    }
    return gateRawWrite(sql, this.workingTreeRawWriteContext, () => executor.query(sql, params));
  }

  #get_row_id_cache_map<T extends EntityType>(EntityType: T) {
    let map = this.#row_id_map.get(EntityType);
    if (!map) {
      map = new Map();
      this.#row_id_map.set(EntityType, map);
    }
    return map;
  }
}
