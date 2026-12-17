/**
 * @fileoverview AiaoRx 实例的 `database` provider：检视、查询、事件与分支。
 *
 * @remarks
 * 这是 US-904 阶段 D AC#46 的本体，同时补上了阶段 C2 留下的缺口——
 * `createConnectorProviders` 此前根本没有宣告 `database` 领域，面板的数据库能力
 * 仍整体停在 v1 消息面上。
 *
 * 三件必须先说清楚的事：
 *
 * 1. **它不是 Electron 专属的。** 输入只有「一个 AiaoRx 实例」，Electron / 浏览器 / Tauri
 *    拿到的是同一份实现，`runtime` 只进 descriptor 的显示字段。桌面档位真正不同的是
 *    **底下的 adapter**（US-207 的 SQLite host），而那一层对本模块不可见——
 *    这正是「不得为某一端建私有 kind / 私有错误码」这条约束的落法。
 *
 * 2. **事件是推的，不是拉的。** `events` 操作只负责**建立**订阅，随后每条 AiaoRx 事件
 *    经 {@link DevToolsAiaoRxDatabaseProviderPorts.emitEvent} 走 v2 的 `EVENT` 帧出去。
 *    把事件塞进 `invoke` 的返回值等于把推送退化成轮询，26 类事件里的时序信息会全部丢失。
 *
 * 3. **平台来源固定为 `dom`，不做嗅探。** 本 provider 永远跑在文档上下文里（页内 connector），
 *    因此 IndexedDB 的 `QuotaExceededError`、OPFS 的 `NotFoundError` 能被正确归类；
 *    AiaoRx 自己抛的普通 `Error` 落到共享映射的 `operation_failed`。
 *    错误 **message 一律不转发**，查询失败的原文里带着 SQL 与 bind 值。
 *
 * @module @aiao/rx-devtools/rx/database-provider
 */

import type { AiaoRxEvent, AiaoRxEventMap, EntityType } from '@aiao/rx';
import { createEntityRegistry, resolveEntityKey, type EntityRegistry } from '../connector-entity-info.js';
import { RX_EVENT_TYPES, toEventRecord } from '../connector-events.js';
import { maskEncryptedDocument, maskEncryptedEvent, type ConnectorMaskContext } from '../connector-mask.js';
import { serializeDocument } from '../connector-runtime.js';
import type { Subscription } from '../connector-subscribe-once.js';
import { subscribeOnce, type Subscribable } from '../connector-subscribe-once.js';
import type { DevToolsAiaoRx, DevToolsVersionManager, GetEntityMetadataFn } from '../connector-types.js';
import type { DevToolsI18nPort, DevToolsI18nSnapshot } from '../i18n-port.js';
import {
  DEVTOOLS_PROVIDER_OPERATIONS,
  type DevToolsProviderDescriptor,
  type DevToolsProviderRuntime
} from '../provider/descriptor.js';
import type { DevToolsProvider, DevToolsProviderResult } from '../provider/types.js';
import { serializeDevToolsValue } from '../serializer.js';
import { createProviderError, mapPlatformError } from '../v2/error-mapping.js';
import type { DevToolsProviderErrorCode } from '../v2/errors.js';
import { isRecord, isSafeIntegerInRange } from '../v2/guards.js';

/** 单次查询的等待上限：查询挂住时必须变成一条可判别的失败，而不是永远挂着一个 in-flight 请求。 */
const QUERY_TIMEOUT_MS = 10_000;

/** `limit` 缺省值，同时也是允许的上限。 */
const MAX_QUERY_LIMIT = 1000;

/** 分支实体的注册名；身份仍由 `rx.config.entities` 里的元数据解析，不硬编码 namespace。 */
const BRANCH_ENTITY_NAME = 'AiaoRxBranch';

/** `database` provider 的构造端口。 */
export interface DevToolsAiaoRxDatabaseProviderPorts {
  /**
   * 取当前 AiaoRx 实例。
   *
   * @remarks
   * 返回 `undefined` 表示尚未 init：所有操作回 `provider_unavailable`（可重试），
   * 而不是回一份空结果——空结果会让面板把「还没连上」显示成「这个库是空的」。
   *
   * 实例可以在运行期被换掉（含变回 `undefined`），实体索引与事件订阅都会跟着重建。
   * 换实例没有通知：provider 在每次操作入口与每条事件的转发边界重新读取它，发现换了就作废
   * 实体索引、摘掉旧实例上的全部监听；开启过事件（调用过 `events` 且其后没有 `dispose()`）时
   * 立即在当前实例上重建订阅。旧实例在切换之后发出的事件一律不转发。
   * 从换掉到下一次操作（或旧实例的下一条事件）之前，新实例上的事件还没有人订阅——
   * 要立刻接上的宿主在换实例后调用一次任意操作即可。
   * 同一个实例必须按身份原样返回：每次都包一层新对象会被当成一直在换实例。
   */
  getAiaoRx(): DevToolsAiaoRx | undefined;

  /** 实体元数据读取函数；异常按上游语义透传（不遮罩等于明文泄漏）。 */
  getEntityMetadata: GetEntityMetadataFn;

  /** 仅用于 descriptor 显示。 */
  readonly runtime: DevToolsProviderRuntime;

  /**
   * 把一条已遮罩、已序列化的 AiaoRx 事件推给对端。
   *
   * @param eventType - `AiaoRxEventMap` 的键。
   * @param data - 事件载荷；调用方不再持有它。
   */
  emitEvent(eventType: string, data: unknown): void;
  /** 应用显式提供的国际化运行时。 */
  readonly i18n?: DevToolsI18nPort;
  /** 当前session确实允许清空诊断。 */
  readonly canClearI18nMissing?: boolean;
}

/** `database` provider；额外暴露订阅回收入口。 */
export interface DevToolsAiaoRxDatabaseProvider extends DevToolsProvider {
  /**
   * 摘掉全部 AiaoRx 事件监听，并关闭事件转发（之后要再收事件须重新调用 `events`）。
   *
   * @remarks
   * 幂等。session 结束与连接器 `disconnect()` 都会调用它；
   * 不回收的话，实例会因为监听器还在而无法回收。
   * 运行期换实例不必调用它：旧实例上的监听在换绑时就已摘掉，见
   * {@link DevToolsAiaoRxDatabaseProviderPorts.getAiaoRx}。
   */
  dispose(): void;
}

type Handler = (rx: DevToolsAiaoRx, params: Record<string, unknown>) => Promise<DevToolsProviderResult>;

/** DevTools 只用到 repository 的这一个能力。 */
interface QueryableRepository {
  find(options: {
    where: { combinator: string; rules: unknown[] };
    orderBy: { field: string; sort: string }[];
    limit: number;
  }): Subscribable<unknown[]>;
}

function ok(result: unknown): DevToolsProviderResult {
  return { outcome: 'ok', result };
}

function failure(code: DevToolsProviderErrorCode): DevToolsProviderResult {
  return { outcome: 'failed', error: createProviderError(code) };
}

/** 读一个非空字符串参数。 */
function readIdentifier(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * 订阅一次并把首帧结果交出来。
 *
 * @remarks
 * 必须是 `find` 而不是 `findAll`：后者的选项类型里没有 `limit`，传进去会被静默忽略，
 * 面板要 10 条、整张表被拉进内存。
 */
function queryOnce(repository: QueryableRepository, limit: number): Promise<unknown[]> {
  const observable = repository.find({
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit
  });
  return new Promise<unknown[]>((resolve, reject) => {
    subscribeOnce(observable, resolve, reject, { timeoutMs: QUERY_TIMEOUT_MS });
  });
}

/** 分支行 → wire 形状；缺字段按「未知」处理而不是丢弃整行。 */
function toBranch(value: unknown): { id: string; activated: boolean } {
  if (!isRecord(value)) return { id: '', activated: false };
  return { id: typeof value['id'] === 'string' ? value['id'] : '', activated: value['activated'] === true };
}

/**
 * 建一个 AiaoRx `database` provider。
 *
 * @param ports - AiaoRx 实例入口、元数据读取函数、显示用 runtime 与事件推送口。
 * @returns 可直接装进 `DevToolsProviderRegistry` 的 provider。
 */
export function createDevToolsAiaoRxDatabaseProvider(
  ports: DevToolsAiaoRxDatabaseProviderPorts
): DevToolsAiaoRxDatabaseProvider {
  const descriptor: DevToolsProviderDescriptor = {
    domain: 'database',
    version: 1,
    kind: 'rx',
    operations: DEVTOOLS_PROVIDER_OPERATIONS.database,
    runtime: ports.runtime,
    // 数据库领域不传字节：声明非零上限等于允许对端在这个领域上发起 transfer。
    limits: { maxTransferBytes: 0 }
  };

  let cachedRegistry: { instance: DevToolsAiaoRx; registry: EntityRegistry } | undefined;
  /** `events` 打开、`dispose()` 关闭；换实例时据此决定要不要在新实例上重建订阅。 */
  let eventsEnabled = false;
  let subscribedTo: DevToolsAiaoRx | undefined;
  const listeners = new Map<keyof AiaoRxEventMap, (event: AiaoRxEvent) => void>();
  let i18nSubscription: Subscription | undefined;
  let inspectionGeneration = 0;

  async function inspectI18n(): Promise<DevToolsI18nSnapshot | undefined> {
    if (!ports.i18n) return undefined;
    return {
      ...(await ports.i18n.inspect()),
      canClearMissing: ports.canClearI18nMissing === true && ports.i18n.clearMissingMessages !== undefined
    };
  }

  function publishI18n(): void {
    const generation = ++inspectionGeneration;
    void inspectI18n()
      .then(snapshot => {
        if (snapshot && subscribedTo && generation === inspectionGeneration) ports.emitEvent('I18N_CHANGED', snapshot);
      })
      .catch(error => {
        if (subscribedTo && generation === inspectionGeneration)
          ports.emitEvent('I18N_ERROR', mapPlatformError('dom', error));
      });
  }

  /** 实体索引跟着实例走：实例被换掉时整份重建，不复用上一份的加密字段表。 */
  function registryFor(rx: DevToolsAiaoRx): EntityRegistry {
    if (cachedRegistry?.instance !== rx) {
      cachedRegistry = { instance: rx, registry: createEntityRegistry(rx, ports.getEntityMetadata) };
    }
    return cachedRegistry.registry;
  }

  function repositoryOf(rx: DevToolsAiaoRx, entityType: EntityType): QueryableRepository {
    return rx.entityManager.getRepository(entityType) as unknown as QueryableRepository;
  }

  function unsubscribe(): void {
    inspectionGeneration++;
    i18nSubscription?.unsubscribe();
    i18nSubscription = undefined;
    const rx = subscribedTo;
    if (rx === undefined) return;
    for (const [eventType, listener] of listeners) rx.removeEventListener(eventType, listener);
    listeners.clear();
    subscribedTo = undefined;
  }

  function subscribe(rx: DevToolsAiaoRx): void {
    subscribedTo = rx;
    for (const eventType of RX_EVENT_TYPES) {
      const listener = (event: AiaoRxEvent): void => onAiaoRxEvent(rx, event);
      rx.addEventListener(eventType, listener);
      listeners.set(eventType, listener);
    }
    i18nSubscription = ports.i18n?.inspection$.subscribe(publishI18n);
  }

  /**
   * 换绑入口：实体索引与事件订阅只认 `ports.getAiaoRx()` 的当前值。
   *
   * @remarks
   * 操作入口与事件转发边界都经这里，订阅只在这一处建立与换掉。实例换了（或变回未就绪）就作废
   * 实体索引、摘掉旧实例的全部监听——留着的话旧库事件继续混进面板，旧实例也因为监听器与索引
   * 还引用着它而无法回收；开启过事件时再在当前实例上重建订阅，否则新库的事件无人转发。
   */
  function bindTo(current: DevToolsAiaoRx | undefined): void {
    if (cachedRegistry?.instance !== current) cachedRegistry = undefined;
    if (subscribedTo !== current) unsubscribe();
    if (eventsEnabled && current !== undefined && subscribedTo === undefined) subscribe(current);
  }

  function onAiaoRxEvent(source: DevToolsAiaoRx, event: AiaoRxEvent): void {
    const current = ports.getAiaoRx();
    // 换实例之后、下一次操作之前，旧库仍可能发事件：它已不是检查对象，丢弃并就地换绑
    if (current !== source) {
      bindTo(current);
      return;
    }
    const record = toEventRecord(event);
    const context: ConnectorMaskContext = registryFor(source).sync();
    ports.emitEvent(record.type, serializeDevToolsValue(maskEncryptedEvent(context, record)));
  }

  const inspect: Handler = async rx => {
    const { entityInfo, modelMap } = registryFor(rx).sync();
    const i18n = await inspectI18n();
    return ok({
      version: rx.version,
      dbName: rx.config.dbName,
      entities: entityInfo.map(info => ({
        name: info.name,
        namespace: info.namespace,
        encryptedFields: [...info.encryptedFields]
      })),
      models: entityInfo.map(info => ({
        name: info.name,
        namespace: info.namespace,
        model: modelMap.get(`${info.namespace}:${info.name}`) ?? { fields: [] }
      })),
      ...(i18n === undefined ? {} : { i18n })
    });
  };

  const query: Handler = async (rx, params) => {
    const entityName = readIdentifier(params, 'entityName');
    if (entityName === undefined) return failure('invalid_path');
    const rawLimit = params['limit'];
    if (rawLimit !== undefined && !isSafeIntegerInRange(rawLimit, 1, MAX_QUERY_LIMIT)) return failure('invalid_path');

    const index = registryFor(rx).sync();
    const resolved = resolveEntityKey(index.entityInfo, entityName, readIdentifier(params, 'namespace'));
    if (resolved.ambiguous === true) return failure('resource_conflict');
    const key = resolved.key;
    const entityType = key === undefined ? undefined : index.entityTypeMap.get(key);
    if (key === undefined || entityType === undefined) return failure('resource_not_found');

    const encryptedFields = [...(index.encryptedFieldsMap.get(key) ?? [])];
    const documents = await queryOnce(repositoryOf(rx, entityType), rawLimit ?? MAX_QUERY_LIMIT);
    return ok({
      entityName,
      // 回**解析后**的 namespace，而不是请求里那个可选字段：面板据此定位下一次查询，
      // 回显请求会让「按名唯一解析」的那一次查询在面板侧丢掉 namespace。
      namespace: key.slice(0, key.lastIndexOf(':')),
      encryptedFields,
      documents: documents.map(document =>
        serializeDocument(document, value => maskEncryptedDocument(index, value, encryptedFields))
      )
    });
  };

  const events: Handler = rx => {
    eventsEnabled = true;
    bindTo(rx);
    return Promise.resolve(ok({ eventTypes: listeners.size }));
  };

  const getBranches: Handler = async rx => {
    const { entityInfo, entityTypeMap } = registryFor(rx).sync();
    const key = resolveEntityKey(entityInfo, BRANCH_ENTITY_NAME).key;
    const entityType = key === undefined ? undefined : entityTypeMap.get(key);
    // 没装版本插件时回空数组，等于把「不支持分支」谎报成「一个分支都没有」。
    if (entityType === undefined) return failure('resource_not_found');

    const rows = await queryOnce(repositoryOf(rx, entityType), MAX_QUERY_LIMIT);
    return ok({ branches: rows.map(toBranch) });
  };

  /**
   * 三个分支写操作只在「调哪个方法」上不同，参数与应答形状完全一致。
   *
   * @remarks
   * 回调收的是 {@link DevToolsVersionManager} 而不是整个实例：分支写能力自 US-025 阶段 C
   * 起随 `@aiao/rx-plugin-history` 走，宿主没装就没有这个槽位。这里与上面 `getBranches`
   * 对缺失分支实体的处理同调——据实回一条失败，而不是让一次没发生的写看起来成功了。
   * 用 `provider_unsupported` 而非 `resource_not_found`：缺的是这台宿主的能力，不是某个分支。
   */
  const branchOperation =
    (run: (versionManager: DevToolsVersionManager, id: string) => Promise<unknown>): Handler =>
    async (rx, params) => {
      const id = readIdentifier(params, 'id');
      if (id === undefined) return failure('invalid_path');
      const versionManager = rx.versionManager;
      if (versionManager === undefined) return failure('provider_unsupported');
      await run(versionManager, id);
      return ok({ id });
    };

  const handlers: Readonly<Record<string, Handler>> = {
    inspect,
    query,
    events,
    'get-branches': getBranches,
    'switch-branch': branchOperation((versionManager, id) => versionManager.switchBranch(id)),
    'create-branch': branchOperation((versionManager, id) => versionManager.createBranch(id)),
    'delete-branch': branchOperation((versionManager, id) => versionManager.removeBranch(id))
  };

  return {
    descriptor,

    async invoke(operation, params) {
      const handler = Object.hasOwn(handlers, operation) ? handlers[operation] : undefined;
      if (handler === undefined) return failure('provider_unsupported');
      const rx = ports.getAiaoRx();
      bindTo(rx);
      if (rx === undefined) return failure('provider_unavailable');
      try {
        return await handler(rx, isRecord(params) ? params : {});
      } catch (error) {
        return { outcome: 'failed', error: mapPlatformError('dom', error) };
      }
    },

    dispose() {
      eventsEnabled = false;
      unsubscribe();
    }
  };
}
