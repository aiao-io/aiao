import {
  AiaoRxIdentityMismatchError,
  SYNC_BEGIN_EVENT,
  type AiaoRx,
  type AiaoRxIdentity,
  type SyncBeginEvent,
  type SyncRejection,
  type UUID
} from '@aiao/rx';
import { SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES } from '@aiao/rx-adapter-sqlite-wasm';
import type { SupabaseSession } from '@aiao/rx-adapter-supabase/session';
import { computed, Injectable, signal } from '@angular/core';
import {
  distinctUntilChanged,
  filter,
  firstValueFrom,
  map,
  pairwise,
  skip,
  startWith,
  timeout,
  type Subscription
} from 'rxjs';
import { appConfig, traceSync } from './app-config';
import { catalogSnapshotSource } from './data/catalog-snapshot';
import {
  createUserDatabase,
  createVisitorDatabase,
  dropUserDatabase,
  LOCAL_ADAPTER,
  REMOTE_ADAPTER,
  visitorDatabaseName,
  type SessionClient,
  type UserDatabase
} from './data/databases';
import { connectStorefrontDevTools, disconnectStorefrontDevTools } from './data/devtools';
import { prepareStorefrontShell } from './data/offline-shell';
import {
  cachedPublicConfig,
  loadPublicConfig,
  PublicConfigError,
  supabaseScope,
  type PublicConfig
} from './data/public-config';
import { createStorefrontSession, createVisitorSession, loginFailureOf, type LoginFailure } from './data/session';
import { cartRowId } from './model/cart-row-id';
import { cartView, type CartRow, type CatalogProduct } from './model/cart-view';
import { PublishedCatalogItem, type CheckoutLine, type PendingOperation } from './model/entities';
import { logoutLoss, type LogoutLoss } from './model/logout-guard';
import { cartRejectionNotice, operationRejectionNotice, rejectedProductName, type Notice } from './model/notices';
import {
  committedCheckout,
  settleApplied,
  submitQueued,
  type CommandTransport,
  type OperationRecord,
  type OperationStore
} from './model/operation-queue';
import { ordersView, pendingCheckoutLines, type OrderReplica } from './model/orders-view';
import { asUuid } from './model/uuid';
import { AutoSync, type AutoSyncStatus, type SyncRound, type SyncScope } from './sync/auto-sync';

/** 整页的阶段：启动中、可用、首次打开却连不上（需要联网）、部署没配好。 */
export type StorefrontPhase = 'starting' | 'ready' | 'first-open-offline' | 'misconfigured';

/** 登录的账号。 */
export interface StorefrontAccount {
  readonly id: string;
  readonly email: string;
}

/** 页面上的一条提示：一句话，可以关掉；被拒的下单与取消带着操作标识，关掉时一并清掉那条操作。 */
export interface StorefrontNotice {
  readonly id: string;
  readonly notice: Notice;
  readonly operationId?: string;
}

/** 打开着的用户库：库、实体类、库名、身份、账号与邮箱。 */
type OpenUser = UserDatabase & {
  readonly name: string;
  readonly identity: AiaoRxIdentity;
  readonly userId: UUID;
  readonly email: string;
};

/**
 * 加入购物车的结果：`sign-in` 没登录，记下这件商品、登录之后自动加入；`added` 已加入；`unavailable` 购物车密钥还没取到；
 * `pending-order` 这件商品进了还在提交中的订单，提交前不能改（ADMIN-US-286 AC#15）。
 */
export type AddToCartResult = 'added' | 'sign-in' | 'unavailable' | 'pending-order';

const storageKeys = {
  config: `${appConfig.storagePrefix}.public-config`,
  legacyScope: `${appConfig.storagePrefix}.legacy-scope`
};

function projectStorage(dbName: string, prefix: string) {
  return {
    dbName,
    prefix,
    catalogSyncedAt: `${prefix}.catalog-synced-at`,
    productNames: `${prefix}.product-names`,
    pendingAdd: `${prefix}.pending-add`
  };
}

type ProjectStorage = ReturnType<typeof projectStorage>;
const legacyProject = projectStorage(appConfig.visitorDbName, appConfig.storagePrefix);

function scopedProject(config: PublicConfig): ProjectStorage {
  const name = visitorDatabaseName(appConfig.visitorDbName, config);
  return projectStorage(name, `${appConfig.storagePrefix}.${name}`);
}

function closeVisitor(visitor: AiaoRx): Promise<void> {
  return visitor.destroy().catch((error: unknown) => console.error('[storefront] closing visitor database', error));
}

const ALL = { combinator: 'and' as const, rules: [] };

/**
 * 现查本机待推清单最多等多久（毫秒）。
 *
 * @remarks
 * 本机的待推查询失败时，平台的 `pushableHistories$` 只报错、不发出结果，流也不结束，要等别的写入触发重查才有下文；
 * 不设上限的话，一轮同步（以及排在它后面的每一次请求）与退出前的检查都会一直等下去。正常时这次查询在毫秒级完成。
 */
export const UNPUSHED_READ_TIMEOUT_MS = 5000;

/** 同步结果里的失败：平台把逐仓库的失败放在 `failures` 里，不一定抛错。 */
function assertSynced(result: { readonly failures: readonly { readonly error?: unknown }[]; readonly error?: Error }) {
  if (result.error) throw result.error;
  const failure = result.failures[0];
  if (failure) throw failure.error instanceof Error ? failure.error : new Error('Synchronisation failed.');
}

function readNumber(key: string): number | null {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function readNames(key: string): Map<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return new Map();
    return new Map(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return new Map();
  }
}

const recordOf = (operation: PendingOperation): OperationRecord => ({
  id: operation.id,
  kind: operation.kind,
  state: operation.state,
  orderId: operation.orderId,
  key: operation.key,
  initiator: operation.initiator,
  queuedAt: operation.queuedAt,
  lines: operation.lines ?? [],
  reason: operation.reason ?? null,
  reasonText: operation.reasonText ?? null,
  productId: operation.productId ?? null,
  limit: operation.limit ?? null,
  number: operation.number ?? null
});

/**
 * 用户端的数据与动作（ADMIN-US-283、ADMIN-US-285、ADMIN-US-286）：访客库、登录会话、用户库与自动同步都在这里，页面只读它的信号、
 * 调它的动作。
 *
 * @remarks
 * - 回访时用缓存配置打开本机访客库，商品直接展示。并行刷新配置，确认项目后再恢复登录会话、打开用户库和启动同步。
 * - 自动同步的一轮：访客库拉取公开商品；登录了另先拉取购物车、再推送购物车（被拒的给一句提示，本机已回到云端的状态）、按顺序提交
 *   待提交的下单与取消、拉取个人分区，最后清掉已生效的操作。只改了购物车时这一轮只同步购物车（ADMIN-US-288，见 `#round`）。
 *   页面没有任何同步入口。
 * - 身份变了（在这一页或别的页登录、退出、换号）整页重新载入，按新身份打开它自己的库。
 */
@Injectable({ providedIn: 'root' })
export class Storefront {
  #destroyed = false;
  #visitor?: AiaoRx;
  #catalogSubscription?: Subscription;
  #project = legacyProject;
  #session?: SupabaseSession;
  #user?: OpenUser;
  #autoSync?: AutoSync;
  /** 页面级的订阅（身份变化）。 */
  readonly #subscriptions: Subscription[] = [];
  /** 用户库的订阅：退出时先撤掉。 */
  readonly #userSubscriptions: Subscription[] = [];
  /** 进行中的本机写入（购物车的加入、改数量、移除，记下与清掉待提交的操作、存购物车密钥）：退出之前等它们落库。 */
  readonly #localWrites = new Set<Promise<unknown>>();
  #noticeSeq = 0;
  /** 正在取的购物车密钥：同时要它的几处（登录之后补加入的商品、自动同步）共用一次，不重复写本机记录。 */
  #cartKeyRequest?: Promise<string | null>;
  /** 首次打开却连不上时挂着的重试（联网恢复、定时）：撤掉它。 */
  #cancelStartRetry?: () => void;
  /** 进了还在提交中的订单的商品（按商品标识，值是结算时的快照）。 */
  readonly #pendingLines = computed(() => pendingCheckoutLines(this.operations()));
  /**
   * 购物车行属于哪件商品（行标识 → 商品标识）：这台设备上见过的每一行都记着，行没了也不删。
   *
   * @remarks
   * 被拒的提示要写明是哪一件商品，而被拒的新增行推送之后就从本机移除了；一轮推上去的也可能是这一轮开始之后才加入的行（先拉取购物车
   * 要好几次网络往返，这期间落库的改动赶上了这一轮的推送），所以不能在一轮开始时照当时的购物车记下（ADMIN-US-285 AC#7）。
   * 本机写一行之前先记下它（加入、改数量、移除），拉取带来的行由购物车的实时查询记下。
   */
  readonly #cartRowProducts = new Map<string, string>();

  /** 整页的阶段。 */
  readonly phase = signal<StorefrontPhase>('starting');
  /** 公开商品（访客库）。 */
  readonly products = signal<readonly CatalogProduct[]>([]);
  /** 本机查询已返回首个结果，空数组此时才代表没有商品。 */
  readonly catalogReady = signal(false);
  /** 公开商品的内容时间（最近一次成功同步）；这台设备上从没同步过时为 null。 */
  readonly catalogSyncedAt = signal<number | null>(null);
  /** 自动同步的状态。 */
  readonly sync = signal<AutoSyncStatus>({
    running: false,
    offline: !navigator.onLine,
    unreachable: false,
    lastSuccessAt: null
  });
  /** 登录的账号；访客为 null。 */
  readonly account = signal<StorefrontAccount | null>(null);
  /** 购物车行（用户库）。 */
  readonly cartRows = signal<readonly CartRow[]>([]);
  /** 订单副本（用户库）。 */
  readonly orderReplicas = signal<readonly OrderReplica[]>([]);
  /** 待提交的下单与取消（用户库，只在本机）。 */
  readonly operations = signal<readonly OperationRecord[]>([]);
  /** 购物车密钥还没取到（第一次使用购物车需要联网）。 */
  readonly cartKeyMissing = signal(false);
  /** 页面上的提示。 */
  readonly transientNotices = signal<readonly StorefrontNotice[]>([]);
  /** 这台设备上见过的商品名：已下架的行仍写明是哪一件。 */
  readonly knownNames = signal<ReadonlyMap<string, string>>(new Map());
  /** 登录框：关着、打开、因为访客点了「加入购物车」而打开（写明要先登录）。 */
  readonly loginPrompt = signal<'closed' | 'open' | 'add-to-cart'>('closed');

  /** 进了还在提交中的订单的商品：购物车里这些行与商品区的「加入购物车」在提交前都不能用（ADMIN-US-286 AC#15）。 */
  readonly checkoutProducts = computed<ReadonlySet<string>>(() => new Set(this.#pendingLines().keys()));
  /** 购物车区。 */
  readonly cart = computed(() =>
    cartView(
      this.cartRows(),
      new Map(this.products().map(product => [product.id, product])),
      this.#pendingLines(),
      this.catalogReady() && this.catalogSyncedAt() !== null,
      this.knownNames()
    )
  );
  /** 「我的订单」区。 */
  readonly orders = computed(() => ordersView(this.orderReplicas(), this.operations()));
  /** 全部提示：页面上的一次性提示加上被拒的下单与取消（留到用户关掉）。 */
  readonly notices = computed<readonly StorefrontNotice[]>(() => [
    ...this.operations()
      .filter(operation => operation.state === 'rejected')
      .map(operation => ({
        id: `operation:${operation.id}`,
        operationId: operation.id,
        notice: operationRejectionNotice(operation, rejectedProductName(operation, this.knownNames()))
      })),
    ...this.transientNotices()
  ]);

  /**
   * 启动；只调用一次。失败不抛出，阶段与状态写明原因。首次打开却连不上时，联网恢复与每个定时周期自动重试，不用刷新页面
   * （ADMIN-US-283 AC#5）。
   */
  async start(): Promise<void> {
    const config = await this.#openCatalog();
    if (!config || this.#destroyed) return;
    this.#session = createStorefrontSession(config, this.#project.prefix);
    const snapshot = await this.#session.start();
    if (this.#destroyed) return;
    if (snapshot.status === 'signed-in' && snapshot.user?.email && snapshot.identity)
      await this.#openUser(asUuid(snapshot.user.id), snapshot.user.email, snapshot.identity);
    if (this.#destroyed) return;
    // 身份变了（这一页或别的页登录、退出、换号）：整页重新载入，按新身份打开它自己的库
    this.#subscriptions.push(this.#session.identityChange$.subscribe(() => location.reload()));
    this.#autoSync = new AutoSync(round => this.#round(round), {
      intervalMs: appConfig.syncIntervalSeconds * 1000,
      debounceMs: 800,
      trace: traceSync,
      environment: { document, window, online: () => navigator.onLine, now: () => Date.now() },
      lastSuccessAt: this.catalogSyncedAt(),
      onError: error => console.warn('[storefront] sync round failed', error)
    });
    this.sync.set(this.#autoSync.status);
    this.#autoSync.subscribe(status => this.sync.set(status));
    this.phase.set('ready');
    this.#autoSync.start();
    void this.#applyPendingAdd();
    void prepareStorefrontShell().catch((error: unknown) => console.warn('[storefront] offline shell', error));
  }

  /**
   * 把一件公开商品加入购物车（ADMIN-US-285 AC#1、AC#2）：已经在购物车里就数量加一。进了还在提交中的订单的商品不加
   * （ADMIN-US-286 AC#15）。
   *
   * @param productId - 公开商品的记录标识
   * @returns 结果，见 {@link AddToCartResult}
   */
  async addToCart(productId: string): Promise<AddToCartResult> {
    const user = this.#user;
    if (!user) {
      sessionStorage.setItem(this.#project.pendingAdd, productId);
      return 'sign-in';
    }
    return this.#localWrite(async () => {
      if ((await this.#productsInCheckout(user)).has(productId)) return 'pending-order';
      const key = await this.#cartKey(user);
      if (!key) {
        this.cartKeyMissing.set(true);
        return 'unavailable';
      }
      const id = await cartRowId(key, productId);
      this.#cartRowProducts.set(id, productId);
      const repository = user.rx.entityManager.getRepository(user.entities.CartItem);
      const existing = await firstValueFrom(
        repository.findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] } })
      );
      if (existing) {
        existing.quantity = existing.quantity + 1;
        await existing.save();
      } else {
        const created = user.rx.entityManager.instantiate(user.entities.CartItem, {
          id,
          userId: user.userId,
          productId: asUuid(productId),
          quantity: 1
        });
        await created.save();
      }
      this.#autoSync?.localChanged();
      return 'added';
    });
  }

  /**
   * 改购物车一行的数量（ADMIN-US-285 AC#2）：页面立即生效，去抖之后自动同步。进了还在提交中的订单的行不改
   * （ADMIN-US-286 AC#15）。
   *
   * @param rowId - 购物车行
   * @param quantity - 新数量（服务端另有上限，超出的被拒并给一句提示）
   */
  async setQuantity(rowId: string, quantity: number): Promise<void> {
    const user = this.#user;
    if (!user || !Number.isInteger(quantity) || quantity < 1) return;
    await this.#localWrite(async () => {
      const row = await this.#editableCartRow(user, rowId);
      if (!row || row.quantity === quantity) return;
      row.quantity = quantity;
      await row.save();
      this.#autoSync?.localChanged();
    });
  }

  /**
   * 移除购物车的一行（含已下架的）；进了还在提交中的订单的行不移除（ADMIN-US-286 AC#15）。
   *
   * @param rowId - 购物车行
   */
  async removeLine(rowId: string): Promise<void> {
    const user = this.#user;
    if (!user) return;
    await this.#localWrite(async () => {
      const row = await this.#editableCartRow(user, rowId);
      if (!row) return;
      await row.remove();
      this.#autoSync?.localChanged();
    });
  }

  /**
   * 结算（ADMIN-US-286 AC#1、AC#15）：按页面上确认的明细记进待提交队列，立即请求一轮同步——在线时这一轮先推送购物车、
   * 再提交订单；离线时订单留在队列里，联网后自动提交。
   *
   * @param lines - 页面上确认的明细（当前公开的行，单价是页面上的售价）
   */
  async checkout(lines: readonly CheckoutLine[]): Promise<void> {
    const user = this.#user;
    if (!user || lines.length === 0) return;
    const orderId = crypto.randomUUID();
    await this.#enqueue(user, { kind: 'checkout', orderId, key: orderId, lines: [...lines] });
  }

  /**
   * 取消自己待处理的订单（ADMIN-US-286 AC#10、AC#15、AC#22）：同样记进队列再提交。
   *
   * @param orderId - 订单
   */
  async cancelOrder(orderId: string): Promise<void> {
    const user = this.#user;
    if (!user) return;
    await this.#enqueue(user, { kind: 'cancel', orderId, key: crypto.randomUUID(), lines: [] });
  }

  /**
   * 关掉一条提示；被拒的下单或取消随之从本机清掉。
   *
   * @param notice - 提示
   */
  async dismiss(notice: StorefrontNotice): Promise<void> {
    if (!notice.operationId) {
      this.transientNotices.update(list => list.filter(item => item.id !== notice.id));
      return;
    }
    const user = this.#user;
    const operationId = notice.operationId;
    if (user) await this.#localWrite(() => this.#operationStore(user).remove(operationId));
  }

  /**
   * 发邮箱验证码。
   *
   * @param email - 邮箱
   * @returns 失败的原因；成功时为 null
   */
  async sendCode(email: string): Promise<LoginFailure | null> {
    const session = this.#session;
    if (!session) return 'offline';
    if (!navigator.onLine) return 'offline';
    const { error } = await session.client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    return error ? loginFailureOf(error) : null;
  }

  /**
   * 用验证码登录。成功之后会话层发出身份变化，整页重新载入、打开这个账号的用户库。
   *
   * @param email - 邮箱
   * @param code - 验证码
   * @returns 失败的原因；成功时为 null
   */
  async verify(email: string, code: string): Promise<LoginFailure | null> {
    const session = this.#session;
    if (!session || !navigator.onLine) return 'offline';
    try {
      await session.signIn(auth => auth.verifyOtp({ email, token: code, type: 'email' }));
      return null;
    } catch (error) {
      return loginFailureOf(error);
    }
  }

  /**
   * 退出之前要说明会丢失的东西（ADMIN-US-285 AC#9、ADMIN-US-286 AC#23）：先等进行中的本机写入落库，在线时再自动同步一轮，
   * 然后现数还没同步上去的购物车修改与待提交的下单、取消。
   *
   * @remarks
   * 页面不等购物车的改动写完（数量框的事件里是 `void store.setQuantity(...)`）：刚改完就点退出时那次写入可能还没落库，不等它
   * 就数不到它，退出会不经确认丢掉它。本机的待推清单读不出来时购物车修改数是未知（null），照样要确认，不当成 0 直接退出。
   *
   * @returns 要确认时是会丢失的东西；不用确认时为 null
   */
  async logoutCheck(): Promise<LogoutLoss | null> {
    const user = this.#user;
    if (!user) return null;
    await this.#localWritesSettled();
    await this.#autoSync?.request('action');
    const unsynced = await this.#unpushedCartChanges(user);
    const operations = await this.#operationStore(user).list();
    return logoutLoss(unsynced, operations, await this.#placedOrderIds(user));
  }

  /**
   * 退出（确认之后）：等进行中的本机写入结束，关掉并删除此设备上这个账号的用户库，再退出登录；会话层发出身份变化，整页重新载入
   * 成访客。
   *
   * @remarks
   * 用户库删不掉（例如别的标签页还开着它）时保持登录：重新打开这个库，提示关闭其他商城标签页后重试，
   * 免得登录退了、这个账号的购物车与订单却留在此设备上（ADMIN-US-285 AC#9）。
   *
   * @returns 用户库没删掉、没有退出时为 false
   */
  async logout(): Promise<boolean> {
    const session = this.#session;
    if (!session) return true;
    await this.#localWritesSettled();
    const user = this.#user;
    if (user && !(await this.#dropUser(user))) {
      this.#notify({ key: 'logout.failed' });
      return false;
    }
    await session.signOut();
    return true;
  }

  /** 释放（页面卸载）。 */
  destroy(): void {
    this.#destroyed = true;
    disconnectStorefrontDevTools(this.#user?.rx ?? this.#visitor);
    this.#cancelStartRetry?.();
    this.#autoSync?.stop();
    void this.#closeVisitor();
    for (const subscription of [...this.#subscriptions.splice(0), ...this.#userSubscriptions.splice(0)])
      subscription.unsubscribe();
    this.#session?.dispose();
  }

  /** 已同步过的本机库与公开配置并行读取，首次打开才等配置返回后建库。 */
  async #openCatalog(): Promise<PublicConfig | null> {
    try {
      const source = {
        path: appConfig.configPath,
        cacheKey: storageKeys.config,
        fetch: (path: string) => fetch(path, { headers: { accept: 'application/json' } }),
        storage: localStorage,
        online: () => navigator.onLine
      };
      const cached = cachedPublicConfig(source);
      // 首次升级时记下旧库和会话所属的项目，后续刷新配置沿用这里的归属。
      const savedScope = localStorage.getItem(storageKeys.legacyScope);
      const legacyScope = savedScope ?? (cached ? supabaseScope(cached) : '');
      if (savedScope === null) localStorage.setItem(storageKeys.legacyScope, legacyScope);
      const projectOf = (config: PublicConfig) =>
        supabaseScope(config) === legacyScope ? legacyProject : scopedProject(config);
      const current = loadPublicConfig(source, cached);
      const cachedProject = cached && projectOf(cached);
      const preview =
        cached && cachedProject && readNumber(cachedProject.catalogSyncedAt) !== null ?
          this.#openVisitor(cachedProject, cached, current)
        : null;
      const [confirmed, opened] = await Promise.allSettled([current, preview]);
      if (this.#destroyed) return null;
      if (confirmed.status === 'rejected') throw confirmed.reason;
      const config = confirmed.value;
      if (preview && cached && supabaseScope(config) === supabaseScope(cached)) {
        if (opened.status === 'rejected') throw opened.reason;
        return config;
      }
      await this.#closeVisitor();
      if (this.#destroyed) return null;
      this.catalogReady.set(false);
      this.products.set([]);
      await this.#openVisitor(projectOf(config), config, current);
      return config;
    } catch (error) {
      if (this.#destroyed) return null;
      void this.#closeVisitor();
      if (!(error instanceof PublicConfigError)) {
        console.error(error);
        this.phase.set('misconfigured');
        return null;
      }
      this.phase.set(error.reason);
      if (error.reason === 'first-open-offline') this.#retryStartLater();
      return null;
    }
  }

  async #openVisitor(project: ProjectStorage, local: PublicConfig, current: Promise<PublicConfig>): Promise<void> {
    this.#project = project;
    this.catalogSyncedAt.set(readNumber(project.catalogSyncedAt));
    this.knownNames.set(readNames(project.productNames));
    const visitor = createVisitorDatabase(
      project.dbName,
      local,
      async () => {
        const session = createVisitorSession(await current, project.prefix);
        await session.start();
        return session.client;
      },
      catalogSnapshotSource(appConfig.catalogPath)
    );
    try {
      await visitor.connect(LOCAL_ADAPTER);
    } catch (error) {
      await closeVisitor(visitor);
      if (project !== legacyProject || !(error instanceof AiaoRxIdentityMismatchError) || error.source !== 'database')
        throw error;
      localStorage.setItem(storageKeys.legacyScope, '');
      if (!this.#destroyed) await this.#openVisitor(scopedProject(local), local, current);
      return;
    }
    if (this.#destroyed) return closeVisitor(visitor);
    this.#visitor = visitor;
    if (!this.#user) connectStorefrontDevTools(visitor);
    this.#watchCatalog(visitor);
  }

  async #closeVisitor(): Promise<void> {
    this.#catalogSubscription?.unsubscribe();
    this.#catalogSubscription = undefined;
    const visitor = this.#visitor;
    this.#visitor = undefined;
    if (visitor) {
      disconnectStorefrontDevTools(visitor);
      await closeVisitor(visitor);
    }
  }

  /**
   * 首次打开却连不上（从没读到过公开配置）：联网恢复时、以及页面开着时每个定时周期重试启动一次，连上之后照常载入，
   * 不用刷新页面。在线却连不上服务时没有联网事件，靠定时。
   */
  #retryStartLater(): void {
    const retry = () => {
      this.#cancelStartRetry?.();
      void this.start();
    };
    const timer = setInterval(retry, appConfig.syncIntervalSeconds * 1000);
    window.addEventListener('online', retry);
    this.#cancelStartRetry = () => {
      this.#cancelStartRetry = undefined;
      clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }

  async #openUser(userId: UUID, email: string, identity: AiaoRxIdentity): Promise<void> {
    const session = this.#session;
    if (!session) return;
    const name = session.databaseName(appConfig.userDbName, { maxBytes: SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES });
    const database = createUserDatabase(name, identity, async () => session.client);
    await database.rx.connect(LOCAL_ADAPTER);
    if (this.#destroyed) return;
    this.#user = { ...database, name, identity, userId, email };
    connectStorefrontDevTools(database.rx);
    this.account.set({ id: userId, email });
    this.#watchUser(this.#user);
    this.cartKeyMissing.set((await this.#storedCartKey(this.#user)) === null);
  }

  #watchCatalog(visitor: AiaoRx): void {
    this.#catalogSubscription = visitor.entityManager
      .getRepository(PublishedCatalogItem)
      .findAll({ where: ALL, orderBy: [{ field: 'name', sort: 'asc' }] })
      .subscribe(items => {
        const products = items.map(item => ({
          id: item.id,
          name: item.name,
          category: item.category,
          price: Number(item.price)
        }));
        this.products.set(products);
        this.catalogReady.set(true);
        this.#remember(products);
      });
  }

  #watchUser(user: UserDatabase): void {
    const { rx, entities } = user;
    this.#userSubscriptions.push(
      rx.entityManager
        .getRepository(entities.CartItem)
        .findAll({ where: ALL })
        .subscribe(rows => {
          for (const row of rows) this.#cartRowProducts.set(row.id, row.productId);
          this.cartRows.set(
            rows.map(row => ({
              id: row.id,
              productId: row.productId,
              quantity: row.quantity,
              createdAt: new Date(row.createdAt)
            }))
          );
        }),
      rx.entityManager
        .getRepository(entities.MyOrder)
        .findAll({ where: ALL })
        .subscribe(orders =>
          this.orderReplicas.set(
            orders.map(order => ({
              id: order.id,
              number: order.number,
              amount: Number(order.amount),
              status: order.status,
              note: order.note ?? null,
              items: Array.isArray(order.items) ? order.items : [],
              placedAt: new Date(order.placedAt)
            }))
          )
        ),
      rx.entityManager
        .getRepository(entities.PendingOperation)
        .findAll({ where: ALL, orderBy: [{ field: 'queuedAt', sort: 'asc' }] })
        .subscribe(operations => this.operations.set(operations.map(recordOf))),
      // 实时通知（登录的用户加入了自己个人分区与公开分区的私有频道）：待拉数涨了就同步一轮
      rx.versionManager.pullableCount$
        .pipe(
          startWith(0),
          pairwise(),
          filter(([before, after]) => after > before)
        )
        .subscribe(() => this.#autoSync?.notify())
    );
  }

  /**
   * 一轮自动同步（ADMIN-US-288）：请求只同步购物车、已登录、本机没有待提交或已生效未结清的下单与取消时，只同步购物车；
   * 单独的用户库通知在没有待提交操作和待推修改时只读个人分区。
   *
   * @remarks
   * 待提交的操作在这一轮开始时现查用户库，不读页面的信号：另一个标签页可能刚记下一笔结算。`applied` 也算：它要等完整一轮
   * 拉回订单副本才结清（ADMIN-US-286 AC#9）。
   *
   * @returns 实际跑的范围
   */
  async #round(round: SyncRound): Promise<SyncScope> {
    const user = this.#user;
    if (user && round.scope !== 'full' && !(await this.#operationsOutstanding(user))) {
      if (round.scope === 'cart') {
        await this.#cartRound(user);
        return 'cart';
      }
      if (!this.cartKeyMissing() && (await this.#unpushedCartChanges(user)) === 0) {
        await user.rx.connect(REMOTE_ADAPTER);
        const confirm = await this.#pullUser(user, round);
        confirm?.();
        return 'user';
      }
    }
    await this.#fullRound(round);
    return 'full';
  }

  /** 用户库里有没有还要服务端或完整一轮处理的下单与取消（`queued`、`sending`、`applied`）。 */
  async #operationsOutstanding(user: OpenUser): Promise<boolean> {
    return (await this.#operationStore(user).list()).some(operation => operation.state !== 'rejected');
  }

  /**
   * 只同步购物车的一轮（ADMIN-US-288）：条件推送购物车（同 `#pushCart`），再拉一次购物车对账（用推送请求带回的那一段，不再请求，
   * 根 US-044）；不拉公开商品与个人分区的其余内容，不提交下单与取消。
   *
   * @remarks
   * 开头现查本机的待推清单：读到 0（这次改动已经由别的一轮推上去了，例如紧接着的结算）时整轮跳过；读不出来时按可能有处理，照常同步。
   */
  async #cartRound(user: OpenUser): Promise<void> {
    if ((await this.#unpushedCartChanges(user)) === 0) return;
    await user.rx.connect(REMOTE_ADAPTER);
    const pushFailure = await this.#pushCart(user);
    if (pushFailure !== undefined) throw pushFailure;
    assertSynced(await user.rx.syncManager.pullRepository('public', 'CartItem', { fetchAll: true }));
  }

  /** 完整一轮：访客库与用户库各自失败都不影响另一个，有一个失败这一轮就算失败（暂时连不上）。 */
  async #fullRound(round: SyncRound): Promise<void> {
    const failures: unknown[] = [];
    await this.#visitorRound().catch((error: unknown) => failures.push(error));
    const user = this.#user;
    if (user) await this.#userRound(user, round).catch((error: unknown) => failures.push(error));
    if (failures.length) throw failures[0];
  }

  async #visitorRound(): Promise<void> {
    const visitor = this.#visitor;
    if (!visitor) return;
    await visitor.connect(REMOTE_ADAPTER);
    assertSynced(await visitor.syncManager.pullRepository('public', 'PublishedCatalogItem', { fetchAll: true }));
    const now = Date.now();
    localStorage.setItem(this.#project.catalogSyncedAt, String(now));
    this.catalogSyncedAt.set(now);
  }

  /**
   * 登录用户的一轮：拉取购物车 → 推送购物车 → 按顺序提交待提交的下单与取消 → 拉取个人分区 → 清掉已生效的操作。
   *
   * @remarks
   * - 购物车是条件推送：远端有别的设备的改动时先拉下来再推，两台设备离线各改同一行时数量取编辑时刻靠后的那一次，与联网的先后无关
   *   （ADMIN-US-285 AC#4，见 `#pushCart`）。拉取失败时这一轮不推送，按推送失败处理。
   * - 在线结算之前先等购物车的改动推上去（ADMIN-US-286 技术笔记）：推送失败、而购物车还有没推上去的改动时这一轮不提交订单，
   *   免得订单与购物车各说各的；购物车没有待推的改动时照常提交（下单与取消是另外的服务端函数，不经日志同步）。本机的待推清单
   *   读不出来时按还有没推上去的改动处理，同样不提交。
   * - 最后再拉一次整个个人分区：带回提交之后的订单副本与结算清掉的购物车行。
   */
  async #userRound(user: OpenUser, round: SyncRound): Promise<void> {
    const session = this.#session;
    if (round.triggers.has('online') && session && !session.snapshot.online) await session.reconnect();
    await user.rx.connect(REMOTE_ADAPTER);
    if (this.cartKeyMissing()) this.cartKeyMissing.set((await this.#cartKey(user)) === null);
    const store = this.#operationStore(user);
    // 只提交检查待推清单前已经入队的操作，避免另一标签页新入队的结算越过对应的购物车推送。
    const commands = await store.list();
    const pending = await this.#unpushedCartChanges(user);
    const pushFailure = pending === 0 ? undefined : await this.#pushCart(user);
    let unreachable: unknown = pushFailure;
    if (session && (pushFailure === undefined || (pending !== null && (await this.#unpushedCartChanges(user)) === 0)))
      await submitQueued({ ...store, list: async () => commands }, this.#transport(session)).catch((error: unknown) => {
        unreachable ??= error;
      });
    const applied = (await store.list()).filter(operation => operation.state === 'applied').map(item => item.id);
    const confirm = await this.#pullUser(user, round);
    // 回执丢了、订单副本却已经拉回来的结算：服务端已经生效，与已生效的一并清掉，不再重提（ADMIN-US-286 AC#9）
    const placed = await this.#placedOrderIds(user);
    const committed = (await store.list()).filter(operation => committedCheckout(operation, placed));
    await settleApplied(store, [...applied, ...committed.map(operation => operation.id)]);
    if (unreachable !== undefined) throw unreachable;
    confirm?.();
  }

  /** 用户库只有购物车和订单两个远端实体，一次批读覆盖两者。 */
  async #pullUser(user: OpenUser, round: SyncRound): Promise<(() => void) | undefined> {
    // 入口核对身份期间的通知仍在本轮读取之前。以插件真正开始拉取的事件为界。
    let confirm: (() => void) | undefined;
    const started = (event: SyncBeginEvent) => {
      if (event.direction === 'pull') confirm ??= round.beginUserPull();
    };
    user.rx.addEventListener(SYNC_BEGIN_EVENT, started);
    const result = await user.rx.syncManager.pull({ fetchAll: true }).finally(() => {
      user.rx.removeEventListener(SYNC_BEGIN_EVENT, started);
    });
    assertSynced(result);
    if (result.hasMore) return;
    return () => {
      if (!this.#destroyed && this.#user === user) confirm?.();
    };
  }

  /**
   * 记下一次本机写入，直到它结束（成功或失败），原样交回它的结果。
   *
   * @param write - 写入（同步开始，第一次等待之前就记下了）
   */
  #localWrite<T>(write: () => Promise<T>): Promise<T> {
    const pending = write();
    const settle = () => void this.#localWrites.delete(pending);
    this.#localWrites.add(pending);
    pending.then(settle, settle);
    return pending;
  }

  /** 等进行中的本机写入都结束，等的期间又开始的也等。 */
  async #localWritesSettled(): Promise<void> {
    while (this.#localWrites.size > 0) await Promise.allSettled([...this.#localWrites]);
  }

  /**
   * 还没推上去的购物车修改（按记录计，同一次改动算一项）：现查本机的待推清单。
   *
   * @remarks
   * 平台的 `pushableHistories$` 在订阅时查询（用户端别处不订阅它，每次都是现查）；不读 `pushableCount$`：它在写入之后才异步刷新，
   * 刚写完时读到的可能还是写入之前的数。查询失败时那条流不发出也不结束，所以最多等 {@link UNPUSHED_READ_TIMEOUT_MS}。
   *
   * @returns 待推的项数；读不出来（查询出错、超时没有结果、库已关掉）时为 null，数目未知，调用方按「可能有」处理
   */
  async #unpushedCartChanges(user: OpenUser): Promise<number | null> {
    try {
      const pushable = user.rx.versionManager.pushableHistories$.pipe(timeout({ first: UNPUSHED_READ_TIMEOUT_MS }));
      return (await firstValueFrom(pushable)).length;
    } catch (error) {
      console.warn('[storefront] the unpushed cart changes could not be read', error);
      return null;
    }
  }

  /** 用户库里已有订单副本的订单。 */
  async #placedOrderIds(user: OpenUser): Promise<ReadonlySet<string>> {
    const orders = await firstValueFrom(
      user.rx.entityManager.getRepository(user.entities.MyOrder).findAll({ where: ALL })
    );
    return new Set(orders.map(order => order.id));
  }

  /** 进了还在提交中的订单的商品：读用户库里的待提交操作（不等页面的信号更新）。 */
  async #productsInCheckout(user: OpenUser): Promise<ReadonlySet<string>> {
    return new Set(pendingCheckoutLines(await this.#operationStore(user).list()).keys());
  }

  /**
   * 关掉并删除用户库。删不掉时重新打开它（仍是这个账号），页面照旧可用。
   *
   * @returns 删掉了为 true
   */
  async #dropUser(user: OpenUser): Promise<boolean> {
    this.#user = undefined;
    for (const subscription of this.#userSubscriptions.splice(0)) subscription.unsubscribe();
    if (this.#visitor) connectStorefrontDevTools(this.#visitor);
    else disconnectStorefrontDevTools(user.rx);
    try {
      await user.rx.destroy();
      await dropUserDatabase(user.name, user.identity);
      return true;
    } catch (error) {
      console.error('[storefront] the user database could not be removed; staying signed in', error);
      await this.#openUser(user.userId, user.email, user.identity);
      return false;
    }
  }

  /**
   * 条件推送购物车（根 US-247，ADMIN-US-285 AC#4）；被服务端按记录拒绝的改动每处给一句提示（本机已回到云端的状态，ADMIN-US-285
   * AC#7、AC#18）。
   *
   * @remarks
   * - 远端的改动先落库：远端在本机游标之后有别的设备的改动时一行不写、交回那一段，平台先落库，按编辑时刻取舍「本机还没推上去的改动」
   *   与「别的设备推上去的同一行」（`LWWConflictResolver`，两侧比的都是改动在本机发生的时刻，推送原样保留它），本机的改动更早时被远端
   *   取代、不再推送，更晚时留着再推。不先落库的话服务端按行标识直接覆盖、不比编辑时刻，行上留下的是后联网的那一台。拉取失败时这一轮
   *   不推送：推上去的改动就没经过这一步取舍。远端没有别的改动时一个请求写完，并带回对账读取。
   * - 被拒的提示：推送期间（含途中的拉取）平台上报的购物车被拒都给提示（见 `#watchCartRejections`），不论推送结果数到几处、这一轮是否失败；
   *   是哪一件商品按行标识查 `#cartRowProducts`。
   *
   * @returns 拉取或推送没完成时的错误（连不上）；完成时为 undefined
   */
  async #pushCart(user: OpenUser): Promise<unknown> {
    const rejections = this.#watchCartRejections(user.rx);
    try {
      // 条件推送（US-247）：先拉后推的次序由平台保证。远端在本机游标之后有别的设备的改动时一行不写、交回那一段，平台先落库、
      // 按编辑时刻裁决再推；写成时同一个请求带回对账读取，紧接着的拉取不再请求。远端不支持时平台照旧先拉取购物车、再推送
      assertSynced(
        await user.rx.syncManager.pushRepository('public', 'CartItem', { includeRelated: false, conditional: true })
      );
      return undefined;
    } catch (error) {
      return error;
    } finally {
      this.#reportCartRejections(rejections.stop());
    }
  }

  /**
   * 从现在起平台上报的购物车被拒，到 `stop()` 时交回。
   *
   * @remarks
   * 平台在推送的回执落库之后上报被拒（`SyncStateHub.reportRejections`，每次整体替换上一份清单）。这里订阅它，而不是推送之后读一次快照：
   * 期间上报几次都收得到，订阅时已有的那一份（上一轮的）不算，不按时刻去猜哪些是这一轮的。
   */
  #watchCartRejections(rx: AiaoRx): { stop(): readonly SyncRejection[] } {
    const collected: SyncRejection[] = [];
    const subscription = rx.syncState.state$
      .pipe(
        map(state => state.lastRejections),
        distinctUntilChanged(),
        skip(1)
      )
      .subscribe(list =>
        collected.push(...list.filter(rejection => rejection.namespace === 'public' && rejection.entity === 'CartItem'))
      );
    return {
      stop: () => {
        subscription.unsubscribe();
        return collected;
      }
    };
  }

  /** 被服务端按记录拒绝的购物车改动：本机已回到云端的状态（平台对齐），这里每处给一句写明是哪一件、什么原因的提示。 */
  #reportCartRejections(rejections: readonly SyncRejection[]): void {
    const names = this.knownNames();
    for (const rejection of rejections) {
      const productId = this.#cartRowProducts.get(rejection.entityId);
      this.#notify(cartRejectionNotice(rejection, productId ? (names.get(productId) ?? null) : null));
    }
  }

  #notify(notice: Notice): void {
    const id = `notice:${++this.#noticeSeq}`;
    this.transientNotices.update(list => [...list, { id, notice }]);
  }

  async #enqueue(
    user: OpenUser,
    operation: Pick<OperationRecord, 'kind' | 'orderId' | 'key'> & { readonly lines: CheckoutLine[] }
  ): Promise<void> {
    const created = user.rx.entityManager.instantiate(user.entities.PendingOperation, {
      ...operation,
      state: 'queued',
      initiator: user.userId,
      queuedAt: Date.now(),
      reason: null,
      reasonText: null,
      productId: null,
      limit: null,
      number: null
    });
    await this.#localWrite(() => created.save());
    await this.#autoSync?.request('action');
  }

  #operationStore(user: OpenUser): OperationStore {
    const repository = user.rx.entityManager.getRepository(user.entities.PendingOperation);
    const find = (id: string) =>
      firstValueFrom(
        repository.findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: asUuid(id) }] } })
      );
    return {
      // 现查本机库，不经页面订阅着的那条活查询：活查询是共用的，新订阅先拿到它上一次的结果，刚记下的下单要等它赶上之后才在里面
      // （实测几十毫秒）。一轮同步在这之前开始就会漏提交刚下的单，订单停在「待提交」直到下一轮
      list: async () => {
        const local = await user.rx.getAdapter(LOCAL_ADAPTER);
        const rows = await local
          .getRepository(user.entities.PendingOperation)
          .find({ where: ALL, orderBy: [{ field: 'queuedAt', sort: 'asc' }] });
        return rows.map(recordOf);
      },
      update: async (id, patch) => {
        const operation = await find(id);
        if (!operation) return;
        Object.assign(operation, patch);
        await operation.save();
      },
      remove: async id => {
        const operation = await find(id);
        if (operation) await operation.remove();
      }
    };
  }

  #transport(session: SupabaseSession): CommandTransport {
    const client: SessionClient = session.client;
    return {
      placeOrder: async order => client.rpc('storefront_place_order', { p_order: order }),
      cancelOrder: async command => client.rpc('storefront_cancel_order', { p_command: command })
    };
  }

  /** 这个账号的购物车密钥：先读用户库里存着的；没有就在线向服务端取一次、存进用户库。离线又没存过时为 null。 */
  #cartKey(user: OpenUser): Promise<string | null> {
    this.#cartKeyRequest ??= this.#loadCartKey(user).finally(() => {
      this.#cartKeyRequest = undefined;
    });
    return this.#cartKeyRequest;
  }

  async #loadCartKey(user: OpenUser): Promise<string | null> {
    const stored = await this.#storedCartKey(user);
    if (stored) return stored;
    if (!navigator.onLine || !this.#session) return null;
    const { data, error } = await this.#session.client.rpc('storefront_cart_key');
    if (error || typeof data !== 'string') return null;
    const record = user.rx.entityManager.instantiate(user.entities.CartKey, { id: user.userId, key: data });
    await this.#localWrite(() => record.save());
    this.cartKeyMissing.set(false);
    return data;
  }

  async #storedCartKey(user: OpenUser): Promise<string | null> {
    const record = await firstValueFrom(
      user.rx.entityManager
        .getRepository(user.entities.CartKey)
        .findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: user.userId }] } })
    );
    return record?.key ?? null;
  }

  /** 可以改的购物车行：不存在、或它的商品进了还在提交中的订单时为 undefined。 */
  async #editableCartRow(user: OpenUser, rowId: string) {
    const row = await firstValueFrom(
      user.rx.entityManager
        .getRepository(user.entities.CartItem)
        .findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: asUuid(rowId) }] } })
    );
    if (!row || (await this.#productsInCheckout(user)).has(row.productId)) return undefined;
    this.#cartRowProducts.set(row.id, row.productId);
    return row;
  }

  /** 登录之前点过「加入购物车」的那件商品：登录（整页重新载入）之后自动加入（ADMIN-US-285 AC#1）。 */
  async #applyPendingAdd(): Promise<void> {
    const productId = sessionStorage.getItem(this.#project.pendingAdd);
    if (!productId || !this.#user) return;
    sessionStorage.removeItem(this.#project.pendingAdd);
    await this.addToCart(productId);
  }

  #remember(products: readonly CatalogProduct[]): void {
    if (!products.length) return;
    const names = new Map(this.knownNames());
    for (const product of products) names.set(product.id, product.name);
    this.knownNames.set(names);
    localStorage.setItem(this.#project.productNames, JSON.stringify(Object.fromEntries(names)));
  }
}
