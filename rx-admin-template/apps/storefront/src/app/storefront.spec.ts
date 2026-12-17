import { AiaoRxIdentityMismatchError, type AiaoRxIdentity, type SyncRejection } from '@aiao/rx';
import { SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES } from '@aiao/rx-adapter-sqlite-wasm';
import { BehaviorSubject, defer, map, NEVER, of, Subject, throwError, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfig } from './app-config';
import { visitorDatabaseName } from './data/databases';
import { cartRowId } from './model/cart-row-id';
import type { CheckoutLine } from './model/entities';
import type { CommandResult } from './model/operation-queue';
import { Storefront, UNPUSHED_READ_TIMEOUT_MS } from './storefront';

/** 数据层换成内存里的假实现：页面模型的编排（启动、自动同步的一轮、购物车动作、退出）照真的跑。 */
const mocks = vi.hoisted(() => ({
  createVisitorDatabase: vi.fn(),
  createUserDatabase: vi.fn(),
  connectStorefrontDevTools: vi.fn(),
  disconnectStorefrontDevTools: vi.fn(),
  dropUserDatabase: vi.fn(),
  createStorefrontSession: vi.fn(),
  createVisitorSession: vi.fn()
}));

vi.mock('./data/devtools', () => ({
  connectStorefrontDevTools: mocks.connectStorefrontDevTools,
  disconnectStorefrontDevTools: mocks.disconnectStorefrontDevTools
}));
vi.mock('./data/databases', async importOriginal => ({
  ...(await importOriginal<typeof import('./data/databases')>()),
  createVisitorDatabase: mocks.createVisitorDatabase,
  createUserDatabase: mocks.createUserDatabase,
  dropUserDatabase: mocks.dropUserDatabase
}));
vi.mock('./data/session', async importOriginal => ({
  ...(await importOriginal<typeof import('./data/session')>()),
  createStorefrontSession: mocks.createStorefrontSession,
  createVisitorSession: mocks.createVisitorSession
}));
vi.mock('./data/offline-shell', () => ({ prepareStorefrontShell: async () => undefined }));

const CONFIG = { supabaseUrl: 'https://shop.example.test', supabaseKey: 'publishable-key' };
const USER = '11111111-1111-4111-8111-111111111111';
const IDENTITY: AiaoRxIdentity = { scope: CONFIG.supabaseUrl, subject: USER };
const LAMP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BULB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CART_KEY = 'cart-key-of-the-user';
const USER_DB = 'storefront-user-db';
const keys = {
  config: `${appConfig.storagePrefix}.public-config`,
  syncedAt: `${appConfig.storagePrefix}.catalog-synced-at`,
  names: `${appConfig.storagePrefix}.product-names`,
  legacyScope: `${appConfig.storagePrefix}.legacy-scope`
};
const scopedPrefix = (config = CONFIG) =>
  `${appConfig.storagePrefix}.${visitorDatabaseName(appConfig.visitorDbName, config)}`;

/** 写入的字段：新建的实体还没有记录标识（保存时才有）。 */
type Fields = { readonly id?: string } & Record<string, unknown>;
type FakeRecord = { readonly id: string; save(): Promise<void>; remove(): Promise<void> } & Record<string, unknown>;
interface IdQuery {
  readonly where: { readonly rules: readonly { readonly value: unknown }[] };
}

/**
 * 内存里的一张表：查询是活的（改动之后立即发出），记录就地改了再保存，与实体的用法相同。
 *
 * @remarks
 * 应用的保存与删除像真的库一样要过一会儿才落库（下一个宏任务），落库时记一次还没推上去的写入（`unpushed`，推送成功清零）；
 * 库关掉之后才落库的写入失败。`put` 是夹具与拉取直接放进来的行：立即可见，不算本机的写入。
 *
 * 活查询（`findAll`）像平台一样是共用的：新订阅先拿到它上一次的结果，库里刚有的行要等它赶上（`putUnseen` 之后不发出）；
 * 本机库的现查（`find`）每次读库里此刻的行。
 */
class FakeTable {
  readonly #rows = new Map<string, FakeRecord>();
  readonly #changes = new BehaviorSubject<void>(undefined);
  /** 活查询上一次的结果 */
  readonly #visible = new BehaviorSubject<FakeRecord[]>([]);
  /** 还没推上去的本机写入。 */
  unpushed = 0;
  /** 库关掉了：之后落库的写入失败。 */
  closed = false;

  record(data: Fields): FakeRecord {
    const record: FakeRecord = {
      // 实体保存时才有的字段：创建时间与记录标识
      createdAt: new Date(),
      ...data,
      id: data.id ?? crypto.randomUUID(),
      save: () => this.#write(() => this.#rows.set(record.id, record)),
      remove: () => this.#write(() => this.#rows.delete(record.id))
    };
    return record;
  }

  put(data: Fields): void {
    const record = this.record(data);
    this.#rows.set(record.id, record);
    this.#emit();
  }

  /** 别的标签页写进同一个库的行：库里有了，这一页的活查询还没赶上（不发出），现查才看得到。 */
  putUnseen(data: Fields): void {
    const record = this.record(data);
    this.#rows.set(record.id, record);
  }

  /** 平台把被拒的新增行对齐成云端的状态（云端没有这一行）：直接移除，不算本机的写入。 */
  drop(id: string): void {
    this.#rows.delete(id);
    this.#emit();
  }

  get(id: string): FakeRecord | undefined {
    return this.#rows.get(id);
  }

  rows(): FakeRecord[] {
    return [...this.#rows.values()];
  }

  findAll(): Observable<FakeRecord[]> {
    return this.#visible.asObservable();
  }

  /** 本机库的现查：库里此刻的行 */
  async find(): Promise<FakeRecord[]> {
    return this.rows();
  }

  findOne(query: IdQuery): Observable<FakeRecord | undefined> {
    return this.#changes.pipe(map(() => this.#rows.get(String(query.where.rules[0]?.value))));
  }

  async #write(apply: () => void): Promise<void> {
    await new Promise(resolve => setTimeout(resolve));
    if (this.closed) throw new Error('The database is closed.');
    apply();
    this.unpushed++;
    this.#emit();
  }

  #emit(): void {
    this.#visible.next(this.rows());
    this.#changes.next();
  }
}

/** 平台的同步状态汇聚器（`SyncStateHub`）里用户端用到的部分：被拒清单，每次上报整体替换，空清单不上报。 */
function fakeSyncState() {
  const rejections = new BehaviorSubject<readonly SyncRejection[]>([]);
  return {
    get snapshot() {
      return { lastRejections: rejections.value };
    },
    state$: rejections.pipe(map(lastRejections => ({ lastRejections }))),
    reportRejections(list: readonly SyncRejection[]): void {
      if (list.length > 0) rejections.next(list);
    }
  };
}

/**
 * 一个假的 AiaoRx：本地与远端适配器的连接、读写、推送与拉取都记下来。
 *
 * @remarks
 * 待推数像平台一样分两种读法：`pushableHistories$` 每次订阅现查（购物车表还没推上去的写入），`pushableCount$` 是写入之后
 * 才异步刷新的流，这里一直停在 0（刷新还没赶上）。关掉库之后落库的写入失败。单测可以把 `pushableHistories$` 换掉，
 * 模拟本机的待推查询失败（平台只报错、不发出，流也不结束）。
 */
function fakeRx(table: (entity: unknown) => FakeTable) {
  const cart = () => table('CartItem');
  const starts = new Set<(event: { direction: string }) => void>();
  return {
    addEventListener: (_type: string, listener: (event: { direction: string }) => void) => starts.add(listener),
    removeEventListener: (_type: string, listener: (event: { direction: string }) => void) => starts.delete(listener),
    startPull: () => starts.forEach(listener => listener({ direction: 'pull' })),
    connect: vi.fn<(adapter: string) => Promise<void>>(async () => undefined),
    destroy: vi.fn(async () => {
      for (const entity of ['CartItem', 'MyOrder', 'PendingOperation', 'CartKey']) table(entity).closed = true;
    }),
    entityManager: {
      getRepository: table,
      instantiate: (entity: unknown, data: Fields) => table(entity).record(data)
    },
    getAdapter: async () => ({ getRepository: table }),
    versionManager: {
      pushableCount$: new BehaviorSubject(0),
      pushableHistories$: defer(() => of(Array.from({ length: cart().unpushed }, (_, index) => ({ index })))),
      pullableCount$: new BehaviorSubject(0)
    },
    syncManager: {
      pullRepository: vi.fn(async () => ({ failures: [] as { error?: unknown }[] })),
      pushRepository: vi.fn(async () => {
        cart().unpushed = 0;
        return { rejected: 0, failures: [] as { error?: unknown }[] };
      }),
      pull: vi.fn(async () => ({ failures: [] as { error?: unknown }[] }))
    },
    syncState: fakeSyncState()
  };
}

type UserTables = Record<'CartItem' | 'MyOrder' | 'PendingOperation' | 'CartKey', FakeTable>;

/** 本机磁盘上的用户库：按库名留着，关掉再打开（或删掉）都看得到。 */
const disk = new Map<string, UserTables>();
/** 每次打开用户库得到的实例，按打开的先后。 */
let opened: ReturnType<typeof fakeRx>[] = [];
/** 服务端：已经生成的订单；拉取把它们作为订单副本带回用户库。 */
let serverOrders: { id: string; items: unknown[] }[] = [];
let placeOrder: (order: { id: string; items: unknown[] }) => Promise<CommandResult>;

function tablesOf(name: string): UserTables {
  const existing = disk.get(name);
  if (existing) return existing;
  const tables: UserTables = {
    CartItem: new FakeTable(),
    MyOrder: new FakeTable(),
    PendingOperation: new FakeTable(),
    CartKey: new FakeTable()
  };
  disk.set(name, tables);
  return tables;
}

function openUserDatabase(name: string) {
  const tables = tablesOf(name);
  for (const table of Object.values(tables)) table.closed = false;
  const rx = fakeRx(entity => tables[entity as keyof UserTables]);
  rx.syncManager.pull.mockImplementation(async () => {
    rx.startPull();
    for (const order of serverOrders)
      tables.MyOrder.put({
        id: order.id,
        number: `S-${order.id.slice(0, 4)}`,
        amount: 20,
        status: 'pending',
        note: null,
        items: order.items,
        placedAt: new Date()
      });
    return { failures: [] };
  });
  opened.push(rx);
  return {
    rx,
    entities: { CartItem: 'CartItem', MyOrder: 'MyOrder', PendingOperation: 'PendingOperation', CartKey: 'CartKey' }
  };
}

function fakeSession(signedIn: boolean) {
  const rpc = vi.fn(async (name: string, args?: Record<string, unknown>): Promise<CommandResult> => {
    if (name === 'storefront_cart_key') return { data: CART_KEY, error: null };
    if (name === 'storefront_place_order') return placeOrder(args?.['p_order'] as { id: string; items: unknown[] });
    return { data: null, error: { code: 'PGRST202', message: `unexpected rpc ${name}` } };
  });
  return {
    start: vi.fn(async () =>
      signedIn ?
        { status: 'signed-in', user: { id: USER, email: 'shopper@example.test' }, identity: IDENTITY }
      : { status: 'signed-out', user: null, identity: null }
    ),
    identityChange$: new Subject<void>(),
    databaseName: vi.fn(() => USER_DB),
    client: { rpc, auth: { signInWithOtp: vi.fn() } },
    snapshot: { online: true },
    reconnect: vi.fn(async () => undefined),
    signIn: vi.fn(),
    signOut: vi.fn(async () => undefined),
    dispose: vi.fn()
  };
}

let online = true;
let visitor: ReturnType<typeof fakeRx>;
let catalog: FakeTable;
let session: ReturnType<typeof fakeSession>;
let configResponse: () => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;
let store: Storefront | undefined;

function world(options: { signedIn?: boolean } = {}): void {
  catalog = new FakeTable();
  visitor = fakeRx(() => catalog);
  mocks.createVisitorDatabase.mockReturnValue(visitor);
  session = fakeSession(options.signedIn ?? false);
  mocks.createStorefrontSession.mockReturnValue(session);
}

function newStore(): Storefront {
  store = new Storefront();
  return store;
}

/** 等进行中的那一轮自动同步结束。 */
const settled = (target: Storefront) => vi.waitFor(() => expect(target.sync().running).toBe(false));

/** 一个已登录、购物车里有台灯 ×2 的用户。 */
async function signedInWithLamp(): Promise<{ store: Storefront; tables: UserTables; lampRow: string }> {
  world({ signedIn: true });
  const tables = tablesOf(USER_DB);
  tables.CartKey.put({ id: USER, key: CART_KEY });
  const lampRow = await cartRowId(CART_KEY, LAMP);
  tables.CartItem.put({ id: lampRow, userId: USER, productId: LAMP, quantity: 2 });
  const target = newStore();
  await target.start();
  await settled(target);
  return { store: target, tables, lampRow };
}

const lampLine: CheckoutLine = { productId: LAMP, name: '台灯', unitPrice: 10, quantity: 2 };

/** 平台上报的一条购物车被拒（`SyncRejection`），服务端的消息原文写明是哪一种上限。 */
const rejection = (entityId: string, op: SyncRejection['op'], message: string): SyncRejection => ({
  namespace: 'public',
  entity: 'CartItem',
  entityId,
  op,
  code: '42501',
  reason: 'denied',
  message,
  at: new Date(),
  changeIds: [1]
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  disk.clear();
  opened = [];
  serverOrders = [];
  online = true;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  configResponse = async () => ({ ok: true, status: 200, json: async () => CONFIG });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => configResponse())
  );
  placeOrder = async order => {
    serverOrders.push(order);
    return { data: { status: 'applied', orderId: order.id, number: 'S-1' }, error: null };
  };
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.createUserDatabase.mockImplementation((name: string) => openUserDatabase(name));
  mocks.dropUserDatabase.mockImplementation(async (name: string) => void disk.delete(name));
  mocks.createVisitorSession.mockReturnValue({ start: vi.fn(async () => undefined), client: {} });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  store?.destroy();
  store = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('启动与阶段（ADMIN-US-283）', () => {
  it('按项目命名的访客库兼容旧版支持的自定义库名长度', () => {
    const baseName = '访'.repeat(14);
    const name = visitorDatabaseName(baseName, CONFIG);
    expect(new TextEncoder().encode(`${name}@0_1`).byteLength).toBeLessThanOrEqual(
      SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES
    );
    expect(name).not.toBe(visitorDatabaseName(`${baseName.slice(1)}客`, CONFIG));
  });

  it('回访先读本机商品，慢配置和慢会话都不挡展示；远端用更新的密钥', async () => {
    world({ signedIn: true });
    localStorage.setItem(keys.config, JSON.stringify({ ...CONFIG, supabaseKey: 'old-key' }));
    localStorage.setItem(keys.syncedAt, '1000');
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 12.5 });
    const config = Promise.withResolvers<Awaited<ReturnType<typeof configResponse>>>();
    configResponse = () => config.promise;
    const auth = Promise.withResolvers<Awaited<ReturnType<typeof session.start>>>();
    session.start.mockReturnValueOnce(auth.promise);
    const target = newStore();
    const starting = target.start();
    await vi.waitFor(() => expect(target.products().map(product => product.id)).toEqual([LAMP]));
    expect(target.catalogReady()).toBe(true);
    expect(target.phase()).toBe('starting');
    expect(session.start).not.toHaveBeenCalled();
    expect(visitor.connect.mock.calls).toEqual([['sqlite-wasm']]);
    config.resolve({ ok: true, status: 200, json: async () => CONFIG });
    await vi.waitFor(() => expect(session.start).toHaveBeenCalledOnce());
    expect(target.account()).toBeNull();
    expect(target.products()[0]?.name).toBe('台灯');
    expect(mocks.createStorefrontSession).toHaveBeenCalledWith(CONFIG, appConfig.storagePrefix);
    auth.resolve({ status: 'signed-in', user: { id: USER, email: 'shopper@example.test' }, identity: IDENTITY });
    await starting;
    await settled(target);
    expect(target.account()?.id).toBe(USER);
    expect(mocks.connectStorefrontDevTools.mock.calls[0]).toEqual([visitor]);
    expect(mocks.connectStorefrontDevTools.mock.calls.at(-1)?.[0]).toBe(opened[0]);
    expect(mocks.createVisitorDatabase).toHaveBeenCalledOnce();
    // 访客库带上公开目录的版本清单与共享快照（US-248）
    expect(mocks.createVisitorDatabase.mock.calls[0][3]).toMatchObject({
      manifest: expect.any(Function),
      snapshot: expect.any(Function)
    });
    const client = mocks.createVisitorDatabase.mock.calls[0][2] as () => Promise<unknown>;
    await client();
    expect(mocks.createVisitorSession).toHaveBeenCalledWith(CONFIG, appConfig.storagePrefix);
    expect(fetch).toHaveBeenCalledOnce();
    expect(localStorage.getItem(keys.config)).toBe(JSON.stringify(CONFIG));
  });

  it('本机商品已显示后关闭页面，迟到的配置不会启动会话或同步', async () => {
    world();
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    const config = Promise.withResolvers<Awaited<ReturnType<typeof configResponse>>>();
    configResponse = () => config.promise;
    const target = newStore();
    const starting = target.start();
    await vi.waitFor(() => expect(target.catalogReady()).toBe(true));
    target.destroy();
    config.resolve({ ok: true, status: 200, json: async () => CONFIG });
    await starting;
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 12.5 });
    expect(target.products()).toEqual([]);
    expect(session.start).not.toHaveBeenCalled();
    expect(visitor.syncManager.pullRepository).not.toHaveBeenCalled();
  });

  it('回访时本机查询第一次发出空数组，才确认没有公开商品', async () => {
    world();
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    online = false;
    const rows = new Subject<FakeRecord[]>();
    vi.spyOn(catalog, 'findAll').mockReturnValue(rows);
    const target = newStore();
    await target.start();
    expect(target.catalogReady()).toBe(false);
    rows.next([]);
    expect(target.catalogReady()).toBe(true);
    expect(target.products()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(visitor.syncManager.pullRepository).not.toHaveBeenCalled();
  });

  it('回访时配置无效，停止启动，不用旧库连远端', async () => {
    world();
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    configResponse = async () => ({ ok: true, status: 200, json: async () => ({}) });
    const target = newStore();
    await target.start();
    expect(target.phase()).toBe('misconfigured');
    expect(session.start).not.toHaveBeenCalled();
    expect(visitor.connect).not.toHaveBeenCalledWith('supabase');
  });

  it('回访时服务切换项目，关闭旧访客库并用新项目的库和会话同步商品', async () => {
    world();
    const next = { ...CONFIG, supabaseUrl: 'https://other.example.test' };
    const nextCatalog = new FakeTable();
    const nextVisitor = fakeRx(() => nextCatalog);
    nextVisitor.syncManager.pullRepository.mockImplementation(async () => {
      nextCatalog.put({ id: BULB, name: '灯泡', category: '灯具', price: 5 });
      return { failures: [] };
    });
    mocks.createVisitorDatabase.mockReturnValueOnce(visitor).mockReturnValueOnce(nextVisitor);
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    localStorage.setItem(keys.names, JSON.stringify({ [LAMP]: '台灯' }));
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 12.5 });
    const config = Promise.withResolvers<Awaited<ReturnType<typeof configResponse>>>();
    configResponse = () => config.promise;
    const target = newStore();
    const starting = target.start();
    await vi.waitFor(() => expect(target.products().map(product => product.id)).toEqual([LAMP]));
    config.resolve({ ok: true, status: 200, json: async () => next });
    await starting;
    await settled(target);

    expect(target.phase()).toBe('ready');
    expect(target.products().map(product => product.id)).toEqual([BULB]);
    expect(target.knownNames().has(LAMP)).toBe(false);
    expect(localStorage.getItem(keys.config)).toBe(JSON.stringify(next));
    expect(localStorage.getItem(keys.syncedAt)).toBe('1000');
    expect(localStorage.getItem(keys.names)).toBe(JSON.stringify({ [LAMP]: '台灯' }));
    expect(localStorage.getItem(`${scopedPrefix(next)}.catalog-synced-at`)).toBe(String(target.catalogSyncedAt()));
    expect(visitor.destroy).toHaveBeenCalledOnce();
    expect(visitor.connect).not.toHaveBeenCalledWith('supabase');
    const [name, openedConfig, client] = mocks.createVisitorDatabase.mock.calls[1];
    expect(name).toBe(visitorDatabaseName(appConfig.visitorDbName, next));
    expect(openedConfig).toEqual(next);
    expect(mocks.createStorefrontSession).toHaveBeenCalledWith(next, scopedPrefix(next));
    await (client as () => Promise<unknown>)();
    expect(mocks.createVisitorSession).toHaveBeenCalledWith(next, scopedPrefix(next));
  });

  it('旧配置已被覆盖、固定库却属于别的项目时，恢复同步且不复用旧会话', async () => {
    world();
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    visitor.connect.mockRejectedValueOnce(new AiaoRxIdentityMismatchError('database', 'client', ['old']));
    const nextVisitor = fakeRx(() => new FakeTable());
    mocks.createVisitorDatabase.mockReturnValueOnce(visitor).mockReturnValueOnce(nextVisitor);
    const target = newStore();
    await target.start();
    await settled(target);

    expect(target.phase()).toBe('ready');
    expect(visitor.destroy).toHaveBeenCalledOnce();
    expect(visitor.connect.mock.calls).toEqual([['sqlite-wasm']]);
    expect(nextVisitor.connect.mock.calls).toEqual([['sqlite-wasm'], ['supabase']]);
    expect(mocks.createStorefrontSession).toHaveBeenCalledWith(CONFIG, scopedPrefix());
    expect(localStorage.getItem(keys.legacyScope)).toBe('');
    expect(localStorage.getItem(keys.syncedAt)).toBe('1000');
  });

  it('在线读到公开配置：打开访客库的本地部分、阶段为可用；第一轮自动同步拉取公开商品并记下内容时间', async () => {
    world();
    visitor.syncManager.pullRepository.mockImplementation(async () => {
      catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 12.5 });
      return { failures: [] };
    });
    const target = newStore();
    expect(target.phase()).toBe('starting');
    expect(target.catalogSyncedAt()).toBeNull();
    await target.start();
    expect(target.phase()).toBe('ready');
    expect(visitor.connect).toHaveBeenNthCalledWith(1, 'sqlite-wasm');
    expect(localStorage.getItem(keys.config)).toBe(JSON.stringify(CONFIG));
    await settled(target);
    expect(visitor.connect).toHaveBeenCalledWith('supabase');
    expect(visitor.syncManager.pullRepository).toHaveBeenCalledWith('public', 'PublishedCatalogItem', {
      fetchAll: true
    });
    expect(target.products()).toEqual([{ id: LAMP, name: '台灯', category: '灯具', price: 12.5 }]);
    const syncedAt = target.catalogSyncedAt();
    expect(syncedAt).toEqual(expect.any(Number));
    expect(localStorage.getItem(`${scopedPrefix()}.catalog-synced-at`)).toBe(String(syncedAt));
    expect(target.sync()).toMatchObject({ offline: false, unreachable: false, running: false });
    expect(target.account()).toBeNull();
  });

  it('服务答复了、内容却不是公开配置：阶段为部署没配好，不打开任何库', async () => {
    world();
    configResponse = async () => ({ ok: false, status: 404, json: async () => ({}) });
    const target = newStore();
    await target.start();
    expect(target.phase()).toBe('misconfigured');
    expect(mocks.createVisitorDatabase).not.toHaveBeenCalled();
  });

  it('一轮拉取失败（连不上）：保留已有内容与内容时间，状态为暂时连不上；下一轮成功之后提示消失、内容时间更新（AC#7）', async () => {
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    localStorage.setItem(keys.syncedAt, '1000');
    world();
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 12.5 });
    visitor.syncManager.pullRepository.mockResolvedValueOnce({ failures: [{ error: new Error('fetch failed') }] });
    const target = newStore();
    await target.start();
    await settled(target);
    expect(target.sync()).toMatchObject({ offline: false, unreachable: true });
    expect(target.catalogSyncedAt()).toBe(1000);
    expect(target.products().map(product => product.name)).toEqual(['台灯']);
    expect(target.phase()).toBe('ready');
    // 远端连不上（连接本身抛错）同样只是暂时连不上
    visitor.connect.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    window.dispatchEvent(new Event('online'));
    await settled(target);
    expect(target.sync().unreachable).toBe(true);
    window.dispatchEvent(new Event('online'));
    await settled(target);
    expect(target.sync().unreachable).toBe(false);
    expect(target.catalogSyncedAt()).toBeGreaterThan(1000);
  });

  it('首次打开又离线：阶段为首次打开需要联网；联网恢复之后自动重新启动，不用刷新页面（AC#5）', async () => {
    world();
    online = false;
    const target = newStore();
    await target.start();
    expect(target.phase()).toBe('first-open-offline');
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.createVisitorDatabase).not.toHaveBeenCalled();
    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(target.phase()).toBe('ready'));
    await settled(target);
    expect(mocks.createVisitorDatabase).toHaveBeenCalledTimes(1);
    expect(target.catalogSyncedAt()).toEqual(expect.any(Number));
  });

  it('首次打开时在线却连不上服务：每个定时周期重试启动，连上之后照常载入（AC#5、AC#7）', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    world();
    configResponse = async () => Promise.reject(new TypeError('Failed to fetch'));
    const target = newStore();
    await target.start();
    expect(target.phase()).toBe('first-open-offline');
    configResponse = async () => ({ ok: true, status: 200, json: async () => CONFIG });
    await vi.advanceTimersByTimeAsync(appConfig.syncIntervalSeconds * 1000);
    await vi.waitFor(() => expect(target.phase()).toBe('ready'));
    expect(mocks.createVisitorDatabase).toHaveBeenCalledTimes(1);
  });

  it('页面卸载之后不再重试启动', async () => {
    world();
    online = false;
    const target = newStore();
    await target.start();
    target.destroy();
    online = true;
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
    expect(target.phase()).toBe('first-open-offline');
  });
});

describe('登录之前点了加入购物车（ADMIN-US-285 AC#1）', () => {
  it('访客加入：记下这件商品、要求先登录；登录（整页重新载入）之后自动加入', async () => {
    const pendingAdd = `${scopedPrefix()}.pending-add`;
    world();
    const visitorStore = newStore();
    await visitorStore.start();
    expect(await visitorStore.addToCart(LAMP)).toBe('sign-in');
    expect(sessionStorage.getItem(pendingAdd)).toBe(LAMP);
    visitorStore.destroy();
    world({ signedIn: true });
    tablesOf(USER_DB).CartKey.put({ id: USER, key: CART_KEY });
    const target = newStore();
    await target.start();
    const row = await cartRowId(CART_KEY, LAMP);
    await vi.waitFor(() => expect(tablesOf(USER_DB).CartItem.get(row)).toMatchObject({ productId: LAMP, quantity: 1 }));
    expect(sessionStorage.getItem(pendingAdd)).toBeNull();
  });
});

describe('别的设备的改动经实时通知自动出现（ADMIN-US-285 AC#3）', () => {
  it('纯实时提示只读用户库，覆盖购物车与订单，公开目录的同步时间不变', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const catalogTime = target.catalogSyncedAt();
    const fullTime = target.sync().lastSuccessAt;
    const pushes = user.syncManager.pushRepository.mock.calls.length;
    user.versionManager.pullableCount$.next(1);
    user.versionManager.pullableCount$.next(2);
    await vi.waitFor(() => expect(user.syncManager.pull).toHaveBeenCalledTimes(2));
    await settled(target);
    expect(visitor.syncManager.pullRepository).toHaveBeenCalledTimes(1);
    expect(user.syncManager.pushRepository).toHaveBeenCalledTimes(pushes);
    expect(target.catalogSyncedAt()).toBe(catalogTime);
    expect(target.sync().lastSuccessAt).toBe(fullTime);
  });

  it('待拉数涨了（个人分区私有频道的通知）：不等定时立即同步一轮，推送购物车、拉取个人分区；待拉数回落不触发', async () => {
    // 定时换成假的、从不推进：这一轮只能由通知触发
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store: target } = await signedInWithLamp();
    tablesOf(USER_DB).CartItem.unpushed = 1;
    const [user] = opened;
    const rounds = () => user.syncManager.pull.mock.calls.length;
    expect(rounds()).toBe(1);
    const pushes = user.syncManager.pushRepository.mock.calls.length;

    user.versionManager.pullableCount$.next(1);
    await vi.waitFor(() => expect(rounds()).toBe(2));
    await settled(target);
    expect(user.syncManager.pushRepository).toHaveBeenCalledTimes(pushes + 1);
    expect(user.syncManager.pushRepository).toHaveBeenLastCalledWith('public', 'CartItem', {
      includeRelated: false,
      conditional: true
    });
    expect(user.syncManager.pull).toHaveBeenLastCalledWith({ fetchAll: true });
    expect(visitor.syncManager.pullRepository).toHaveBeenCalledTimes(2);

    // 拉取之后待拉数归零：不算新的通知
    user.versionManager.pullableCount$.next(0);
    await Promise.resolve();
    expect(target.sync().running).toBe(false);
    expect(rounds()).toBe(2);
    // 下一条通知照常触发
    user.versionManager.pullableCount$.next(1);
    await vi.waitFor(() => expect(rounds()).toBe(3));
    await settled(target);
  });
});

describe('两台设备离线各改同一行，数量取后改的那一次（ADMIN-US-285 AC#4）', () => {
  it('一轮先条件推送购物车（平台先拉取、按编辑时刻取舍本机还没推上去的改动，US-247），再提交待提交的下单，最后拉取个人分区', async () => {
    const { store: target } = await signedInWithLamp();
    tablesOf(USER_DB).CartItem.unpushed = 1;
    const [user] = opened;
    await target.checkout([lampLine]);
    const placed = session.client.rpc.mock.calls.findIndex(([name]) => name === 'storefront_place_order');
    expect(placed).toBeGreaterThanOrEqual(0);
    expect(user.syncManager.pushRepository).toHaveBeenLastCalledWith('public', 'CartItem', {
      includeRelated: false,
      conditional: true
    });
    expect(user.syncManager.pull).toHaveBeenLastCalledWith({ fetchAll: true });
    const last = (order: readonly number[]) => order.at(-1)!;
    const steps = [
      last(user.syncManager.pushRepository.mock.invocationCallOrder),
      session.client.rpc.mock.invocationCallOrder[placed]!,
      last(user.syncManager.pull.mock.invocationCallOrder)
    ];
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('推送购物车时平台先拉取就连不上：购物车有没推上去的改动，这一轮不提交订单，状态为暂时连不上；下一轮照常', async () => {
    const { store: target, tables } = await signedInWithLamp();
    const [user] = opened;
    const pushes = user.syncManager.pushRepository.mock.calls.length;
    tables.CartItem.unpushed = 1;
    user.syncManager.pushRepository.mockResolvedValueOnce({
      rejected: 0,
      failures: [{ error: new Error('fetch failed') }]
    });
    await target.checkout([lampLine]);
    await settled(target);
    expect(user.syncManager.pushRepository).toHaveBeenCalledTimes(pushes + 1);
    expect(session.client.rpc.mock.calls.filter(([name]) => name === 'storefront_place_order')).toHaveLength(0);
    expect(target.operations().map(item => item.state)).toEqual(['queued']);
    expect(target.sync().unreachable).toBe(true);
    // 下一轮推送成功：推送之后提交
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(user.syncManager.pushRepository).toHaveBeenCalledTimes(pushes + 2));
    await settled(target);
    expect(serverOrders).toHaveLength(1);
    expect(target.sync().unreachable).toBe(false);
  });
});

describe('购物车的改动被服务端按记录拒绝：每处给一句写明是哪一件、什么原因的提示（ADMIN-US-285 AC#7、AC#18）', () => {
  /** 实时通知（待拉数涨了）触发一轮自动同步。 */
  let pending = 0;
  const notifyRound = (user: ReturnType<typeof fakeRx>) => user.versionManager.pullableCount$.next(++pending);
  beforeEach(() => {
    pending = 0;
  });

  it('一轮已经开始、正在推送购物车时加入的商品赶上了这一轮的推送、因行数上限被拒：提示写明是哪一件商品，本机回到云端的状态（AC#7）', async () => {
    const { store: target, tables } = await signedInWithLamp();
    catalog.put({ id: BULB, name: '灯泡', category: '灯具', price: 5 });
    tablesOf(USER_DB).CartItem.unpushed = 1;
    const [user] = opened;
    const bulbRow = await cartRowId(CART_KEY, BULB);
    const pushes = user.syncManager.pushRepository.mock.calls.length;
    // 这一轮推送购物车停在半路（平台先拉取的网络往返），用户这时加入灯泡、写入落库；
    // 平台：灯泡这一行赶上了这一轮的推送，被服务端按记录拒绝；新增的行在云端没有，本机移除；被拒清单随推送上报
    let release = () => undefined as void;
    const pushing = new Promise<void>(resolve => (release = resolve));
    user.syncManager.pushRepository.mockImplementationOnce(async () => {
      await pushing;
      tables.CartItem.unpushed = 0;
      tables.CartItem.drop(bulbRow);
      user.syncState.reportRejections([rejection(bulbRow, 'INSERT', 'cart can hold at most 1 items')]);
      return { rejected: 1, failures: [] };
    });
    notifyRound(user);
    await vi.waitFor(() => expect(user.syncManager.pushRepository).toHaveBeenCalledTimes(pushes + 1));
    expect(await target.addToCart(BULB)).toBe('added');
    release();
    await vi.waitFor(() => expect(target.notices()).toHaveLength(1));
    expect(target.notices().map(item => item.notice)).toEqual([
      { key: 'notice.cart.rows', params: { name: '灯泡', limit: 1 } }
    ]);
    expect(target.cartRows().map(row => row.productId)).toEqual([LAMP]);
  });

  it('被拒在这一轮购物车同步的哪一步上报都给提示：推送里平台先拉取那一步上报、推送的结果没数到的也给，每处只给一次，下一轮不重复（AC#18）', async () => {
    const { store: target, lampRow } = await signedInWithLamp();
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 10 });
    tablesOf(USER_DB).CartItem.unpushed = 1;
    const [user] = opened;
    user.syncManager.pushRepository.mockImplementationOnce(async () => {
      user.syncState.reportRejections([rejection(lampRow, 'UPDATE', 'cart writes are limited to 60 per minute')]);
      return { rejected: 0, failures: [] };
    });
    const rounds = user.syncManager.pull.mock.calls.length;
    notifyRound(user);
    await vi.waitFor(() => expect(user.syncManager.pull).toHaveBeenCalledTimes(rounds + 1));
    await settled(target);
    expect(target.notices().map(item => item.notice)).toEqual([
      { key: 'notice.cart.rate', params: { name: '台灯', limit: 60 } }
    ]);
    // 下一轮没有新的被拒：平台的被拒清单还是上一轮那一份，不再提示
    notifyRound(user);
    await vi.waitFor(() => expect(user.syncManager.pull).toHaveBeenCalledTimes(rounds + 2));
    await settled(target);
    expect(target.notices()).toHaveLength(1);
  });
});

describe('本机的待推清单读不出来：一轮同步与退出都不一直等下去', () => {
  /**
   * 本机的待推查询失败时平台的 `pushableHistories$`：只报错、不发出，流也不结束（一直等到别的写入触发重查）。
   *
   * @returns 订阅了几次
   */
  function stuckPushable(user: ReturnType<typeof fakeRx>): { count: number } {
    const reads = { count: 0 };
    user.versionManager.pushableHistories$ = defer(() => {
      reads.count++;
      return NEVER;
    });
    return reads;
  }

  it('推送失败、待推清单迟迟读不出来：按购物车还有没推上去的改动处理，不提交订单；这一轮照常结束、状态为暂时连不上', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const reads = stuckPushable(user);
    const pulls = user.syncManager.pull.mock.calls.length;
    user.syncManager.pushRepository.mockResolvedValueOnce({
      rejected: 0,
      failures: [{ error: new Error('fetch failed') }]
    });
    const checkout = target.checkout([lampLine]);
    await vi.waitFor(() => expect(reads.count).toBe(1));
    await vi.advanceTimersByTimeAsync(UNPUSHED_READ_TIMEOUT_MS);
    await settled(target);
    await checkout;
    expect(session.client.rpc.mock.calls.filter(([name]) => name === 'storefront_place_order')).toHaveLength(0);
    expect(target.operations().map(item => item.state)).toEqual(['queued']);
    expect(target.sync().unreachable).toBe(true);
    // 这一轮其余的步骤照常：个人分区照样拉取
    expect(user.syncManager.pull).toHaveBeenCalledTimes(pulls + 1);
  });

  it('退出前待推清单迟迟读不出来：不一直等，要确认、写明没能确认购物车的修改是否都已同步', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store: target } = await signedInWithLamp();
    const reads = stuckPushable(opened[0]);
    const check = target.logoutCheck();
    await vi.waitFor(() => expect(reads.count).toBe(1));
    await vi.advanceTimersByTimeAsync(UNPUSHED_READ_TIMEOUT_MS);
    await vi.waitFor(() => expect(reads.count).toBe(2));
    await vi.advanceTimersByTimeAsync(UNPUSHED_READ_TIMEOUT_MS);
    await expect(check).resolves.toEqual({ cartChanges: null, checkouts: 0, cancels: 0 });
  });

  it('退出前现查待推清单出错：同样要确认，不让退出报错', async () => {
    const { store: target } = await signedInWithLamp();
    opened[0].versionManager.pushableHistories$ = throwError(() => new Error('local query failed'));
    await expect(target.logoutCheck()).resolves.toEqual({ cartChanges: null, checkouts: 0, cancels: 0 });
  });
});

describe('进了待提交订单的商品提交前不能改（ADMIN-US-286 AC#15）', () => {
  it('离线结算了台灯：台灯不能再加、改数量或移除；别的商品照常', async () => {
    online = false;
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    const { store: target, tables, lampRow } = await signedInWithLamp();
    await target.checkout([lampLine]);
    expect(target.operations().map(item => item.state)).toEqual(['queued']);
    expect([...target.checkoutProducts()]).toEqual([LAMP]);

    expect(await target.addToCart(LAMP)).toBe('pending-order');
    await target.setQuantity(lampRow, 5);
    await target.removeLine(lampRow);
    expect(tables.CartItem.get(lampRow)?.['quantity']).toBe(2);

    expect(await target.addToCart(BULB)).toBe('added');
    const bulbRow = await cartRowId(CART_KEY, BULB);
    await target.setQuantity(bulbRow, 4);
    expect(tables.CartItem.get(bulbRow)?.['quantity']).toBe(4);
    await target.removeLine(bulbRow);
    expect(tables.CartItem.get(bulbRow)).toBeUndefined();
    expect(target.checkoutProducts().has(BULB)).toBe(false);
  });

  it('订单生效、副本拉回来之后台灯又能加入', async () => {
    const { store: target, tables } = await signedInWithLamp();
    tables.CartItem.rows().forEach(row => void row.remove());
    await target.checkout([lampLine]);
    expect(target.operations()).toEqual([]);
    expect(target.checkoutProducts().size).toBe(0);
    expect(await target.addToCart(LAMP)).toBe('added');
  });
});

describe('结算的回执丢了（ADMIN-US-286 AC#9）', () => {
  it('服务端已经生成订单、回执没拿到：拉回订单副本之后这次结算即告完成，不再重提，退出时不算待提交', async () => {
    const { store: target } = await signedInWithLamp();
    placeOrder = async order => {
      serverOrders.push(order);
      return { data: null, error: { message: 'TypeError: Failed to fetch' } };
    };
    await target.checkout([lampLine]);
    const rpc = session.client.rpc;
    expect(rpc.mock.calls.filter(([name]) => name === 'storefront_place_order')).toHaveLength(1);
    expect(serverOrders).toHaveLength(1);
    expect(target.operations()).toEqual([]);
    expect(target.orders().map(order => [order.id, order.status])).toEqual([[serverOrders[0].id, 'pending']]);
    expect(target.checkoutProducts().size).toBe(0);
    expect(await target.logoutCheck()).toBeNull();
    expect(rpc.mock.calls.filter(([name]) => name === 'storefront_place_order')).toHaveLength(1);
    expect(target.sync().unreachable).toBe(false);
  });

  it('回执丢了、订单副本也还没拉回来：仍排着，下一轮重提同一个订单标识', async () => {
    const { store: target } = await signedInWithLamp();
    let attempts = 0;
    placeOrder = async order => {
      attempts++;
      if (attempts === 1) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
      serverOrders.push(order);
      return { data: { status: 'applied', orderId: order.id, number: 'S-1' }, error: null };
    };
    await target.checkout([lampLine]);
    expect(target.operations().map(item => item.state)).toEqual(['queued']);
    expect(await target.logoutCheck()).toBeNull();
    expect(attempts).toBe(2);
    expect(target.operations()).toEqual([]);
    expect(target.orders()).toHaveLength(1);
  });
});

describe('退出（ADMIN-US-285 AC#9）', () => {
  it('离线改了数量、紧接着点退出（改动还在写入）：等它落库之后现数，要确认、写明 1 项购物车修改会丢失', async () => {
    online = false;
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    const { store: target, tables, lampRow } = await signedInWithLamp();
    // 页面不等这次改动写完（数量框的事件里是 void store.setQuantity(...)）
    void target.setQuantity(lampRow, 5);
    expect(await target.logoutCheck()).toEqual({ cartChanges: 1, checkouts: 0, cancels: 0 });
    expect(tables.CartItem.get(lampRow)?.['quantity']).toBe(5);
  });

  it('离线结算、紧接着点退出：等这次结算记进本机之后再数，写明 1 项待提交的下单会丢失', async () => {
    online = false;
    localStorage.setItem(keys.config, JSON.stringify(CONFIG));
    const { store: target } = await signedInWithLamp();
    void target.checkout([lampLine]);
    expect(await target.logoutCheck()).toEqual({ cartChanges: 0, checkouts: 1, cancels: 0 });
  });

  it('退出（确认之后）时还有改动在写入：等它写完再删用户库，改动不会写进已经关掉的库', async () => {
    const { store: target } = await signedInWithLamp();
    const added = target.addToCart(BULB);
    expect(await target.logout()).toBe(true);
    await expect(added).resolves.toBe('added');
    expect(disk.has(USER_DB)).toBe(false);
  });

  it('删掉此设备上这个账号的用户库之后再退出登录', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    expect(await target.logout()).toBe(true);
    expect(user.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.dropUserDatabase).toHaveBeenCalledWith(USER_DB, IDENTITY);
    expect(disk.has(USER_DB)).toBe(false);
    expect(mocks.connectStorefrontDevTools.mock.calls.at(-1)?.[0]).toBe(visitor);
    expect(session.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.dropUserDatabase.mock.invocationCallOrder[0]).toBeLessThan(
      session.signOut.mock.invocationCallOrder[0]
    );
  });

  it('用户库删不掉：不退出登录，重新打开这个库、页面照旧可用，给一句「退出没有完成」', async () => {
    const { store: target, lampRow } = await signedInWithLamp();
    mocks.dropUserDatabase.mockRejectedValueOnce(new Error('The database is in use by another tab.'));
    expect(await target.logout()).toBe(false);
    expect(session.signOut).not.toHaveBeenCalled();
    expect(target.notices().map(item => item.notice)).toEqual([{ key: 'logout.failed' }]);
    expect(target.account()).toEqual({ id: USER, email: 'shopper@example.test' });
    expect(opened).toHaveLength(2);
    expect(mocks.connectStorefrontDevTools.mock.calls.at(-1)?.[0]).toBe(opened[1]);
    expect(opened[1].connect).toHaveBeenCalledWith('sqlite-wasm');
    expect(target.cartRows().map(row => [row.id, row.quantity])).toEqual([[lampRow, 2]]);
    expect(await target.addToCart(LAMP)).toBe('added');
    expect(tablesOf(USER_DB).CartItem.get(lampRow)?.['quantity']).toBe(3);
    // 再试一次就能退出
    expect(await target.logout()).toBe(true);
    expect(session.signOut).toHaveBeenCalledTimes(1);
  });
});

describe('只改了购物车时这一轮只同步购物车（ADMIN-US-288）', () => {
  /** 本机改动去抖是真的 800 ms：等这一轮的第一步出现，再等它跑完。 */
  const debounced = { timeout: 3_000 };

  /** 各个同步入口到现在被调了几次。 */
  function calls(user: ReturnType<typeof fakeRx>) {
    return {
      catalog: visitor.syncManager.pullRepository.mock.calls.length,
      cartPulls: user.syncManager.pullRepository.mock.calls.length,
      pushes: user.syncManager.pushRepository.mock.calls.length,
      fullPulls: user.syncManager.pull.mock.calls.length,
      orders: session.client.rpc.mock.calls.filter(([name]) => name === 'storefront_place_order').length
    };
  }

  /** 数本机的待推清单被现查了几次（行为不变）。 */
  function countPushableReads(user: ReturnType<typeof fakeRx>): { count: number } {
    const reads = { count: 0 };
    const original = user.versionManager.pushableHistories$;
    user.versionManager.pushableHistories$ = defer(() => {
      reads.count++;
      return original;
    });
    return reads;
  }

  it('加入一件商品、去抖到点：条件推送购物车（先拉后推由平台保证，US-247）、再拉购物车对账；不拉公开商品与个人分区、不提交订单，内容时间不变（AC#1）', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const syncedAt = target.catalogSyncedAt();
    const before = calls(user);
    expect(await target.addToCart(BULB)).toBe('added');
    await vi.waitFor(() => expect(calls(user).cartPulls).toBe(before.cartPulls + 1), debounced);
    await settled(target);
    expect(calls(user)).toEqual({ ...before, cartPulls: before.cartPulls + 1, pushes: before.pushes + 1 });
    expect(user.syncManager.pushRepository.mock.calls.at(-1)).toEqual([
      'public',
      'CartItem',
      { includeRelated: false, conditional: true }
    ]);
    expect(user.syncManager.pullRepository.mock.calls.slice(before.cartPulls)).toEqual([
      ['public', 'CartItem', { fetchAll: true }]
    ]);
    const push = user.syncManager.pushRepository.mock.invocationCallOrder.at(-1)!;
    const pullAfter = user.syncManager.pullRepository.mock.invocationCallOrder.at(-1)!;
    expect(push).toBeLessThan(pullAfter);
    expect(target.catalogSyncedAt()).toBe(syncedAt);
    expect(target.sync()).toMatchObject({ running: false, offline: false, unreachable: false });
  });

  it.each(['queued', 'applied'] as const)(
    '本机有一条 %s 的下单（另一个标签页刚记下）：改购物车之后走完整一轮，提交并在拉回订单副本之后结清（AC#2）',
    async state => {
      const { store: target, tables } = await signedInWithLamp();
      const [user] = opened;
      const orderId = crypto.randomUUID();
      if (state === 'applied') serverOrders.push({ id: orderId, items: [lampLine] });
      tables.PendingOperation.putUnseen({
        kind: 'checkout',
        state,
        orderId,
        key: orderId,
        initiator: USER,
        queuedAt: Date.now(),
        lines: [lampLine],
        reason: null,
        reasonText: null,
        productId: null,
        limit: null,
        number: state === 'applied' ? 'S-1' : null
      });
      // 页面的信号还没看到这一条：这一轮要现查用户库
      expect(target.operations()).toEqual([]);
      const before = calls(user);
      expect(await target.addToCart(BULB)).toBe('added');
      await vi.waitFor(() => expect(calls(user).fullPulls).toBe(before.fullPulls + 1), debounced);
      await settled(target);
      expect(calls(user)).toMatchObject({
        catalog: before.catalog + 1,
        orders: before.orders + (state === 'queued' ? 1 : 0)
      });
      expect(serverOrders.map(order => order.id)).toEqual([orderId]);
      expect(tables.PendingOperation.rows()).toEqual([]);
      expect(target.orders().map(order => order.id)).toEqual([orderId]);
    }
  );

  it('上一轮暂时连不上：改购物车之后走完整一轮，成功之后提示消失、内容时间更新（AC#3）', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    visitor.syncManager.pullRepository.mockResolvedValueOnce({ failures: [{ error: new Error('fetch failed') }] });
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(target.sync().unreachable).toBe(true));
    await settled(target);
    const syncedAt = target.catalogSyncedAt()!;
    const before = calls(user);
    expect(await target.addToCart(BULB)).toBe('added');
    await vi.waitFor(() => expect(calls(user).fullPulls).toBe(before.fullPulls + 1), debounced);
    await settled(target);
    expect(calls(user).catalog).toBe(before.catalog + 1);
    expect(target.sync().unreachable).toBe(false);
    expect(target.catalogSyncedAt()).toBeGreaterThan(syncedAt);
  });

  it('购物车这一轮推送失败：状态为暂时连不上、内容时间不变，不拉个人分区；下一次改购物车走完整一轮（AC#4）', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const syncedAt = target.catalogSyncedAt();
    user.syncManager.pushRepository.mockResolvedValueOnce({
      rejected: 0,
      failures: [{ error: new TypeError('Failed to fetch') }]
    });
    const before = calls(user);
    expect(await target.addToCart(BULB)).toBe('added');
    await vi.waitFor(() => expect(target.sync().unreachable).toBe(true), debounced);
    await settled(target);
    expect(calls(user)).toMatchObject({
      catalog: before.catalog,
      fullPulls: before.fullPulls,
      pushes: before.pushes + 1
    });
    expect(target.catalogSyncedAt()).toBe(syncedAt);
    expect(await target.addToCart(BULB)).toBe('added');
    await vi.waitFor(() => expect(calls(user).fullPulls).toBe(before.fullPulls + 1), debounced);
    await settled(target);
    expect(calls(user).catalog).toBe(before.catalog + 1);
    expect(target.sync().unreachable).toBe(false);
  });

  it('结算回执前的通知由本轮完整拉取消化，空购物车待推清单不产生推送', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const before = calls(user);
    const place = placeOrder;
    placeOrder = async order => {
      user.versionManager.pullableCount$.next(2);
      return place(order);
    };
    await target.checkout([lampLine]);
    await settled(target);
    expect(calls(user)).toEqual({
      ...before,
      catalog: before.catalog + 1,
      fullPulls: before.fullPulls + 1,
      orders: before.orders + 1
    });
    expect(target.orders()).toHaveLength(1);
  });

  it('入口核对期间收到的通知由即将开始的完整拉取覆盖', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const before = calls(user);
    user.syncManager.pull.mockImplementationOnce(async () => {
      user.versionManager.pullableCount$.next(1);
      user.startPull();
      return { failures: [] };
    });
    await target.checkout([lampLine]);
    await settled(target);
    expect(calls(user).fullPulls).toBe(before.fullPulls + 1);
    expect(calls(user).catalog).toBe(before.catalog + 1);
  });

  it('最终拉取期间的通知仍补跑一次', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const before = calls(user);
    user.syncManager.pull.mockImplementationOnce(async () => {
      user.startPull();
      user.versionManager.pullableCount$.next(1);
      return { failures: [] };
    });
    await target.checkout([lampLine]);
    await vi.waitFor(() => expect(calls(user).fullPulls).toBe(before.fullPulls + 2));
    await settled(target);
  });

  it('一轮进行中先后来了实时通知与联网恢复：补跑一轮完整同步，会话离线时先重连（AC#5）', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    let release = () => undefined as void;
    const gate = new Promise<void>(resolve => (release = resolve));
    visitor.syncManager.pullRepository.mockImplementationOnce(async () => {
      await gate;
      return { failures: [] };
    });
    const before = calls(user);
    user.versionManager.pullableCount$.next(1);
    await vi.waitFor(() => expect(calls(user).fullPulls).toBe(before.fullPulls + 1));
    session.snapshot.online = false;
    user.versionManager.pullableCount$.next(2);
    window.dispatchEvent(new Event('online'));
    release();
    await vi.waitFor(() => expect(calls(user).catalog).toBe(before.catalog + 1));
    await settled(target);
    expect(session.reconnect).toHaveBeenCalledTimes(1);
    expect(calls(user).fullPulls).toBeGreaterThanOrEqual(before.fullPulls + 2);
    expect(calls(user).catalog).toBe(before.catalog + 1);
  });

  it('加入一件商品、紧接着在线结算：结算那一轮完整同步、先推上购物车再提交；去抖到点时没有可推的改动，这一轮不发同步请求（AC#6）', async () => {
    const { store: target } = await signedInWithLamp();
    const [user] = opened;
    const reads = countPushableReads(user);
    const before = calls(user);
    expect(await target.addToCart(BULB)).toBe('added');
    await target.checkout([lampLine]);
    const checkedOut = calls(user);
    expect(checkedOut).toMatchObject({
      catalog: before.catalog + 1,
      pushes: before.pushes + 1,
      fullPulls: before.fullPulls + 1,
      orders: before.orders + 1
    });
    const pushed = user.syncManager.pushRepository.mock.invocationCallOrder.at(-1)!;
    const placed = session.client.rpc.mock.calls.findIndex(([name]) => name === 'storefront_place_order');
    expect(pushed).toBeLessThan(session.client.rpc.mock.invocationCallOrder[placed]!);
    const readsBefore = reads.count;
    await vi.waitFor(() => expect(reads.count).toBe(readsBefore + 1), debounced);
    await settled(target);
    expect(calls(user)).toEqual(checkedOut);
    expect(target.sync().unreachable).toBe(false);
  });

  it('购物车这一轮里被服务端按记录拒绝的改动照常给一句写明是哪一件、什么原因的提示（AC#7）', async () => {
    const { store: target, tables, lampRow } = await signedInWithLamp();
    catalog.put({ id: LAMP, name: '台灯', category: '灯具', price: 10 });
    const [user] = opened;
    user.syncManager.pushRepository.mockImplementationOnce(async () => {
      tables.CartItem.unpushed = 0;
      user.syncState.reportRejections([rejection(lampRow, 'UPDATE', 'cart writes are limited to 60 per minute')]);
      return { rejected: 1, failures: [] };
    });
    const before = calls(user);
    await target.setQuantity(lampRow, 3);
    await vi.waitFor(() => expect(target.notices()).toHaveLength(1), debounced);
    await settled(target);
    expect(target.notices().map(item => item.notice)).toEqual([
      { key: 'notice.cart.rate', params: { name: '台灯', limit: 60 } }
    ]);
    expect(calls(user)).toMatchObject({ catalog: before.catalog, fullPulls: before.fullPulls });
  });
});
