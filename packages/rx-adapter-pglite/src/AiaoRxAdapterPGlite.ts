import type {
  AdapterRepositoryConstructor,
  AiaoRxBackupOptions,
  AiaoRxBackupResult,
  AiaoRxEvent,
  AiaoRxMutationsMap,
  AiaoRxStorageState,
  ColumnDefaults,
  EntityMetadata,
  EntityType,
  IAiaoRxAdapter,
  IRepository,
  LocalAiaoRxAdapter,
  MigrationExecutor,
  RawQueryResult,
  RestoreEntityOptions,
  SwitchBranchOptions,
  SwitchVersionActions,
  TransactionExecutor,
  WorktreeSnapshotCursor,
  WorktreeSnapshotImport,
  WorktreeSnapshotPage,
  WorktreeTableSetSeed
} from '@aiao/rx';
import {
  AiaoRx,
  AiaoRxAdapterLocalBase,
  AiaoRxBackupError,
  AiaoRxChange,
  assertMutationsTableSet,
  gateRawWrite,
  getEntityMetadata,
  getEntityMutations,
  getEntityStorageMetadata,
  MAIN_BRANCH_ID,
  settleCommitted,
  TransactionFun,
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
import { PGlite, type QueryOptions, type Results } from '@electric-sql/pglite';
import { defer, from, map, Observable, of, Subject } from 'rxjs';
import { pgliteBackupExtensions, resolvePGliteBackupStorage } from './backup/pglite-backup-compat.js';
import { writePGliteBackup } from './backup/pglite-backup.js';
import { pgliteIdbDatabaseName, ProbeIdbFs } from './backup/pglite-restore-fs.js';
import {
  countPGliteStorageHolders,
  deleteIdbDatabase,
  deletePGliteStorageBookkeeping,
  isIdbStorageEmpty
} from './backup/pglite-restore-lock.js';
import {
  type ChangePipelineHost,
  drainPendingChangeHandlers,
  flushPendingChangePipeline,
  trackChangeHandler
} from './change-pipeline.js';
import generate_entity_deletes_sql from './entity/deletes_sql.js';
import { PgliteKeyringStorage } from './keyring/pglite-keyring-storage.js';
import {
  ADAPTER_NAME,
  PGliteChangeEvent,
  PGliteChangeType,
  PGliteClientOptions,
  PgliteTableColumn
} from './pglite.interface.js';
import {
  AiaoRxAdapterPGliteError,
  type EncryptionContext,
  pgliteServerExtensionRequirementsOf,
  quoteIdentifier
} from './pglite.utils.js';
import {
  asPGliteChangeEventSource,
  IPGliteClient,
  PGliteClient,
  resolvePGliteInitOptions,
  shouldUsePGliteWorker
} from './PGliteClient.js';
import {
  queryCacheRowId,
  readQueryCacheRows,
  settleQueryCacheRemove,
  settleQueryCacheUpsert
} from './query-cache/query_cache_events.js';
import { resolveQueryCacheTarget, resolveUpdatedAtColumn } from './query-cache/query_cache_target.js';
import { buildQueryCacheUpsertStatements } from './query-cache/upsert_many_sql.js';
import { PGliteRepository } from './repository/PGliteRepository.js';
import { PGliteTreeRepository } from './repository/PGliteTreeRepository.js';
import { migrateSystemSchema, type SystemSchemaMigrationHost } from './system/migrate_system_schema.js';
import { upgradeLegacySystemNames } from './system/upgrade_legacy_system_names.js';
import { getSchemaName, getTableNameByMetadata } from './table-name-resolver.js';
import { check_entity_constraints_pglite } from './table/check-entity-constraints.js';
import { create_table_indexes_sql } from './table/create_table_sql.js';
import { create_tables_statements } from './table/create_tables_sql.js';
import { generateNotifyInfrastructureSQL, generateNotifyTriggerSQL } from './table/notify_function_sql.js';
import { readColumnDefaults } from './table/read-column-defaults.js';
import { readEntityColumns } from './table/read-entity-columns.js';
import { dropStaleChangeTriggers } from './table/stale-change-triggers.js';
import { upgradeEntityTables } from './table/upgrade-entity-tables.js';
import { PGliteTransactionExecutor } from './transaction/PGliteTransactionExecutor.js';
import type { PGliteExecuteResult } from './transaction_pglite_result.js';
import { dispatchUnloggedRemovals } from './unlogged-removal-events.js';
import { applySwitchActions, execute_switch_actions } from './version/execute_switch_actions.js';
import { executeSwitchStatements } from './version/execute_switch_statements.js';
import { readBranchIdForNewTables } from './version/read_current_branch_id.js';
import { convertSwitchResultToSql } from './version/switch-result.utils.js';
import { generateBranchTriggerSqlFor, switch_branch } from './version/switch_branch.js';
import rx_adapter_switch_transaction_id from './version/switch_transaction_id.js';
import { withTriggersDisabled } from './version/with_triggers_disabled.js';
import { importSnapshotTable, readSnapshotPage } from './worktree/worktree-snapshot.js';
import { createSeededTableSet, dropTableSet, listTableSetSuffixes } from './worktree/worktree-table-set.js';

/**
 * 适配器生命周期状态。
 *
 * @remarks
 * `bootstrap` 是**引导窗**：`AiaoRx.connect()` 自身的 promise 尚未 settle，此窗内的
 * `query()` / `rawQuery()` / `createTables()` 必须跳过 `ready()` 就绪门 —— 等它就是等自己。
 * `AiaoRx.connect()` 建表完成后调 {@link AiaoRxAdapterPGlite.completeBootstrap} 翻到 `ready`。
 */
type AdapterLifecycleState = 'bootstrap' | 'ready' | 'closing' | 'closed';

/** 本库占用的字节数（US-242）。 */
const DATABASE_SIZE_SQL = 'SELECT pg_database_size(current_database()) AS "size"';

/**
 * `dropStorage()` 删得掉的数据目录：内存与 `idb://`。
 *
 * @remarks
 * 位置不由库名推导的存储（`opfs-ahp://`、文件目录）不知道该删哪里。
 */
const isDroppableDataDir = (dataDir: string | undefined): boolean =>
  dataDir === undefined || dataDir === 'memory://' || dataDir.startsWith('idb://');

export {
  AiaoRxChangePipelineTimeoutError,
  type AiaoRxChangePipelineTimeoutDiagnostics
} from './change-pipeline.types.js';

/**
 * 暴露在 `adapter.encryption` 上的开发者门面，内部转发给 `Keyring`。
 * 如果数据库中没有实体声明加密列，所有方法都会抛
 * `EncryptedConfigurationError(code: 'no_encrypted_columns')`。
 */
export interface AdapterEncryptionFacade {
  unlock(opts: UnlockOptions): Promise<void>;
  lock(): void;
  readonly isLocked: boolean;
  readonly lockChange$: Observable<boolean>;
}

/**
 * AiaoRx PGlite 适配器
 *
 * 基于 PGlite（WebAssembly PostgreSQL）的本地存储适配器
 * 提供完整的关系型数据库功能，包括：
 * - 实体持久化和查询
 * - 事务管理
 * - 分支管理（用于多版本数据管理）
 * - 变更历史追踪
 */
export class AiaoRxAdapterPGlite extends AiaoRxAdapterLocalBase implements IAiaoRxAdapter {
  /**
   * 变更事件异步处理失败，供同步状态和 UI 订阅。
   *
   * @remarks
   * 跟随适配器实例存活，`disconnect()` 不完成它：同一实例允许断开后再 `connect()`，完成了的 Subject
   * 对重连后的失败一律静默。`#pipelineHost` 在构造期捕获的也是这一个对象，不存在「换一个」的时机。
   */
  readonly #changeErrors = new Subject<Error>();

  /** 仓库实例缓存，避免重复创建 */
  #repository_cache = new Map<EntityType, IRepository<EntityType>>();

  /** 适配器轴仓储注册表（构造时经 options.repositories 追加，插件扩展槽）。 */
  #repository_map = new Map<string, AdapterRepositoryConstructor<AiaoRxAdapterPGlite>>();

  /** PGlite 客户端缓存 */
  #cached_client?: IPGliteClient;

  /** 正在执行的 NOTIFY 事件处理任务 */
  #pendingChangeHandlers = new Set<Promise<void>>();

  /** 按 tableName 串行化的 NOTIFY 事件队列，避免同表事件乱序分发 */
  #pendingChangeQueues = new Map<string, Promise<void>>();

  /** 每次登记新的 change handler 时单调递增。 */
  #changePipelineGeneration = 0;

  /** 由显式业务事件接管期间，不再重复处理对应表的 NOTIFY。 */
  #suppressedChangeTables = new Set<string>();

  #pipelineHost!: ChangePipelineHost;

  /** 查询任务队列执行器，确保查询按顺序执行 */
  #queue = new AsyncQueueExecutor(1);

  /** 客户端初始化 Promise，确保单例 */
  #client_promise?: Promise<IPGliteClient>;

  /** NOTIFY 基础设施就绪标志，避免重复执行重量级 DDL */
  #notifyInfrastructureReady = false;
  #lifecycle_state: AdapterLifecycleState = 'bootstrap';

  /** 已封成只读，此后每个事务都以只读事务开头；见 {@link AiaoRxAdapterPGlite.sealWorktreeReadOnly}。 */
  #read_only_sealed = false;

  /** 加密 keyring（仅当至少一个 entity 声明加密列时初始化） */
  #keyring: Keyring | null = null;

  /** 缓存的加密 facade 实例 */
  #encryption_facade?: AdapterEncryptionFacade;

  /** 适配器名称 */
  name: string = ADAPTER_NAME;

  /**
   * PGlite NOTIFY 变更处理错误流。
   *
   * @remarks
   * 与适配器实例同寿命：断开不会让它完成，同一实例重连后的管线失败照样从这里发出，
   * 订阅者不必因为重连而重新订阅。
   */
  readonly changeErrors$ = this.#changeErrors.asObservable();

  get encryptionContext(): EncryptionContext {
    return {
      keyring: this.#keyring,
      namespace: this.rx.config.dbName,
      resolveEntityMetadata: (entity, namespace) => this.rx.schemaManager.getEntityMetadata(entity, namespace)
    };
  }

  get encryption(): AdapterEncryptionFacade {
    if (this.#encryption_facade) return this.#encryption_facade;
    const getKeyring = (method: string): Keyring => {
      if (!this.#keyring) throw this.#noEncryptedColumnsError(method);
      return this.#keyring;
    };
    const facade: AdapterEncryptionFacade = {
      unlock: async (opts: UnlockOptions): Promise<void> => getKeyring('unlock').unlock(opts),
      lock: (): void => getKeyring('lock').lock(),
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

  /**
   * 别的标签页提交的内容，本连接读得到吗（决定它离开之后要不要重读，US-009）。
   *
   * @returns `opfs-ahp://` 为 `true`：几个标签页经 `PGliteWorker` 用的是同一个实例。其余为 `false`
   *
   * @remarks
   * 其余的都在自己这一头开一个实例，整个库放在内存里；`idb://` 只在打开时读一次 IndexedDB，之后只往里写，
   * 别的标签页后来写的行到不了这一份，只能靠转发来的事件看到。
   */
  override get seesPeerCommits(): boolean {
    return shouldUsePGliteWorker(resolvePGliteInitOptions(this.rx.config.dbName, this.options));
  }

  constructor(
    rx: AiaoRx,
    private readonly options: PGliteClientOptions
  ) {
    super(rx);
    if (options.repositories) {
      Object.keys(options.repositories).forEach(name => {
        this.#repository_map.set(name, options.repositories![name]);
      });
    }
    this.#repository_map.set('Repository', PGliteRepository);
    this.#repository_map.set('TreeRepository', PGliteTreeRepository);
    this.#pipelineHost = this.#createPipelineHost();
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
   * @returns `to_jsonb` 文本的行，按主键分页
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
   * @throws {@link AiaoRxAdapterPGliteError} 本库装着捕获运行时
   *
   * @remarks
   * 一个事务，不派发事件：快照实例的实体都是 `log: false`，没有变更日志可推出事件。
   * 增量与切分支同一份 SQL 生成，只是加密列走信封直通。
   */
  override async importWorktreeSnapshot(snapshot: WorktreeSnapshotImport): Promise<void> {
    if (this.workingTreeCaptureHook) {
      throw new AiaoRxAdapterPGliteError(
        'importWorktreeSnapshot: 装着捕获运行时的库不能导入快照，快照写不进受信写矩阵'
      );
    }
    const switchAction = await convertSwitchResultToSql(this, snapshot.actions, {
      envelopePassthrough: true,
      columnDefaults: snapshot.columnDefaults
    });
    await this.transaction(async executor => {
      for (const table of snapshot.tables) await importSnapshotTable(executor, table);
      await applySwitchActions((executor as PGliteTransactionExecutor).adapter, switchAction);
    }, false);
  }

  /**
   * 沿用主库适配器的密钥环（只读检出位，US-313）。
   *
   * @param source - 主库的 PGlite 适配器
   * @throws {@link AiaoRxAdapterPGliteError} `source` 不是 PGlite 适配器
   */
  override adoptWorktreeEncryption(source: LocalAiaoRxAdapter): void {
    if (!(source instanceof AiaoRxAdapterPGlite)) {
      throw new AiaoRxAdapterPGliteError(`adoptWorktreeEncryption: 主库适配器 ${source.name} 不是 PGlite`);
    }
    this.#keyring = source.#keyring;
  }

  /**
   * 按当前数据目录，`dropStorage()` 删不删得掉本库（US-042；只读检出位建快照库之前也问一次，US-313）。
   *
   * @returns 内存与 `idb://` 为 `true`；其余数据目录为 `false`
   */
  override canDropStorage(): boolean {
    return isDroppableDataDir(resolvePGliteInitOptions(this.rx.config.dbName, this.options).dataDir);
  }

  /**
   * 读本库在本机占用的字节数（US-242）。
   *
   * @returns `pg_database_size(current_database())`：主表、影子表集、全文索引与系统表的关系文件都在内；
   *   没连着、本机也没有这个库时为 0
   * @throws {@link AiaoRxAdapterPGliteError} 没连着，而数据目录不是 `memory` / `idb://`（位置不由库名推导）
   *
   * @remarks
   * 删掉的表随事务提交删掉它的关系文件，数值随之下降；WAL 与共享的系统目录不计在内。
   * 没连着时与 `inspectStorage()` 一样起一个只读探查的 PGlite 读一次，不连接实例、一个字节都不写回。
   */
  override async storageUsage(): Promise<number> {
    if (this.#client_promise) {
      const result = await this.query<{ size: number | string }>(DATABASE_SIZE_SQL);
      return Number(result.rows[0]?.size ?? 0);
    }
    return this.readDetachedStorage(async probe => {
      const result = await probe.query<{ size: number | string }>(DATABASE_SIZE_SQL);
      return Number(result.rows[0]?.size ?? 0);
    }, 0);
  }

  /**
   * 不连接、不建库，报告本库在本机的状态（US-243）。
   *
   * @returns 不存在、存在但业务表为空、业务表里有数据
   * @throws {@link AiaoRxAdapterPGliteError} 还连着；数据目录不是 `memory` / `idb://`（位置不由库名推导，不知道看哪里）
   *
   * @remarks
   * 内存库断开即无。`idb://` 先看 IndexedDB 库 `/pglite/<库名>` 里有没有文件记录，没有就不再往下（不建库）；
   * 有的话起一个只读探查的 PGlite（{@link ProbeIdbFs}）：从 IndexedDB 读入数据目录，查完关掉，一个字节都不写回——
   * 别的标签页正开着这份存储时，它们的提交不会被盖掉。业务表是 `rx.config.entities` 在主表集上的表。
   *
   * 看到的是已经写进 IndexedDB 的内容：别的标签页已经返回的写入都在里面，除非它打开了 `relaxedDurability`。
   */
  override async inspectStorage(): Promise<AiaoRxStorageState> {
    if (this.#client_promise) throw new AiaoRxAdapterPGliteError('inspectStorage: 适配器还连着，先断开再判断');
    return this.readDetachedStorage(
      async probe => ((await this.#hasBusinessRows(probe)) ? 'populated' : 'empty'),
      'missing'
    );
  }

  /**
   * 删掉本库的持久存储（受支持的移除入口，US-042；只读检出位回收快照库也用它，US-313）。
   *
   * @throws {@link AiaoRxAdapterPGliteError} 还连着、存储正被别的上下文持有，或存储不是 `memory` / `idb://`
   *
   * @remarks
   * 内存库断开即无，什么都不做。`idb://` 删 IndexedDB 库 `/pglite/<库名>`，再删标记库里这个存储的恢复标记与
   * 世代计数——库删了、簿记留着，同名重建的库会被当成「有人恢复到一半」。断开时客户端已亲手关掉 IdbFs
   * 那条连接（见 `idbConnectionOf`），这里的 `deleteDatabase` 才不会卡在 `blocked`。
   * 位置不由库名推导的存储（`opfs-ahp://`、文件目录）不知道该删哪里，报不支持。
   */
  override async dropStorage(): Promise<void> {
    if (this.#client_promise) throw new AiaoRxAdapterPGliteError('dropStorage: 适配器还连着，先断开再删库');
    const { dataDir } = resolvePGliteInitOptions(this.rx.config.dbName, this.options);
    if (!isDroppableDataDir(dataDir)) {
      throw new AiaoRxAdapterPGliteError(`dropStorage: 不支持删除存储 ${dataDir}，只支持 memory 与 idb://`);
    }
    if (dataDir === undefined || dataDir === 'memory://') return;
    if ((await countPGliteStorageHolders(dataDir)) > 0) {
      throw new AiaoRxAdapterPGliteError(`dropStorage: 存储 ${dataDir} 正被别的上下文打开着`);
    }
    await deleteIdbDatabase(pgliteIdbDatabaseName(dataDir.slice('idb://'.length)));
    await deletePGliteStorageBookkeeping(dataDir);
  }

  /**
   * 把本库封成只读（只读检出位，US-313）：此后每个事务都是只读事务，写语句被 Postgres 拒绝。
   *
   * @remarks
   * 会话默认值管不住本适配器开的事务：`SELECT set_config('default_transaction_read_only', 'off', false)`
   * 长得像一条读语句，只读钩子的 raw 门如今认得它，但不经那道门的路径照样改得动会话默认值，改了之后新开的事务
   * 就是可写的。所以封印之后每个事务开头都
   * `SET TRANSACTION READ ONLY`：事务执行过查询之后就改不回可写，`set_config('transaction_read_only', …)`
   * 写在 `SELECT` 里因此当场报错。会话默认值留着，管的是不经事务的内部查询。
   */
  override async sealWorktreeReadOnly(): Promise<void> {
    await this.transaction(executor => executor.query('SET SESSION default_transaction_read_only = on'), false);
    this.#read_only_sealed = true;
  }

  /** QueryCache：id → updatedAt。物理定位经 `resolveQueryCacheTarget`（PGL-012）。 */
  getMetadataByIds(entityName: string, ids: string[]): Observable<Map<string, string>> {
    return defer(() => {
      if (ids.length === 0) {
        return of(new Map<string, string>());
      }
      const target = resolveQueryCacheTarget(this.rx, entityName);
      const idColumn = quoteIdentifier(target.idColumn);
      const updatedAtColumn = quoteIdentifier(resolveUpdatedAtColumn(target));
      // PostgreSQL 使用 = ANY($1) 语法，支持参数化数组
      const sql = `SELECT ${idColumn} AS id, ${updatedAtColumn} AS "updatedAt" FROM ${target.tableName} WHERE ${idColumn} = ANY($1)`;
      return from(this.query(sql, [ids])).pipe(
        map(result => {
          const metadataMap = new Map<string, string>();
          for (const row of result.rows as { id: string; updatedAt: string }[]) {
            metadataMap.set(row.id, row.updatedAt);
          }
          return metadataMap;
        })
      );
    });
  }

  /**
   * QueryCache upsert。未知键与缺必填列一律 fail-fast。
   *
   * @remarks
   * 解析与建语句都在 `this.transaction(...)` **之外**完成（US-024）：这两步只读 metadata，
   * 放进事务里只会为一个注定要回滚的批次开一次事务，而列契约的诊断本就该在
   * 「有没有开始写」之前给出 —— 读者看到错误时数据库连 `BEGIN` 都没发过，
   * 「一行都没有落地」这句话才是能自证的。
   *
   * 写的时候摘掉主表集的触发器：抄的是远端副本，不是本地变更，记进 `rx_change` 就会被出站队列当离线写推回远端。
   * QueryCache 同步的实体只在主表集，挂在可写检出位上摘的也是主表集（US-314 B2.1）。摘掉触发器之后活查询收不到
   * 变更行的通知，同事务里读回写入前后的行，提交之后补刷缓存、补发事件（`query_cache_events.ts`）。
   */
  upsertMany<T>(entityName: string, data: T[]): Observable<void> {
    return defer(() => {
      if (data.length === 0) {
        return of(undefined);
      }
      const target = resolveQueryCacheTarget(this.rx, entityName);
      return from(
        buildQueryCacheUpsertStatements(target, data as readonly object[], this.encryptionContext).then(
          async statements => {
            // 列契约在建语句时已经整批判过，缺 id 的行到不了这里
            const ids = (data as readonly object[]).map(row => queryCacheRowId(row, target));
            let before: PGliteExecuteResult;
            let after: PGliteExecuteResult;
            const committing = this.transaction(async executor => {
              const tx = executor as PGliteTransactionExecutor;
              before = await readQueryCacheRows(tx, target, ids);
              await withTriggersDisabled(tx.adapter, WorktreeTableSet.MAIN, async () => {
                for (const statement of statements) {
                  await tx.query(statement.sql, statement.params);
                }
              });
              after = await readQueryCacheRows(tx, target, ids);
            }, false);
            await settleCommitted(committing, () => settleQueryCacheUpsert(this, target, before, after));
          }
        )
      );
    });
  }

  /** QueryCache 按 id 批量删除；摘触发器、补事件的理由同 {@link upsertMany}。 */
  deleteByIds(entityName: string, ids: string[]): Observable<void> {
    return defer(() => {
      if (ids.length === 0) {
        return of(undefined);
      }
      const target = resolveQueryCacheTarget(this.rx, entityName);
      // PostgreSQL 使用 = ANY($1) 语法，支持参数化数组
      const sql = `DELETE FROM ${target.tableName} WHERE ${quoteIdentifier(target.idColumn)} = ANY($1)`;
      let before: PGliteExecuteResult;
      const committing = this.transaction(async executor => {
        const tx = executor as PGliteTransactionExecutor;
        before = await readQueryCacheRows(tx, target, ids);
        await withTriggersDisabled(tx.adapter, WorktreeTableSet.MAIN, () => tx.query(sql, [ids]));
      }, false);
      return from(settleCommitted(committing, () => settleQueryCacheRemove(this, target, before)));
    });
  }

  async mutations<T extends EntityType>(mutations: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    return this.transaction(executor => {
      assertMutationsTableSet(this.rx, mutations);
      return executor.mutations(mutations);
    });
  }

  /**
   * 主表各列给旧行的值；在事务里经门面调用时每张表只读一次。
   *
   * @param metadata - 实体元数据
   *
   * @internal
   */
  columnDefaults(metadata: EntityMetadata): Promise<ColumnDefaults> {
    return readColumnDefaults(this, metadata);
  }

  /** 合并远程变更。`disableTriggers` 用于 pull，避免再写 AiaoRxChange。 */
  async mergeChanges(
    actions: SwitchVersionActions,
    localChanges?: Omit<AiaoRxChange, 'id'>[],
    disableTriggers = false
  ): Promise<void> {
    const switchAction = await convertSwitchResultToSql(this, actions);
    await execute_switch_actions(this, switchAction, localChanges, disableTriggers);
  }

  /**
   * AiaoRxChange 序列当前值。
   * 契约对齐 sqlite_sequence：返回最后已用 id；`is_called=false` 时减 1。
   */
  async getAiaoRxChangeSequence(): Promise<number> {
    const sequenceName = '"rx"."rx_change_id_seq"';
    const client = await this.#getClient();
    const result = await client.query<{ last_value: number | string; is_called: boolean }>(
      `SELECT last_value, is_called FROM ${sequenceName}`
    );
    if (result.rows.length === 0) {
      return 0;
    }
    const { last_value, is_called } = result.rows[0];
    const lastValue = typeof last_value === 'string' ? parseInt(last_value, 10) : last_value;
    return is_called ? lastValue : lastValue - 1;
  }

  /**
   * 设置 AiaoRxChange 序列。`sequence` 是最后已用 id；`< 1` 用 `setval(1, false)`。
   */
  async setAiaoRxChangeSequence(sequence: number): Promise<void> {
    const sql = sequence >= 1 ? `SELECT setval($1::regclass, $2, true)` : `SELECT setval($1::regclass, 1, false)`;
    const params = sequence >= 1 ? ['rx.rx_change_id_seq', sequence] : ['rx.rx_change_id_seq'];
    await this.transaction(executor => executor.query(sql, params), false);
  }
  /**
   * 批量删除实体
   *
   * @param entities - 要删除的实体数组
   * @returns 已删除的实体数组
   */
  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    if (!entities || entities.length === 0) return Promise.resolve([]);

    const groups = new Map<EntityType, InstanceType<T>[]>();
    for (const e of entities) {
      const type = e.constructor as EntityType;
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type)!.push(e);
    }

    const mutations = getEntityMutations({ needSaveEntities: [], needRemoveEntities: entities });
    const recordAt = new Date();
    await this.transaction(async executor => {
      assertMutationsTableSet(this.rx, mutations);
      for (const [type, group] of groups) {
        const metadata = getEntityMetadata(type);
        for (const statement of generate_entity_deletes_sql(metadata, this.tableSet, group)) {
          await executor.query(statement.sql, statement.params);
        }
      }
      dispatchUnloggedRemovals((executor as PGliteTransactionExecutor).adapter, entities, recordAt);
    }, false);
    return entities;
  }

  /**
   * 派一条随写入提交的事件。
   *
   * @param event - 事件
   *
   * @remarks
   * 在适配器自身上调用时，调用方的写入已经在它自己那笔事务里提交了，当场派。事务门面
   * （{@link PGliteTransactionExecutor.adapter}）把它换成挂到所属事务上：提交之后派、回滚丢弃——
   * PGlite 不派核心的事务事件，核心不会替它把事务里派的事件排队（INC-002）。
   *
   * @internal
   */
  dispatchAfterCommit(event: AiaoRxEvent): void {
    this.rx.dispatchEvent(event);
  }

  /**
   * 在当前事务提交之前再跑一步（重放时推迟重建的唯一索引）。
   *
   * @param step - 要执行的一步
   * @throws {@link AiaoRxAdapterPGliteError} 在适配器自身上调用时
   *
   * @remarks
   * 只在事务门面（{@link PGliteTransactionExecutor.adapter}）上有意义，门面把它登记到所属事务；
   * 适配器自身没有「当前事务」可言。
   *
   * @internal
   */
  runBeforeCommit(step: () => Promise<void>): void {
    void step;
    throw new AiaoRxAdapterPGliteError('runBeforeCommit 只能在事务门面上调用');
  }

  /** 在一个事务里保存多个实体：新实体插入，已有实体更新，主键重复时报错。 */
  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    if (!entities || entities.length === 0) return [];
    return this.mutations(getEntityMutations({ needSaveEntities: entities, needRemoveEntities: [] }));
  }

  /**
   * 连接到数据库
   *
   * @returns 适配器实例
   */
  public async connect(): Promise<IAiaoRxAdapter> {
    if (this.#lifecycle_state === 'closed') this.#lifecycle_state = 'bootstrap';
    this.#initEncryption();
    const client = await this.#getClient();

    // 仅在首次连接时执行 NOTIFY 基础设施 DDL（含 CREATE OR REPLACE FUNCTION 等重量操作）
    if (!this.#notifyInfrastructureReady) {
      const notifySql = generateNotifyInfrastructureSQL();
      await client.exec(notifySql);
      this.#notifyInfrastructureReady = true;
    }
    await this.#ensureServerExtensions(client);

    const source = asPGliteChangeEventSource(client);
    if (source) {
      this.#detachClientListeners(client);
      source.addEventListener(PGliteChangeType.INSERT, this.#changeListener);
      source.addEventListener(PGliteChangeType.UPDATE, this.#changeListener);
      source.addEventListener(PGliteChangeType.DELETE, this.#changeListener);
    }

    return this as IAiaoRxAdapter;
  }

  override completeBootstrap(): void {
    if (this.#lifecycle_state === 'bootstrap') this.#lifecycle_state = 'ready';
  }

  /**
   * 断开数据库连接
   *
   * 清理资源并发送销毁信号。`changeErrors$` 不在这里完成，它跟随实例存活，见其说明。
   */
  async disconnect(): Promise<void> {
    const client = this.#cached_client ?? (await this.#client_promise?.catch(() => undefined));
    this.#lifecycle_state = 'closing';

    try {
      if (client) {
        this.#detachClientListeners(client);
        try {
          await this.#drainPendingChangeHandlers();
        } finally {
          await this.#queue.waitForAll();
          await client.disconnect();
        }
      }
    } finally {
      this.#cached_client = undefined;
      this.#client_promise = undefined;
      this.#notifyInfrastructureReady = false;
      this.#lifecycle_state = 'closed';
    }
  }

  /** 切换分支期间抑制 `rx_branch` NOTIFY。 */
  async switchBranch(options: SwitchBranchOptions): Promise<void> {
    const tableSet = this.tableSet;
    this.#suppressedChangeTables.add('rx_branch');
    try {
      await this.#flushPendingChangePipeline();
      await switch_branch(this, options, tableSet);
      await this.#flushPendingChangePipeline();
    } finally {
      this.#suppressedChangeTables.delete('rx_branch');
    }
  }

  /** 尚未实现。 */
  restoreEntity<T extends EntityType>(
    entity: InstanceType<T>,
    options: RestoreEntityOptions
  ): Promise<InstanceType<T>> {
    void entity;
    void options;
    throw new AiaoRxAdapterPGliteError('restoreEntity is not yet implemented. ');
  }

  /**
   * 获取 PostgreSQL 版本
   *
   * @returns PostgreSQL 版本字符串
   */
  public async version(): Promise<string> {
    const client = await this.#getClient();
    return await client.version();
  }

  /**
   * 新建绑定到 `host` 的仓库，不写入缓存。
   * 事务作用域的仓库不能进 `#repository_cache`。
   *
   * @internal
   */
  public createUncachedRepository<T extends EntityType>(entity: T, host: AiaoRxAdapterPGlite): IRepository<T> {
    const meta = getEntityMetadata(entity);
    const RepositoryClass = this.#repository_map.get(meta.repository);
    if (!RepositoryClass) {
      throw new AiaoRxAdapterPGliteError('Unsupported repository type: ' + meta.repository);
    }
    return new RepositoryClass(host, entity) as unknown as IRepository<T>;
  }

  public getRepository<T extends EntityType, RT = IRepository<T>>(entity: T): RT {
    if (!this.#repository_cache.has(entity)) {
      const repository = this.transactionalRepository(entity, this.createUncachedRepository(entity, this));
      this.#repository_cache.set(entity, repository);
      return repository as unknown as RT;
    }
    return this.#repository_cache.get(entity) as unknown as RT;
  }

  /**
   * 创建数据库表。建表走引导链路，不能等就绪门。
   *
   * @param EntityTypes - 实体类型数组
   * @param entities - 初始化数据（可选）
   * @returns 是否成功创建
   *
   * @remarks
   * 变更触发器分两步：`create_tables_statements` 先按根分支生成（纯生成器，没有连接，读不到当前
   * 分支），跑完之后再由本方法按库此刻停在的分支重挂一次。两步都在**同一个**事务里，外面看不到
   * 中间态。合成一步要么让纯生成器长出一次数据库读，要么让调用方先读——而能读到答案的时刻恰好
   * 在建表语句之后（见 {@link readBranchIdForNewTables}）。
   *
   * 重挂范围收窄到 `EntityTypes`，理由见 {@link generateBranchTriggerSqlFor}。
   */
  async createTables<T extends EntityType>(EntityTypes: T[], entities?: InstanceType<T>[]): Promise<boolean> {
    return this.bootstrapTransaction(async executor => {
      const statements = await create_tables_statements(this, WorktreeTableSet.MAIN, EntityTypes, entities);
      for (const statement of statements) {
        await (executor as PGliteTransactionExecutor).queryRaw(statement);
      }
      for (const tableName of ['rx_change', 'rx_branch', 'rx_migration']) {
        await (executor as PGliteTransactionExecutor).queryRaw(generateNotifyTriggerSQL(tableName));
      }
      // 必须用 executor 的门面读写，不能用 `this`：队列只有一个槽位，正被本事务占着，
      // 从 `this` 发出去的查询会重新入队排在自己身后，永久挂起（同 execute_switch_actions）。
      const sink = (executor as PGliteTransactionExecutor).adapter;
      const branchId = await readBranchIdForNewTables(sink);
      if (branchId !== MAIN_BRANCH_ID) {
        await executeSwitchStatements(
          sink,
          generateBranchTriggerSqlFor(this, WorktreeTableSet.MAIN, branchId, EntityTypes)
        );
      }
      return true;
    }, false);
  }

  /**
   * 在调用方的事务里建一套可写检出位的表并播种（US-314 B1.5），做法见 `worktree/worktree-table-set.ts`。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @param tableSet - 要建的表集；成员由调用方定（版本化域里的实体）
   * @param seed - 持有分支与要叠上的增量
   * @throws {@link AiaoRxAdapterPGliteError} 给的是主表集、成员里有不记变更日志的实体、增量落在表集之外，或主表缺列时
   *
   * @remarks
   * 与 sqlite-core 的同名方法同口径。影子表集落在 `<命名空间>$<后缀>` 这个 schema 里（见 `getSchemaName`）。
   * 不写持有键：打开检出位的流程在同一笔事务里自己写。
   */
  override async createWorktreeTableSet(
    executor: TransactionExecutor,
    tableSet: WorktreeTableSet,
    seed: WorktreeTableSetSeed
  ): Promise<void> {
    await createSeededTableSet(this, executor as PGliteTransactionExecutor, tableSet, seed);
  }

  /**
   * 在调用方的事务里删掉一套可写检出位的表（US-314 B1.5）：按目录找这套表的 schema，整个删掉。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @param tableSet - 要删的表集
   * @throws {@link AiaoRxAdapterPGliteError} 给的是主表集时
   *
   * @remarks
   * 分支表上的持有键不归这里放，关闭检出位的流程在同一笔事务里自己放。
   */
  override async dropWorktreeTableSet(executor: TransactionExecutor, tableSet: WorktreeTableSet): Promise<void> {
    const mainSchemas = new Set(this.rx.config.entities.map(EntityType => getEntityMetadata(EntityType).namespace));
    await dropTableSet(executor as PGliteTransactionExecutor, tableSet, mainSchemas);
  }

  /**
   * 按目录列出现存的可写检出位表集（US-314 B2.6）：名字末尾是 `$<后缀>` 的 schema 各属于哪一套。
   *
   * @param executor - 本适配器上一个事务的执行器
   * @returns 表集后缀，排好序、不重复；配置里实体的命名空间恰好长成这个形状时不算
   */
  override listWorktreeTableSetSuffixes(executor: TransactionExecutor): Promise<readonly string[]> {
    return listTableSetSuffixes(this, executor as PGliteTransactionExecutor);
  }

  override async reconcileEntityIndexes(EntityTypes: EntityType[]): Promise<void> {
    await this.bootstrapTransaction(async executor => {
      for (const EntityType of EntityTypes) {
        const metadata = getEntityMetadata(EntityType);
        const statements = create_table_indexes_sql(metadata, WorktreeTableSet.MAIN, true)
          .split(/;\s*/)
          .map(statement => statement.trim())
          .filter(Boolean);
        for (const statement of statements) await executor.query(statement);
      }
    }, false);
  }

  /**
   * 只读漂移检查：元数据声明的存储约束与目录里的实际对象比对（US-030 AC#10）。
   *
   * @remarks
   * 由核心在 `AiaoRx.connect()` 里、`reconcileEntityIndexes` 同一时机调用（用户迁移与
   * 缺表补建之后）。比对 `ck_` CHECK、`uq_` 条件唯一索引、`ex_` 区间排他；不一致抛
   * {@link AiaoRxConstraintDriftError}。
   */
  override async checkEntityConstraints(EntityTypes: EntityType[]): Promise<void> {
    await this.bootstrapTransaction(async executor => {
      // 传门面（executor）而非真实适配器：门面的 queryRaw 落在当前事务里；
      // 真实适配器的 query 会重新入队排在自己身后，永久挂起。
      await check_entity_constraints_pglite(
        executor as PGliteTransactionExecutor,
        WorktreeTableSet.MAIN,
        EntityTypes,
        entity => getEntityStorageMetadata(this.rx, entity)
      );
    }, false);
  }

  /** 打开旧库时，把业务表升级到实体现在的结构（契约见 {@link AiaoRxAdapterLocalBase.upgradeEntityTables}）。 */
  override async upgradeEntityTables(
    EntityTypes: EntityType[],
    migrate: (executor: MigrationExecutor) => Promise<void>
  ): Promise<void> {
    await this.bootstrapTransaction(
      transaction => upgradeEntityTables(this, transaction as PGliteTransactionExecutor, EntityTypes, migrate),
      false
    );
  }

  /**
   * 按实体现在的结构重建主表集的变更触发器（契约见 {@link AiaoRxAdapterLocalBase.rebuildChangeTriggers}）。
   *
   * @remarks
   * 这个后端没有每事务自愈：迁移改完表之后，旧触发器一直用到下一次切分支或拉取。引用着改名、删掉的列时，
   * 这张表的每次写入都会报错。
   *
   * 迁移进行到一半时，后来版本才加的列还不在表里，触发器先不写它们；收尾再调用一次时列已经齐全。
   */
  override async rebuildChangeTriggers(EntityTypes: EntityType[], transaction: TransactionExecutor): Promise<void> {
    const executor = transaction as PGliteTransactionExecutor;
    const isLogged = (EntityType: EntityType) => getEntityMetadata(EntityType).log !== false;
    const logged = EntityTypes.filter(isLogged);
    const unlogged = EntityTypes.filter(EntityType => !isLogged(EntityType));
    await dropStaleChangeTriggers(
      executor,
      WorktreeTableSet.MAIN,
      logged.map(EntityType => getEntityMetadata(EntityType)),
      unlogged.map(EntityType => getEntityMetadata(EntityType))
    );
    const branchId = await readBranchIdForNewTables(executor.adapter);
    const metadatas = logged.map(EntityType => getEntityMetadata(EntityType));
    const tables = await readEntityColumns(executor.adapter, WorktreeTableSet.MAIN, metadatas);
    const missing = new Map(tables.map((table, index) => [metadatas[index], table?.missing]));
    const triggers = generateBranchTriggerSqlFor(this, WorktreeTableSet.MAIN, branchId, logged, metadata =>
      missing.get(metadata)
    );
    await executeSwitchStatements(executor.adapter, triggers);
  }

  override async migrateSystemSchema(): Promise<void> {
    await migrateSystemSchema(this.#systemSchemaHost());
  }

  /**
   * 把 `@aiao/rxdb` 时代的旧名系统对象（schema `rxdb`、表 `rxdb.rxdb_*`、旧名密钥环）就地改成现名。
   *
   * @remarks
   * 由 `AiaoRx.connect()` 在读迁移表之前调用；做法、四种目录状态与失败语义见 `system/upgrade_legacy_system_names.ts`。
   * 新库与已升级的库上只做一次目录查询（升级过的库再读一次两行的墓碑表）。
   */
  override async upgradeLegacySystemNames(): Promise<void> {
    await upgradeLegacySystemNames(this.#systemSchemaHost());
  }

  /**
   * 判断表是否存在
   *
   * @param EntityType - 实体类型
   * @returns 表是否存在
   */
  async isTableExisted(EntityType: EntityType): Promise<boolean> {
    const metadata = getEntityMetadata(EntityType);
    const result = await this.#internal_query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
      WHERE
        table_schema = $1 AND
        table_name = $2);`,
      [getSchemaName(metadata, WorktreeTableSet.MAIN), metadata.tableName]
    );
    return result.rows[0]?.exists;
  }

  /**
   * 获取表的列信息
   *
   * @param EntityType - 实体类型
   * @returns 列信息数组
   */
  public async getTableColumns<T extends EntityType>(EntityType: T): Promise<PgliteTableColumn[]> {
    const metadata = getEntityMetadata(EntityType);
    const result = await this.#internal_query(
      `SELECT * FROM information_schema.columns
    WHERE table_schema = $1
    AND table_name = $2
    ORDER BY ordinal_position;`,
      [getSchemaName(metadata, WorktreeTableSet.MAIN), metadata.tableName]
    );
    return result.rows as PgliteTableColumn[];
  }

  // 事务入口。与 query() 共用 #queue；就绪等待必须在入队之前。体内读写必须经回调收到的 executor。
  // 不写 TSDoc：覆写自带 TSDoc 会遮住 AiaoRxAdapterLocalBase.transaction 的正反例。
  async transaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    this.#assertWritable();
    await this.ready(); // 与 query() 同口径：就绪等待必须在入队之前
    return this.#queue.addTask(() => this.#run_transaction(transactionFun, transactionLog));
  }

  /**
   * 确认现在写得进持久存储；只有 IndexedDB 存储会失败。
   *
   * @throws {@link AiaoRxAdapterPGliteError} `STORAGE_NOT_WRITABLE`：还写不进去
   *
   * @internal
   */
  override async assertStorageWritable(): Promise<void> {
    await this.ready();
    await (await this.#getClient()).assertStorageWritable?.();
  }

  /**
   * 引导期事务：跳过就绪门。仅限 `AiaoRx.connect()` 链路。
   *
   * @internal
   */
  override async bootstrapTransaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    this.#assertWritable();
    return this.#queue.addTask(() => this.#run_transaction(transactionFun, transactionLog));
  }

  /**
   * 真实适配器一律新开事务。「已在事务中就复用」由 executor 门面接管。
   */
  override async runInTransaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean = true
  ): Promise<Awaited<ReturnType<T>>> {
    return this.transaction(transactionFun, transactionLog);
  }

  /**
   * 把整个数据库写成一份可恢复的归档。
   *
   * @remarks
   * 快照在 adapter 的串行队列里、以 PGlite 独占锁 + `CHECKPOINT` 取得，所以归档与某一次事务提交
   * 边界一致。**整个写出过程都占着数据库**：输出流有背压时（慢速磁盘、网络上传），这段时间内的
   * 读写都会排队，调用方应把输出接到足够快的目标上。在本 adapter 的事务回调里调用会等待自己，
   * 直到 `lockTimeoutMs` 后报 `lock_timeout`。
   *
   * 归档包含整个数据目录（业务表、系统表、keyring 的密文），加密列保持密文，不需要解锁。
   * 目前支持 `memory` 与 `idb://` 存储，以及覆写了 {@link backupStorage} 的桌面代理子类；
   * OPFS-AHP（Worker）报 `unsupported_combination`。
   * `idb://` 存储同时被其他连接（同页面另一个实例、其他标签页或 Worker）打开时报 `target_busy`：
   * 每个连接各有一份内存视图，本连接的快照看不到它们的提交。
   *
   * @param sink - 输出流；成功时被 close，失败时被 abort
   * @param options - 取消信号与排队时限
   * @returns 结束标记（条目数、字节数、SHA-256）与 manifest；输出流 close 已完成
   * @throws AiaoRxBackupError `unsupported_combination` / `target_busy` / `lock_timeout` / `aborted` / `io_error` / `storage_full`
   *
   * @example
   * ```typescript
   * const handle = await showSaveFilePicker({ suggestedName: 'notes.rx-backup' });
   * const result = await adapter.backup(await handle.createWritable());
   * console.log(result.sha256);
   * ```
   */
  async backup(sink: WritableStream<Uint8Array>, options: AiaoRxBackupOptions = {}): Promise<AiaoRxBackupResult> {
    const storage = this.backupStorage();
    if (options.signal?.aborted) {
      throw new AiaoRxBackupError('aborted', 'PGlite backup was aborted', { cause: options.signal.reason });
    }
    this.#assertWritable();
    await this.ready();
    const client = await this.#getClient();
    const extensions = await this.backupExtensions();
    return writePGliteBackup(
      { rx: this.rx, adapterName: this.name, client, storage, extensions, queue: this.#queue },
      sink,
      options
    );
  }

  /** 查询入口。引导窗外走 writeQuery；引导窗就绪后再入队。 */
  public query<T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> {
    if (this.#lifecycle_state !== 'bootstrap') return this.writeQuery<T>(sql, bindings);
    return this.ready().then(() =>
      this.#queue.addTask(async () => {
        const client = await this.#getClient();
        return client.query<T>(sql, bindings);
      })
    );
  }

  public writeQuery<T = Record<string, unknown>>(sql: string, bindings?: unknown[]): Promise<Results<T>> {
    return this.runInTransaction(executor => (executor as PGliteTransactionExecutor).queryRaw<T>(sql, bindings), false);
  }

  /**
   * 内部查询方法 (Public Alias)
   * 供核心同步逻辑使用，绕过队列直接查询。
   */
  public internalQuery<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<Results<T>> {
    return this.#internal_query<T>(sql, params);
  }

  /**
   * 原始 SQL。
   *
   * @remarks
   * **judgment 由核心包出，这里只负责接上**（adapter-contract.md §2）。`rawQuery?()` 在
   * `IAiaoRxAdapter` 上是可选方法，核心包没法像四个捕获挂载点那样替适配器包住它，于是这一句
   * `gateRawWrite` 是本类唯一要写对的地方。判定本身一个字都不在这里重写——Postgres 与 SQLite
   * 的方言差异只落在核心包的词法归一化层；在这里补一份「PG 版判定」就是 §2 禁止的第二份实现。
   *
   * 拒绝发生在语句下发之前，连事务都不会开，业务表零变化——不是写完再回滚；raw 通道上根本没有
   * 事务可回滚，而那正是它存在的原因。未启用提交能力的库上判定第 1 步放行，行为与接入前逐字一致。
   */
  public async rawQuery(sql: string, params?: unknown[]): Promise<RawQueryResult> {
    return gateRawWrite(sql, this.workingTreeRawWriteContext, () =>
      this.transaction(executor => executor.query(sql, params), false)
    );
  }

  /** PGlite live query。调用方负责 unsubscribe。 */
  public async liveQuery<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
    callback?: (results: Results<T>) => void
  ) {
    const client = await this.#getClient();
    // 按能力而不是按类判定：桌面等代理客户端可以自行提供 liveQuery，没有的则在这里快速失败。
    if (typeof client.liveQuery !== 'function') {
      throw new AiaoRxAdapterPGliteError('liveQuery is not supported by the current PGlite client implementation.');
    }
    return client.liveQuery<T>(sql, params ?? null, callback);
  }

  /**
   * 没连着时读一次库：存储不在就交回 `missing`，在的话起一个只读探查的 PGlite 读完关掉。
   *
   * @param read - 在探查实例上做的只读工作
   * @param missing - 存储不在时的结果
   * @returns `read` 的结果，或 `missing`
   * @throws {@link AiaoRxAdapterPGliteError} 数据目录不是 `memory` / `idb://`
   *
   * @remarks
   * 数据目录不在本进程里的子类（Electron PGlite 的库在宿主上）覆写它、明确拒绝。
   */
  protected async readDetachedStorage<T>(read: (probe: PGlite) => Promise<T>, missing: T): Promise<T> {
    const initOptions = resolvePGliteInitOptions(this.rx.config.dbName, this.options);
    const { dataDir } = initOptions;
    if (dataDir === undefined || dataDir === 'memory://') return missing;
    if (!dataDir.startsWith('idb://')) {
      throw new AiaoRxAdapterPGliteError(`inspectStorage: 不支持判断存储 ${dataDir}，只支持 memory 与 idb://`);
    }
    const directory = dataDir.slice('idb://'.length);
    if (await isIdbStorageEmpty(pgliteIdbDatabaseName(directory))) return missing;
    const probe = await PGlite.create({ ...initOptions, dataDir: undefined, fs: new ProbeIdbFs(directory) });
    try {
      return await read(probe);
    } finally {
      await probe.close();
    }
  }

  /**
   * 创建底层客户端。子类覆写它即可换掉整条数据通路。
   *
   * @remarks
   * 这是 US-208 桌面适配器唯一需要的接缝：Electron 下的客户端把 query/exec/transaction
   * 转发给主进程的单实例 PGlite，其余生命周期与变更管线完全复用本类。返回的对象只需满足
   * {@link IPGliteClient}；若它同时是变更事件源（见 {@link asPGliteChangeEventSource}），
   * `connect()` 会自动挂上 NOTIFY 监听，`disconnect()` 会解绑。
   *
   * @returns 尚未 `init()` 的客户端实例
   */
  protected createClient(): IPGliteClient {
    // 有实体声明区间排他即装载 btree_gist（见 pglite-server-extensions.ts）
    return new PGliteClient(
      pgliteServerExtensionRequirementsOf(this.rx.config.entities, entity => getEntityStorageMetadata(this.rx, entity))
    );
  }

  /**
   * 就绪门。必须在获取队列槽位之前调用。
   * 等的是整个 `AiaoRx.connect()`，引导链路走 {@link bootstrapTransaction}。
   */
  protected ready(): Promise<void> {
    return this.rx.connect(this.name).then(() => undefined);
  }

  /**
   * 备份 manifest 记录的存储后端。
   *
   * @remarks
   * 默认按 `dataDir` 解析，只接受 `memory` 与 `idb://`；桌面代理子类覆写为 host 上的目录存储。
   * 在排队与连接之前调用，不支持的存储不会占用数据库。
   *
   * @returns 存储后端标识
   * @throws AiaoRxBackupError `unsupported_combination` 当前存储不支持备份
   */
  protected backupStorage(): string {
    const dataDir = resolvePGliteInitOptions(this.rx.config.dbName, this.options).dataDir;
    return resolvePGliteBackupStorage(dataDir, 'backup').kind;
  }

  /**
   * 备份 manifest 记录的扩展名（已排序）。
   *
   * @remarks
   * 默认取 adapter 选项里注册的扩展；桌面代理子类覆写为 host 运行时实际加载的扩展。
   *
   * @returns 扩展名
   */
  protected backupExtensions(): Promise<readonly string[]> {
    return Promise.resolve(pgliteBackupExtensions(this.options));
  }

  /** PGlite NOTIFY 事件监听器（INSERT/UPDATE/DELETE 共用） */
  readonly #changeListener = (event: PGliteChangeEvent) => {
    void this.#trackChangeHandler(event);
  };

  /** 主表集上的业务表里有没有行（{@link AiaoRxAdapterPGlite.inspectStorage}）。 */
  async #hasBusinessRows(probe: PGlite): Promise<boolean> {
    // 连过一次的实例，`init()` 已把系统表补进 `config.entities`：它们一建库就有行，不算数据
    const business = this.rx.config.entities.filter(EntityType => !this.rx.systemEntities.includes(EntityType));
    for (const EntityType of business) {
      const metadata = getEntityMetadata(EntityType);
      const listed = await probe.query<{ exists: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2) AS "exists"',
        [getSchemaName(metadata, WorktreeTableSet.MAIN), metadata.tableName]
      );
      if (!listed.rows[0]?.exists) continue;
      const table = getTableNameByMetadata(metadata, WorktreeTableSet.MAIN);
      const rows = await probe.query(`SELECT 1 FROM ${table} LIMIT 1`);
      if (rows.rows.length > 0) return true;
    }
    return false;
  }

  /**
   * 事务执行体：提交，再等提交落盘。
   *
   * @remarks
   * 落盘排在事务收尾之后：没写进去时事务已经提交在内存库里，实体状态与事件必须按已提交结算，
   * 按回滚结算会让调用方重存一次、撞上已经在库里的行。
   */
  async #run_transaction<T extends TransactionFun>(
    transactionFun: T,
    transactionLog: boolean
  ): Promise<Awaited<ReturnType<T>>> {
    this.#assertWritable();
    const client = await this.#getClient();
    const result = await this.#commit_transaction(client, transactionFun, transactionLog);
    await client.flushCommits?.();
    return result;
  }

  async #commit_transaction<T extends TransactionFun>(
    client: IPGliteClient,
    transactionFun: T,
    transactionLog: boolean
  ): Promise<Awaited<ReturnType<T>>> {
    const transactionId = transactionLog ? crypto.randomUUID() : undefined;

    let executor: PGliteTransactionExecutor | undefined;
    const runTransaction = (): Promise<unknown> =>
      client.transaction(async tx => {
        executor = new PGliteTransactionExecutor(this, tx, transactionId ?? crypto.randomUUID());

        // 只读检出位的快照库：事务级只读，事务里的语句改不掉它（见 sealWorktreeReadOnly）
        if (this.#read_only_sealed) await tx.query('SET TRANSACTION READ ONLY');

        // 延迟外键约束检查到事务提交时
        await tx.query('SET CONSTRAINTS ALL DEFERRED');

        if (transactionLog && transactionId) {
          const statement = rx_adapter_switch_transaction_id(transactionId);
          await tx.query(statement.sql, statement.params);
        }

        // 执行事务函数
        // 传 executor：持有它才算「在本事务内」。既有的零参回调不受影响。
        const res = await transactionFun(executor);
        await executor.settleBeforeCommit();

        return res as Awaited<ReturnType<T>>;
      });

    try {
      const result = (await runTransaction()) as Awaited<ReturnType<T>>;
      // executor 自持状态：**绝不**从驱动的 tx.closed 派生 —— 该标志在失败路径上不翻转，
      // 逃逸出去的 tx 仍会以 autocommit 执行写入。
      executor?.settle('committed');
      if (executor) {
        this.settleRepositoryTransaction(executor, true);
        this.#dispatchCommittedEvents(executor);
      }
      return result;
    } catch (error) {
      // 回滚的 executor 连同挂在它上面的事件一起丢弃（INC-002）
      executor?.settle('rolled-back');
      if (executor) this.settleRepositoryTransaction(executor, false);
      throw error;
    }
  }

  /**
   * 派发挂在已提交事务上的事件（INC-002）。
   *
   * @param executor - 刚提交的事务
   *
   * @remarks
   * 提交已经落库，监听器抛错属于监听器自身的缺陷：就地记录并继续，不让它冒泡把已提交的事务报成失败——
   * 与 sqlite-core 提交后派 `TRANSACTION_COMMIT` 同一策略。
   */
  #dispatchCommittedEvents(executor: PGliteTransactionExecutor): void {
    for (const event of executor.takeCommittedEvents()) {
      try {
        this.rx.dispatchEvent(event);
      } catch (listenerError) {
        console.error('[rx-adapter-pglite] listener threw while dispatching a committed event:', listenerError);
      }
    }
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
        storage: new PgliteKeyringStorage(this)
      });
    }
  }

  #noEncryptedColumnsError(method: string): EncryptedConfigurationError {
    return new EncryptedConfigurationError({
      code: 'no_encrypted_columns',
      message: `adapter.encryption.${method} called but no entity declares an encrypted column`
    });
  }

  #assertWritable(): void {
    if (this.#lifecycle_state === 'bootstrap' || this.#lifecycle_state === 'ready') return;
    throw new AiaoRxAdapterPGliteError(`AiaoRx adapter is ${this.#lifecycle_state} and requires reconnect.`);
  }

  /**
   * 把适配器自身投影成 {@link ChangePipelineHost}。
   *
   * @remarks
   * `changePipelineGeneration` 等必须是 getter/setter：宿主读写的是适配器上的活状态，不能快照。
   * 字面量 getter 里的 `this` 指向 host 本身，因此统一经 `this.adapter` 回跳到适配器 ——
   * 该属性本就是 {@link ChangePipelineHost} 的一部分，不必再为此额外起一个 `this` 别名。
   */
  #createPipelineHost(): ChangePipelineHost {
    return {
      adapter: this,
      suppressedChangeTables: this.#suppressedChangeTables,
      pendingChangeHandlers: this.#pendingChangeHandlers,
      pendingChangeQueues: this.#pendingChangeQueues,
      changeErrors: this.#changeErrors,
      get changePipelineGeneration(): number {
        return this.adapter.#changePipelineGeneration;
      },
      set changePipelineGeneration(v: number) {
        this.adapter.#changePipelineGeneration = v;
      },
      get cachedClient(): IPGliteClient | undefined {
        return this.adapter.#cached_client;
      },
      get clientPromise(): Promise<IPGliteClient> | undefined {
        return this.adapter.#client_promise;
      }
    };
  }

  /** 系统表升级（系统 schema 迁移、旧名升级）共用的宿主视图。 */
  #systemSchemaHost(): SystemSchemaMigrationHost {
    return {
      entities: this.rx.config.entities,
      encryptionContext: this.encryptionContext,
      queue: this.#queue,
      suppressedChangeTables: this.#suppressedChangeTables,
      getClient: () => this.#getClient()
    };
  }

  #trackChangeHandler(event: PGliteChangeEvent): Promise<void> {
    return trackChangeHandler(this.#pipelineHost, event);
  }

  async #drainPendingChangeHandlers(deadline?: number, createTimeoutError?: () => Error): Promise<void> {
    return drainPendingChangeHandlers(this.#pipelineHost, deadline, createTimeoutError);
  }

  async #flushPendingChangePipeline(): Promise<void> {
    return flushPendingChangePipeline(this.#pipelineHost);
  }

  /** 绕过队列的内部查询。 */
  async #internal_query<T>(query: string, params?: unknown[], options?: QueryOptions): Promise<Results<T>> {
    const client = await this.#getClient();
    return client.query(query, params, options);
  }

  /**
   * 在库里启用服务端扩展（`CREATE EXTENSION IF NOT EXISTS`，幂等）。
   *
   * @remarks
   * 排在用户迁移与建表之前（`connect()` 里），用户迁移补建 `EXCLUDE` 约束时不必自己启用扩展。
   * 运行时没装载扩展包（桌面端由主进程 `createRuntime` 建 PGlite，扩展归宿主应用装）时
   * 在这里显式失败、点名缺什么，不留到第一次建表才报一条读不出原因的 SQL 错误（AC#6）。
   */
  async #ensureServerExtensions(client: IPGliteClient): Promise<void> {
    if (
      !pgliteServerExtensionRequirementsOf(this.rx.config.entities, entity => getEntityStorageMetadata(this.rx, entity))
        .btreeGist
    )
      return;
    try {
      await client.exec('CREATE EXTENSION IF NOT EXISTS btree_gist');
    } catch (error) {
      throw new AiaoRxAdapterPGliteError(
        '实体声明了区间排他（exclusions），需要 PGlite 的 btree_gist 扩展，但当前运行时没有装载它。' +
          '浏览器 / Node 下适配器自动装载；桌面端请在主进程创建 PGlite 时装载 ' +
          '@electric-sql/pglite/contrib/btree_gist。',
        'MISSING_SERVER_EXTENSION',
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * 解绑 PGlite NOTIFY 事件监听器
   */
  #detachClientListeners(client: IPGliteClient): void {
    const source = asPGliteChangeEventSource(client);
    if (!source) return;

    for (const changeType of [PGliteChangeType.INSERT, PGliteChangeType.UPDATE, PGliteChangeType.DELETE]) {
      source.removeEventListener(changeType, this.#changeListener);
    }
  }

  /** 单例客户端。 */
  #getClient(): Promise<IPGliteClient> {
    if (!this.#client_promise) {
      // 实例身份只有 adapter 知道；在客户端领取句柄前拦下，失败时句柄仍留给正确的实例。
      try {
        this.options.restoredDatabase?.assertAdoptableBy(this.rx, pgliteBackupExtensions(this.options));
      } catch (error) {
        return Promise.reject(error);
      }
      const client = this.createClient();
      // 初始化客户端并缓存
      this.#client_promise = client
        .init(this.rx.config.dbName, this.options)
        .then(() => {
          this.#cached_client = client;
          return client;
        })
        .catch(err => {
          this.#client_promise = undefined;
          throw err;
        });
    }
    return this.#client_promise!;
  }
}

/**
 * 扩展 AiaoRxAdapters 接口
 *
 * 将 PGlite 适配器注册到 AiaoRx 适配器类型系统中
 */
declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterPGlite;
  }
}
