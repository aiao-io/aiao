import type { EntityMetadata, EntityType } from '@aiao/rx';
import {
  ACTIVE_BRANCH_KEY,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxMigration,
  AiaoRxSync,
  AiaoRxSystemMigrationLockError,
  AmbiguousActiveBranchError,
  assertSupportedAiaoRxSystemVersions,
  getAiaoRxSystemVersionState,
  getEntityMetadata,
  isCurrentAiaoRxSystemVersion,
  MAIN_BRANCH_ID,
  RX_CHANGE_CODEC_WATERMARK,
  RX_CHANGE_CODEC_WATERMARK_PREFIX,
  RX_SYSTEM_SCHEMA_WATERMARK,
  RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
  WorktreeBranchHeldError,
  WorktreeTableSet
} from '@aiao/rx';
import { AsyncQueueExecutor } from '@aiao/utils';
import {
  AiaoRxAdapterPGliteError,
  aiaoRxColumnTypeToPGliteType,
  aiaoRxColumnTypeToPGliteTypeIndexName,
  type EncryptionContext,
  getTableColumnIndexName,
  quoteIdentifier
} from '../pglite.utils.js';
import type { IPGliteClient } from '../PGliteClient.js';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import { readEntityColumns } from '../table/read-entity-columns.js';
import { remove_trigger_sql } from '../table/remove_trigger_sql.js';
import generate_trigger_sql from '../table/trigger_sql.js';

type SystemMigrationOutcome = 'current' | 'migrated' | 'storage-peer';

/** 系统 schema 迁移宿主。 */
export interface SystemSchemaMigrationHost {
  readonly entities: readonly EntityType[];
  readonly encryptionContext: EncryptionContext;
  readonly queue: AsyncQueueExecutor;
  readonly suppressedChangeTables: Set<string>;
  getClient(): Promise<IPGliteClient>;
}

/** 系统模式 7、8 新增的可空日志列；旧行保持为空。 */
const CHANGE_ADDITIONAL_PROPERTY_NAMES = ['rejectedAt', 'rejection', 'tableSetSuffix'] as const;

/** 系统模式 9 新增的可空同步记录列；旧行保持为空，首次同步时绑定。 */
const SYNC_ADDITIONAL_PROPERTY_NAMES = ['remoteBackendId'] as const;

/** 给既有系统表幂等补可空列；日志表的列必须先于变更触发器重建。 */
const ensureAdditionalColumns = async (
  tx: Pick<IPGliteClient, 'query'>,
  metadata: EntityMetadata,
  propertyNames: readonly string[],
  existingTables: ReadonlySet<string>
): Promise<void> => {
  const schemaName = getSchemaName(metadata, WorktreeTableSet.MAIN);
  if (!existingTables.has(`${schemaName}\u0000${metadata.tableName}`)) return;

  const table = getTableNameByMetadata(metadata, WorktreeTableSet.MAIN);
  for (const propertyName of propertyNames) {
    const property = metadata.properties.find(candidate => candidate.name === propertyName);
    if (!property) {
      throw new AiaoRxAdapterPGliteError(`${metadata.name} metadata is missing the "${propertyName}" property.`);
    }
    const columnResult = await tx.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1::text AND table_name = $2::text AND column_name = $3::text`,
      [schemaName, metadata.tableName, property.columnName]
    );
    if (columnResult.rows.length > 0) continue;
    await tx.query(
      `ALTER TABLE ${table} ADD COLUMN ${quoteIdentifier(property.columnName)} ${aiaoRxColumnTypeToPGliteType(property)}`
    );
  }
};

/**
 * 在既有库上补出 `rx_branch.activeKey` 与它那条唯一索引，并把基数收敛到「至多一个 active」。
 *
 * @param tx - 迁移那个事务
 * @param branchMetadata - `AiaoRxBranch` 的元数据
 * @param existingTables - 库里现有的 `namespace\0tableName` 集合
 * @throws {@link AmbiguousActiveBranchError} 库里有多行 `activated` 时；一行都不改，由调用方回滚整条迁移
 * @throws {@link WorktreeBranchHeldError} 主检出位要持有的那一行（停着的分支，零 active 时是 `main`）
 *   在可写检出位手里时；同样一行都不改
 *
 * @remarks
 * 顺序是被两条**相反**的约束夹出来的，不是风格：**先建索引、后回填**。
 *
 * 反过来不行——Postgres 在关系上有未触发的 AFTER 触发器事件时直接拒绝 `CREATE INDEX`
 * （`cannot CREATE INDEX ... because it has pending trigger events`），而 `rx_branch`
 * 带着变更日志触发器，回填那两条 UPDATE 正好会把事件排进队列。
 *
 * 先建索引之所以安全，是因为列要么是这一步刚加的（整列 NULL），要么是随建表语句一起来的
 * ——而建表语句同时产出索引（`unique: true` 在两端都编译成独立的 `CREATE UNIQUE INDEX`），
 * 于是「列在、索引不在且已有重复值」这个组合在正常路径上不可达。真撞上就让它原样炸，
 * 不猜也不补。
 *
 * 回填写成「先清旧哨兵、再点亮」两条语句，而不是一条 `CASE`：唯一索引是**逐行立即**检查的，
 * 把哨兵值从一行搬到另一行会按行处理顺序瞬时自撞。
 *
 * 清的只是**哨兵**，不是所有非空键：这一列上别的非空值是可写检出位的持有键（US-314 B1.2，
 * 口径见 `WorktreeBranchHeldError`），按「非空」清会把检出位手里的分支悄悄放掉。点亮之前先看
 * 目标行在不在可写检出位手里——在的话两边都认为分支是自己的，回填就是在抢，只能整条回滚。
 * 那次读排在建索引之前也无妨：它只读，不往触发器队列里排事件。
 *
 * 两条语句都必须在库态已经正确时**一行都不写**。本步骤不只跑在旧库上：水位线是
 * `migrateSystemSchema()` 最后才写的，所以新库第一次 connect() 同样会走完这里。
 * `rx_branch` 挂着 `pg_notify` 触发器，把同一个值原样写回去一样会 NOTIFY，异步派发成一条
 * `inversePatch: {}` 的裸 `AiaoRxBranch` UPDATE 事件混进调用方的事件流——而且没有任何东西会报错。
 *
 * **零 active 且库里连 `main` 行都没有时，这里什么都不建。** 迁移 0004 的不变量是「新库与
 * 升级库逐字段相同」——一个分支行必须连带 `rx_commit_branch_ref` 与 `rx_working_tree_state`
 * 两行（见 `commit/branch-commit-rows.ts`），而这里是裸 SQL，造不出那两行。凭空插一行
 * `main` 等于亲手制造一个原本不存在的不一致；这种库交给实体层的 `resolve_current_branch`
 * 去建，它走的是能连带写全的那条路。空表本身不违反「至多一个」，索引照建不误。
 *
 * **另一个后端有一份形状相同的 `ensureBranchActiveKey`**
 * （`packages/rx-adapter-sqlite-core/src/AiaoRxAdapterSqliteBase.ts`）。两份没有合一，而
 * 「抽出来」能省的比看上去少：两端的**客户端协议**不同——这一端是 `IPGliteClient.query`，
 * 回 `{ rows }`、绑 `$1::text`、探 `information_schema.columns`；sqlite 侧是
 * `SqliteClientLike.execute`，回 `{ results: [{ rows }] }`（要 `flatMap` 摊平）、绑 `?`、
 * 探 `sqlite_master`。加上 `ALTER TABLE` 的列类型与索引 DDL 各自方言，抽完剩下的只有
 * 「探列 → 补列 → 数 active → 建索引 → 两条 UPDATE」这个骨架，真正的语句仍旧两端各一份。
 * 顺延记录见 `requirements/roadmap.md` 的「epic-006 评审顺延的架构项」。
 *
 * 在那之前，改动**必须两端同改**：这一步是 `activeKey` 唯一约束在既有库上的唯一来源
 * （口径见 `packages/rx/src/system/branch.ts` 的 `AiaoRxBranch` @remarks），一端漏改就意味着
 * 换个后端打开同一个库，「至多一条激活分支」不再成立。
 */
const ensureBranchActiveKey = async (
  tx: Pick<IPGliteClient, 'query'>,
  branchMetadata: EntityMetadata,
  existingTables: ReadonlySet<string>
): Promise<void> => {
  if (!existingTables.has(`${getSchemaName(branchMetadata, WorktreeTableSet.MAIN)}\u0000${branchMetadata.tableName}`))
    return;

  const activeKeyProperty = branchMetadata.properties.find(property => property.name === 'activeKey');
  if (!activeKeyProperty) {
    throw new AiaoRxAdapterPGliteError('AiaoRxBranch metadata is missing the "activeKey" property.');
  }
  const branchTable = getTableNameByMetadata(branchMetadata, WorktreeTableSet.MAIN);
  const activeKeyColumn = quoteIdentifier(activeKeyProperty.columnName);

  const columnResult = await tx.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1::text AND table_name = $2::text AND column_name = $3::text`,
    [getSchemaName(branchMetadata, WorktreeTableSet.MAIN), branchMetadata.tableName, activeKeyProperty.columnName]
  );
  if (columnResult.rows.length === 0) {
    // 列类型走与建表同一个 helper：新库与升级库的形状必须逐字节一致，各写一份字面量
    // 不会有编译错误，只会让两条路径悄悄分叉。
    await tx.query(
      `ALTER TABLE ${branchTable} ADD COLUMN ${activeKeyColumn} ${aiaoRxColumnTypeToPGliteType(activeKeyProperty)}`
    );
  }

  const activeResult = await tx.query<{ id: string }>(
    `SELECT "id" FROM ${branchTable} WHERE "activated" IS TRUE ORDER BY "id"`
  );
  if (activeResult.rows.length > 1) {
    throw new AmbiguousActiveBranchError(activeResult.rows.map(row => row.id));
  }

  const activeBranchId = activeResult.rows[0]?.id;
  // 主检出位要持有的那一行：停着的那条；零 active 时是恢复目标 main（行不在也照问，读出来是空）。
  const holdingBranchId = activeBranchId ?? MAIN_BRANCH_ID;
  const holderResult = await tx.query<{ holderKey: unknown }>(
    `SELECT ${activeKeyColumn} AS "holderKey" FROM ${branchTable} WHERE "id" = $1::text`,
    [holdingBranchId]
  );
  const holderKey = holderResult.rows[0]?.holderKey;
  WorktreeBranchHeldError.throwIfHeld(holdingBranchId, typeof holderKey === 'string' ? holderKey : null);

  await tx.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(
      getTableColumnIndexName(branchMetadata, activeKeyProperty)
    )} ON ${branchTable}(${activeKeyColumn} ${aiaoRxColumnTypeToPGliteTypeIndexName(activeKeyProperty)})`
  );

  // 两条 UPDATE 都带着「已经对了就别碰」的谓词。清空那条顺便把目标行排除在外——它本来就要被
  // 点亮，先清再写等于凭空重写一次。排除它不会削弱两条语句拆开的初衷：哨兵值从 A 行搬到 B 行时
  // A 仍在清空范围内，索引照样不会瞬时自撞。
  await tx.query(
    `UPDATE ${branchTable} SET ${activeKeyColumn} = NULL
     WHERE ${activeKeyColumn} = $1::text AND "id" <> $2::text`,
    [ACTIVE_BRANCH_KEY, holdingBranchId]
  );

  if (activeBranchId !== undefined) {
    // 持有键在上面已经拒了，目标行的键此刻只会是 NULL 或哨兵：`IS NULL` 就是「还没回填」。
    await tx.query(
      `UPDATE ${branchTable} SET ${activeKeyColumn} = $1::text
       WHERE "id" = $2::text AND ${activeKeyColumn} IS NULL`,
      [ACTIVE_BRANCH_KEY, activeBranchId]
    );
    return;
  }
  // 零 active 这一支不需要守卫：`activated` 此刻必然为假（否则不会走到这里），这条 UPDATE
  // 一定是真变更。
  await tx.query(`UPDATE ${branchTable} SET "activated" = TRUE, ${activeKeyColumn} = $1::text WHERE "id" = $2::text`, [
    ACTIVE_BRANCH_KEY,
    MAIN_BRANCH_ID
  ]);
};

/**
 * 系统迁移给每一套现存的影子表集按持有分支重建变更触发器（US-314 B1.3）。
 *
 * @param tx - 迁移那个事务
 * @param host - 实体清单与加密上下文
 * @param branchMetadata - `AiaoRxBranch` 的元数据
 * @param existingTables - 库里现有的 `schema\0tableName` 集合
 * @throws {@link AiaoRxAdapterPGliteError} 分支表上有认不出的持有键时；一行都不改，由调用方回滚整条迁移
 *
 * @remarks
 * 主表集的触发器在前面按主检出位的分支重建；影子表集的触发器同样是旧形状，要按各自的持有分支重建。
 * 迁移跑在插件装好之前，读不到检出位登记表，靠的是持有键本身就是表集后缀（`WorktreeTableSet.holderKey`）。
 * 认不出的持有键不跳过：跳过就是让那套表带着旧触发器继续收写入，而且没有任何报错。
 *
 * 成员按物理表认：建出来的成员表才重建，建到一半就中断的表集不会在这里撞「表不存在」。
 * 排在 {@link ensureBranchActiveKey} 之后：持有键所在的列是它补出来的。
 *
 * 与 sqlite 侧 `AiaoRxAdapterSqliteBase.ts` 的同名步骤逐语义对齐，改动两端同改。
 */
const rebuildWorktreeTableSetTriggers = async (
  tx: Pick<IPGliteClient, 'query'>,
  host: SystemSchemaMigrationHost,
  branchMetadata: EntityMetadata,
  existingTables: ReadonlySet<string>
): Promise<void> => {
  if (!existingTables.has(`${getSchemaName(branchMetadata, WorktreeTableSet.MAIN)}\u0000${branchMetadata.tableName}`))
    return;

  const holderResult = await tx.query<{ id: string; activeKey: string }>(
    `SELECT "id", "activeKey" FROM ${getTableNameByMetadata(branchMetadata, WorktreeTableSet.MAIN)}
     WHERE "activeKey" IS NOT NULL AND "activeKey" <> $1::text ORDER BY "id"`,
    [ACTIVE_BRANCH_KEY]
  );
  for (const { id: branchId, activeKey } of holderResult.rows) {
    const suffix = WorktreeTableSet.suffixOfHolderKey(activeKey);
    if (suffix === null) {
      throw new AiaoRxAdapterPGliteError(`分支 ${branchId} 上的持有键 ${activeKey} 认不出是哪一套表`);
    }
    const candidates = WorktreeTableSet.of(suffix, host.entities);
    const members = host.entities.filter(EntityType => {
      const metadata = getEntityMetadata(EntityType);
      return (
        metadata.log !== false &&
        existingTables.has(`${getSchemaName(metadata, candidates)}\u0000${metadata.tableName}`)
      );
    });
    const tableSet = WorktreeTableSet.of(suffix, members);
    const metadatas = members.map(EntityType => getEntityMetadata(EntityType));
    // 这套表还是旧结构：新版本才声明的列不写进触发器
    const tables = await readEntityColumns(tx, tableSet, metadatas);
    for (const [index, metadata] of metadatas.entries()) {
      for (const statement of remove_trigger_sql(metadata, tableSet).split('---STATEMENT_SEPARATOR---')) {
        await tx.query(statement.trim());
      }
      const triggerSql = generate_trigger_sql(metadata, {
        branchId,
        tableSet,
        missingColumns: tables[index]?.missing,
        resolveEntityMetadata: host.encryptionContext.resolveEntityMetadata
      });
      for (const statement of triggerSql.split('---STATEMENT_SEPARATOR---')) {
        await tx.query(statement.trim());
      }
    }
  }
};

/**
 * 把系统表升级到当前水位线。
 *
 * `storage-peer` 在事务回调之后抛 {@link AiaoRxSystemMigrationLockError}：
 * 对端持有同一份持久化存储时不能在本进程改 schema。
 */
export async function migrateSystemSchema(host: SystemSchemaMigrationHost): Promise<void> {
  const client = await host.getClient();
  host.suppressedChangeTables.add('rx_migration');
  try {
    await host.queue.addTask(async () => {
      const outcome = await client.transaction<SystemMigrationOutcome>(async tx => {
        const tableResult = await tx.query<{ table_schema: string; table_name: string }>(
          `SELECT table_schema, table_name
           FROM information_schema.tables
           WHERE table_type = 'BASE TABLE'`
        );
        const existingTables = new Set(tableResult.rows.map(row => `${row.table_schema}\u0000${row.table_name}`));
        const existingMetadata: EntityMetadata[] = [];
        for (const EntityType of host.entities) {
          const metadata = getEntityMetadata(EntityType);
          if (existingTables.has(`${getSchemaName(metadata, WorktreeTableSet.MAIN)}\u0000${metadata.tableName}`)) {
            existingMetadata.push(metadata);
          }
        }

        const migrationMetadata = getEntityMetadata(AiaoRxMigration);
        if (
          !existingTables.has(
            `${getSchemaName(migrationMetadata, WorktreeTableSet.MAIN)}\u0000${migrationMetadata.tableName}`
          )
        ) {
          throw new AiaoRxAdapterPGliteError('AiaoRX system migration table is missing.');
        }

        const migrationTable = getTableNameByMetadata(migrationMetadata, WorktreeTableSet.MAIN);
        const watermarkResult = await tx.query<{ name: string }>(
          `SELECT "name" FROM ${migrationTable}
           WHERE left("name", $1::integer) = $2::text OR left("name", $3::integer) = $4::text`,
          [
            RX_SYSTEM_SCHEMA_WATERMARK_PREFIX.length,
            RX_SYSTEM_SCHEMA_WATERMARK_PREFIX,
            RX_CHANGE_CODEC_WATERMARK_PREFIX.length,
            RX_CHANGE_CODEC_WATERMARK_PREFIX
          ]
        );
        const state = getAiaoRxSystemVersionState(watermarkResult.rows.map(row => row.name));
        assertSupportedAiaoRxSystemVersions(state);
        if (isCurrentAiaoRxSystemVersion(state)) return 'current';

        if (client.hasStoragePeer?.() === true) return 'storage-peer';

        try {
          await tx.query(
            `LOCK TABLE ${existingMetadata.map(metadata => getTableNameByMetadata(metadata, WorktreeTableSet.MAIN)).join(', ')} IN ACCESS EXCLUSIVE MODE NOWAIT`
          );
        } catch (cause) {
          throw new AiaoRxSystemMigrationLockError(cause);
        }

        const changeMetadata = getEntityMetadata(AiaoRxChange);
        await ensureAdditionalColumns(tx, changeMetadata, CHANGE_ADDITIONAL_PROPERTY_NAMES, existingTables);
        await ensureAdditionalColumns(
          tx,
          getEntityMetadata(AiaoRxSync),
          SYNC_ADDITIONAL_PROPERTY_NAMES,
          existingTables
        );
        const branchMetadata = getEntityMetadata(AiaoRxBranch);
        let activeBranchId: string = MAIN_BRANCH_ID;
        if (
          existingTables.has(`${getSchemaName(branchMetadata, WorktreeTableSet.MAIN)}\u0000${branchMetadata.tableName}`)
        ) {
          const branchResult = await tx.query<{ id: string }>(
            `SELECT "id" FROM ${getTableNameByMetadata(branchMetadata, WorktreeTableSet.MAIN)}
             WHERE "activated" IS TRUE LIMIT 1`
          );
          activeBranchId = branchResult.rows[0]?.id ?? activeBranchId;
        }

        const loggedMetadata = existingMetadata.filter(metadata => metadata.log !== false);
        for (const metadata of loggedMetadata) {
          for (const statement of remove_trigger_sql(metadata, WorktreeTableSet.MAIN).split(
            '---STATEMENT_SEPARATOR---'
          )) {
            await tx.query(statement.trim());
          }
        }

        const columnResult = await tx.query<{ data_type: string }>(
          `SELECT data_type FROM information_schema.columns
           WHERE table_schema = $1::text AND table_name = $2::text AND column_name = 'entityId'`,
          [getSchemaName(changeMetadata, WorktreeTableSet.MAIN), changeMetadata.tableName]
        );
        const entityIdType = columnResult.rows[0]?.data_type;
        if (!entityIdType) {
          throw new AiaoRxAdapterPGliteError('AiaoRxChange.entityId column is missing.');
        }
        if (entityIdType !== 'text') {
          if (entityIdType !== 'uuid' && entityIdType !== 'character varying') {
            throw new AiaoRxAdapterPGliteError(`Unsupported legacy AiaoRxChange.entityId column type: ${entityIdType}`);
          }
          const changeTable = getTableNameByMetadata(changeMetadata, WorktreeTableSet.MAIN);
          await tx.query(`ALTER TABLE ${changeTable} ALTER COLUMN "entityId" TYPE text USING "entityId"::text`);
        }

        // 业务表这时还没升级：新版本才声明的列不写进触发器，否则应用迁移一写这张表就报没有这一列
        const tables = await readEntityColumns(tx, WorktreeTableSet.MAIN, loggedMetadata);
        for (const [index, metadata] of loggedMetadata.entries()) {
          const triggerSql = generate_trigger_sql(metadata, {
            branchId: activeBranchId,
            tableSet: WorktreeTableSet.MAIN,
            missingColumns: tables[index]?.missing,
            resolveEntityMetadata: host.encryptionContext.resolveEntityMetadata
          });
          for (const statement of triggerSql.split('---STATEMENT_SEPARATOR---')) {
            await tx.query(statement.trim());
          }
        }

        // RXD-036：给 rx_migration."name" 补唯一索引 —— 它是「同一条迁移只跑一次」的仲裁者。
        // 老库在旧实现下可能已经存了重名行（并发实例各写一条），不先去重，建索引这一步会直接失败
        // 并把整个升级卡死。保留最小 id 的那条：它是最先落库的，`executedAt` 也最接近真实执行时刻。
        const nameProperty = migrationMetadata.properties.find(property => property.name === 'name');
        if (!nameProperty) {
          throw new AiaoRxAdapterPGliteError('AiaoRxMigration metadata is missing the "name" property.');
        }
        await tx.query(
          `DELETE FROM ${migrationTable}
           WHERE "id" NOT IN (SELECT MIN("id") FROM ${migrationTable} GROUP BY "name")`
        );
        await tx.query(
          `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(
            getTableColumnIndexName(migrationMetadata, nameProperty)
          )} ON ${migrationTable}("name" ${aiaoRxColumnTypeToPGliteTypeIndexName(nameProperty)})`
        );

        await ensureBranchActiveKey(tx, branchMetadata, existingTables);
        await rebuildWorktreeTableSetTriggers(tx, host, branchMetadata, existingTables);

        for (const watermark of [RX_SYSTEM_SCHEMA_WATERMARK, RX_CHANGE_CODEC_WATERMARK]) {
          await tx.query(
            `INSERT INTO ${migrationTable} ("name", "executedAt")
             SELECT $1::text, now()
             WHERE NOT EXISTS (SELECT 1 FROM ${migrationTable} WHERE "name" = $1::text)`,
            [watermark]
          );
        }
        return 'migrated';
      });
      if (outcome === 'storage-peer') {
        throw new AiaoRxSystemMigrationLockError(new Error('Another PGlite client owns the same persistent storage.'));
      }
    });
  } finally {
    host.suppressedChangeTables.delete('rx_migration');
  }
}
