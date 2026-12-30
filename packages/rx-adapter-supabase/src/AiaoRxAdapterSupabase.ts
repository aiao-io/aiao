/**
 * @fileoverview AiaoRx 的 Supabase Adapter
 *
 * 提供 AiaoRx 与 Supabase 的集成，支持：
 * - CRUD 操作（通过 Repository 模式）
 * - 批量操作（saveMany/removeMany/mutations）
 * - 事务支持（通过 PostgreSQL RPC）
 * - 实时订阅（通过 Supabase Realtime）
 */

import type {
  AiaoRx,
  AiaoRxGrant,
  AiaoRxIdentity,
  AiaoRxMutationsMap,
  BucketReadRequest,
  BucketReadResult,
  EntityType,
  IAiaoRxAdapter,
  IAiaoRxChange,
  IRepository,
  PullBatchRequest,
  QueryCacheEntityMetadata,
  RemoteBranchInfo,
  RemoteChange,
  RemoteEntityRef,
  RemoteMergeOptions,
  RemoteMergeResult,
  RepositoryInstance,
  RuleGroup,
  SwitchVersionActions
} from '@aiao/rx';
import {
  AiaoRxAdapterRemoteBase,
  getEntityMetadata,
  getSyncConfig,
  needsPull,
  RX_ANONYMOUS_SUBJECT,
  tryGetEntityStatus
} from '@aiao/rx';
import {
  createClient,
  RealtimeChannel,
  type AuthChangeEvent,
  type Session,
  type SupabaseClient
} from '@supabase/supabase-js';
import { defer, from, map, Observable, of } from 'rxjs';
import {
  assert_batch_primary_key_column,
  build_delete_params,
  build_upsert_params,
  group_by_type
} from './AiaoRxAdapterSupabase.utils.js';
import { parseBucketExchange, parseMergeAndRead } from './bucket-exchange.js';
import { resolveEntityScope, type EntityScope } from './entity_scope.js';
import { SupabaseConfigError, SupabaseDataError, SupabaseUnsupportedPropertyTypeError } from './errors.js';
import {
  handleSupabaseChanges,
  RX_CHANGES_EVENT,
  RX_CHANGES_TOPIC,
  rxChangesTopicForBucket
} from './handle_supabase_change.js';
import { LEGACY_SERVER_VERSION_RPC } from './legacy-system-names.js';
import { chunk_values, select_after_id, select_all_pages, SUPABASE_IN_CHUNK_SIZE } from './pagination.js';
import {
  assert_postgrest_ok,
  is_transport_failure,
  settle_postgrest_failure,
  type PostgrestErrorBody
} from './postgrest-error.js';
import { apply_rule_group } from './rule_group_builder.js';
import { resolve_supabase_schema } from './schema.utils.js';
import { normalizeSupabaseScope } from './supabase-scope.js';
import {
  ADAPTER_NAME,
  assertSnapshotFilterSupported,
  backendMismatchOf,
  canReceiveChangeNotifications,
  getUnsupportedProperty,
  identityOfAccessToken,
  isRetryableSupabaseWriteError,
  isSameBucketSet,
  REALTIME_RECONNECT_BASE_DELAY_MS,
  REALTIME_RECONNECT_MAX_DELAY_MS,
  REALTIME_RECONNECTABLE_STATUSES,
  REALTIME_SETTLE_WAIT_MS,
  RealtimeSubscriptionBatch,
  RETRYABLE_SUPABASE_WRITE_MAX_ATTEMPTS,
  RETRYABLE_SUPABASE_WRITE_RETRY_DELAY_MS,
  settleWithin,
  SUPABASE_SDK_VERSION,
  supabaseSyncedEntities,
  validateArrayResponse,
  validateMergeResponse,
  validateMutationsResponse,
  validatePushBranchesResponse,
  wait,
  type RealtimeState,
  type RetryableWriteResponse,
  type SupabaseRlsCheckResult
} from './supabase.helpers.js';
import {
  SupabaseAdapterOptions,
  type SupabaseEntityHistoryItem,
  type SupabaseEntityHistoryOptions,
  type SupabaseEntitySyncInfo,
  type SupabasePendingChangeProbe,
  type SupabasePublicSnapshotManifest,
  type SupabaseRlsCheckTable,
  type SupabaseScopedSyncIdentity
} from './supabase.interface.js';
import { build_merge_changes_payload } from './supabase.merge-changes.js';
import {
  formatRlsRpcError,
  formatRlsUnexpectedError,
  getRlsCheckOptions,
  handleRlsCheckFailure,
  resolveRlsCheckTables
} from './supabase.rls.js';
import { SupabaseRepository } from './SupabaseRepository.js';
import { SupabaseTreeRepository } from './SupabaseTreeRepository.js';

export { ADAPTER_NAME, SUPABASE_SDK_VERSION };

type AuthStateChangeListener = (callback: (event: AuthChangeEvent, session: Session | null) => void) => {
  data: { subscription: { unsubscribe: () => void } };
};

/** `rx_caller_grants()` 的一行：非空的作用域键，与非空字符串的权限名数组 */
const isGrantRow = (row: unknown): row is AiaoRxGrant => {
  const { scope, permissions } = (row ?? {}) as Partial<Record<'scope' | 'permissions', unknown>>;
  const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
  return isText(scope) && Array.isArray(permissions) && permissions.every(isText);
};

/** `rx_entity_sync_info()` 的答案：字符串的命名空间与实体名，字符串或 `null` 的表名，布尔的分区标记 */
const isEntitySyncInfo = (value: unknown): value is SupabaseEntitySyncInfo => {
  const { namespace, entity, tableName, bucketed, bucketScope } = (value ?? {}) as Partial<
    Record<keyof SupabaseEntitySyncInfo, unknown>
  >;
  return (
    typeof namespace === 'string' &&
    typeof entity === 'string' &&
    (typeof tableName === 'string' || tableName === null) &&
    typeof bucketed === 'boolean' &&
    (bucketScope === undefined || (bucketed && (bucketScope === 'public' || bucketScope === 'user')))
  );
};

/**
 * 公开分区的版本清单（US-248）：非空字符串的远端身份与对象形状的版本表（每一项的版本在用到时再逐项校验）
 */
const validManifest = (value: unknown): value is SupabasePublicSnapshotManifest => {
  const { backendId, versions } = (value ?? {}) as Partial<Record<keyof SupabasePublicSnapshotManifest, unknown>>;
  return (
    typeof backendId === 'string' &&
    backendId.length > 0 &&
    typeof versions === 'object' &&
    versions !== null &&
    !Array.isArray(versions)
  );
};

/**
 * 计数类 RPC 的一项答案：非负安全整数
 *
 * @remarks
 * 参考 SQL 交回 JSON 数字，只收数字，不先转成数字再校验：`Number(null)` 与 `Number('')` 都是 0，
 * 坏应答会被当成「没有待拉」，把「远端有变更」显示成「已同步」。
 */
const isChangeCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Supabase 适配器
 *
 * @remarks
 * 按参考 SQL 的生产权限部署后，分区日志按调用者的 caller buckets 做读取隔离：anon 默认只读 `public`，
 * authenticated 只读已授权区。通用日志拉取、推送、分支登记与实时通知仍只对已登录身份开放。
 * 传入应用里已经登录的客户端，或使用带 JWT 的 `accessToken` 回调。只给 `supabaseUrl` + `supabaseKey`
 * 时适配器自建一个没有会话的客户端，只适合公开区只读 RPC 或直读业务表。
 *
 * 实例里没有实体经它同步（实体全部只存本地，共享数据由应用自己的服务端命令改变）时，适配器只接身份与授权（US-238）：
 * 连接时不做 RLS 自检、不订阅变更频道、不问分区，服务端只需部署授权函数 `rx_caller_grants()`；
 * 日志同步的方法（`backendId()`、`syncIdentity()`、日志的拉取与推送、分区的读取、分支的推送与拉取）报 {@link SupabaseConfigError}；
 * `branchExists()` 不发请求、答 `false`：这样的实例从不把分支登记到远端，history 插件在本地建分支之前的远端预检照常放行。
 * 经它同步的实体指生效配置带远端、同步类型会从远端拉取的业务实体：`Full`、`Filter`、`QueryCache` 与只读远程。
 *
 * @example
 * ```typescript
 * const supabase = createClient('https://xxx.supabase.co', 'your-anon-key');
 * // …应用在这里完成登录，supabase 带上了用户会话
 *
 * rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: supabase }));
 * ```
 */
export class AiaoRxAdapterSupabase extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  #client: SupabaseClient;
  #channels: RealtimeChannel[] = [];
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempt = 0;
  /**
   * 构造之后、`connect()` 之前与 `disconnect()` 之后都是 `closed`
   *
   * @remarks
   * 订阅只由 `connect()` 发起（RLS 自检、实体校验都在那里）。auth 监听构造时就装上了，`connect()` 之前的登录事件
   * 照样会进来；轮换见到 `closed` 就不订阅，否则从没连过的适配器会自己起订阅、派发远端事件。
   */
  #realtimeState: RealtimeState = 'closed';
  #realtimeQueue: Promise<void> = Promise.resolve();
  #realtimeGeneration = 0;
  #realtimeIdentityKey: string | null = null;
  /**
   * 现有频道订阅时的分区集合；那次查询失败（只订阅了旧日志频道）时为空集
   *
   * @remarks
   * 只在有频道时才有意义，由 `#createRealtimeChannels()` 先记下、再交出频道，与 `#channels` 同步更新。
   * `getCallerBuckets()` 拿读到的分区与它对账，见 `#followRealtimeBuckets()`。
   */
  #subscribedBuckets: ReadonlySet<string> = new Set();
  /**
   * 批读要等的那一批订阅（US-246）：`connect()` 或换身份建出的现有频道；没有频道、或现有频道是断线重连建出的时为 `undefined`，
   * 见 {@link AiaoRxAdapterSupabase.realtimeSettled}
   */
  #realtimeBatch: RealtimeSubscriptionBatch<RealtimeChannel> | undefined;
  #authStateSubscription: { unsubscribe: () => void } | null = null;
  /** 服务端协议探针已得到确定答复（新服务端，或新旧函数都不在）；探针失败时保持 `false`，下一次连接再问 */
  #serverProtocolChecked = false;
  #bucketExchange = false;
  #pushBackendCheck = false;
  #mutationsReconcile = false;
  #pullRecordCount = false;
  #rlsCheckDone = false;
  #databaseVersion: string | null = null;
  #supabaseScope: string | null = null;
  readonly name = ADAPTER_NAME;
  /**
   * `rx_mutations` 能先把外键写空、再补写（`p_deferred_columns`，US-038）
   *
   * @remarks
   * 服务端要升级到带第七个参数的 `rx_mutations`；没升级时需要补写的批次报 {@link SupabaseConfigError}，
   * 不需要补写的推送照常可用。
   */
  override readonly supportsDeferredForeignKeys = true;

  get client(): SupabaseClient {
    return this.#client;
  }

  /** 当前连接已协商的单分区批读范围。 */
  get bucketExchangeScope(): 'public' | 'user' | undefined {
    return this.#bucketExchange ? this.options.bucketExchange : undefined;
  }

  /**
   * 写入能否在同一个事务里核对远端身份（US-245）
   *
   * @remarks
   * 服务端 `rx_server_protocol()` 声明了 `pushBackendCheck` 时为 `true`：`rx_mutations` 收 `p_backend_id`，写完日志之后比对，
   * 对不上整个事务回滚。连接时随协议探针协商；探针没答上来（离线）时为 `false`，下一次连接再问。
   */
  override get supportsExpectedBackendId(): boolean {
    return this.#pushBackendCheck;
  }

  /**
   * 写入能否在同一个事务里带回读取（US-044）、做条件写入（US-247）
   *
   * @remarks
   * 服务端 `rx_server_protocol()` 声明了 `mutationsReconcile` 时为 `true`：带 `reconcile` 的 `mergeChanges()` 换成
   * `rx_mutations_reconcile`，写入（条件写入时先核对游标之后没有别的客户端的改动）与按请求读一页在同一个事务里。
   * 连接时随协议探针协商；探针没答上来（离线）时为 `false`，下一次连接再问。
   */
  override get supportsMergeReconcile(): boolean {
    return this.#mutationsReconcile;
  }

  /**
   * 待拉数能否按记录计（US-226）
   *
   * @remarks
   * 服务端 `rx_server_protocol()` 声明了 `pullRecordCount` 时为 `true`：日志记下客户端事务、实时通知带上它，
   * 远端事件的实体因此带 `transactionId`，同一事务只算一条待拉记录；`rx_pending_change_counts` 也按记录数。
   * 没声明（旧服务端）时通知里没有事务，待拉数照旧按行计。连接时随协议探针协商。
   */
  get pullRecordCount(): boolean {
    return this.#pullRecordCount;
  }

  constructor(
    rx: AiaoRx,
    readonly options: SupabaseAdapterOptions
  ) {
    super(rx);

    if (options.client) {
      this.#client = options.client;
      this.#supabaseScope = resolveSupabaseScope(options.supabaseUrl, options.client);
      this.#installAuthStateListener();
      return;
    }

    const supabaseUrl = options.supabaseUrl?.trim();
    const supabaseKey = options.supabaseKey?.trim();
    if (!supabaseUrl || !supabaseKey) {
      throw new SupabaseConfigError('A non-empty supabaseUrl and supabaseKey are required when client is not supplied');
    }

    this.#client = createClient(supabaseUrl, supabaseKey);
    this.#supabaseScope = normalizeSupabaseScope(supabaseUrl);
    this.#installAuthStateListener();
  }

  // ============================================
  // 连接管理
  // ============================================

  async connect(): Promise<IAiaoRxAdapter> {
    this.#assertConfiguredEntitiesSupported();
    await this.#verifyServerProtocol();
    await this.#verifyRlsConfiguration();
    await this.#enqueueRealtime(async () => {
      this.#clearReconnectTimer();
      this.#installAuthStateListener();
      if (this.#channels.length > 0) {
        // 已在订阅：令牌换了主人（应用切换账号后再调 connect()）就按新身份重建
        await this.#client.realtime.setAuth();
        this.#followRealtimeIdentity(this.#client.realtime.accessTokenValue);
        return;
      }

      this.#realtimeState = 'connecting';
      this.#channels = (await this.#createRealtimeChannels(true)) ?? [];
      // 没登录、或实例里没有实体经这个远端同步（US-238）时不订阅：保持 idle，下一次 connect() 会按新的令牌重新判断
      if (this.#channels.length === 0) this.#realtimeState = 'idle';
    });
    return this;
  }

  async disconnect(): Promise<void> {
    await this.#enqueueRealtime(async () => {
      this.#realtimeState = 'closed';
      this.#clearReconnectTimer();
      this.#reconnectAttempt = 0;
      this.#realtimeGeneration += 1;
      this.#authStateSubscription?.unsubscribe();
      this.#authStateSubscription = null;
      await this.#removeRealtimeChannels();
    });
  }

  async version(): Promise<string> {
    if (this.#databaseVersion) return this.#databaseVersion;

    const { data, error, status } = await this.#client.rpc('rx_server_version');
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to get database version');
    if (typeof data !== 'string' || data.trim().length === 0) {
      throw new SupabaseDataError('Failed to get database version: invalid response data');
    }

    this.#databaseVersion = data.trim();
    return this.#databaseVersion;
  }

  /**
   * 远端身份：`rx_backend` 单行表里的 id
   *
   * @returns 远端库的身份值；库重建或 `TRUNCATE rx_change` 后换新值
   * @throws {SupabaseDataError} 远端没有身份行（参考 SQL 未执行，或那一行被删）
   *
   * @remarks
   * 不缓存：远端可能在连接期间被重建，同步插件每次与远端交换数据之前都要读到当前值。
   */
  async backendId(): Promise<string> {
    this.#assertSyncsEntities('backendId');
    const { data, error, status } = await this.#client.rpc('rx_backend_id');
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to get backend id');
    if (typeof data !== 'string' || data.length === 0) {
      throw new SupabaseDataError('Failed to get backend id: public.rx_backend has no row');
    }
    return data;
  }

  /**
   * 当前调用者的身份（US-035）
   *
   * @returns 当前 Supabase project scope 与会话令牌的 subject
   * @throws {SupabaseConfigError} 令牌声称是已登录角色却没有 `sub`
   *
   * @remarks
   * 取的是**此刻**随请求发出的令牌，每次回答之前先 `realtime.setAuth()` 让客户端刷新它，不缓存：
   * 会话可能在两次请求之间换了主人。不读 `client.auth`：客户端配了 `accessToken` 选项时，
   * supabase-js 对 `client.auth` 的任何访问都抛错；而 Realtime 持有的就是 PostgREST 请求带的那个令牌。
   * 取令牌与每个 PostgREST 请求走同一条路径（`accessToken` 回调或 `auth.getSession()`），不为身份另发请求：
   * 令牌临期时的刷新由 auth-js 去重，本来就会发生在紧接着的那个请求上。
   *
   * 令牌换了主人而 Realtime 还按旧身份订阅着时，顺带重建频道：`accessToken` 模式没有 auth 事件可听，
   * 私有频道又是在加入时按身份授权的。
   */
  override async callerIdentity(): Promise<AiaoRxIdentity> {
    await this.#client.realtime.setAuth();
    const accessToken = this.#client.realtime.accessTokenValue;
    const identity = this.#identityFromSubject(identityOfAccessToken(accessToken));
    this.#followRealtimeIdentity(accessToken);
    return identity;
  }

  // ============================================
  // 批量操作
  // ============================================

  /**
   * 批量保存实体（upsert 语义，非事务）
   *
   * @throws {SupabaseConfigError} 批内有实体的主键 `id` 映射到了别的物理列（批量写只支持默认 `id` 列）
   */
  async saveMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    if (entities.length === 0) return [];
    const grouped = group_by_type(entities);
    // 整批先查再写：executeUpsert 逐组落库，查到后面的组才抛会留下前面已写入的半批
    for (const EntityType of grouped.keys()) assert_batch_primary_key_column(getEntityMetadata(EntityType), 'saveMany');
    return this.executeUpsert(grouped);
  }

  /**
   * 批量删除实体（非事务）
   */
  async removeMany<T extends EntityType>(entities: InstanceType<T>[]): Promise<InstanceType<T>[]> {
    if (entities.length === 0) return [];
    return this.executeDelete(group_by_type(entities));
  }

  /**
   * 批量修改实体（事务）
   *
   * 通过 PostgreSQL RPC 调用 `rx_mutations` 存储过程，
   * 在单个数据库事务中执行所有操作，确保原子性。
   *
   * @returns 新增和修改的服务器最终行，以及删除的原实体
   * @throws {SupabaseConfigError} 批内有实体的主键 `id` 映射到了别的物理列，RPC 不会发出
   * @throws {SupabaseDataError} 修改被拒绝时为 `42501`，目标行不存在时为 `RX001`；整批回滚
   */
  async mutations<T extends EntityType>(options: AiaoRxMutationsMap<T>): Promise<InstanceType<T>[]> {
    for (const EntityType of [...options.create.keys(), ...options.update.keys(), ...options.remove.keys()]) {
      assert_batch_primary_key_column(getEntityMetadata(EntityType), 'mutations');
    }
    const userId = this.rx.context.userId;

    const upserts = build_upsert_params(options.create, userId, 'insert');
    const updates = build_upsert_params(options.update, userId, 'update');
    const deletes = build_delete_params(options.remove);

    if (upserts.length === 0 && updates.length === 0 && deletes.length === 0) {
      return [];
    }

    // 调用 RPC（瞬时网络错误自动重试）
    const upserted = await this.executeRetryableWrite(
      'execute transaction',
      async () => {
        const { data, error, status } = await this.#client.rpc('rx_mutations', {
          p_upserts: upserts,
          p_updates: updates,
          p_deletes: deletes
        });
        return { data, error, status };
      },
      validateMutationsResponse<InstanceType<T>>
    );

    // 组装返回结果
    const results = [...upserted];
    for (const [, entities] of options.remove) {
      results.push(...entities);
    }

    return results;
  }

  // ============================================
  // Repository（仓库）
  // ============================================

  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(EntityType: T): RT {
    this.#assertEntitySupported(EntityType);
    const cachedRepository = this.repository_cache.get(EntityType);
    if (cachedRepository) {
      return cachedRepository as RT & RepositoryInstance<T>;
    }

    const metadata = getEntityMetadata(EntityType);
    const repository: SupabaseRepository<T> | SupabaseTreeRepository<T> =
      metadata.features?.tree ?
        new SupabaseTreeRepository<T>(this, EntityType)
      : new SupabaseRepository<T>(this, EntityType);

    this.repository_cache.set(EntityType, repository);
    return repository as unknown as RT;
  }

  // ============================================
  // 工具方法
  // ============================================

  async isTableExisted(EntityType: EntityType): Promise<boolean> {
    const metadata = getEntityMetadata(EntityType);
    const client = this.getSchemaClient(metadata.namespace);
    const result = await client.from(metadata.tableName).select('*', { count: 'exact', head: true });

    // 这里不能用 `assert_postgrest_ok`：本方法把 404 / 406 当成「表不存在」的**正常答案**，
    // 而那些响应是带 error 的。可达性只关心「够不够得着」——拿到任何状态码都算够得着，
    // 判据仍是 `is_transport_failure` 那一份，不在这儿另写。
    if (!is_transport_failure(result)) this.rx.reachability.report(null);

    if (result.status === 200 || result.status === 206) return true;
    if (result.status === 204 || result.status === 404 || result.status === 406) return false;

    throw settle_postgrest_failure(
      this.rx.reachability,
      { error: result.error ?? { message: `status ${result.status}` }, status: result.status },
      'Failed to check table existence'
    );
  }

  // ============================================
  // Pull/Push 同步方法
  // ============================================

  /**
   * 从远程拉取变更记录
   *
   * @param sinceId - 拉取此 ID 之后的变更（不包含该 ID）
   * @param limit - 最大拉取数量
   * @param repositoryFilter - 可选的实体过滤列表（用于 repository-level sync）
   * @param filter - 可选的行级过滤条件（用于 SyncType.Filter）
   * @returns AiaoRxChange 记录数组，按 id ASC 排序
   *
   * @remarks
   * 使用 id 而非 createdAt 作为游标，避免同毫秒内多条记录导致的重复问题
   *
   * 只拉未分区日志（`bucket IS NULL`）。分区日志只带元数据，正文要按调用者身份从业务表派生，经
   * {@link AiaoRxAdapterSupabase.pullBucketChanges} 拉取。
   *
   * 当提供 filter 参数时，调用 `rx_pull_changes` RPC 在变更日志的快照上求值，不 JOIN 当前业务表：
   * `beforeData` 或 `afterData` 任一命中即返回整条变更，`snapshotComplete = false` 的历史变更不经过滤直接返回。
   * 删除一律返回，删之前就不符合条件的不带内容：设备手里可能还留着早先离开条件的那一行（服务端脚本 0.1.0 起）。
   * 因此 filter 只用于少拉数据，不是行级隔离边界。
   */
  async pullChanges(
    sinceId: number,
    limit: number = 1000,
    repositoryFilter?: string[],
    filter?: RuleGroup<unknown>,
    branchId?: string
  ): Promise<RemoteChange[]> {
    this.#assertSyncsEntities('pullChanges');
    if (limit <= 0) return [];

    const scopes = this.#resolveRepositoryScopes(repositoryFilter);
    if (filter) {
      if (scopes?.length !== 1) {
        throw new SupabaseConfigError(
          `pullChanges: a row-level filter requires exactly one repository scope, got ${scopes?.length ?? 0}. ` +
            `Pass a single-entity repositoryFilter, or call pullChanges once per entity.`
        );
      }
      assertSnapshotFilterSupported(filter);
      const scope = scopes[0];
      // RPC 返回的是行集，同样受 max-rows 截断：按 id 游标翻页
      const rows = await select_after_id(
        async (afterId, pageSize) => {
          const { data, error, status } = await this.#client.rpc('rx_pull_changes', {
            p_since_id: afterId,
            p_limit: pageSize,
            p_namespace: scope.namespace,
            p_entity: scope.entity,
            p_branch_id: branchId ?? null,
            p_filter: filter
          });
          assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to pull changes');
          if (!Array.isArray(data)) {
            throw new SupabaseDataError('Failed to pull changes: invalid response data');
          }
          return data;
        },
        sinceId,
        limit
      );
      return rows.map(row => ({
        ...row,
        createdAt: new Date(row.createdAt),
        updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
      })) as RemoteChange[];
    }

    const rows = await select_after_id(
      async (afterId, pageSize) => {
        let query = this.#client
          .from('rx_change')
          .select('*')
          .gt('id', afterId)
          .is('bucket', null)
          .order('id', { ascending: true })
          .limit(pageSize);
        if (scopes?.length === 1) {
          query = query.eq('namespace', scopes[0].namespace).eq('entity', scopes[0].entity);
        } else if (scopes && scopes.length > 1) {
          query = query.or(scopes.map(scope => this.#buildScopeCondition(scope)).join(','));
        }
        if (branchId) {
          query = query.eq('branchId', branchId);
        }
        const { data, error, status } = await query;
        assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to pull changes');
        return data ?? [];
      },
      sinceId,
      limit
    );

    return rows.map(row => ({
      ...row,
      createdAt: new Date(row.createdAt),
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
    }));
  }

  /**
   * 当前调用者可读的分区（US-033）
   *
   * @returns `rx_caller_buckets()` 的结果：anon 默认 `['public']`，登录用户默认再加 `user:<id>`，应用可扩展租户区
   * @throws {SupabaseDataError} 远端返回的不是非空字符串数组
   *
   * @remarks
   * 变更通知的频道按分区订阅，分区却会在会话中途变（管理员把成员加进或移出租户）。已在订阅时，
   * 读到的分区与订阅时的集合（不计顺序与重复）对不上，就排进实时队列按新分区重建频道：新分区的提示
   * 不必等断线重连，被撤销分区的频道也随之退订。同步插件每次分区拉取与待拉数统计都会调用本方法，
   * 成员变动在下一次同步里就被跟上。
   *
   * 重建是排队后台进行的，不改变本方法的返回值，也不会让它失败；查询失败或应答形状不对时照常抛出，频道保持原样。
   * 没有订阅（未登录、尚未 `connect()`、已 `disconnect()`）时不动：订阅只由 `connect()` 发起。
   */
  async getCallerBuckets(): Promise<string[]> {
    this.#assertSyncsEntities('getCallerBuckets');
    const { data, error, status } = await this.#client.rpc('rx_caller_buckets');
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to resolve caller buckets');
    if (!Array.isArray(data) || !data.every(bucket => typeof bucket === 'string' && bucket.length > 0)) {
      throw new SupabaseDataError('Failed to resolve caller buckets: invalid response data');
    }
    this.#followRealtimeBuckets(data);
    return data;
  }

  /** 主干批读。服务端以调用者身份验证分区，完整授权集合仍用于维护实时订阅。 */
  async readBucketPages(
    backendId: string,
    requests: readonly BucketReadRequest[],
    limit: number
  ): Promise<BucketReadResult> {
    this.#assertSyncsEntities('readBucketPages');
    if (!this.bucketExchangeScope) throw new SupabaseConfigError('Bucket exchange not enabled');
    const shared = await this.#readPublicSnapshot(backendId, requests, limit);
    if (shared) return shared;
    const { data, error, status } = await this.#client.rpc('rx_sync_exchange', {
      p_backend_id: backendId,
      p_requests: requests,
      p_limit: limit
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to read bucket pages');
    const { subject } = await this.callerIdentity();
    const result = parseBucketExchange(data, backendId, subject, requests, limit);
    if (!result.mismatch) this.#followRealtimeBuckets(result.buckets);
    return result;
  }

  /**
   * 等最近一次订阅的那一批变更频道都有了结局（订阅上或失败），最多等 2 秒（US-246）
   *
   * @returns 有了结局、频道被拆掉或等满上限时完成；没在订阅（连接之前、访客、断开之后、这一批早已有了结局）时立即完成；不会失败
   *
   * @remarks
   * 同步插件在批读之前等它：订阅就绪之后发出的读取覆盖了订阅之前的全部变更，之后的变更由通知计数，
   * 订阅之后的那次待拉统计就不必再发。这一批有了结局时先请求待拉校验、再让等着的读取继续，
   * 读取发出的时刻因此排在校验请求之后。只是等待：不发请求，也不改变订阅本身。
   *
   * 等的是 `connect()` 与换身份建出的那一批；断线重连建出的那一批不等：Realtime 连不上时重连一批接一批，
   * 每批都要等到加入超时，拉取不陪着等。
   */
  async realtimeSettled(): Promise<void> {
    const batch = this.#realtimeBatch;
    if (batch) await settleWithin(batch.settled, REALTIME_SETTLE_WAIT_MS);
  }

  /**
   * 当前调用者在各作用域上的成员权限（US-029）
   *
   * @returns `rx_caller_grants()` 的结果，每行映射成 `{ scope, permissions }`；平台默认是登录用户自己的
   *   `user:<id>` 区 `read + edit`，anon 一行都没有，应用经覆盖加上租户成员权限
   * @throws {SupabaseConfigError} 服务端没有部署 `rx_caller_grants()`（PostgREST 回 `PGRST202`）
   * @throws {SupabaseDataError} 远端拒绝，或返回的不是 `{ scope, permissions }` 数组
   * @throws `NetworkOfflineError` 连不上远端
   *
   * @remarks
   * 授权由服务端按当前会话裁决，成员表改了下一次请求就生效，不取自令牌里的声明。核心只在有实体声明了作用域时问它：
   * 远端连接时、同步每一轮进门时与 `rx.grants.refresh()`。写策略与这里读的是同一份授权（`rx_caller_scopes`），
   * 本机按它判定的结果与 RLS 对得上。
   */
  override async callerGrants(): Promise<readonly AiaoRxGrant[]> {
    const { data, error, status } = await this.#client.rpc('rx_caller_grants');
    if (error?.code === 'PGRST202') {
      throw new SupabaseConfigError(
        'The server has no public.rx_caller_grants(), so the grant snapshot for entities that declare ' +
          'access.scope cannot be read. Deploy the reference SQL first: ' +
          'website/docs/migration/supabase-member-permissions.md'
      );
    }
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to resolve caller grants');
    if (!Array.isArray(data) || !data.every(isGrantRow)) {
      throw new SupabaseDataError('Failed to resolve caller grants: invalid response data');
    }
    return data.map(({ scope, permissions }) => ({ scope, permissions }));
  }

  /**
   * 读一行的远端变更历史（US-229）
   *
   * @param EntityType - 实体类
   * @param entityId - 行 id
   * @param options - 分页：`afterId` 传上一页最后一条的 `id`，`limit` 一页最多几条（1～1000）
   * @returns 调用者当前能编辑的那些历史，按写入顺序；正文只含调用者有列权限的列
   * @throws {SupabaseDataError} 远端拒绝（没有部署读取 RPC，或调用者没有执行权：anon 一律没有）或返回的形状不对
   *
   * @remarks
   * 历史与同步日志分开存放：同步日志按区开放读取、分区日志不带正文；历史记每次生效的业务写入的完整前后快照、
   * 操作者与来源，只经服务端的 `rx_entity_history` 读取。能不能看由服务端的 `rx_caller_can_edit` 按每条历史
   * 记录时的行判定：一行换了租户之后，改动前的历史只对旧租户的成员可见；行删掉之后，它的历史照样按删除前的行开放。
   * 修改的前像另判一次：换租户那一条记在新租户，调用者不能编辑改动前的行时 `beforeData` 与 `inversePatch` 为 `null`。
   *
   * @example
   * ```ts
   * const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
   * const history = await adapter.getEntityHistory(CatalogItem, item.id);
   * for (const entry of history) console.log(entry.createdAt, entry.actor, entry.patch);
   * ```
   */
  async getEntityHistory<T extends EntityType>(
    EntityType: T,
    entityId: string | number,
    options: SupabaseEntityHistoryOptions = {}
  ): Promise<SupabaseEntityHistoryItem[]> {
    const { namespace, name } = getEntityMetadata(EntityType);
    const { data, error, status } = await this.#client.rpc('rx_entity_history', {
      p_namespace: namespace,
      p_entity: name,
      p_entity_id: String(entityId),
      ...(options.afterId === undefined ? {} : { p_after_id: options.afterId }),
      ...(options.limit === undefined ? {} : { p_limit: options.limit })
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to read entity history');
    if (!Array.isArray(data) || !data.every(isEntityHistoryRow)) {
      throw new SupabaseDataError('Failed to read entity history: invalid response data');
    }
    return data.map(item => ({ ...item, createdAt: new Date(item.createdAt) }));
  }

  /**
   * 实体在远端的登记信息（US-033）
   *
   * @param namespace - 实体命名空间（即业务表所在 schema）
   * @param entity - 实体名
   * @returns 业务表名与是否按 `rx_bucket` 分区；没登记过的实体 `bucketed` 为 `false`
   * @throws {SupabaseDataError} 远端返回的形状不对
   */
  async getEntitySyncInfo(namespace: string, entity: string): Promise<SupabaseEntitySyncInfo> {
    this.#assertSyncsEntities('getEntitySyncInfo');
    const { data, error, status } = await this.#client.rpc('rx_entity_sync_info', {
      p_namespace: namespace,
      p_entity: entity
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to resolve entity sync info');
    if (!isEntitySyncInfo(data)) {
      throw new SupabaseDataError('Failed to resolve entity sync info: invalid response data');
    }
    return data;
  }

  /**
   * 一次问齐多个实体的登记信息（US-236）
   *
   * @param entities - 要问的实体
   * @returns 与 `entities` 同序，每一项同 {@link AiaoRxAdapterSupabase.getEntitySyncInfo}；`entities` 为空时不发请求
   * @throws {SupabaseDataError} 远端返回的形状不对，或项数、顺序与请求对不上
   *
   * @remarks
   * 同步状态统计与拉取每一轮问一次，不再逐个实体打 `rx_entity_sync_info`。按下标交回答案，所以逐项核对实体：
   * 错位会把别的实体的分区标记安到这个实体头上，分区实体被当成不分区，拉取只读未分区日志、静默拉空。
   *
   * 服务端要部署了 `rx_entity_sync_infos`（参考 SQL 的 `02-rx-sync-functions.sql`），旧服务端报 PostgREST 的 `PGRST202`：
   * 与按区函数同一个升级顺序，先升级 SQL，再升级客户端。
   */
  async getEntitySyncInfos(
    entities: readonly { namespace: string; entity: string }[]
  ): Promise<SupabaseEntitySyncInfo[]> {
    this.#assertSyncsEntities('getEntitySyncInfos');
    if (entities.length === 0) return [];
    const { data, error, status } = await this.#client.rpc('rx_entity_sync_infos', {
      p_entities: entities.map(({ namespace, entity }) => ({ namespace, entity }))
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to resolve entity sync infos');
    const answers: unknown[] = Array.isArray(data) ? data : [];
    const matches = (info: unknown, index: number) =>
      isEntitySyncInfo(info) && info.namespace === entities[index].namespace && info.entity === entities[index].entity;
    if (answers.length !== entities.length || !answers.every(matches)) {
      throw new SupabaseDataError('Failed to resolve entity sync infos: invalid response data');
    }
    return answers as SupabaseEntitySyncInfo[];
  }

  /**
   * 一次数清多个待拉数探针（US-236）
   *
   * @param probes - 探针：实体（分区实体细到一个区）、游标与本库推上去的远端 id
   * @param branchIds - 只数这些分支，与拉取同口径
   * @returns 与 `probes` 同序的条数；`probes` 为空时不发请求
   * @throws {SupabaseDataError} 远端返回的不是与探针等长的非负安全整数数组
   *
   * @remarks
   * 以调用者身份数（`rx_pending_change_counts` 是 `SECURITY INVOKER`）：`rx_change` 的 RLS 只放行调用者可读的分区
   * 与 authenticated 的未分区日志，分区此刻已被撤销时数出 0，与 {@link AiaoRxAdapterSupabase.getBucketChangeCount} 同口径。
   * 本库推上去的远端 id 随请求体发出，不受请求地址长度的限制，不用分批。旧服务端没有这个函数时同
   * {@link AiaoRxAdapterSupabase.getEntitySyncInfos}，报 `PGRST202`。
   */
  async countPendingChanges(
    probes: readonly SupabasePendingChangeProbe[],
    branchIds: readonly string[]
  ): Promise<number[]> {
    this.#assertSyncsEntities('countPendingChanges');
    if (probes.length === 0) return [];
    const { data, error, status } = await this.#client.rpc('rx_pending_change_counts', {
      p_probes: probes.map(({ namespace, entity, bucket, afterId, excludeIds }) => ({
        namespace,
        entity,
        bucket,
        afterId,
        excludeIds: [...excludeIds]
      })),
      p_branch_ids: [...branchIds]
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to count pending changes');
    const counts: unknown[] = Array.isArray(data) ? data : [];
    if (counts.length !== probes.length || !counts.every(isChangeCount)) {
      throw new SupabaseDataError('Failed to count pending changes: invalid response data');
    }
    return counts as number[];
  }

  /**
   * 分区日志的水位：某个 bucket 在给定分支上的最大日志 id（US-033）
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @param bucket - 调用者可读的分区
   * @param branchIds - 只算这些分支（通常是当前分支及其祖先）；不传时算全部分支
   * @returns 最大日志 id，没有日志时为 0
   * @throws {SupabaseDataError} 分区不属于调用者（`42501`），或返回值不是非负安全整数的 JSON 数字
   *
   * @remarks
   * 拉取只拉给定分支的日志，水位必须同口径：把别的分支算进来，游标就永远追不上它。
   *
   * 参考 SQL 声明 `RETURNS integer`，PostgREST 一定交回 JSON 数字，所以只收数字，不先转成数字再校验：
   * `Number(null)` 与 `Number('')` 都是 0，空应答会被当成水位 0，把「远端有变更」显示成「已同步」。
   */
  async getBucketSnapshotPoint(
    namespace: string,
    entity: string,
    bucket: string,
    branchIds?: readonly string[]
  ): Promise<number> {
    this.#assertSyncsEntities('getBucketSnapshotPoint');
    const { data, error, status } = await this.#client.rpc('rx_bucket_snapshot_point', {
      p_namespace: namespace,
      p_entity: entity,
      p_bucket: bucket,
      p_branch_ids: branchIds ?? null
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to read bucket snapshot point');
    if (!isChangeCount(data)) {
      throw new SupabaseDataError('Failed to read bucket snapshot point: invalid response data');
    }
    return data;
  }

  /**
   * 分区在游标之后的日志条数（US-233）
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @param bucket - 调用者可读的分区
   * @param afterId - 游标：只数 id 大于它的日志
   * @param branchIds - 只算这些分支，与拉取同口径
   * @param ids - 给了就只数这些 id（同步插件按批传，每批不超过 100 个）
   * @returns 条数
   * @throws {@link SupabaseDataError} 查询失败，或应答里没有条数时
   *
   * @remarks
   * 直接数 `rx_change`：表上的 `rx_change_read_by_bucket` 策略只放行调用者可读分区的行，
   * 分区此刻已被撤销时数出来是 0，不需要另开 RPC。不求值实体同步规则，与快照点同口径。
   * 不按 `clientId` 排除自己推的：它在启动和重新连接本地库时都换，之后认不出先前推的；
   * 同步插件拿本地记下的远端 id 按 `ids` 再数一次，两次相减。
   */
  async getBucketChangeCount(
    namespace: string,
    entity: string,
    bucket: string,
    afterId: number,
    branchIds: readonly string[],
    ids?: readonly number[]
  ): Promise<number> {
    this.#assertSyncsEntities('getBucketChangeCount');
    const query = this.#client
      .from('rx_change')
      .select('id', { count: 'exact', head: true })
      .eq('namespace', namespace)
      .eq('entity', entity)
      .eq('bucket', bucket)
      .gt('id', afterId)
      .in('branchId', [...branchIds]);
    const { count, error, status } = await (ids === undefined ? query : query.in('id', [...ids]));
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to count bucket changes');
    if (typeof count !== 'number') throw new SupabaseDataError('Failed to count bucket changes: invalid response data');
    return count;
  }

  /**
   * 按分区从业务表读一页快照（US-033）
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @param bucket - 调用者可读的分区
   * @param filter - 实体同步规则，只能在分区内缩小范围
   * @param afterId - 上一页最后一行的 id（`String(row.id)`）；第一页传 `null`
   * @param limit - 每页行数
   * @returns 按 id 升序、以调用者身份在业务表 RLS 下读到的行
   * @throws {SupabaseDataError} 分区不属于调用者、实体未分区或返回值不是对象数组
   *
   * @remarks
   * 按 id 接着上一页读（keyset），不用 OFFSET：翻页之间有人删行时，OFFSET 会把边界上的幸存行挤掉。
   */
  async pullBucketSnapshot(
    namespace: string,
    entity: string,
    bucket: string,
    filter: RuleGroup<unknown> | undefined,
    afterId: string | null,
    limit: number
  ): Promise<Record<string, unknown>[]> {
    this.#assertSyncsEntities('pullBucketSnapshot');
    if (limit <= 0) return [];
    if (filter) assertSnapshotFilterSupported(filter);
    const { data, error, status } = await this.#client.rpc('rx_pull_bucket_snapshot', {
      p_namespace: namespace,
      p_entity: entity,
      p_bucket: bucket,
      p_filter: filter ?? null,
      p_after_id: afterId,
      p_limit: limit
    });
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to pull bucket snapshot');
    if (!Array.isArray(data) || !data.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) {
      throw new SupabaseDataError('Failed to pull bucket snapshot: invalid response data');
    }
    return data as Record<string, unknown>[];
  }

  /**
   * 拉某个分区在游标之后的增量日志（US-033）
   *
   * @param sinceId - 游标：只返回 id 大于它的日志
   * @param limit - 最多返回条数
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @param bucket - 调用者可读的分区
   * @param filter - 实体同步规则；不再匹配的行以 DELETE 返回
   * @param branchId - 只拉这个分支；不传时不按分支过滤
   * @returns 按 id 升序的日志；正文按调用者身份从业务表当前行重新派生，行已不在或不可见时为 DELETE
   * @throws {SupabaseDataError} 分区不属于调用者、实体未分区或返回值不是数组
   */
  async pullBucketChanges(
    sinceId: number,
    limit: number,
    namespace: string,
    entity: string,
    bucket: string,
    filter?: RuleGroup<unknown>,
    branchId?: string
  ): Promise<RemoteChange[]> {
    this.#assertSyncsEntities('pullBucketChanges');
    if (limit <= 0) return [];
    if (filter) assertSnapshotFilterSupported(filter);
    // RPC 返回的是行集，同样受 max-rows 截断：按 id 游标翻页
    const rows = await select_after_id(
      async (afterId, pageSize) => {
        const { data, error, status } = await this.#client.rpc('rx_pull_bucket_changes', {
          p_since_id: afterId,
          p_limit: pageSize,
          p_namespace: namespace,
          p_entity: entity,
          p_bucket: bucket,
          p_branch_id: branchId ?? null,
          p_filter: filter ?? null
        });
        assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to pull bucket changes');
        if (!Array.isArray(data)) {
          throw new SupabaseDataError('Failed to pull bucket changes: invalid response data');
        }
        return data;
      },
      sinceId,
      limit
    );
    return rows.map(row => ({
      ...row,
      createdAt: new Date(row.createdAt),
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
    })) as RemoteChange[];
  }

  /**
   * 同步插件绑定本地库时用的调用者身份（US-033）
   *
   * @returns 与 {@link AiaoRxAdapterSupabase.callerIdentity} 相同
   * @throws {SupabaseConfigError} 令牌声称是已登录角色却没有 `sub`
   *
   * @remarks
   * 一个令牌只有一个身份：本地库按它绑定、远端会话按它核对，两处同一编码，`service_role` 不会被记成 anon。
   */
  async syncIdentity(): Promise<SupabaseScopedSyncIdentity> {
    this.#assertSyncsEntities('syncIdentity');
    return this.callerIdentity();
  }

  /**
   * 获取远程变更数量（轻量级，不下载数据）(T042, US2)
   *
   * 此方法只查询远程有多少新变更，不返回实际数据。
   * 用于实现 checkRepositoryUpdates() 功能，节省带宽。
   * 只数未分区日志，与 {@link AiaoRxAdapterSupabase.pullChanges} 同口径；分区日志的水位见 {@link AiaoRxAdapterSupabase.getBucketSnapshotPoint}。
   *
   * @param sinceId - 起始 changeId（不包含该 ID）
   * @param repositoryFilter - 可选的实体过滤列表
   * @returns 变更数量和最新 changeId
   *
   * @example
   * ```typescript
   * // 查询 Todo 实体的新变更数量
   * const { count, latestChangeId } = await adapter.getChangeCount(100, ['Todo']);
   * console.log(`有 ${count} 条新变更，最新 ID: ${latestChangeId}`);
   * ```
   */
  async getChangeCount(
    sinceId: number,
    repositoryFilter?: string[],
    branchId?: string
  ): Promise<{
    count: number;
    latestChangeId: number;
  }> {
    this.#assertSyncsEntities('getChangeCount');
    const scopes = this.#resolveRepositoryScopes(repositoryFilter);
    let query = this.#client.from('rx_change').select('id', { count: 'exact' }).gt('id', sinceId).is('bucket', null);

    if (scopes?.length === 1) {
      query = query.eq('namespace', scopes[0].namespace).eq('entity', scopes[0].entity);
    } else if (scopes && scopes.length > 1) {
      query = query.or(scopes.map(scope => this.#buildScopeCondition(scope)).join(','));
    }

    if (branchId) {
      query = query.eq('branchId', branchId);
    }

    const { data, count, error, status } = await query.order('id', { ascending: false }).limit(1);
    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to get change count');

    return {
      count: count ?? 0,
      latestChangeId: count && count > 0 && data && data.length > 0 ? data[0].id : sinceId
    };
  }

  /**
   * 应用压缩后的变更到远程（事务）
   *
   * 通过 rx_mutations RPC 在单个事务中：
   * 1. 写入 AiaoRxChange 表（用于其他客户端 pull）
   * 2. 应用 actions 到实体表（INSERT/UPDATE/DELETE）
   * 3. 自动跳过同步触发器（p_skip_sync=true）
   *
   * @param actions - 压缩后的变更操作集合
   * @param branchId - 分支 ID
   * @param changes - 完整的原始变更记录（可选，用于保留完整历史）
   *
   * @param options - 外键成环时先写空、再补写的外键（US-038），换成 `p_deferred_columns` 发给 `rx_mutations`；
   *   预期的远端身份（US-245），换成 `p_backend_id`
   * @returns 回执；带了预期身份时多一个 `backendId`：服务端比对不上（`RX005`）时是远端当前的身份，`results` 为空、一行未写
   * @throws {SupabaseConfigError} 带了延迟外键、服务端的 `rx_mutations` 却还没有 `p_deferred_columns`（PGRST202）；
   *   带了预期身份、连接时却没协商出 `pushBackendCheck`，或服务端之后退回了没有 `p_backend_id` 的 SQL
   *
   * @remarks
   * 载荷一律以 `id` 键定位行，不读实体主键的 columnName：同步协议的两端（变更日志触发器记 `NEW.id`、
   * `rx_mutations` 按 `id` 判冲突）都绑定业务表的 `id` 列，只在本地改了主键列名的同步实体照常推送。
   *
   * 延迟外键只在推 main 分支、且确有要补写的列时才带：非 main 推送只写日志、不写业务表；
   * 不带时请求与从前逐字相同，没升级的服务端照常可用。列名即载荷里的键（属性名），与其他列同一口径。
   */
  async mergeChanges(
    actions: SwitchVersionActions,
    branchId?: string,
    changes?: IAiaoRxChange[],
    options?: RemoteMergeOptions
  ): Promise<RemoteMergeResult> {
    this.#assertSyncsEntities('mergeChanges');
    if (actions.inserts.size === 0 && actions.updates.size === 0 && actions.deletes.size === 0 && !changes?.length) {
      return { results: [] };
    }

    const resolveTableKey = (namespace: string, entityName: string) => {
      const ns = namespace || 'public';
      const meta = this.rx.schemaManager.getEntityMetadata(entityName, ns);
      const tableName = meta?.tableName ?? entityName;
      return `${ns}.${tableName}`;
    };

    const { p_upserts, p_updates, p_deletes, p_changes } = build_merge_changes_payload(
      actions,
      branchId,
      changes,
      this.rx.context.userId,
      this.rx.context.clientId,
      resolveTableKey
    );

    // 把回执 dependsOn 的表引用（schema.table）换算成本地实体引用；反查不到时没有 fallback，
    // 直接当数据错误抛出——父表若没注册同步实体，本地也没有地方承接这条 dependsOn
    const resolveDependsOnEntity = (ref: { schema: string; table: string; entityId: string }): RemoteEntityRef => {
      const metadata = this.rx.schemaManager.getEntityMetadataByTableName(ref.table, ref.schema);
      if (!metadata) {
        throw new SupabaseDataError(
          `Merge response dependsOn references an unregistered table: ${ref.schema}.${ref.table}`
        );
      }
      return { namespace: metadata.namespace, entity: metadata.name, entityId: ref.entityId };
    };

    const p_deferred_columns = (branchId ?? 'main') === 'main' ? this.#deferredColumns(options) : [];
    if (options?.reconcile) {
      const payload = { p_upserts, p_updates, p_deletes, p_changes, p_deferred_columns };
      return this.#mergeAndRead(payload, changes, resolveDependsOnEntity, options, options.reconcile);
    }
    const expectedBackendId = options?.expectedBackendId;
    if (expectedBackendId !== undefined && !this.#pushBackendCheck) {
      throw new SupabaseConfigError(
        'mergeChanges() got an expectedBackendId, but the server did not declare pushBackendCheck in ' +
          'rx_server_protocol() when this adapter connected; check supportsExpectedBackendId before passing it.'
      );
    }

    // 调用 RPC（单一事务，跳过触发器；p_receipts 开启逐实体回执，一条被拒不拖垮整批；瞬时网络错误自动重试）
    try {
      return await this.executeRetryableWrite(
        'merge changes',
        async () => {
          const { data, error, status } = await this.#client.rpc('rx_mutations', {
            p_upserts,
            p_updates,
            p_deletes,
            p_changes,
            p_skip_sync: true,
            p_receipts: true,
            ...(p_deferred_columns.length > 0 ? { p_deferred_columns } : {}),
            ...(expectedBackendId === undefined ? {} : { p_backend_id: expectedBackendId })
          });
          if (error?.code === 'PGRST202') this.#assertMergeSignature(p_deferred_columns.length > 0, expectedBackendId);
          return { data, error, status };
        },
        data => validateMergeResponse(data, changes, resolveDependsOnEntity, expectedBackendId)
      );
    } catch (error) {
      // 远端换了身份（US-245）：服务端整个事务回滚，这批一行未写，交回远端当前的身份由同步插件报远端已重建
      const current = expectedBackendId === undefined ? undefined : backendMismatchOf(error);
      if (current === undefined) throw error;
      return { results: [], backendId: current };
    }
  }

  /**
   * 批量拉取多个实体的变更记录（单次 HTTP 请求）
   *
   * 通过 PostgREST 的 OR 过滤器实现：
   * `or=(and(entity.eq.Todo,id.gt.6),and(entity.eq.AiaoRxBranch,id.gt.0),...)`
   *
   * 每个实体使用独立的 sinceId 水位线，避免下载多余数据。
   */
  override async pullChangesBatch(
    requests: PullBatchRequest[],
    limit: number = 1000,
    branchIds?: string[]
  ): Promise<RemoteChange[]> {
    this.#assertSyncsEntities('pullChangesBatch');
    if (requests.length === 0) return [];

    // 单实体降级到 pullChanges
    if (requests.length === 1 && (!branchIds || branchIds.length <= 1)) {
      const request = requests[0];
      const identifier = request.namespace ? `${request.namespace}:${request.entity}` : request.entity;
      return this.pullChanges(request.sinceId, limit, [identifier], undefined, branchIds?.[0]);
    }

    const orConditions = requests
      .map(request => {
        const identifier = request.namespace ? `${request.namespace}:${request.entity}` : request.entity;
        const scope = resolveEntityScope(this.rx, identifier);
        return `and(namespace.eq.${scope.namespace},entity.eq.${scope.entity},id.gt.${request.sinceId})`;
      })
      .join(',');

    // 批量拉取一次要「每个仓库的上限 × 仓库数」条，远超 max-rows：按 id 游标翻页，每个仓库的起点仍在 or 条件里
    const rows = await select_after_id(
      async (afterId, pageSize) => {
        let query = this.#client
          .from('rx_change')
          .select('*')
          .or(orConditions)
          .is('bucket', null)
          .gt('id', afterId)
          .order('id', { ascending: true })
          .limit(pageSize);
        // 支持多分支过滤（包括祖先分支）
        if (branchIds && branchIds.length > 0) {
          query = branchIds.length === 1 ? query.eq('branchId', branchIds[0]) : query.in('branchId', branchIds);
        }
        const { data, error, status } = await query;
        assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to batch pull changes');
        return data ?? [];
      },
      0,
      limit
    );

    return rows.map(row => ({
      ...row,
      createdAt: new Date(row.createdAt),
      updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
    }));
  }

  // ============================================
  // 分支同步
  // ============================================

  override async pushBranches(branches: Record<string, unknown>[]): Promise<{ synced: number; skipped: string[] }> {
    this.#assertSyncsEntities('pushBranches');
    if (branches.length === 0) {
      return { synced: 0, skipped: [] };
    }

    const { data, error, status } = await this.#client.rpc('rx_enable_sync_for_branch', {
      p_branches: branches
    });

    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to sync branches');

    return validatePushBranchesResponse(data);
  }

  /**
   * 远端有没有这条分支：history 插件在本地建分支之前的预检（远端已有同名分支就拒绝）
   *
   * @param branchId - 要建的分支 id
   * @returns 远端的分支表里有没有它
   * @throws `NetworkOfflineError` 连不上远端
   *
   * @remarks
   * 实例里没有实体经这个远端同步（US-238）时不发请求、答 `false`：这样的实例从不把分支登记到远端
   * （{@link AiaoRxAdapterSupabase.pushBranches} 与 {@link AiaoRxAdapterSupabase.pullBranches} 报配置错误），
   * 本地建的分支谈不上与远端同名，服务端也可以根本没有分支表。只接身份与授权的实例照样建分支（例如装了 working-tree 的团队库）。
   */
  override async branchExists(branchId: string): Promise<boolean> {
    if (!this.#syncsEntities()) return false;
    const { count, error, status } = await this.#client
      .from('rx_branch')
      .select('id', { count: 'exact', head: true })
      .eq('id', branchId);

    assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to check branch existence');

    return (count ?? 0) > 0;
  }

  override async pullBranches(): Promise<RemoteBranchInfo[]> {
    this.#assertSyncsEntities('pullBranches');
    // 分支数超过 PostgREST 的 max-rows 时，单次 select 会被静默截断：
    // 缺失的分支在本地表现为「远端没有这个分支」，同步会据此做出错误的分支决策。
    const data = await select_all_pages(
      this.rx.reachability,
      (from, to) =>
        this.#client
          .from('rx_branch')
          .select('id, fromChangeId, parentId, createdAt, updatedAt')
          .order('id', { ascending: true })
          .range(from, to),
      'Failed to pull branches'
    );

    return data.map(row => ({
      id: row.id as string,
      fromChangeId: row.fromChangeId as number | null,
      parentId: row.parentId as string | null,
      createdAt: row.createdAt as string | null,
      updatedAt: row.updatedAt as string | null
    }));
  }

  // ============================================
  // QueryCache 方法
  // ============================================

  /**
   * 获取实体元数据，用于新鲜度比较（QueryCache 专用）
   *
   * 只返回 `{ id, updatedAt }` 元数据，网络传输量比完整数据减少 90%+。
   *
   * @param entityName - 实体名称
   * @param query - 查询条件
   * @returns Observable<QueryCacheEntityMetadata[]>
   *
   * @example
   * ```typescript
   * adapter.fetchMetadata('Product', { combinator: 'and', rules: [{ field: 'status', operator: 'eq', value: 'active' }] })
   *   .subscribe(metadata => console.log(metadata));
   * ```
   */
  fetchMetadata(entityName: string, queryFilter: RuleGroup<unknown>): Observable<QueryCacheEntityMetadata[]> {
    return defer(() => {
      const scope = resolveEntityScope(this.rx, entityName);
      const EntityType = this.rx.schemaManager.getEntityType(scope.entity, scope.namespace)!;
      const metadata = getEntityMetadata(EntityType);
      const repository = this.getRepository<EntityType, SupabaseRepository<EntityType>>(EntityType);
      const primaryKeyColumn = metadata.propertyMap.get('id')?.columnName ?? 'id';
      const fields = repository.buildSelectFields(
        queryFilter as RuleGroup<Record<string, unknown>>,
        `${primaryKeyColumn}, updatedAt`
      );

      // 元数据用于新鲜度比较，被截断掉的那些 id 会被 QueryCache 当成「远端已删除」，
      // 因此这里必须翻页取全，不能依赖服务端的 max-rows。
      const rows = select_all_pages<Record<string, unknown>>(
        this.rx.reachability,
        (rangeFrom, rangeTo) => {
          const query = this.#client
            .schema(scope.schema)
            .from(scope.tableName)
            .select<string, Record<string, unknown>>(fields);
          return apply_rule_group(query, queryFilter, metadata, this.rx.schemaManager)
            .order(primaryKeyColumn, { ascending: true })
            .range(rangeFrom, rangeTo);
        },
        'Failed to fetch metadata'
      );

      return from(rows).pipe(
        map(data =>
          data.map(row => ({
            id: row[primaryKeyColumn] as string,
            updatedAt: row['updatedAt'] as string
          }))
        )
      );
    });
  }

  /**
   * 按 ID 列表批量获取完整数据（QueryCache 专用）
   *
   * @param entityName - 实体名称
   * @param ids - 需要获取的实体 ID 列表
   * @returns Observable<T[]>
   */
  findByIds<T>(entityName: string, ids: string[]): Observable<T[]> {
    return defer(() => {
      if (ids.length === 0) {
        return of([]);
      }
      const scope = resolveEntityScope(this.rx, entityName);
      return from(this.#findByIdsInChunks<T>(scope, ids));
    });
  }

  // ============================================
  // 私有方法
  // ============================================

  /** 获取带 schema 的客户端 */
  private getSchemaClient(namespace?: string) {
    const resolvedNamespace = resolve_supabase_schema(namespace);
    return resolvedNamespace ? this.#client.schema(resolvedNamespace) : this.#client;
  }

  private async executeRetryableWrite<TResult>(
    operationName: string,
    operation: () => PromiseLike<RetryableWriteResponse>,
    validate: (data: unknown) => TResult
  ): Promise<TResult> {
    let lastError: PostgrestErrorBody = { message: 'Unknown error' };
    let lastStatus: number | undefined;

    for (let attempt = 1; attempt <= RETRYABLE_SUPABASE_WRITE_MAX_ATTEMPTS; attempt++) {
      const { data, error, status } = await operation();

      if (!error) {
        this.rx.reachability.report(null);
        return validate(data);
      }

      // 整个错误体留着而不是只留 message：code / details / hint 是推送方分类拒绝原因的输入（US-218 FR-016）
      const message = error.message || 'Unknown error';
      lastError = { ...error, message };
      lastStatus = status;

      if (!isRetryableSupabaseWriteError(message, error.code) || attempt === RETRYABLE_SUPABASE_WRITE_MAX_ATTEMPTS) {
        break;
      }

      await wait(RETRYABLE_SUPABASE_WRITE_RETRY_DELAY_MS * attempt);
    }

    // 重试耗尽后才分类：传输失败重试到最后仍是传输失败，调用方（US-212 的重试策略、
    // QueryCache 的 offlineFallback）需要认得出它，不能被包成看起来像远端拒绝的 DATA_ERROR。
    // 上报同样只在这里：中途那几次可重试的失败是「还没有结论」，逐次上报会让可达性
    // 在一次写入里反复翻转，面板跟着抖。
    throw settle_postgrest_failure(
      this.rx.reachability,
      { error: lastError, status: lastStatus },
      `Failed to ${operationName}`
    );
  }

  /** 执行 upsert（非事务） */
  private async executeUpsert<T extends EntityType>(
    grouped: Map<EntityType, Set<InstanceType<T>>>
  ): Promise<InstanceType<T>[]> {
    const results: InstanceType<T>[] = [];
    const userId = this.rx.context.userId;

    for (const [EntityType, entitySet] of grouped) {
      const metadata = getEntityMetadata(EntityType);
      const client = this.getSchemaClient(metadata.namespace);
      const entities = Array.from(entitySet);
      // saveMany 的实体可能既有新建也有已存在的，按 `status.local` 逐个判定 ——
      // 这与 `getEntityMutations` 划分 create/update 用的是同一个判据。
      // 已存在的行不下发 createdBy，否则 upsert 的 DO UPDATE SET 会覆写原作者。
      const data =
        userId ?
          entities.map(entity => {
            const row: Record<string, unknown> = { ...entity, updatedBy: userId };
            if (tryGetEntityStatus(entity)?.local) {
              delete row['createdBy'];
            } else {
              row['createdBy'] = userId;
            }
            return row;
          })
        : entities;

      const result = await this.executeRetryableWrite(
        'upsert',
        async () => {
          const {
            data: upsertedData,
            error,
            status
          } = await client
            .from(metadata.tableName)
            .upsert(data as Record<string, unknown>[])
            .select();

          return { data: upsertedData, error, status };
        },
        value => validateArrayResponse<InstanceType<T>>(value, 'upsert')
      );

      results.push(...result);
    }

    return results;
  }

  /** 执行 delete（非事务） */
  private async executeDelete<T extends EntityType>(
    grouped: Map<EntityType, Set<InstanceType<T>>>
  ): Promise<InstanceType<T>[]> {
    const results: InstanceType<T>[] = [];

    for (const [EntityType, entitySet] of grouped) {
      const metadata = getEntityMetadata(EntityType);
      const client = this.getSchemaClient(metadata.namespace);
      const entities = Array.from(entitySet);
      const ids = entities.map(e => e.id);
      const primaryKeyColumn = metadata.propertyMap.get('id')?.columnName ?? 'id';

      const deletedIds = new Set<string>();
      for (const chunk of chunk_values(ids)) {
        const deletedRows = await this.executeRetryableWrite(
          'delete',
          async () => {
            const { data, error, status } = await client
              .from(metadata.tableName)
              .delete()
              .in(primaryKeyColumn, chunk)
              .select(primaryKeyColumn);
            return { data, error, status };
          },
          value => validateArrayResponse<Record<string, unknown>>(value, 'delete')
        );
        for (const row of deletedRows) deletedIds.add(String(row[primaryKeyColumn]));
      }
      const missingIds = [...new Set(ids.map(id => String(id)))].filter(id => !deletedIds.has(id));
      if (missingIds.length > 0) {
        throw new SupabaseDataError(`Failed to delete: no row returned for id(s): ${missingIds.join(', ')}`);
      }

      results.push(...entities);
    }

    return results;
  }

  /**
   * 写入与读取同一个事务（`rx_mutations_reconcile`，US-044、US-247）：条件写入时远端先核对游标之后没有别的客户端的改动
   *
   * @returns 写成：回执、远端身份与读到的那一页；条件不满足：空回执、`conflict` 与从游标起读的那一页；远端换了身份：空回执与远端当前身份
   * @throws {@link SupabaseConfigError} 没协商出 `mutationsReconcile`，或没带预期身份（读到的页要按身份校验）
   * @throws {@link SupabaseDataError} 应答形状不对：读回的页缺项、越界、重复，或既没写也没说冲突
   */
  async #mergeAndRead(
    payload: {
      readonly p_upserts: unknown;
      readonly p_updates: unknown;
      readonly p_deletes: unknown;
      readonly p_changes: unknown;
      readonly p_deferred_columns: readonly unknown[];
    },
    changes: IAiaoRxChange[] | undefined,
    resolveDependsOnEntity: (ref: { schema: string; table: string; entityId: string }) => RemoteEntityRef,
    options: RemoteMergeOptions,
    reconcile: NonNullable<RemoteMergeOptions['reconcile']>
  ): Promise<RemoteMergeResult> {
    const expectedBackendId = options.expectedBackendId;
    if (!this.#mutationsReconcile || expectedBackendId === undefined) {
      throw new SupabaseConfigError(
        'mergeChanges() got a reconcile read, but the server did not declare mutationsReconcile in rx_server_protocol() ' +
          'when this adapter connected, or no expectedBackendId came with it; check supportsMergeReconcile first.'
      );
    }
    const { subject } = await this.callerIdentity();
    const { p_upserts, p_updates, p_deletes, p_changes, p_deferred_columns } = payload;
    try {
      const result = await this.executeRetryableWrite(
        'merge changes',
        async () => {
          const { data, error, status } = await this.#client.rpc('rx_mutations_reconcile', {
            p_backend_id: expectedBackendId,
            p_requests: reconcile.requests,
            p_limit: reconcile.limit,
            p_conditional: reconcile.conditional === true,
            p_upserts,
            p_updates,
            p_deletes,
            p_changes,
            ...(p_deferred_columns.length > 0 ? { p_deferred_columns } : {})
          });
          return { data, error, status };
        },
        data =>
          parseMergeAndRead(
            data,
            expectedBackendId,
            read => parseBucketExchange(read, expectedBackendId, subject, reconcile.requests, reconcile.limit),
            mutations => validateMergeResponse(mutations, changes, resolveDependsOnEntity, expectedBackendId)
          )
      );
      if (result.reconcile && !result.reconcile.mismatch) this.#followRealtimeBuckets(result.reconcile.buckets);
      return result;
    } catch (error) {
      // 写入事务里远端换了身份（RX005）：整个事务回滚，这批一行未写
      const current = backendMismatchOf(error);
      if (current === undefined) throw error;
      return { results: [], backendId: current };
    }
  }

  /**
   * 公开分区先看共享的版本清单与快照（US-248）
   *
   * @returns 本机已读到清单的水位：空页；本机还没有快照：清单版本的共享快照；本机落后于清单、清单没有这个实体、清单的远端身份
   *   不是本机绑定的那一个、调用者已登录或没配置共享快照时为 `undefined`（照常批读）
   * @throws {@link SupabaseDataError} 清单的形状不对（没有远端身份或版本表、版本不是非负整数），快照的远端身份不符或形状不合
   *   批读的规则；清单与快照取不到时原样抛出
   */
  async #readPublicSnapshot(
    backendId: string,
    requests: readonly BucketReadRequest[],
    limit: number
  ): Promise<BucketReadResult | undefined> {
    const source = this.options.publicSnapshot;
    if (!source || this.bucketExchangeScope !== 'public') return undefined;
    // 共享快照是匿名调用者看到的那一份：登录的调用者按自己的身份读（行级安全与列权限可能不同）
    const { subject } = await this.callerIdentity();
    if (subject !== RX_ANONYMOUS_SUBJECT) return undefined;
    const manifest: unknown = await source.manifest();
    if (!validManifest(manifest)) throw new SupabaseDataError('Invalid public snapshot manifest');
    // 清单是缓存过的提示，远端身份以批读为准：对不上就去问远端
    if (manifest.backendId !== backendId) return undefined;
    const pages: Record<string, unknown>[] = [];
    for (const request of requests) {
      const version = manifest.versions[`${request.namespace}:${request.entity}`];
      if (version === undefined) return undefined;
      // 负数或小数会让「本机游标不小于清单的版本」恒成立，一直当成没有变化：不收
      if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
        throw new SupabaseDataError('Invalid public snapshot manifest');
      }
      const scope = { namespace: request.namespace, entity: request.entity, bucket: request.bucket };
      if (request.cursor !== null && request.cursor >= version) {
        pages.push({ ...scope, kind: 'changes', rows: [], hasMore: false });
        continue;
      }
      if (request.cursor !== null) return undefined;
      const snapshot = await source.snapshot({
        namespace: request.namespace,
        entity: request.entity,
        version,
        backendId,
        limit
      });
      if (snapshot.backendId !== backendId || typeof snapshot.page !== 'object' || snapshot.page === null) {
        throw new SupabaseDataError('Invalid public snapshot');
      }
      pages.push({ ...scope, ...(snapshot.page as Record<string, unknown>) });
    }
    return parseBucketExchange(
      { backendId, subject: null, buckets: ['public'], pages },
      backendId,
      subject,
      requests,
      limit
    );
  }

  /**
   * `rx_mutations` 回 `PGRST202`（找不到带这些参数的函数）时，按这次带了哪个新参数报服务端 SQL 太旧
   *
   * @param deferredColumns - 这次带了延迟外键（US-038）
   * @param expectedBackendId - 这次带了预期的远端身份（US-245）
   * @throws {SupabaseConfigError} 带了新参数；都没带时什么都不做，交给通用的错误处理
   */
  #assertMergeSignature(deferredColumns: boolean, expectedBackendId: string | undefined): void {
    if (deferredColumns) {
      throw new SupabaseConfigError(
        'The server rx_mutations does not accept p_deferred_columns, so rows whose foreign keys form a cycle ' +
          'cannot be pushed. Upgrade the reference SQL first: website/docs/migration/supabase-fk-cycle-push.md'
      );
    }
    if (expectedBackendId !== undefined) {
      throw new SupabaseConfigError(
        'The server rx_mutations does not accept p_backend_id although rx_server_protocol() declared pushBackendCheck ' +
          'when this adapter connected: the reference SQL was rolled back. Reconnect, or upgrade the reference SQL: ' +
          'website/docs/migration/supabase-remote-backend.md'
      );
    }
  }

  /** 延迟外键换成 `rx_mutations` 的 `p_deferred_columns`：表取实体的表名，列即属性名 */
  #deferredColumns(options: RemoteMergeOptions | undefined): { schema: string; table: string; column: string }[] {
    return (options?.deferredForeignKeys ?? []).map(key => {
      const metadata = this.rx.schemaManager.getEntityMetadata(key.entity, key.namespace);
      if (!metadata) {
        throw new SupabaseConfigError(
          `Deferred foreign key references an unregistered entity: ${key.namespace}.${key.entity}`
        );
      }
      return { schema: metadata.namespace, table: metadata.tableName, column: key.property };
    });
  }

  #requireSupabaseScope(): string {
    if (this.#supabaseScope) return this.#supabaseScope;
    throw new SupabaseConfigError(
      'The supplied Supabase client does not expose its project URL. Pass supabaseUrl when configuring the adapter.'
    );
  }

  #identityFromSubject(subject: string): AiaoRxIdentity {
    return { scope: this.#requireSupabaseScope(), subject };
  }

  #assertConfiguredEntitiesSupported(): void {
    for (const EntityType of this.rx.config.entities) {
      this.#assertEntitySupported(EntityType);
    }
  }

  #assertEntitySupported(EntityType: EntityType): void {
    const metadata = getEntityMetadata(EntityType);
    const sync = getSyncConfig(metadata, this.rx.entitySync);
    // 与 supabaseSyncedEntities 同一口径：不从远端拉取的实体（两侧都声明的 SyncType.None）从不碰远端，不查
    if (sync?.remote?.adapter !== ADAPTER_NAME || !needsPull(metadata, this.rx.entitySync)) return;

    const property = getUnsupportedProperty(metadata, (entity, namespace) =>
      this.rx.schemaManager.getEntityMetadata(entity, namespace)
    );
    if (!property) return;

    throw new SupabaseUnsupportedPropertyTypeError(metadata.name, property.name, property.type);
  }

  /** 实例里有实体经这个远端同步，见 {@link supabaseSyncedEntities} */
  #syncsEntities(): boolean {
    return supabaseSyncedEntities(this.rx.config.entities, this.rx.entitySync).length > 0;
  }

  /**
   * 同步方法的前置检查：实例里没有实体经这个远端同步时报配置错误，不把请求打到服务端（US-238）
   *
   * @param operation - 被调用的方法，写进错误信息
   * @throws {SupabaseConfigError} 实例只接身份与授权
   *
   * @remarks
   * 这样的实例在服务端可以只部署授权函数，日志表、分区与分支的 RPC 都不存在；不拦的话误调同步得到的是 PostgREST 的 404，
   * 看不出是配置问题。身份（`callerIdentity()`）与授权（`callerGrants()`）不经这里。
   */
  #assertSyncsEntities(operation: string): void {
    if (this.#syncsEntities()) return;
    throw new SupabaseConfigError(
      `${operation}: no entity of this AiaoRx instance syncs through the Supabase remote, so the adapter only verifies ` +
        'the caller identity and reads grants, and the server may have no change-log SQL. To sync, give an entity a ' +
        'sync type that reads the remote (Full, Filter, QueryCache or remote-only) together with a remote.'
    );
  }

  /**
   * 连接时核对服务端的参考 SQL 不是改名前的版本（0.0.30 落盘名改名）
   *
   * @throws {SupabaseConfigError} 服务端没有 `rx_server_protocol()`、却还有改名前的 `rxdb_server_version()`：
   *   参考 SQL 停在 0.0.29 及更早，日志同步的 RPC、表与频道全都对不上新名
   *
   * @remarks
   * 改名不留服务端兼容别名，服务端先于客户端升级；没有这道探针，新客户端连上旧服务端得到的是每个 RPC 的
   * PostgREST `PGRST202` 原文，看不出是服务端 SQL 太旧。沿用 {@link AiaoRxAdapterSupabase.callerGrants} 把 `PGRST202`
   * 当能力探针的做法，不另做握手。
   *
   * 只有「新名不在、旧名在」才报错。两个都不在（只装了部分参考 SQL）与探针本身失败（离线、超时、5xx）都照旧往下连：
   * 本地优先的连接不能因为离线而失败，探针失败时也不记成已核对，下一次连接再问。答出过一次就不再问。
   * 只接身份与授权的实例（US-238）连接时一个请求都不发，这里同样跳过：它的服务端可以只部署授权函数。
   */
  async #verifyServerProtocol(): Promise<void> {
    if (this.#serverProtocolChecked || !this.#syncsEntities()) return;

    const protocol = await this.#probeRpc('rx_server_protocol');
    if (protocol === 'unreachable') return;
    if (protocol === 'present') {
      this.#serverProtocolChecked = true;
      return;
    }

    const legacy = await this.#probeRpc(LEGACY_SERVER_VERSION_RPC);
    if (legacy === 'unreachable') return;
    if (legacy === 'present') {
      throw new SupabaseConfigError(
        'The Supabase server still runs the reference SQL of 0.0.29 or earlier: public.rx_server_protocol() is missing while the ' +
          `legacy public.${LEGACY_SERVER_VERSION_RPC}() exists, so none of the renamed rx_* functions, tables and ` +
          'channels are there. Upgrade the server before this client: run docker/sql/production/rx-rename-upgrade.sql ' +
          'with the new 02/04 reference SQL and the production grants in one transaction, see ' +
          'website/docs/migration/persisted-identifiers.md'
      );
    }
    this.#serverProtocolChecked = true;
  }

  /**
   * 调一个无参 RPC，只为看它在不在
   *
   * @param name - 函数名
   * @returns 答出了是 `present`；PostgREST 回 `PGRST202`（函数不存在）是 `missing`；
   *   其余错误与请求本身失败（离线、超时）是 `unreachable`，说明不了函数在不在
   */
  async #probeRpc(name: string): Promise<'present' | 'missing' | 'unreachable'> {
    let response: { data?: unknown; error: { code?: string } | null } | null | undefined;
    try {
      response = await this.#client.rpc(name);
    } catch {
      // 请求没发出去或连接断了：说明不了函数在不在，交给调用方照旧往下连
      return 'unreachable';
    }
    if (!response) return 'unreachable';
    if (!response.error) {
      if (name === 'rx_server_protocol') this.#adoptServerProtocol(response.data);
      return 'present';
    }
    return response.error.code === 'PGRST202' ? 'missing' : 'unreachable';
  }

  /**
   * 按 `rx_server_protocol()` 的答复记下可选能力：批读（`bucketExchange`）、写入核对远端身份（`pushBackendCheck`，US-245）
   * 与待拉数按记录计（`pullRecordCount`，US-226）
   *
   * @param info - 服务端的答复；协议版本不是 1 时一律不用
   */
  #adoptServerProtocol(info: unknown): void {
    const declared = (capability: string): boolean =>
      typeof info === 'object' &&
      info !== null &&
      (info as Record<string, unknown>)['protocol'] === 1 &&
      (info as Record<string, unknown>)[capability] === 1;
    this.#bucketExchange = declared('bucketExchange');
    this.#pushBackendCheck = declared('pushBackendCheck');
    this.#mutationsReconcile = declared('mutationsReconcile');
    this.#pullRecordCount = declared('pullRecordCount');
  }

  async #verifyRlsConfiguration(): Promise<void> {
    if (this.#rlsCheckDone || this.options.rlsCheck === false) {
      return;
    }

    const options = getRlsCheckOptions(this.options.rlsCheck);
    const tables = resolveRlsCheckTables(options.tables, this.rx.config.entities, this.rx.entitySync);
    if (tables.length === 0) {
      this.#rlsCheckDone = true;
      return;
    }

    const response = await Promise.resolve(
      this.#client.rpc(options.rpcName, {
        p_tables: tables
      })
    ).catch((error: unknown) => {
      handleRlsCheckFailure(formatRlsUnexpectedError(error), options.failureMode);
      return null;
    });
    if (!response) {
      return;
    }

    const { data, error } = response;
    if (error) {
      handleRlsCheckFailure(formatRlsRpcError(options.rpcName, error.message), options.failureMode);
      this.#rlsCheckDone = !isRetryableSupabaseWriteError(error.message?.trim() ?? '');
      return;
    }

    const results = Array.isArray(data) ? (data as SupabaseRlsCheckResult[]) : [];
    const resultsByTable = new Map(results.map(item => [`${item.schema}:${item.table}`, item]));
    const resultOf = (table: SupabaseRlsCheckTable): SupabaseRlsCheckResult | undefined =>
      resultsByTable.get(`${table.schema ?? 'public'}:${table.table}`);
    const label = (items: SupabaseRlsCheckTable[]): string =>
      items
        .map(item => `${item.schema ?? 'public'}.${item.table}`)
        .sort()
        .join(', ');

    const missingOrDisabled = tables.filter(table => {
      const result = resultOf(table);
      return result?.exists !== true || (result.rlsEnabled !== true && result.relationKind !== 'view');
    });
    // 视图没有自己的 RLS：普通视图以属主权限执行，有它 SELECT 权的人都能绕过底层表的 RLS
    const ownerRightsViews = tables.filter(table => {
      const result = resultOf(table);
      return result?.exists === true && result.relationKind === 'view' && result.securityInvoker !== true;
    });
    const problems = [
      ...(missingOrDisabled.length > 0 ? [`RLS is disabled for tables: ${label(missingOrDisabled)}`] : []),
      ...(ownerRightsViews.length > 0 ?
        [
          `views without security_invoker run with their owner's rights and bypass the RLS of their tables: ` +
            `${label(ownerRightsViews)} (recreate them WITH (security_invoker = true))`
        ]
      : [])
    ];
    if (problems.length > 0) {
      handleRlsCheckFailure(
        `[AiaoRX Supabase] ${problems.join('; ')}. Fix the policies before exposing this adapter to untrusted clients.`,
        options.failureMode
      );
    }
    this.#rlsCheckDone = true;
  }

  /**
   * 订阅变更通知的私有频道（US-225）。
   *
   * @remarks
   * 通知由参考 SQL 在日志落库后广播，只带元数据；未分区旧日志进入统一私有频道，分区日志进入带 bucket 的
   * 私有频道。Realtime 加入频道时按 `realtime.messages` 的 RLS 策略以当前登录身份放行，anon 订阅会被拒。
   *
   * 订阅前先 `realtime.setAuth()`：Realtime 客户端取令牌是异步的，不等它就加入频道，带上的是 apikey
   * （anon 的令牌），私有频道一律拒绝。不传参时用客户端的 `accessToken` 回调或当前会话的令牌；
   * 没有会话时 supabase-js 交出的就是 apikey 本身。
   *
   * caller buckets 查询失败时只保留未分区旧日志频道，订阅集合记为空。这样不会越权，拉取仍以 RPC 为准；
   * 之后任何一次成功的 {@link AiaoRxAdapterSupabase.getCallerBuckets}（同步每次分区拉取与待拉数统计都会调）
   * 发现读到的分区与空集对不上，会排队重建来补上分区频道，重连时也会再试一次。
   * 令牌不属于已登录身份时不订阅，返回 `null`；实例里没有实体经这个远端同步时同样不订阅，连令牌都不取（US-238）。
   *
   * 订阅时的分区集合记在 `#subscribedBuckets`，供 `getCallerBuckets()` 对账。本方法自己问分区时
   * `#channels` 一定是空的（`connect()`、轮换、重连都先清空频道再调用本方法），那一次问分区不会触发对账，
   * 重建不会递归；改动这几处调用顺序时要守住这一点。
   *
   * @param readsWait - 批读要不要等这一批有了结局（{@link AiaoRxAdapterSupabase.realtimeSettled}，US-246）。`connect()` 与换身份
   *   的轮换要等：那是这个身份的第一批订阅。断线重连不等：Realtime 连不上时重连一批接一批，每批都要等到加入超时，拉取不该陪着等
   * @returns 订阅中的频道；未登录或实例里没有实体经这个远端同步时为 `null`
   */
  async #createRealtimeChannels(readsWait: boolean): Promise<RealtimeChannel[] | null> {
    // 只接身份与授权的实例没有要听的变更（US-238）：连接、登录事件与令牌换人触发的轮换都到此为止，一个请求都不发
    if (!this.#syncsEntities()) return null;
    await this.#client.realtime.setAuth();
    const accessToken = this.#client.realtime.accessTokenValue;
    this.#realtimeIdentityKey = this.#identityKeyForToken(accessToken);
    // 访客（anon）是正式支持的身份（epic-015 公开数据给 anon），不是配置错误：给 info 提示，不报 warning
    if (!canReceiveChangeNotifications(accessToken)) {
      console.info(
        '[AiaoRX Supabase] Change notifications need a signed-in session; skipping the realtime subscription. ' +
          "Call rx.connect('supabase') again after sign-in to receive them."
      );
      return null;
    }
    if (realtimeSubjectOf(accessToken) === undefined) {
      console.warn(
        '[AiaoRX Supabase] Cannot tell who the session token belongs to (a signed-in role without "sub"); ' +
          'skipping the realtime subscription.'
      );
      return null;
    }

    const topics = [RX_CHANGES_TOPIC];
    let buckets: string[] = [];
    try {
      buckets = await this.getCallerBuckets();
      topics.push(...buckets.map(rxChangesTopicForBucket));
    } catch (error) {
      // 频道通知只是拉取提示，权限与正文始终由拉取 RPC 决定；收不到分区通知要让人看得见
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[AiaoRX Supabase] Failed to resolve caller buckets; bucket change notifications stay off until a later caller bucket lookup succeeds or the realtime channels reconnect: ${message}.`
      );
    }
    this.#subscribedBuckets = new Set(buckets);

    const generation = this.#realtimeGeneration;
    // 这一批都有了结局才请求一次重算，见 RealtimeSubscriptionBatch（US-236）；批读等它有结局再发（US-246）
    const batch = new RealtimeSubscriptionBatch<RealtimeChannel>(() => this.#refreshPullableCount());
    if (readsWait) this.#realtimeBatch = batch;
    return [...new Set(topics)].map(topic => {
      const channel = this.#client
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: RX_CHANGES_EVENT }, message => {
          if (generation !== this.#realtimeGeneration || !this.#channels.includes(channel)) return;
          handleSupabaseChanges(this, message['payload']);
        });
      batch.add(channel);

      channel.subscribe((status, err) => {
        void this.#enqueueRealtime(async () => {
          if (
            generation !== this.#realtimeGeneration ||
            !this.#channels.includes(channel) ||
            this.#realtimeState === 'closed'
          )
            return;

          this.#followRealtimeStatus(channel, status, err);
          batch.settle(channel, status);
        }).catch(error => {
          console.error('[AiaoRX Supabase] Realtime status handling failed:', error);
        });
      });

      return channel;
    });
  }

  /**
   * 按一个频道报的订阅状态更新连接状态：订阅上记为已连接，可重连的失败排一次重连
   *
   * @param channel - 报状态的频道
   * @param status - Realtime 报的状态
   * @param err - 订阅失败时 Realtime 给的错误
   */
  #followRealtimeStatus(channel: RealtimeChannel, status: string, err: Error | undefined): void {
    if (status === 'SUBSCRIBED') {
      this.#realtimeState = 'connected';
      this.#reconnectAttempt = 0;
      return;
    }

    if (err) {
      console.error('Supabase Realtime subscription failed:', err);
    }

    if (REALTIME_RECONNECTABLE_STATUSES.has(status)) {
      this.#scheduleRealtimeReconnect(channel, status, err?.message);
    }
  }

  #scheduleRealtimeReconnect(channel: RealtimeChannel, status: string, reason?: string): void {
    if (
      this.#realtimeState === 'closed' ||
      this.#realtimeState === 'idle' ||
      this.#reconnectTimer ||
      !this.#channels.includes(channel)
    ) {
      return;
    }

    this.#reconnectAttempt += 1;
    const delay = Math.min(
      REALTIME_RECONNECT_BASE_DELAY_MS * 2 ** (this.#reconnectAttempt - 1),
      REALTIME_RECONNECT_MAX_DELAY_MS
    );
    const detail = reason?.trim();
    console.warn(
      `[AiaoRX Supabase] Realtime channel ${status} detected. Retrying in ${delay}ms (attempt ${this.#reconnectAttempt})${detail ? `: ${detail}` : ''}.`
    );

    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      void this.#enqueueRealtime(() => this.#reconnectRealtimeChannels()).catch(error => {
        console.error('[AiaoRX Supabase] Realtime reconnect failed:', error);
      });
    }, delay);
  }

  async #reconnectRealtimeChannels(): Promise<void> {
    if (this.#realtimeState === 'closed' || this.#channels.length === 0) {
      return;
    }

    this.#realtimeState = 'reconnecting';
    this.#realtimeGeneration += 1;
    await this.#removeRealtimeChannels();

    this.#realtimeState = 'connecting';
    this.#channels = (await this.#createRealtimeChannels(false)) ?? [];
    // 重连途中退出了登录：不再订阅，也就不再重试
    if (this.#channels.length === 0) this.#realtimeState = 'idle';
  }

  /**
   * 请求重算待拉数
   *
   * @remarks
   * 断线期间远端攒下的变更本地一条都没听见，重新订阅只保证「从现在起听得见」、不补历史，
   * 所以订阅一恢复就得回头按各仓库的水位线重数一遍。
   *
   * 走 `syncState` 的跳板而不是直接调 `rx.syncManager.refreshPullableCount()`：
   * 重数那段逻辑自 US-025 阶段 D 起住在 `@aiao/rx-plugin-sync` 里，本适配器不认识它。
   * 宿主没装那个插件时请求发进空里 —— 待拉数本就无人维护，这正是该有的行为。
   * 即发即忘，错误处理归执行者自己（见插件的 `sync:pullableRefresh`）。
   */
  #refreshPullableCount(): void {
    this.rx.syncState.requestPullableRefresh();
  }

  #enqueueRealtime(operation: () => Promise<void>): Promise<void> {
    const result = this.#realtimeQueue.then(operation);
    this.#realtimeQueue = result.catch(() => undefined);
    return result;
  }

  #installAuthStateListener(): void {
    if (this.#authStateSubscription) return;
    let auth: SupabaseClient['auth'];
    try {
      auth = this.#client.auth;
    } catch {
      return;
    }
    let onAuthStateChange: AuthStateChangeListener;
    try {
      if (!auth) return;
      onAuthStateChange = auth.onAuthStateChange as AuthStateChangeListener;
    } catch {
      return;
    }

    try {
      const { data } = onAuthStateChange.call(auth, (event, session) => {
        // INITIAL_SESSION 是订阅后补报的当前会话，不是变化：频道由 connect() 按当时的令牌建。
        // 它赶在首次 connect() 建频道之前到达时，曾被当成「身份变了」再建一遍
        if (event === 'INITIAL_SESSION') return;
        const changed = this.#updateRealtimeIdentity(session?.access_token ?? null);
        if (!changed) return;
        void this.#enqueueRealtime(() => this.#rotateRealtimeChannels()).catch(error => {
          console.error('[AiaoRX Supabase] Realtime identity rotation failed:', error);
        });
      });
      this.#authStateSubscription = data.subscription;
    } catch {
      this.#authStateSubscription = null;
    }
  }

  #updateRealtimeIdentity(accessToken: string | null): boolean {
    const next = this.#identityKeyForToken(accessToken);
    if (next === this.#realtimeIdentityKey) return false;
    this.#realtimeIdentityKey = next;
    this.#realtimeGeneration += 1;
    return true;
  }

  /**
   * 订阅中的频道属于别的身份时按新令牌重建。没有订阅时不动：未登录或已断开，由下一次 `connect()` 按当时的令牌建。
   */
  #followRealtimeIdentity(accessToken: string | null): void {
    if (this.#channels.length === 0 || !this.#updateRealtimeIdentity(accessToken)) return;
    void this.#enqueueRealtime(() => this.#rotateRealtimeChannels()).catch(error => {
      console.error('[AiaoRX Supabase] Realtime identity rotation failed:', error);
    });
  }

  /**
   * 调用者的分区与频道订阅时的不同，就按新分区重建频道。没有订阅时不动
   *
   * @param buckets - 刚从 `rx_caller_buckets()` 读到、已校验的分区
   *
   * @remarks
   * 与 {@link AiaoRxAdapterSupabase.getCallerBuckets} 配套，只排队、不等待，重建走与身份轮换同一条串行队列。
   * 排队前与轮到执行时各判一次：同步对每个仓库各问一次分区，它们读到的是同一份新分区，
   * 排在最前的那次重建已经按它订阅过了，后面的到点发现对上了就不再重复。
   */
  #followRealtimeBuckets(buckets: readonly string[]): void {
    if (!this.#realtimeBucketsChanged(buckets)) return;
    void this.#enqueueRealtime(async () => {
      if (this.#realtimeBucketsChanged(buckets)) await this.#rotateRealtimeChannels();
    }).catch(error => {
      console.error('[AiaoRX Supabase] Realtime bucket rotation failed:', error);
    });
  }

  /**
   * 频道还在订阅，且订阅时的分区集合与 `buckets` 对不上
   *
   * @remarks
   * 没有频道（未登录、尚未 `connect()`）或已断开时不算变了：订阅只由 `connect()` 发起，拉取不该借机重新订阅。
   * 建频道时自己问分区那一次，`#channels` 一定是空的（见 `#createRealtimeChannels()`），所以同样不算，不会递归重建。
   */
  #realtimeBucketsChanged(buckets: readonly string[]): boolean {
    if (this.#channels.length === 0 || this.#realtimeState === 'closed') return false;
    return !isSameBucketSet(this.#subscribedBuckets, buckets);
  }

  /**
   * 令牌对应的 Realtime 身份键。读不出是谁的令牌（声称已登录却没有 `sub`）记为 `null`，订阅时据此跳过；
   * 不在 auth 事件回调里抛错，否则频道停在旧身份上、再也不轮换。同步照旧由 `callerIdentity()` 对它报错。
   */
  #identityKeyForToken(accessToken: string | null): string {
    const scope = this.#supabaseScope ?? '';
    return JSON.stringify([scope, realtimeSubjectOf(accessToken) ?? null]);
  }

  async #rotateRealtimeChannels(): Promise<void> {
    this.#clearReconnectTimer();
    await this.#removeRealtimeChannels();
    if (this.#realtimeState === 'closed') return;
    this.#reconnectAttempt = 0;
    this.#realtimeState = 'connecting';
    this.#channels = (await this.#createRealtimeChannels(true)) ?? [];
    if (this.#channels.length === 0) this.#realtimeState = 'idle';
  }

  async #removeRealtimeChannels(): Promise<void> {
    const channels = this.#channels;
    this.#channels = [];
    // 这一批不会再有结局：等着它的批读不再等
    this.#realtimeBatch?.abandon();
    this.#realtimeBatch = undefined;
    for (const channel of channels) {
      try {
        await this.#client.removeChannel(channel);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[AiaoRX Supabase] Failed to remove realtime channel: ${message}.`);
      }
    }
  }

  #clearReconnectTimer(): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
  }

  /**
   * 获取满足 filter 条件的实体 ID 列表
   *
   * @param entityName - 实体表名
   * @param filter - 过滤条件
   * @returns 满足条件的 entityId 列表
   */
  #resolveRepositoryScopes(repositoryFilter?: string[]): EntityScope[] | undefined {
    if (!repositoryFilter?.length) return undefined;
    return repositoryFilter.map(identifier => resolveEntityScope(this.rx, identifier));
  }

  #buildScopeCondition(scope: EntityScope): string {
    return `and(namespace.eq.${scope.namespace},entity.eq.${scope.entity})`;
  }

  /**
   * 按块查询 id 列表，避免 `in()` 把全部 id 拼进查询串
   *
   * @remarks
   * id 是主键，单块最多返回 `chunkSize` 行，因此块内不会再撞上 `max-rows` 截断。
   */
  async #findByIdsInChunks<T>(scope: EntityScope, ids: string[]): Promise<T[]> {
    const rows: T[] = [];
    const EntityType = this.rx.schemaManager.getEntityType(scope.entity, scope.namespace);
    const metadata = EntityType ? getEntityMetadata(EntityType) : undefined;
    const primaryKeyColumn = metadata?.propertyMap.get('id')?.columnName ?? 'id';

    for (const chunk of chunk_values(ids, SUPABASE_IN_CHUNK_SIZE)) {
      const { data, error, status } = await this.#client
        .schema(scope.schema)
        .from(scope.tableName)
        .select('*')
        .in(primaryKeyColumn, chunk);

      assert_postgrest_ok(this.rx.reachability, { error, status }, 'Failed to find by ids');

      const batch = (data ?? []) as Record<string, unknown>[];
      // 自定义主键列只改名回 `id`：行保持 wire 形态交给本地 upsertMany 按元数据解码，
      // 不经 transform_row_to_entity 实例化；物理键必须删掉，它与 `id` 是同一列的两种写法，本地会拒收
      rows.push(
        ...(primaryKeyColumn === 'id' ?
          (batch as T[])
        : batch.map(({ [primaryKeyColumn]: id, ...rest }) => ({ ...rest, id }) as T))
      );
    }

    return rows;
  }
}

/** 令牌代表的调用者；声称已登录却没有 `sub`、读不出是谁时为 `undefined`（不猜） */
/** `rx_entity_history()` 返回的一行，日期还是字符串 */
type EntityHistoryRow = Omit<SupabaseEntityHistoryItem, 'createdAt'> & { createdAt: string };

const HISTORY_TYPES: readonly unknown[] = ['INSERT', 'UPDATE', 'DELETE'];
const HISTORY_SOURCES: readonly unknown[] = ['trigger', 'push', 'cascade'];

const isNullableBody = (value: unknown): boolean =>
  value === null || (typeof value === 'object' && !Array.isArray(value));

const isNullableOf = (value: unknown, type: 'string' | 'number'): boolean => value === null || typeof value === type;

/** 远端交回的一行历史形状对不对：交给调用方之前逐字段核对，坏数据整批拒绝 */
function isEntityHistoryRow(value: unknown): value is EntityHistoryRow {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row['id'] === 'number' &&
    isNullableOf(row['changeId'], 'number') &&
    typeof row['namespace'] === 'string' &&
    typeof row['entity'] === 'string' &&
    typeof row['entityId'] === 'string' &&
    isNullableOf(row['bucket'], 'string') &&
    HISTORY_TYPES.includes(row['type']) &&
    ['patch', 'inversePatch', 'beforeData', 'afterData'].every(key => isNullableBody(row[key])) &&
    isNullableOf(row['actor'], 'string') &&
    isNullableOf(row['role'], 'string') &&
    HISTORY_SOURCES.includes(row['source']) &&
    isNullableOf(row['clientId'], 'string') &&
    isNullableOf(row['localId'], 'number') &&
    typeof row['branchId'] === 'string' &&
    typeof row['createdAt'] === 'string'
  );
}

function realtimeSubjectOf(accessToken: string | null): string | undefined {
  try {
    return identityOfAccessToken(accessToken);
  } catch (error) {
    if (error instanceof SupabaseConfigError) return undefined;
    throw error;
  }
}

/**
 * 身份的 scope：请求实际发往的项目。客户端自己报得出 URL 就以它为准；报不出时用配置的 `supabaseUrl`。
 * 两个都有却指向不同项目时拒绝，不猜：按配置的算，身份就会落在请求根本没去的那个项目上。
 */
function resolveSupabaseScope(configuredUrl: string | undefined, client: SupabaseClient): string | null {
  const runtimeUrl = (client as unknown as { supabaseUrl?: unknown }).supabaseUrl;
  const runtime = typeof runtimeUrl === 'string' && runtimeUrl.trim() ? normalizeSupabaseScope(runtimeUrl) : null;
  const configured = configuredUrl?.trim() ? normalizeSupabaseScope(configuredUrl) : null;
  if (runtime !== null && configured !== null && runtime !== configured) {
    throw new SupabaseConfigError(
      `supabaseUrl (${configured}) does not match the project URL of the supplied client (${runtime}).`
    );
  }
  return runtime ?? configured;
}
