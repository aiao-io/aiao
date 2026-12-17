/**
 * @fileoverview Supabase Adapter 的纯函数与常量
 *
 * 从 {@link AiaoRxAdapterSupabase} 抽出的无状态辅助逻辑：
 * 写响应验证、瞬时错误重试判定、快照过滤校验、属性支持校验、经远端同步的实体判定、RLS / Realtime 配置常量。
 */

import {
  EntityMetadata,
  EntitySyncResolver,
  EntityType,
  getEntityMetadata,
  getSyncConfig,
  IAiaoRxChange,
  isSystemEntity,
  needsPull,
  PropertyType,
  RemoteChangeRejection,
  RemoteChangeResult,
  RemoteEntityRef,
  RemoteMergeResult,
  RuleGroup,
  RX_ANONYMOUS_SUBJECT
} from '@aiao/rx';
import { SupabaseConfigError, SupabaseDataError } from './errors.js';
import type { PostgrestErrorBody } from './postgrest-error.js';

export const ADAPTER_NAME = 'supabase';

/** 适配器所基于的 @supabase/supabase-js 最低支持版本（与 package.json peerDependencies 对齐） */
export const SUPABASE_SDK_VERSION = '2.119.2';

const RETRYABLE_SUPABASE_WRITE_ERROR_PATTERNS = [
  /invalid response was received from the upstream server/i,
  /fetch failed/i,
  /failed to fetch/i,
  /gateway timeout/i,
  /upstream connect error/i,
  /connection terminated/i,
  /temporarily unavailable/i
];

/**
 * 数据库中止了整个事务、原样重发即可的 SQLSTATE。
 *
 * @remarks
 * 40P01：写日志的事务经 `rx_change_serialize_append` 排队提交（RV-01a1c49dee517814adf2e68788ad084e），
 * 直写业务表的多语句事务与推送改到同一行时会互锁，PostgreSQL 中止其中一个。被中止的事务整体回滚，
 * 推送按 `(clientId, localId)` 幂等，重发安全。
 */
const RETRYABLE_SUPABASE_WRITE_SQLSTATES: ReadonlySet<string> = new Set(['40P01']);

export const RETRYABLE_SUPABASE_WRITE_MAX_ATTEMPTS = 3;
export const RETRYABLE_SUPABASE_WRITE_RETRY_DELAY_MS = 150;
export const DEFAULT_RLS_CHECK_RPC_NAME = 'rx_check_rls';
export const REALTIME_RECONNECT_BASE_DELAY_MS = 500;
export const REALTIME_RECONNECT_MAX_DELAY_MS = 5_000;
export const REALTIME_RECONNECTABLE_STATUSES = new Set(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED']);
/**
 * 批读等实时订阅这一批有结局最多等多久（毫秒，US-246）
 *
 * @remarks
 * 频道正常时几十毫秒就有结局；Realtime 连不上（代理拦了 WebSocket）时频道要等客户端自己的加入超时，
 * 不能让拉取陪着等满。过了上限批读照常发出，订阅之后的那次待拉统计照旧补上。
 */
export const REALTIME_SETTLE_WAIT_MS = 2_000;

export type RealtimeState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

/**
 * 一次建出的一批频道的订阅结局：据此请求重算待拉数（US-236）
 *
 * @typeParam T - 频道
 *
 * @remarks
 * 统一频道加每个分区一个频道，一次建出的这一批各报一次状态。此前每报一次 SUBSCRIBED 就请求一次，
 * 同步插件合成「正在数的一遍 + 收尾一遍」，打开页面就把所有仓库整整数两遍。改为等这一批每个频道都报过
 * 一次状态（订阅上或失败），只要有频道订阅上就请求一次：数的时候这一批都已订阅上，断线期间攒下的变更
 * 一次数进来，之后到达的由通知计数。
 *
 * 这一批都有了结局之后，某个频道再报 SUBSCRIBED 是它自己重新加入（Realtime 客户端的 rejoin）：断开的那一段
 * 没听见，单独请求一次。
 *
 * 这一批都有了结局时 {@link RealtimeSubscriptionBatch.settled} 完成（US-246），先请求重算、再完成：等着它的批读
 * 发出的时刻排在重算请求之后，同步插件才认得出「这次读取在订阅之后」。
 */
export class RealtimeSubscriptionBatch<T> {
  readonly #awaiting = new Set<T>();
  #subscribed = false;
  #finish!: () => void;
  /** 这一批每个频道都报过一次状态（订阅上或失败），或这一批已被拆掉时完成；不会失败 */
  readonly settled: Promise<void>;

  /**
   * @param request - 请求重算待拉数；即发即忘
   */
  constructor(private readonly request: () => void) {
    this.settled = new Promise(resolve => {
      this.#finish = resolve;
    });
  }

  /**
   * 登记这一批里的一个频道，在订阅它之前调用
   *
   * @param channel - 频道
   */
  add(channel: T): void {
    this.#awaiting.add(channel);
  }

  /**
   * 收到一个频道的订阅状态
   *
   * @param channel - 报状态的频道
   * @param status - Realtime 报的状态
   */
  settle(channel: T, status: string): void {
    const settledNow = this.#awaiting.delete(channel);
    const subscribed = status === 'SUBSCRIBED';
    this.#subscribed ||= subscribed;
    const batchSettled = settledNow && this.#awaiting.size === 0;
    if ((batchSettled && this.#subscribed) || (!settledNow && subscribed)) this.request();
    if (batchSettled) this.#finish();
  }

  /** 这一批的频道被拆掉了（断开、换身份、重连）：等着的批读不再等它 */
  abandon(): void {
    this.#finish();
  }
}

/**
 * 等一个不会失败的 Promise 完成，最多等 `ms` 毫秒
 *
 * @param promise - 要等的 Promise
 * @param ms - 上限（毫秒）
 */
export async function settleWithin(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 读取 JWT 的载荷。
 *
 * @param token - 会话令牌
 * @returns 载荷对象；不是 JWT（如 `sb_publishable_` 开头的新式 key）或载荷解析失败时为 `undefined`
 *
 * @remarks
 * 只解码、不校验签名：这里读出来的东西只用来判断要不要发起订阅、当前调用者是谁，
 * 授权仍由服务端按令牌的签名与 RLS 裁决。
 */
export function readJwtClaims(token: string | null | undefined): Record<string, unknown> | undefined {
  const payload = token?.split('.')[1];
  if (!payload) return undefined;
  try {
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    return typeof claims === 'object' && claims !== null ? (claims as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 读取 JWT 载荷里的 `role`。
 *
 * @param token - Realtime 客户端加入频道时要带的令牌
 * @returns 载荷里的 `role`；不是 JWT 或载荷解析失败时为 `undefined`
 */
export function readJwtRole(token: string | null | undefined): string | undefined {
  const role = readJwtClaims(token)?.['role'];
  return typeof role === 'string' ? role : undefined;
}

/** `service_role` 令牌没有 `sub`，它的身份就是这个角色名 */
const SERVICE_ROLE_IDENTITY = 'service_role';

/**
 * 令牌代表的调用者身份（US-035）
 *
 * @param token - 此刻随请求发出的令牌
 * @returns 已登录用户为令牌的 `sub`；`service_role` 令牌为 `service_role`；
 *   其余（没有令牌、anon key、新式 publishable key、读不出载荷）在服务端都是匿名角色，一律 {@link RX_ANONYMOUS_SUBJECT}
 * @throws {@link SupabaseConfigError} 令牌声称是已登录角色却没有 `sub`：无法判断是谁，不猜
 *
 * @remarks
 * 判定口径与 `canReceiveChangeNotifications` 同源：令牌读不出身份，就等于没登录。
 */
export function identityOfAccessToken(token: string | null | undefined): string {
  const claims = readJwtClaims(token);
  const role = claims?.['role'];
  if (typeof role !== 'string' || role === 'anon') return RX_ANONYMOUS_SUBJECT;
  const subject = claims?.['sub'];
  if (typeof subject === 'string' && subject.length > 0) return subject;
  if (role === 'service_role') return SERVICE_ROLE_IDENTITY;
  throw new SupabaseConfigError(
    `Cannot tell the caller identity: the session token has role "${role}" but no "sub" claim.`
  );
}

/**
 * 当前令牌能否接收变更通知（US-225）。
 *
 * @remarks
 * 通知频道只对已登录身份开放（生产权限脚本只给 authenticated 建了接收策略，service_role 绕过 RLS）。
 * 令牌是 anon key、不是 JWT 或干脆没有时，订阅必然被拒；不发起订阅，免得按「可重连」状态无限重试。
 */
export function canReceiveChangeNotifications(token: string | null | undefined): boolean {
  const role = readJwtRole(token);
  return role !== undefined && role !== 'anon';
}

/**
 * 读到的分区与订阅时的分区是不是同一个集合（US-033）。
 *
 * @param subscribed - 订阅频道时记下的分区集合
 * @param buckets - 刚读到的分区，可以有重复
 * @returns 去重之后元素相同为 `true`；顺序与重复不算差异
 */
export function isSameBucketSet(subscribed: ReadonlySet<string>, buckets: readonly string[]): boolean {
  const next = new Set(buckets);
  return next.size === subscribed.size && [...next].every(bucket => subscribed.has(bucket));
}

const SNAPSHOT_FILTER_OPERATORS = new Set([
  '=',
  '!=',
  '<',
  '>',
  '<=',
  '>=',
  'contains',
  'includes',
  'notContains',
  'startsWith',
  'notStartsWith',
  'endsWith',
  'notEndsWith',
  'null',
  'isNull',
  'notNull',
  'isNotNull',
  'in',
  'notIn',
  'between',
  'notBetween'
]);

export function assertSnapshotFilterSupported(filter: RuleGroup<unknown>): void {
  for (const node of filter.rules as unknown as Array<Record<string, unknown>>) {
    if (Array.isArray(node['rules'])) {
      assertSnapshotFilterSupported(node as unknown as RuleGroup<unknown>);
      continue;
    }

    const field = node['field'];
    const operator = node['operator'];
    if (typeof field !== 'string' || field.includes('.') || typeof operator !== 'string') {
      throw new SupabaseConfigError('Snapshot filter sync only supports direct entity fields');
    }
    if (!SNAPSHOT_FILTER_OPERATORS.has(operator)) {
      throw new SupabaseConfigError(`Snapshot filter sync does not support operator: ${operator}`);
    }
  }
}

export interface UnsupportedSupabaseProperty {
  name: string;
  type: PropertyType.bigint | PropertyType.binary;
}

export function getUnsupportedProperty(
  metadata: EntityMetadata,
  resolveEntityMetadata: (entity: string, namespace: string) => EntityMetadata | undefined
): UnsupportedSupabaseProperty | undefined {
  for (const property of metadata.propertyMap.values()) {
    const type = property.type;
    if (type !== PropertyType.bigint && type !== PropertyType.binary) continue;
    return {
      name: property.name,
      type: type === PropertyType.bigint ? PropertyType.bigint : PropertyType.binary
    };
  }

  for (const [foreignKeyName, relation] of metadata.foreignKeyRelationMap) {
    const targetMetadata = resolveEntityMetadata(relation.mappedEntity, relation.mappedNamespace ?? metadata.namespace);
    const type = targetMetadata?.propertyMap.get('id')?.type;
    if (type !== PropertyType.bigint && type !== PropertyType.binary) continue;
    return {
      name: foreignKeyName,
      type: type === PropertyType.bigint ? PropertyType.bigint : PropertyType.binary
    };
  }

  return undefined;
}

/**
 * 经远端读写数据的业务实体（US-238）
 *
 * @param entities - 库里注册的实体（含 `SchemaManager` 补进来的系统表）
 * @param entitySync - 实例的同步解析器（含 `syncOverrides`）
 * @returns 生效配置带远端、且同步类型会从远端拉取（`Full` / `Filter` / `QueryCache` / 只读远程）的业务实体的元数据
 *
 * @remarks
 * 连接时做不做 RLS 自检、订阅不订阅变更频道、问不问分区，同步入口放不放行，都按这一份判定，不各算一套。
 * 系统表不算：纯本地簿记，远端没有它们。只存本地（`local`）与两侧都声明却是 `SyncType.None`（`none`）的实体不算：
 * 它们从不碰远端。一个都没有的实例只为身份核对与授权快照连上 Supabase，服务端可以只部署授权函数。
 *
 * 不比实体配置里的远端名：日志同步一律经实例的远端（`config.sync.remote`）走，实体上的 `remote.adapter`
 * 可以只是占位名，照样同步。
 */
export function supabaseSyncedEntities(
  entities: readonly EntityType[],
  entitySync: EntitySyncResolver
): EntityMetadata[] {
  return entities
    .filter(entity => !isSystemEntity(entity))
    .map(entity => getEntityMetadata(entity))
    .filter(metadata => getSyncConfig(metadata, entitySync)?.remote !== undefined && needsPull(metadata, entitySync));
}

export interface SupabaseRlsCheckResult {
  schema: string;
  table: string;
  exists: boolean;
  rlsEnabled: boolean;
  relationKind?: 'table' | 'partitioned_table' | 'view' | string;
  /**
   * 视图是否 `security_invoker`：只有这种视图沿用调用者的 RLS，普通视图以属主权限执行、绕过底层表的 RLS。
   * 旧版服务端不返回这个字段，视图一律按普通视图报出
   */
  securityInvoker?: boolean;
}

export type RetryableWriteResponse = {
  data: unknown;
  /** PostgREST 错误体；`code` / `details` / `hint` 原样带到抛出的错误上（US-218 FR-016） */
  error: PostgrestErrorBody | null;
  /** HTTP 状态码；`0` 表示传输失败，用于错误分类（RV-001） */
  status?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidWriteResponse(operationName: string): never {
  throw new SupabaseDataError(`Failed to ${operationName}: invalid response data`);
}

export function validateArrayResponse<TResult>(data: unknown, operationName: string): TResult[] {
  if (!Array.isArray(data)) invalidWriteResponse(operationName);
  return data as TResult[];
}

export function validateMutationsResponse<TResult>(data: unknown): TResult[] {
  if (!isRecord(data) || !Array.isArray(data['upserted'])) invalidWriteResponse('execute transaction');
  return data['upserted'] as TResult[];
}

/** `entity_results` 单元素里 `dependsOn` 为表引用时的形状，解析自外键约束 */
interface DependsOnTableRef {
  schema: string;
  table: string;
  entityId: string;
}

/** `entity_results` 单元素里 `dependsOn` 解析不出父行时退化成的约束描述 */
interface DependsOnConstraintRef {
  constraint: string;
}

/**
 * `rx_mutations`（`p_receipts = true`）回执数组 `entity_results` 的单个元素
 *
 * @remarks
 * 按 `status` 判别：`applied` 不带拒绝详情；`rejected` 必带 `code` / `reason` / `message`，
 * `reason = 'dependency'` 时还带 `dependsOn`（`git show 8cc005bb:specs/007-us218-rls-push-integrity/contracts/rx-mutations-receipts.md` §4）。
 */
type RawEntityResult =
  | { schema: string; table: string; entityId: string; status: 'applied'; localIds: number[] }
  | {
      schema: string;
      table: string;
      entityId: string;
      status: 'rejected';
      code: string;
      reason: 'denied' | 'gone' | 'dependency';
      message: string;
      dependsOn?: DependsOnTableRef | DependsOnConstraintRef;
      localIds: number[];
    };

/** `entity_results` 中已被拒绝的元素 */
type RejectedEntityResult = Extract<RawEntityResult, { status: 'rejected' }>;

const ENTITY_RESULT_OPS = new Set(['INSERT', 'UPDATE', 'DELETE']);
const ENTITY_RESULT_REJECTION_REASONS = new Set(['denied', 'gone', 'dependency']);

function isNonNegativeIntArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(item => Number.isSafeInteger(item) && (item as number) >= 0);
}

function isDependsOnConstraintRef(value: unknown): value is DependsOnConstraintRef {
  return isRecord(value) && typeof value['constraint'] === 'string';
}

function isDependsOnTableRef(value: unknown): value is DependsOnTableRef {
  return (
    isRecord(value) &&
    typeof value['schema'] === 'string' &&
    typeof value['table'] === 'string' &&
    typeof value['entityId'] === 'string'
  );
}

/** 校验单个 `entity_results` 元素的公共字段（`schema` / `table` / `entityId` / `op` / `localIds`） */
function hasEntityResultCommonShape(item: Record<string, unknown>): boolean {
  return (
    typeof item['schema'] === 'string' &&
    typeof item['table'] === 'string' &&
    typeof item['entityId'] === 'string' &&
    typeof item['op'] === 'string' &&
    ENTITY_RESULT_OPS.has(item['op']) &&
    isNonNegativeIntArray(item['localIds'])
  );
}

/** 校验 `status = 'rejected'` 元素的拒绝详情（`code` / `reason` / `message`，`dependency` 时还有 `dependsOn`） */
function hasRejectedEntityResultShape(item: Record<string, unknown>): boolean {
  if (typeof item['code'] !== 'string' || typeof item['message'] !== 'string') return false;
  if (typeof item['reason'] !== 'string' || !ENTITY_RESULT_REJECTION_REASONS.has(item['reason'])) return false;
  if (item['reason'] !== 'dependency') return true;
  return isDependsOnConstraintRef(item['dependsOn']) || isDependsOnTableRef(item['dependsOn']);
}

function isEntityResultShape(item: unknown): item is RawEntityResult {
  if (!isRecord(item) || !hasEntityResultCommonShape(item)) return false;
  if (item['status'] === 'applied') return true;
  return item['status'] === 'rejected' && hasRejectedEntityResultShape(item);
}

/** 从响应里取出并校验 `entity_results`；缺项或形状不对一律 {@link SupabaseDataError} */
function parseEntityResults(data: Record<string, unknown>): RawEntityResult[] {
  const entityResults = data['entity_results'];
  if (!Array.isArray(entityResults)) invalidWriteResponse('merge changes');
  if (!entityResults.every(isEntityResultShape)) invalidWriteResponse('merge changes');
  return entityResults;
}

/**
 * 把回执里某条源变更的拒绝详情组装成 {@link RemoteChangeRejection}
 *
 * @param change - 对应的本地源变更，`entity` 字段取它自身的 `namespace` / `entity` / `entityId`
 *   （`git show 8cc005bb:specs/007-us218-rls-push-integrity/contracts/remote-merge-result.md` §3）——
 *   能匹配到这条回执本身已经证明两者是同一实体，不需要反查表名
 * @param entityResult - 该实体在 `entity_results` 中被拒绝的那一条
 * @param resolveDependsOnEntity - 把 `dependsOn` 的表引用换算成本地实体引用
 */
function buildRejection(
  change: IAiaoRxChange,
  entityResult: RejectedEntityResult,
  resolveDependsOnEntity: (ref: DependsOnTableRef) => RemoteEntityRef
): RemoteChangeRejection {
  const rejection: RemoteChangeRejection = {
    code: entityResult.code,
    reason: entityResult.reason,
    message: entityResult.message,
    entity: { namespace: change.namespace || 'public', entity: change.entity, entityId: String(change.entityId) }
  };
  if (entityResult.dependsOn) {
    rejection.dependsOn =
      isDependsOnConstraintRef(entityResult.dependsOn) ?
        entityResult.dependsOn
      : resolveDependsOnEntity(entityResult.dependsOn);
  }
  return rejection;
}

/**
 * 在**原始**回执上判它与本批源变更是否逐条对得上（R5，007 评审）
 *
 * @param mapping - 原样的 `change_id_mapping`（已过形状校验）
 * @param rejectedResults - 原样的 `status = 'rejected'` 实体回执（已过形状校验）
 * @param changes - 本批源变更
 * @param resolveTableRef - 把回执的表引用换算成本地实体引用；查不到时抛 {@link SupabaseDataError}
 * @throws {@link SupabaseDataError} localId 不属于本批、在 mapping 或被拒列表里重复、
 *   或被拒实体与该 localId 的源变更不是同一实体时
 *
 * @remarks
 * 必须排在建 Map **之前**：Map 会让重复的 localId「最后一个赢」、让未知 localId 在按本批取值时
 * 悄悄消失，之后的「每条源变更恰好一条结果」检查看到的已经是修剪过的结果，违规无从发现。
 * applied/rejected 互斥由调用方逐条判（那一步要同时看两张表）。
 */
function assertResponseMatchesBatch(
  mapping: ReadonlyArray<{ localId: number }>,
  rejectedResults: readonly RejectedEntityResult[],
  changes: readonly IAiaoRxChange[],
  resolveTableRef: (ref: DependsOnTableRef) => RemoteEntityRef
): void {
  const changeById = new Map(changes.map(change => [change.id, change]));

  const mappedIds = new Set<number>();
  for (const { localId } of mapping) {
    if (!changeById.has(localId)) {
      throw new SupabaseDataError(`Merge response maps a local change outside this batch: ${localId}`);
    }
    if (mappedIds.has(localId)) {
      throw new SupabaseDataError(`Merge response maps local change ${localId} more than once`);
    }
    mappedIds.add(localId);
  }

  const rejectedIds = new Set<number>();
  for (const entityResult of rejectedResults) {
    const rejectedEntity = resolveTableRef(entityResult);
    for (const localId of entityResult.localIds) {
      assertRejectedLocalId(localId, rejectedEntity, changeById, rejectedIds);
      rejectedIds.add(localId);
    }
  }
}

/** {@link assertResponseMatchesBatch} 对单个被拒 localId 的三条判定：属于本批、不重复、实体一致 */
function assertRejectedLocalId(
  localId: number,
  rejectedEntity: RemoteEntityRef,
  changeById: ReadonlyMap<number, IAiaoRxChange>,
  rejectedIds: ReadonlySet<number>
): void {
  const change = changeById.get(localId);
  if (!change) {
    throw new SupabaseDataError(`Merge response rejects a local change outside this batch: ${localId}`);
  }
  if (rejectedIds.has(localId)) {
    throw new SupabaseDataError(`Merge response rejects local change ${localId} more than once`);
  }
  const sameEntity =
    rejectedEntity.namespace === (change.namespace || 'public') &&
    rejectedEntity.entity === change.entity &&
    rejectedEntity.entityId === String(change.entityId);
  if (!sameEntity) {
    throw new SupabaseDataError(
      `Merge response rejects local change ${localId} under a different entity: ` +
        `${rejectedEntity.namespace}.${rejectedEntity.entity}#${rejectedEntity.entityId}`
    );
  }
}

/**
 * 校验 `rx_mutations`（`p_receipts = true`）的响应，并按本批源变更构造 {@link RemoteMergeResult}
 *
 * @param resolveDependsOnEntity - 把回执 `dependsOn` 里的表引用（`{schema,table,entityId}`）换算成
 *   本地实体引用；查不到对应实体时应抛错（无 fallback 兜底）
 *
 * @remarks
 * 对本批每条源变更 `c`：`c.localId` 在 `change_id_mapping` 中 → `applied`；否则 `c.localId` 在某个
 * `status = 'rejected'` 的 `entity_results[i].localIds` 中 → `rejected`；两者都不在、或同时在
 * → {@link SupabaseDataError}（远端回执与本批不一致），不满足「每条源变更恰好一条结果」
 * （US-218 FR-016，`git show 8cc005bb:specs/007-us218-rls-push-integrity/contracts/remote-merge-result.md` §3）。
 * 回执里本批之外的、重复的 localId，以及与源变更实体不符的拒绝，在建 Map 之前就判掉
 * （见 {@link assertResponseMatchesBatch}）。
 *
 * 带了 `expectedBackendId` 时（US-245），回执的 `backend_id` 必须就是它：服务端比对不上会抛 `RX005`、不会走到这里，
 * 缺了或不同说明服务端没按协商的协议比对，当作响应形状错误。
 */
export function validateMergeResponse(
  data: unknown,
  changes: IAiaoRxChange[] | undefined,
  resolveDependsOnEntity: (ref: DependsOnTableRef) => RemoteEntityRef,
  expectedBackendId?: string
): RemoteMergeResult {
  if (!isRecord(data) || !Array.isArray(data['change_id_mapping'])) invalidWriteResponse('merge changes');
  if (expectedBackendId !== undefined && data['backend_id'] !== expectedBackendId)
    invalidWriteResponse('merge changes');

  const maxChangeId = data['max_change_id'];
  if (maxChangeId !== null && (!Number.isSafeInteger(maxChangeId) || (maxChangeId as number) < 0)) {
    invalidWriteResponse('merge changes');
  }

  const changeIdMapping = data['change_id_mapping'];
  const hasInvalidMapping = changeIdMapping.some(
    item =>
      !isRecord(item) ||
      !Number.isSafeInteger(item['localId']) ||
      !Number.isSafeInteger(item['remoteId']) ||
      (item['localId'] as number) < 0 ||
      (item['remoteId'] as number) < 0
  );
  if (hasInvalidMapping) invalidWriteResponse('merge changes');

  const mapping = changeIdMapping as Array<{ localId: number; remoteId: number }>;
  const rejectedResults = parseEntityResults(data).filter(
    (entityResult): entityResult is RejectedEntityResult => entityResult.status === 'rejected'
  );
  // 不带源 changes 的调用没有「本批」可比：远端为合成日志分配的 localId 不对应任何本地变更
  if (changes) assertResponseMatchesBatch(mapping, rejectedResults, changes, resolveDependsOnEntity);

  const remoteIdByLocalId = new Map(mapping.map(({ localId, remoteId }) => [localId, remoteId]));
  const rejectionByLocalId = new Map<number, RejectedEntityResult>();
  for (const entityResult of rejectedResults) {
    for (const localId of entityResult.localIds) {
      rejectionByLocalId.set(localId, entityResult);
    }
  }

  const results: RemoteChangeResult[] = (changes ?? []).map(change => {
    const remoteId = remoteIdByLocalId.get(change.id);
    const rejectedResult = rejectionByLocalId.get(change.id);

    if (remoteId !== undefined && rejectedResult !== undefined) {
      throw new SupabaseDataError(
        `Merge response inconsistent for local change: ${change.id} (both applied and rejected)`
      );
    }
    if (remoteId !== undefined) {
      return { localId: change.id, status: 'applied', remoteId };
    }
    if (rejectedResult !== undefined) {
      return {
        localId: change.id,
        status: 'rejected',
        rejection: buildRejection(change, rejectedResult, resolveDependsOnEntity)
      };
    }
    throw new SupabaseDataError(`Merge response missing mapping for local change: ${change.id}`);
  });

  return {
    maxChangeId: maxChangeId === null ? undefined : (maxChangeId as number),
    results,
    ...(expectedBackendId === undefined ? {} : { backendId: expectedBackendId })
  };
}

/**
 * 写入时远端身份对不上（`rx_mutations` 的 `RX005`，US-245）：交回远端当前的身份
 *
 * @param error - `rx_mutations` 失败时抛出的错误
 * @returns 是 `RX005` 时为错误 `DETAIL` 里的远端当前身份；别的错误为 `undefined`
 * @throws {SupabaseDataError} 是 `RX005` 却没给出当前身份
 *
 * @remarks
 * 服务端在写完日志之后比对、对不上整个事务回滚，所以这批一行未写；调用方据此报远端已重建，而不是当作写入失败重试。
 */
export function backendMismatchOf(error: unknown): string | undefined {
  if (!(error instanceof SupabaseDataError) || error.code !== 'RX005') return undefined;
  if (!error.details) throw new SupabaseDataError('Failed to merge changes: RX005 without the current backend id');
  return error.details;
}

export function validatePushBranchesResponse(data: unknown): { synced: number; skipped: string[] } {
  if (!isRecord(data)) invalidWriteResponse('sync branches');
  const synced = data['synced'];
  const skipped = data['skipped'];
  if (!Number.isSafeInteger(synced) || (synced as number) < 0 || !Array.isArray(skipped)) {
    invalidWriteResponse('sync branches');
  }
  if (!skipped.every(value => typeof value === 'string')) invalidWriteResponse('sync branches');
  return { synced: synced as number, skipped };
}

export function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 判断一次写入失败是否值得原样重发。
 *
 * @param message - 错误消息，用来认出网关与网络层的瞬时故障
 * @param code - PostgREST 转来的 SQLSTATE；数据库中止整个事务的那几种可以重发
 * @returns 可以重发时为 `true`
 */
export function isRetryableSupabaseWriteError(message: string, code?: string | null): boolean {
  if (code && RETRYABLE_SUPABASE_WRITE_SQLSTATES.has(code)) return true;
  return RETRYABLE_SUPABASE_WRITE_ERROR_PATTERNS.some(pattern => pattern.test(message));
}
