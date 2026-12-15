/**
 * @fileoverview AiaoRx Workspace 插件
 * 工作空间插件核心实现，为尚未入库的 NEW 实体草稿提供缓存、持久化与恢复能力
 *
 * 工作原理：
 * - 监听实体本地事件：NEW 缓存草稿，CREATE / REMOVE 清理草稿；系统表与关闭变更日志（`log: false`）的实体不收
 * - 草稿写入 IndexedDB（`idb-keyval`），`install()` 时自动恢复
 * - 通过 BroadcastChannel 在同源标签页之间同步草稿增删
 * - 支持 autoSave 自动刷盘与 `flush()` 显式写入屏障
 *
 * @module rx-plugin-workspace
 */

import type { AiaoRx, EntityUpdateData, UUID } from '@aiao/rx';
import {
  AiaoRxEntityLocalEventData,
  AiaoRxPluginBase,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_NEW_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  EntityLocalCreatedEvent,
  EntityLocalNewEvent,
  EntityLocalRemovedEvent,
  getSystemEntityIdentities,
  IAiaoRxPlugin,
  Plugin,
  tryGetEntityStatus
} from '@aiao/rx';
import type { LifecycleScope, ScopeDisposer } from '@aiao/utils';
import { delMany, entries, setMany } from 'idb-keyval';
import { debounceTime, skip, Subject, Subscription } from 'rxjs';
import {
  decodeWorkspaceEntry,
  isWorkspacePartition,
  parseWorkspaceCacheId,
  splitWorkspaceStorageKey,
  workspaceStorageKeyOf,
  type WorkspaceCacheId,
  type WorkspaceCorruptedEntry
} from './workspace-entry.js';
import { createWorkspaceStore, type WorkspaceStore } from './workspace-store.js';

/**
 * 跨 tab 草稿消息；`partition` 是草稿的分区（写在哪套可写检出位的影子表上，US-314 B2.4），主表集上的草稿不带。
 * 旧版本的标签页发来的消息都不带，按主表集认。
 */
type WorkspaceSyncMessage =
  | { type: 'add'; clientId: string; cacheId: WorkspaceCacheId; partition?: string; data: Record<string, unknown> }
  | { type: 'remove'; clientId: string; cacheId: WorkspaceCacheId; partition?: string };

/** 插件监听的三类实体本地事件；登记与摘除必须走同一份清单，少一条就是泄漏。 */
const ENTITY_EVENT_TYPES = [ENTITY_LOCAL_NEW_EVENT, ENTITY_LOCAL_REMOVE_EVENT, ENTITY_LOCAL_CREATE_EVENT] as const;

/**
 * 一条存量记录的实体身份；只认身份自洽的记录
 *
 * @param key - IndexedDB 里的键去掉分区之后的草稿主键（见 `splitWorkspaceStorageKey`），不可信
 * @param data - 键下的值
 * @returns 键恰为 `${namespace}:${entity}:${data.id}` 时交出 `namespace` / `entity`，否则 `undefined`
 *
 * @remarks
 * 键尾按记录里的 `id` 整段比对，不按 `:` 切：系统表的主键可以带冒号（`rx:AiaoRxSync:public:Todo:main`）。
 * 对不上的记录可能只是撞了形，留给解码登记成坏记录，不当作可删的存量。
 */
const selfConsistentIdentity = (key: unknown, data: unknown): { namespace: string; entity: string } | undefined => {
  if (typeof key !== 'string' || typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const [namespace, entity] = key.split(':', 2);
  if (!namespace || !entity) return undefined;
  const storedId = String((data as Record<string, unknown>)['id']);
  return key === `${namespace}:${entity}:${storedId}` ? { namespace, entity } : undefined;
};

/**
 * 判定跨 tab 消息是否为合法的 {@link WorkspaceSyncMessage}。
 *
 * @param value - `MessageEvent.data`，结构化克隆后的任意值
 * @returns 形状合法则为 `true`
 *
 * @remarks
 * BroadcastChannel 的 payload 是**不可信输入**：灰度期新旧版本 tab 并存、或任意同源脚本
 * 都可能发来 `null` / `{}` / 字段类型错乱的对象。不校验的后果有两层：
 *
 * 1. 监听器里直接抛 `TypeError`，插件对该消息毫无反馈（错误只落到全局 `error` 事件）；
 * 2. 更糟的是 `data` 未经校验就进 `#cache_entities` / `#need_save_entities`，
 *    **随下一次 flush 持久化进 IndexedDB**，并在下次 `install()` 时被恢复 —— 污染跨会话存活。
 *
 * 核心的 `AiaoRxTabsGateway` 对同一场景已有 `isGatewayMessage` / `isAiaoRxEventLike` 守卫，
 * 此处与之对齐。`cacheId` 必须是 `namespace:entity:id` 三段式，否则解析出的
 * `namespace` / `entity` / `id` 全是 `undefined`。
 */
const isWorkspaceSyncMessage = (value: unknown): value is WorkspaceSyncMessage => {
  if (typeof value !== 'object' || value === null) return false;
  const msg = value as Record<string, unknown>;
  if (typeof msg['clientId'] !== 'string') return false;
  // RWS-005：与 IndexedDB 恢复走同一个 cacheId 校验。早先这里只数冒号是否三段，
  // 空 namespace / entity、伪 UUID 都能过关并被持久化。
  if (!parseWorkspaceCacheId(msg['cacheId']).ok) return false;
  // 分区会拼进 IndexedDB 的键（US-314 B2.4），只认表集后缀的形状
  if (msg['partition'] !== undefined && !isWorkspacePartition(msg['partition'])) return false;
  if (msg['type'] === 'remove') return true;
  if (msg['type'] !== 'add') return false;
  // add 还要求 data 自身身份与 cacheId 一致，否则会按 data.id 建实体缓存、
  // 却按 cacheId 的另一个 id 管理 workspace。
  return decodeWorkspaceEntry(msg['cacheId'], msg['data']).ok;
};

/** Workspace 插件配置。 */
export interface AiaoRxPluginWorkspaceOptions {
  /**
   * 草稿变更后是否自动写入 IndexedDB。
   *
   * @defaultValue `true`
   */
  autoSave?: boolean;
}

/**
 * `flush()` 因部分草稿无法结构化克隆而失败。
 *
 * @remarks
 * RWS-FRESH-02：workspace 草稿存的是「用户正在编辑的实体」，字段类型由业务定义，
 * 插件对它没有约束力 —— 函数 / DOM 节点 / `Proxy` / class 实例都会让 `structuredClone` 抛错。
 *
 * 这类失败**不影响同批其他草稿**：克隆预检发生在事务之外，坏记录进不了事务，
 * 其余草稿照常落盘。但调用方必须知道**是哪一条**，否则唯一的补救手段
 * {@link AiaoRxPluginWorkspace.discard} 无从下手 —— 旧实现只 reject 出一个不带 key 的
 * `DataCloneError`，调用方除了清空整个工作区别无办法。
 *
 * 处置方式二选一：把 {@link cacheIds} 对应实体上的字段改成可克隆的值后重试，
 * 或对这些 `cacheId` 调用 `discard()` 丢弃该草稿。
 */
export class WorkspaceFlushError extends Error {
  /** 未能落盘的草稿 —— 同批其余草稿已成功写入。 */
  readonly cacheIds: readonly WorkspaceCacheId[];

  /**
   * @param cacheIds - 未能落盘的草稿主键
   * @param cause - 首个结构化克隆失败原因
   */
  constructor(cacheIds: readonly WorkspaceCacheId[], cause: unknown) {
    super(`workspace drafts could not be cloned and were not persisted: ${cacheIds.join(', ')}`, { cause });
    this.name = 'WorkspaceFlushError';
    this.cacheIds = cacheIds;
  }
}

export type { WorkspaceCacheId, WorkspaceCorruptedEntry } from './workspace-entry.js';

/** {@link AiaoRxPluginWorkspace.list} 返回的草稿深快照。 */
export interface WorkspaceCacheEntry {
  /** 草稿的持久化主键。 */
  cacheId: WorkspaceCacheId;
  /** 实体 namespace。 */
  namespace: string;
  /** 实体名。 */
  entity: string;
  /** 实体 UUID。 */
  id: UUID;
  /** 与插件内部状态无共享引用的草稿深快照。 */
  data: Record<string, unknown>;
}

type CacheId = WorkspaceCacheId;

/** 一次排着队的草稿写：属于哪条草稿，以及要写进去的活引用 */
type QueuedSave = {
  readonly cacheId: CacheId;
  readonly draft: Record<string, unknown>;
};

type FlushWaiter = {
  resolve: () => void;
  reject: (reason: unknown) => void;
};

/**
 * 缓存、持久化并恢复未入库 AiaoRx 实体草稿。
 *
 * @remarks
 * 运行环境需要 IndexedDB、`structuredClone` 与 `crypto.randomUUID`；
 * BroadcastChannel 可缺省，缺省时只关闭跨 tab 草稿同步。
 */
export class AiaoRxPluginWorkspace extends AiaoRxPluginBase implements IAiaoRxPlugin {
  /**
   * 当前连接纪元的 IndexedDB store，同时充当「本纪元是否已安装」的判据。
   *
   * @remarks
   * 它取代了原来的 `#destroyed` 布尔量。终态标志只能拉闸一次，插件实例发布在
   * `rx.workspace` 上又是 `configurable: false` 摘不掉的——断开重连之后那个实例
   * 永远是「已销毁」，工作区再也回不来。改成读这个字段后，判据跟着纪元资源一起
   * 生灭：作用域释放它变 `undefined`，下一次 `install()` 又把它填上。
   */
  #indexedDBStore: WorkspaceStore | undefined;
  /**
   * 这两个 Subject 属于**插件实例**而不是连接纪元，因此纪元释放时只退订、不 `complete()`。
   * 一旦 complete，断开重连后 `changes$` 就是一根死流，而它是 `readonly` 公开字段，
   * 调用方早已把它订阅出去，换新实例也接不回来。
   */
  readonly #task = new Subject<void>();
  readonly #changes = new Subject<void>();
  #installPromise: Promise<void> | undefined;
  #installFailed = false;
  readonly #flushWaiters = new Set<FlushWaiter>();
  #syncChannel: BroadcastChannel | undefined;
  #syncClientId: string | undefined;
  /** 本纪元的作用域，仅供已弃用的 {@link destroy} 提前拆卸使用。 */
  #scope: LifecycleScope | undefined;
  readonly #autoSave: boolean;

  /**
   * 排着队的写，按 IndexedDB 里的完整键（分区 + 草稿主键，见 `workspaceStorageKeyOf`）记账。
   *
   * @remarks
   * 不能按草稿主键记：同一实体在两个分区上可以各有一条草稿（主表集与可写检出位上的同一个 UUID，公开主键相同）。
   * 换挂之后、旧视图排着的写落盘之前，新视图照常收新建与跨标签页广播；按草稿主键记的话，新分区那条会顶掉旧分区
   * 排着的写，连同它要落的键 —— 旧分区的草稿既没落盘、内存视图又已换掉，挂回去就再也找不回来。按完整键记，
   * 两个分区的写各占一格、各自结算；对外仍只暴露不带分区的草稿主键。
   *
   * 键在入队那一刻就按草稿当时的分区定死：换挂清掉视图之后，旧视图排着的写照样落到旧分区的键上。
   */
  readonly #need_save_entities = new Map<IDBValidKey, QueuedSave>();
  readonly #need_delete_keys = new Set<IDBValidKey>();

  readonly #cache_ids = new Set<CacheId>();
  readonly #cache_entities = new Map<CacheId, Record<string, unknown>>();
  readonly #draft_subscriptions = new Map<CacheId, Subscription>();
  readonly #draft_versions = new Map<CacheId, number>();
  readonly #draft_snapshots = new Map<CacheId, Record<string, unknown>>();
  readonly #active_commit_versions = new Map<CacheId, number>();
  readonly #pending_commit_versions = new Map<CacheId, number>();

  readonly #corrupted_entries: WorkspaceCorruptedEntry[] = [];
  readonly #sync_errors = new Map<CacheId, WorkspaceCorruptedEntry>();
  readonly #restore_delete_intents = new Set<CacheId>();

  /**
   * 内存里每条草稿的分区（US-314 B2.4）：写在哪套可写检出位的影子表上，主表集为 `undefined`。
   *
   * @remarks
   * 内存里只有本实例此刻挂的那套表读得到的草稿（「视图」），换挂时整个换掉；别的分区的草稿原样留在 IndexedDB 里。
   */
  readonly #partitions = new Map<CacheId, string | undefined>();
  /** 视图的代：每次（重新）装载视图加一，装载途中换了挂、断了连，旧的那一轮据此作废 */
  #view_generation = 0;

  #pending = false;
  #restoring = true;

  /** 纪元资源已迁移到作用域拆卸，宿主不再调用 `destroy()`。 */
  readonly lifecycle = 'scoped' as const;
  /** 插件名称。 */
  readonly name: Uncapitalize<string> = 'workspace';
  /**
   * 草稿列表、暂存状态或可观测错误变化时发射。
   *
   * @remarks
   * 跨连接纪元存活，**不会**因断开连接而完成——插件实例本身是不可摘除的
   * `rx.workspace`，它的流也就必须比任何一个纪元活得久。
   */
  readonly changes$ = this.#changes.asObservable();

  /** 首次 {@link install} 的完成 Promise；未安装时立即 resolve。 */
  get ready() {
    return this.#installPromise ?? Promise.resolve();
  }

  /** 当前内存草稿数。 */
  get cacheCount() {
    return this.#cache_ids.size;
  }

  /**
   * 无法解码的 IndexedDB 记录，以及当前无法跨 tab 同步的草稿。
   *
   * @remarks
   * RWS-005：坏记录不再让 `install()` 抛错（那会使 `ready` 永久 rejected、
   * 一条坏记录报废整个插件），而是跳过并登记在这里，其余合法草稿照常恢复。
   * 原始 `key` 原样保留，应用可据此定位并自行清理 —— 插件不主动删除无法理解的数据。
   * 广播错误按 `cacheId` 去重，后续同步成功或草稿被删除时自动清除。
   */
  get corruptedEntries(): ReadonlyArray<WorkspaceCorruptedEntry> {
    return [...this.#corrupted_entries, ...this.#sync_errors.values()];
  }

  /**
   * 创建插件并原子发布到 `rx.workspace`。
   *
   * @param rx - 要安装的 AiaoRx 实例
   * @param options - 插件配置
   * @throws `rx.workspace` 已存在
   *
   * @remarks
   * 构造阶段只做一件事：把**插件身份**发布到不可配置的 `rx.workspace`。
   * 这条属性摘不掉，因此它属于注册期而不是连接纪元——同一个实例要跨断开重连复用。
   *
   * IndexedDB store、BroadcastChannel、任务订阅与实体监听器全部推迟到
   * {@link install} 里按作用域条目登记。改造前它们在构造函数里建，靠一段手写的
   * `rollback()` 序列回滚；现在获取与释放成对写在同一处，回滚由作用域负责。
   */
  constructor(rx: AiaoRx, options?: AiaoRxPluginWorkspaceOptions) {
    super(rx);

    if (Object.prototype.hasOwnProperty.call(rx, 'workspace')) {
      throw new Error('workspace plugin is already installed');
    }

    this.#autoSave = options?.autoSave ?? true;

    Object.defineProperty(rx, 'workspace', {
      value: this,
      enumerable: false,
      configurable: false,
      writable: false
    });
  }

  /**
   * 写入屏障：resolve 时队列里的草稿已经进了 IndexedDB。
   *
   * @returns 当前队列全部落盘后 resolve 的 Promise
   * @throws `WorkspaceFlushError` - 部分草稿无法结构化克隆。其余草稿**已经落盘**，
   *   失败的 `cacheId` 列在 {@link WorkspaceFlushError.cacheIds} 里；改好字段重试或
   *   {@link discard} 掉即可。
   * @throws `Error` - 本纪元未安装（尚未 `install()`，或连接已断开），
   *   或底层 IndexedDB 写入失败（整批回队列，重试即可）。
   */
  async flush() {
    const store = this.#indexedDBStore;
    await this.ready;
    // 纪元判据必须在 await 之后复核，且认的是入口时那个 store：纪元可能恰好在本次 await 期间释放并清空队列，
    // 只看「此刻有没有 store」的话，释放后又重连就会拿新纪元的队列结算旧调用，把旧纪元被丢弃的草稿报成已落盘。
    if (store === undefined || this.#indexedDBStore !== store) {
      throw new Error('workspace plugin is not installed in the current connection epoch');
    }
    await this.#settleQueue();
  }

  /**
   * 建立本纪元资源，然后从 IndexedDB 恢复草稿。
   * 进行中或成功后重复调用返回同一 Promise；失败后再次调用会重试。
   *
   * @param scope - 本次连接纪元的插件作用域，宿主在断开连接时释放它
   * @returns 恢复完成后 resolve 的 Promise
   * @throws IndexedDB 读取或存量系统草稿清理失败
   *
   * @remarks
   * 资源获取只在纪元的第一次调用发生；重试恢复不会重复登记监听器或再开一条
   * BroadcastChannel。
   */
  install(scope: LifecycleScope) {
    this.#acquireEpoch(scope);
    if (this.#installPromise && !this.#installFailed) return this.#installPromise;
    return this.#loadView(false);
  }

  /**
   * 返回当前草稿的深快照。
   *
   * @returns 与插件内部缓存无共享引用的草稿数组
   * @throws `DataCloneError` 某条草稿包含函数、DOM 节点等不可结构化克隆值
   */
  list(): WorkspaceCacheEntry[] {
    return Array.from(this.#cache_entities.entries()).map(([cacheId, data]) => {
      const [namespace, entity, id] = cacheId.split(':');
      return {
        cacheId,
        namespace,
        entity,
        id: id as UUID,
        data: structuredClone(data)
      };
    });
  }

  /**
   * 丢弃一条草稿并排队删除持久化快照。
   *
   * @param cacheId - 要丢弃的草稿主键
   * @returns 草稿存在并已排队删除时为 `true`，否则为 `false`
   *
   * @remarks
   * 本方法不是落盘屏障；需要确认 IndexedDB 已删除时继续 `await flush()`。
   */
  discard(cacheId: WorkspaceCacheId) {
    if (!this.#cache_entities.has(cacheId)) return false;
    const partition = this.#partitions.get(cacheId);

    const [namespace, entity, id] = cacheId.split(':');
    const EntityType = this.rx.schemaManager.getEntityType(entity, namespace);
    if (EntityType) {
      const entityRef = this.rx.entityManager.getEntityRef(EntityType, id as UUID);
      if (entityRef) {
        this.rx.entityManager.removeEntityCache(entityRef);
      }
    }

    this.#delete(cacheId);
    this.#emitChange();
    this.#scheduleAutoSave();
    this.#broadcastRemove(cacheId, partition);
    return true;
  }

  /**
   * 提前拆掉本纪元资源，不等宿主断开连接。
   *
   * @returns 全部释放动作结算后 resolve 的 Promise
   *
   * @deprecated 改由宿主释放 {@link install} 收到的作用域。本方法只是释放同一个
   *   作用域的手动入口，保留给尚未接入作用域的调用方；拆卸语义与断开连接完全一致。
   *
   * @remarks
   * 幂等：作用域重复释放返回同一个 Promise。它不隐式 flush，未落盘变更会被丢弃，
   * 已挂起的 {@link flush} 随之 reject。
   *
   * 与改造前不同，本方法**不再是终态**：插件实例可以再次 `install()` 进入新纪元。
   */
  destroy(): Promise<void> {
    return this.#scope?.dispose() ?? Promise.resolve();
  }

  /**
   * 装载视图：从 IndexedDB 恢复本实例此刻挂的那套表读得到的草稿。首次安装、失败重试与换挂都走这里。
   *
   * @param settleQueueFirst - 先把排着队的写落盘再读：换挂时旧视图的写要先进库，两个视图都读得到的草稿才不会读到旧值
   * @returns 装载完成后 resolve 的 Promise；它同时成为 {@link ready}
   */
  #loadView(settleQueueFirst: boolean): Promise<void> {
    this.#installFailed = false;
    this.#restoring = true;
    // RV-042：按 store 身份认领本次结算，与 `#restoreEntries()` 内部的身份判据
    // （第 537/542 行）同一份依据。读取横跨一次纪元释放 + 重新 install 时，
    // 这个旧 Promise 迟早会结算——可能在新纪元的恢复还没做完、甚至已经做完之后。
    // 不认领的话，它的 catch/finally 会直接写 `#installFailed` / `#restoring` /
    // `#restore_delete_intents` 这三个纪元级字段，而当时它们早已属于新纪元：
    // 旧读取成功结算，会把新恢复窗口里刚收到的删除意图清空，新快照中已被用户删除的
    // 草稿因此在旧快照里重新找到自己、被当作合法草稿恢复；旧读取失败结算，
    // 又会把一次已经成功的新安装误标成失败，下一次 `install()` 因此多发一轮读取。
    // 换挂同理（US-314 B2.4）：装载途中又换了一次挂，旧的那一轮按视图的代让位，不往新视图里填旧视图的草稿。
    const store = this.#indexedDBStore;
    const generation = ++this.#view_generation;
    const ownsCurrentView = () => this.#indexedDBStore === store && this.#view_generation === generation;
    // 首次安装同步发起读取：恢复窗口从这一刻算起，之后到达的事件才会被当作窗口内的删除与新建。
    // 换挂先等排着队的写落盘；落盘失败的写回到队列里等下一轮，不挡装载
    const restored =
      settleQueueFirst ?
        this.#settleQueue()
          .catch(() => undefined)
          .then(() => this.#restoreEntries(ownsCurrentView))
      : this.#restoreEntries(ownsCurrentView);
    const installPromise = restored
      .catch(reason => {
        if (ownsCurrentView()) this.#installFailed = true;
        throw reason;
      })
      .finally(() => {
        if (!ownsCurrentView()) return;
        this.#restoring = this.#installFailed;
        if (!this.#installFailed) this.#restore_delete_intents.clear();
      });
    this.#installPromise = installPromise;
    return this.#installPromise;
  }

  /**
   * 本实例换挂了一套表（US-314 B2.4）：换掉内存里的视图，再按新挂的那套表装载。
   *
   * @remarks
   * 排着队的写不丢：它们入队时已经按各自的分区算定了键，照常落到旧分区上；装载等它们先落盘。
   * 实体身份缓存已由核心在发信号之前清空，装载出来的草稿是按新挂的那套表新建的实体引用。
   */
  #remount(): void {
    if (this.#indexedDBStore === undefined) return;
    this.#clearView();
    // 失败记在 `#installFailed` 上、由 `ready` 交出，与安装失败同口径；这里只防未处理的拒绝
    void this.#loadView(true).catch(() => undefined);
  }

  /** 丢掉内存里的视图：草稿、订阅、版本与可观测错误；排着队的写与挂起的 `flush()` 留着 */
  #clearView(): void {
    this.#draft_subscriptions.forEach(subscription => subscription.unsubscribe());
    this.#draft_subscriptions.clear();
    this.#cache_ids.clear();
    this.#cache_entities.clear();
    this.#partitions.clear();
    this.#draft_versions.clear();
    this.#draft_snapshots.clear();
    this.#active_commit_versions.clear();
    this.#pending_commit_versions.clear();
    this.#sync_errors.clear();
    this.#restore_delete_intents.clear();
    this.#corrupted_entries.length = 0;
    this.#emitChange();
  }

  /** 把排着队的写落盘：resolve 时它们已经进了 IndexedDB；没有可写的直接返回 */
  async #settleQueue(): Promise<void> {
    if (!this.#pending && !this.#hasQueuedChanges()) return;
    const settled = new Promise<void>((resolve, reject) => {
      this.#flushWaiters.add({ resolve, reject });
    });
    this.#task.next();
    await settled;
  }

  /**
   * 按纪元登记全部宿主改动与浏览器资源。
   *
   * @param scope - 本纪元的插件作用域
   *
   * @remarks
   * 登记顺序即释放顺序的**逆序**，这里的排列是照着期望的拆卸次序倒着写的：
   * 先摘实体监听器断掉新草稿的来源，再停任务泵与跨 tab 通道，然后关 store
   * 让「本纪元未安装」立刻成立，最后才清缓存并结算 `flush()` 等待者。
   *
   * 纪元内重复调用是空操作——`install()` 失败重试时不该再登记一遍监听器。
   */
  #acquireEpoch(scope: LifecycleScope): void {
    if (this.#indexedDBStore) return;

    scope.acquire(() => {
      this.#scope = scope;
      return () => this.#releaseEpochState();
    }, 'workspace:epoch');

    const dbName = this.rx.config.dbName;

    scope.acquire(() => {
      const store = createWorkspaceStore(dbName, this.name);
      this.#indexedDBStore = store;
      return () => {
        this.#indexedDBStore = undefined;
        // 必须关：这条连接不释放，之后任何 indexedDB.deleteDatabase(dbName) 都会永久 blocked。
        store.close();
      };
    }, 'workspace:store');

    // BroadcastChannel 可缺省，缺省时只关闭跨 tab 草稿同步，其余功能照常。
    // 建 channel 与挂监听拆成两条：合成一条的话 `addEventListener` 抛错时这条登记不进清单，
    // 刚 new 出来的 channel 就没人关了——一次 acquire 只包一步可能抛错的获取。
    if (typeof BroadcastChannel !== 'undefined') {
      // 先取 id 再建 channel：`crypto.randomUUID` 只在安全上下文里有，而 BroadcastChannel
      // 在 http:// 页面照常存在——放进 acquire 里取的话，抛错时 channel 已经 new 出来了
      // 却没进清单，谁都关不掉它。这一条的「一步可能抛错的获取」是 new BroadcastChannel。
      const clientId = crypto.randomUUID();
      scope.acquire(() => {
        const channel = new BroadcastChannel(`${dbName}_workspace_sync`);
        this.#syncChannel = channel;
        this.#syncClientId = clientId;
        return () => {
          this.#syncChannel = undefined;
          this.#syncClientId = undefined;
          channel.close();
        };
      }, 'workspace:syncChannel');
    }

    scope.acquire(() => this.#bindSyncListener(), 'workspace:syncListener');

    scope.acquire(() => {
      const subscription = this.#task
        .asObservable()
        .pipe(debounceTime(0))
        .subscribe(() => {
          void this.#runTask();
        });
      // 只退订，不 complete()：#task 属于插件实例，下一个纪元还要接着用。
      return () => subscription.unsubscribe();
    }, 'workspace:taskPump');

    // 换挂（US-314 B2.4）：订阅时先交出的是此刻挂的那一套，安装就按它装载，跳过
    scope.acquire(() => {
      const subscription = this.rx.worktreeTableSet$.pipe(skip(1)).subscribe(() => this.#remount());
      return () => subscription.unsubscribe();
    }, 'workspace:worktreeTableSet');

    // 同理一条监听一条登记：三条合成一条时，第二条注册失败会让第一条永久留在宿主上。
    for (const type of ENTITY_EVENT_TYPES) {
      scope.acquire(() => {
        this.rx.addEventListener(type, this.#entityEventHandler);
        return () => this.rx.removeEventListener(type, this.#entityEventHandler);
      }, `workspace:entityEvent:${type}`);
    }
  }

  /**
   * 把跨 tab 消息监听挂到本纪元的 channel 上。
   *
   * @returns 摘除监听的动作；运行环境没有 BroadcastChannel 时为 `undefined`
   */
  #bindSyncListener(): ScopeDisposer | undefined {
    const channel = this.#syncChannel;
    if (channel === undefined) return undefined;
    channel.addEventListener('message', this.#handleSyncMessage);
    return () => channel.removeEventListener('message', this.#handleSyncMessage);
  }

  /** 丢弃本纪元的内存草稿与安装记账，并结算挂起的 {@link flush}。 */
  #releaseEpochState(): void {
    this.#scope = undefined;
    this.#draft_subscriptions.forEach(subscription => subscription.unsubscribe());

    // 清空前先判断是否存在会被丢弃的未落盘变更：挂起的 flush() 语义是「已写入 IndexedDB」，
    // 丢弃时必须 reject 而非 resolve，否则调用方会把数据丢失误当成功。
    const dropped = this.#pending || this.#hasQueuedChanges();
    this.#cache_ids.clear();
    this.#cache_entities.clear();
    this.#need_save_entities.clear();
    this.#need_delete_keys.clear();
    this.#restore_delete_intents.clear();
    this.#draft_subscriptions.clear();
    this.#draft_versions.clear();
    this.#draft_snapshots.clear();
    this.#active_commit_versions.clear();
    this.#pending_commit_versions.clear();
    this.#sync_errors.clear();
    this.#corrupted_entries.length = 0;
    this.#partitions.clear();

    // 安装记账也是纪元级的：不清，重连后 `ready` 交出的是上一个纪元那条早已 settle 的
    // Promise，调用方 await 它会立刻通过，而草稿其实一条都还没恢复。
    this.#installPromise = undefined;
    this.#installFailed = false;
    this.#restoring = true;
    this.#pending = false;

    if (dropped) {
      this.#rejectFlushWaiters(new Error('workspace plugin was released with unflushed changes'));
    } else {
      this.#resolveFlushWaiters();
    }
  }

  /**
   * 从 IndexedDB 恢复本实例此刻挂的那套表读得到的草稿。
   *
   * @param ownsCurrentView - 这一轮还是不是当前纪元的当前视图；每次 `await` 之后复核
   */
  async #restoreEntries(ownsCurrentView: () => boolean) {
    const store = this.#indexedDBStore;
    if (store === undefined) return;

    const stored = (await entries(store)).map(([key, data]) => ({ key, data, ...splitWorkspaceStorageKey(key) }));
    // RWS-003：`await` 之后必须复核纪元。数据库若在读取期间断开，纪元释放已清空缓存
    // 并关掉 store，这里再往下走就会把草稿填进一个已经拆掉的纪元
    // （而 `rx.workspace` 不可配置，该实例仍可达，后续 discard() 还会向已关闭 channel 发消息）。
    // 比对**身份**而不是 `undefined`：读取期间释放后又重连的情况同样要退出，
    // 那时的草稿归新纪元的 `install()` 恢复，不该由这一轮补写。读取期间换了挂同理（US-314 B2.4）。
    if (!ownsCurrentView()) return;

    // 不收的实体（见 #accepts）留下的存量：旧版本漏判时写进来的，读到就删，不分分区。
    const excludedKeys = stored
      .filter(({ cacheKey, data }) => {
        const identity = selfConsistentIdentity(cacheKey, data);
        return identity !== undefined && !this.#accepts(identity.namespace, identity.entity);
      })
      .map(({ key }) => key);
    if (excludedKeys.length > 0) {
      await delMany(excludedKeys, store);
      if (!ownsCurrentView()) return;
    }

    const corruptedEntries: WorkspaceCorruptedEntry[] = [];
    const restoredDeletions: IDBValidKey[] = [];
    const restoredDrafts: Array<{ cacheId: CacheId; partition: string | undefined; draft: Record<string, unknown> }> =
      [];
    const rollbackEntityRefs: Array<() => void> = [];
    const publishedIds: CacheId[] = [];
    const addedDeletionKeys: IDBValidKey[] = [];
    const corruptedStart = this.#corrupted_entries.length;

    try {
      for (const { key, data, partition, cacheKey } of stored) {
        if (excludedKeys.includes(key)) continue;
        const decoded = decodeWorkspaceEntry(cacheKey, data);
        if (!decoded.ok) {
          corruptedEntries.push({ key, reason: decoded.reason });
          continue;
        }

        const { cacheId, namespace, entity, id, data: entryData } = decoded.entry;
        // 别的分区上的草稿不属于这个视图，原样留在库里，挂到那套表上时再恢复
        if (!this.#visible(namespace, entity, partition)) continue;
        if (this.#cache_entities.has(cacheId)) continue;
        if (this.#restore_delete_intents.has(cacheId)) {
          restoredDeletions.push(key);
          continue;
        }
        if (this.#need_delete_keys.has(key)) continue;

        const EntityType = this.rx.schemaManager.getEntityType(entity, namespace);
        let draft: Record<string, unknown> = entryData;
        if (EntityType) {
          const existing = this.rx.entityManager.getEntityRef(EntityType, id);
          const entityRef = this.rx.entityManager.createEntityRef(
            EntityType,
            entryData as unknown as EntityUpdateData<typeof EntityType>,
            {
              local: false,
              remote: false,
              modified: true
            }
          );
          if (!existing) rollbackEntityRefs.push(() => this.rx.entityManager.removeEntityCache(entityRef));
          draft = entityRef as unknown as Record<string, unknown>;
        }
        restoredDrafts.push({ cacheId, partition, draft });
      }

      for (const { cacheId, partition, draft } of restoredDrafts) {
        publishedIds.push(cacheId);
        this.#cache_ids.add(cacheId);
        this.#partitions.set(cacheId, partition);
        this.#bindDraft(cacheId, draft);
      }
      for (const key of restoredDeletions) {
        if (this.#need_delete_keys.has(key)) continue;
        // 恢复窗口里收到的删除：删的就是读到的那个键
        this.#need_delete_keys.add(key);
        addedDeletionKeys.push(key);
      }
      this.#corrupted_entries.push(...corruptedEntries);
      this.#emitChange();
      if (restoredDeletions.length > 0) this.#scheduleAutoSave();
    } catch (reason) {
      publishedIds.reverse().forEach(cacheId => {
        this.#unbindDraft(cacheId);
        this.#cache_ids.delete(cacheId);
        this.#cache_entities.delete(cacheId);
        this.#partitions.delete(cacheId);
        this.#draft_versions.delete(cacheId);
        this.#draft_snapshots.delete(cacheId);
      });
      addedDeletionKeys.forEach(key => this.#need_delete_keys.delete(key));
      this.#corrupted_entries.length = corruptedStart;
      rollbackEntityRefs.reverse().forEach(rollback => {
        try {
          rollback();
        } catch {
          // 清理失败不能覆盖原始恢复错误。
        }
      });
      throw reason;
    }
  }
  /**
   * 草稿缓存收不收这个实体的草稿
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @returns 收则为 `true`
   *
   * @remarks
   * 两类不收，本地 NEW、跨标签页的 `add` 与启动恢复都问这一处：
   *
   * - **系统表**：库自己的簿记，不是用户编辑。每次都读 `getSystemEntityIdentities()` 的活登记——插件贡献的
   *   系统表在 `use()` 时才登记，模块加载期算一份快照会把它们全部漏掉（工作树插件的系统表就是这样在每次启用、
   *   捕获、提交时都留下草稿）。
   * - **关闭变更日志（`log: false`）的实体**：实体的 CREATE 事件只从变更日志派生，这类实体保存时一个 CREATE
   *   也不发（删行才直接派 REMOVE），草稿在这里永远等不到收尾（storage 的 `StorageFileMeta` 每上传一次就留一条）。
   *
   * schema 里查不到的实体照收：跨标签页送来、本标签页没登记的实体，一直按未知实体保留。
   */
  #accepts(namespace: string, entity: string): boolean {
    if (getSystemEntityIdentities().has(`${namespace}:${entity}`)) return false;
    return this.rx.schemaManager.getEntityMetadata(entity, namespace)?.log !== false;
  }

  /**
   * 本实例此刻挂的那套表读得到这个分区上的这条草稿吗（US-314 B2.4）
   *
   * @param namespace - 实体命名空间
   * @param entity - 实体名
   * @param partition - 草稿的分区（写在哪套可写检出位的影子表上），主表集为 `undefined`
   * @returns 读得到则为 `true`
   *
   * @remarks
   * 与活查询的事件路由同一个判定（核心的 `WorktreeTableSet.accepts`）：进影子表集的实体只认挂着那套表的分区；
   * 不进影子表集的实体无论挂哪套都写主表集，只认主表集的草稿；schema 里查不到的实体照收。
   */
  #visible(namespace: string, entity: string, partition: string | undefined): boolean {
    return this.rx.worktreeTableSet.accepts(this.rx.schemaManager.getEntityMetadata(entity, namespace), partition);
  }

  #entityEventHandler = (event: EntityLocalCreatedEvent | EntityLocalRemovedEvent | EntityLocalNewEvent) => {
    const { entities } = event;
    entities.forEach(data => {
      if (!data?.id || !data?.entity || !data?.namespace) {
        return;
      }

      if (!this.#accepts(data.namespace, data.entity)) return;
      // 只认挂着那套表读得到的（US-314 B2.4）：别的表集上的新建与收尾都与这个视图无关
      if (!this.#visible(data.namespace, data.entity, data.tableSetSuffix)) return;

      const cacheId = get_cache_id(data);
      if (!parseWorkspaceCacheId(cacheId).ok) return;
      switch (event.type) {
        case ENTITY_LOCAL_NEW_EVENT: {
          const patch = (data.patch && typeof data.patch === 'object' ? data.patch : {}) as Record<string, unknown>;
          this.#restore_delete_intents.delete(cacheId);
          this.#cache_ids.add(cacheId);
          // 草稿存下去写进哪套表就归哪个分区
          this.#partitions.set(cacheId, data.tableSetSuffix);
          const draft = this.#bindDraft(cacheId, patch);
          this.#queueSave(cacheId, draft);
          this.#emitChange();
          this.#scheduleAutoSave();
          if (data.origin !== 'cross-tab') {
            this.#broadcastDraft(cacheId, draft);
          }
          break;
        }
        case ENTITY_LOCAL_CREATE_EVENT: {
          const draftStatus = tryGetEntityStatus(this.#cache_entities.get(cacheId));
          const currentVersion = this.#draft_versions.get(cacheId);
          const activeVersion = this.#active_commit_versions.get(cacheId);
          if (activeVersion !== undefined) break;
          const pendingVersion = this.#pending_commit_versions.get(cacheId);
          if (pendingVersion !== undefined && currentVersion !== undefined && currentVersion !== pendingVersion) {
            this.#pending_commit_versions.delete(cacheId);
            break;
          }
          if (draftStatus?.modified) break;
          if (this.#delete(cacheId)) {
            this.#emitChange();
            this.#scheduleAutoSave();
          }
          break;
        }
        case ENTITY_LOCAL_REMOVE_EVENT:
          if (this.#delete(cacheId)) {
            this.#emitChange();
            this.#scheduleAutoSave();
          }
          break;
        default:
          break;
      }
    });
  };

  #handleSyncMessage = (event: MessageEvent<unknown>): void => {
    // 不可信输入：形状不合法一律丢弃，既不抛错也不落库（见 isWorkspaceSyncMessage）
    if (!isWorkspaceSyncMessage(event.data)) return;
    const msg = event.data;
    if (msg.clientId === this.#syncClientId) return;

    const [namespace, entity, id] = msg.cacheId.split(':');
    // 别的分区上的草稿与这个视图无关（US-314 B2.4）；旧版本的标签页不带分区，按主表集认
    if (!this.#visible(namespace, entity, msg.partition)) return;
    const EntityType = this.rx.schemaManager.getEntityType(entity, namespace);

    if (msg.type === 'add') {
      // 旧版本的标签页会照旧广播不收的实体；入站与本地 NEW 同一个判定。
      if (!this.#accepts(namespace, entity)) return;
      this.#unbindDraft(msg.cacheId);
      let draft: Record<string, unknown> = msg.data;
      if (EntityType) {
        const entityRef = this.rx.entityManager.createEntityRef(
          EntityType,
          msg.data as unknown as EntityUpdateData<typeof EntityType>,
          {
            local: false,
            remote: false,
            modified: true
          }
        );
        draft = entityRef as unknown as Record<string, unknown>;
      }
      this.#restore_delete_intents.delete(msg.cacheId);
      this.#cache_ids.add(msg.cacheId);
      this.#partitions.set(msg.cacheId, msg.partition);
      draft = this.#bindDraft(msg.cacheId, draft);
      this.#queueSave(msg.cacheId, draft);
      this.#emitChange();
      this.#scheduleAutoSave();
    } else if (msg.type === 'remove') {
      if (EntityType) {
        const entityRef = this.rx.entityManager.getEntityRef(EntityType, id as UUID);
        if (entityRef) {
          this.rx.entityManager.removeEntityCache(entityRef);
        }
      }
      if (this.#delete(msg.cacheId)) {
        this.#emitChange();
        this.#scheduleAutoSave();
      }
    }
  };

  #delete(cacheId: CacheId): boolean {
    if (!this.#cache_ids.has(cacheId)) {
      if (this.#restoring) this.#restore_delete_intents.add(cacheId);
      return false;
    }
    // 键按删之前的分区算：删掉之后视图里已经没有它了
    const key = this.#storageKeyOf(cacheId);
    this.#unbindDraft(cacheId);
    this.#cache_ids.delete(cacheId);
    this.#cache_entities.delete(cacheId);
    this.#need_save_entities.delete(key);
    this.#need_delete_keys.add(key);
    this.#partitions.delete(cacheId);
    this.#draft_versions.delete(cacheId);
    this.#draft_snapshots.delete(cacheId);
    this.#active_commit_versions.delete(cacheId);
    this.#pending_commit_versions.delete(cacheId);
    this.#sync_errors.delete(cacheId);
    return true;
  }

  #bindDraft(cacheId: CacheId, value: Record<string, unknown>): Record<string, unknown> {
    this.#unbindDraft(cacheId);
    const status = tryGetEntityStatus(value);
    const draft = (status?.target ?? value) as Record<string, unknown>;
    this.#cache_entities.set(cacheId, draft);
    this.#advanceDraftVersion(cacheId, draft);
    if (!status) return draft;

    let subscribing = true;
    const subscription = status.patches$.subscribe(patches => {
      if (subscribing) return;
      // 纪元释放后残余的 patch 回调不该复活草稿：那一轮的缓存已经清空，
      // 这里再写回去就是往一个拆掉的纪元里塞数据。
      if (this.#indexedDBStore === undefined || this.#cache_entities.get(cacheId) !== draft) return;
      if (this.#active_commit_versions.has(cacheId) && patches.length === 0) return;
      this.#advanceDraftVersion(cacheId, draft);
      this.#restore_delete_intents.delete(cacheId);
      this.#queueSave(cacheId, draft);
      this.#emitChange();
      this.#scheduleAutoSave();
      this.#broadcastDraft(cacheId, draft);
    });
    subscribing = false;
    this.#draft_subscriptions.set(cacheId, subscription);
    return draft;
  }

  #advanceDraftVersion(cacheId: CacheId, draft: Record<string, unknown>) {
    this.#draft_versions.set(cacheId, (this.#draft_versions.get(cacheId) ?? 0) + 1);
    this.#draft_snapshots.set(cacheId, { ...draft });
  }

  #unbindDraft(cacheId: CacheId) {
    this.#draft_subscriptions.get(cacheId)?.unsubscribe();
    this.#draft_subscriptions.delete(cacheId);
  }

  #broadcastDraft(cacheId: CacheId, data: Record<string, unknown>) {
    const clientId = this.#syncClientId;
    if (!clientId) return;
    const partition = this.#partitions.get(cacheId);
    this.#postSyncMessage(cacheId, {
      type: 'add',
      clientId,
      cacheId,
      ...(partition === undefined ? {} : { partition }),
      data
    });
  }

  /**
   * @param cacheId - 删掉的草稿
   * @param partition - 它的分区：删之前取，删掉之后视图里已经没有它了
   */
  #broadcastRemove(cacheId: CacheId, partition: string | undefined) {
    const clientId = this.#syncClientId;
    if (!clientId) return;
    this.#postSyncMessage(cacheId, {
      type: 'remove',
      clientId,
      cacheId,
      ...(partition === undefined ? {} : { partition })
    });
  }

  /**
   * 排一次写：落到哪个键按这条草稿此刻的分区算定（见 `#need_save_entities`），同一个键上排着的删除随之作废。
   *
   * @remarks
   * 只作废**同一个键**上的删除：别的分区上同 UUID 草稿排着的删除与这次写无关，照样要落盘。
   */
  #queueSave(cacheId: CacheId, draft: Record<string, unknown>) {
    const key = this.#storageKeyOf(cacheId);
    this.#need_delete_keys.delete(key);
    this.#need_save_entities.set(key, { cacheId, draft });
  }

  /** 视图里这条草稿在 IndexedDB 里的键：带上它此刻的分区 */
  #storageKeyOf(cacheId: CacheId): string {
    return workspaceStorageKeyOf(cacheId, this.#partitions.get(cacheId));
  }

  #postSyncMessage(cacheId: CacheId, message: WorkspaceSyncMessage) {
    if (!this.#syncChannel) return;
    try {
      this.#syncChannel.postMessage(structuredClone(message));
      if (this.#sync_errors.delete(cacheId)) this.#emitChange();
    } catch (reason) {
      const detail = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
      const entry = { key: cacheId, reason: `草稿无法跨 tab 同步：${detail}` } satisfies WorkspaceCorruptedEntry;
      const previous = this.#sync_errors.get(cacheId);
      if (previous?.reason === entry.reason) return;
      this.#sync_errors.set(cacheId, entry);
      this.#emitChange();
    }
  }

  async #runTask() {
    // 纪元已释放：任务泵早已退订，能走到这里的只有释放前就排上队的那一次调用。
    // 没有 store 就不能写——传 undefined 会落到 idb-keyval 的默认库里，写错地方比不写更糟。
    const store = this.#indexedDBStore;
    if (store === undefined) return;
    if (this.#pending) return;
    if (!this.#hasQueuedChanges()) {
      this.#resolveFlushWaiters();
      return;
    }

    this.#pending = true;
    const pendingSaves = Array.from(this.#need_save_entities.entries());
    const pendingDeletes = Array.from(this.#need_delete_keys);

    this.#need_save_entities.clear();
    this.#need_delete_keys.clear();

    // RWS-FRESH-02：结构化克隆必须在**进事务之前**试一遍。
    // `idb-keyval` 的 setMany 在同一个事务里顺序 put，而 `DataCloneError` 是
    // `IDBObjectStore.put()` **同步**抛出的 —— 异常穿出回调之后事务并不会 abort，
    // 先排上队的那些记录照常提交。于是 catch 分支看到「整批失败」，磁盘上留的却是半批数据。
    // 事务外先克隆，坏 key 在开事务前就被挑走，送进事务的那批才是真正原子的。
    const writable: Array<[IDBValidKey, Record<string, unknown>]> = [];
    const clonable: Array<[IDBValidKey, QueuedSave]> = [];
    const unclonable: Array<[IDBValidKey, QueuedSave]> = [];
    let cloneFailure: unknown;

    for (const [key, queued] of pendingSaves) {
      let snapshot: Record<string, unknown>;
      try {
        snapshot = structuredClone(queued.draft);
      } catch (reason) {
        cloneFailure ??= reason;
        unclonable.push([key, queued]);
        continue;
      }
      writable.push([key, snapshot]);
      clonable.push([key, queued]);
    }

    try {
      if (writable.length) {
        await setMany(writable, store);
      }
      if (pendingDeletes.length) {
        await delMany(pendingDeletes, store);
      }
    } catch (reason) {
      // RWS-003：写盘期间断连的话，队列、`#pending`、flush waiter 全都换了主人。
      // 回队列会把旧纪元的草稿混进新纪元，reject 会用旧故障打掉新纪元的 flush()。
      // 旧纪元自己的 waiter 已由 `#releaseEpochState()` 结算过，这里丢弃即可。
      if (this.#indexedDBStore !== store) return;
      // 真正的 IDB 故障：整批（含没能克隆的那些）回队列，语义仍是「重试即可」
      this.#restoreFailedTask([...clonable, ...unclonable], pendingDeletes);
      this.#pending = false;
      this.#rejectFlushWaiters(reason);
      return;
    }

    // 同上：写成功也一样不能越纪元结算。`#pending = false` 会把新纪元正在飞的写盘标成
    // 空闲，`#resolveFlushWaiters()` 更直接——新纪元的数据一个字节都还没落盘，
    // 而 `flush()` 的契约是「resolve 时已经进了 IndexedDB」。
    if (this.#indexedDBStore !== store) return;

    if (unclonable.length) {
      // 只回填克隆失败的那些，且回填的是**活引用**而不是快照。
      // 旧实现回填 `{ ...value }` 浅拷贝，它的嵌套字段仍指向那个不可克隆的旧对象 ——
      // 调用方把实体改好也没用，这条草稿此后每次 flush 都以同一个错误失败，
      // 而 `#hasQueuedChanges()` 恒真，同一个工作区里其他草稿也跟着永远存不下去。
      this.#restoreFailedTask(unclonable, []);
      this.#pending = false;
      // 两个分区上同 UUID 的草稿可能都克隆失败，公开主键只报一次
      this.#rejectFlushWaiters(
        new WorkspaceFlushError([...new Set(unclonable.map(([, queued]) => queued.cacheId))], cloneFailure)
      );
      return;
    }

    this.#pending = false;
    if (this.#hasQueuedChanges()) {
      this.#task.next();
      return;
    }
    this.#resolveFlushWaiters();
  }

  /**
   * 把一次失败的写盘任务放回队列。
   *
   * @param saves - 待写条目，按键；草稿必须是 `#cache_entities` 里的**活引用**而非快照
   * @param deletes - 待删的键
   *
   * @remarks
   * RWS-FRESH-02：传快照会让「调用方修好实体再重试」这条路失效 ——
   * 快照的嵌套字段仍指向出错时的旧对象。
   *
   * 写盘期间同一个键上又排了新的写或删除时，以新排的为准，失败的这一份不再放回。
   */
  #restoreFailedTask(saves: Array<[IDBValidKey, QueuedSave]>, deletes: IDBValidKey[]) {
    for (const [key, queued] of saves) {
      if (this.#need_save_entities.has(key) || this.#need_delete_keys.has(key)) continue;
      this.#need_save_entities.set(key, queued);
    }
    for (const key of deletes) {
      if (!this.#need_save_entities.has(key)) this.#need_delete_keys.add(key);
    }
  }

  #hasQueuedChanges() {
    return this.#need_save_entities.size > 0 || this.#need_delete_keys.size > 0;
  }

  #scheduleAutoSave() {
    if (this.#autoSave) this.#task.next();
  }

  #emitChange() {
    this.#changes.next();
  }

  #resolveFlushWaiters() {
    if (this.#pending || this.#hasQueuedChanges()) return;

    const waiters = Array.from(this.#flushWaiters);
    this.#flushWaiters.clear();
    waiters.forEach(({ resolve }) => resolve());
  }

  #rejectFlushWaiters(reason: unknown) {
    const waiters = Array.from(this.#flushWaiters);
    this.#flushWaiters.clear();
    waiters.forEach(({ reject }) => reject(reason));
  }
}

/**
 * 安装或取得已安装的 workspace 插件。
 *
 * @param db - AiaoRx 实例
 * @param options - 首次安装时使用的配置；已安装时忽略
 * @returns `db.workspace` 上的唯一插件实例
 * @throws `workspace` 属性被不兼容实例占用，或底层资源初始化失败
 */
export const aiaoRxPluginWorkspace = ((db: AiaoRx, options?: AiaoRxPluginWorkspaceOptions) => {
  if (Object.prototype.hasOwnProperty.call(db, 'workspace')) {
    const installed = Object.getOwnPropertyDescriptor(db, 'workspace')?.value;
    if (installed instanceof AiaoRxPluginWorkspace) return installed;
    throw new Error('workspace plugin is already installed with an incompatible instance');
  }
  return new AiaoRxPluginWorkspace(db, options);
}) satisfies Plugin<AiaoRxPluginWorkspaceOptions>;

declare module '@aiao/rx' {
  interface AiaoRx {
    /** 已安装的 workspace 插件实例。 */
    workspace: AiaoRxPluginWorkspace;
  }
}

/**
 * 把实体事件身份编码为 workspace 草稿主键。
 *
 * @param eventData - 带 namespace、entity 与 UUID 的实体事件数据
 * @returns `namespace:entity:id` 格式的草稿主键
 */
export const get_cache_id = (eventData: AiaoRxEntityLocalEventData) =>
  (eventData.namespace + ':' + eventData.entity + ':' + eventData.id) as CacheId;
