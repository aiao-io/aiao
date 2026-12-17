import {
  AiaoRx,
  cloneEntityClasses,
  RX_ANONYMOUS_SUBJECT,
  sha256Hex,
  SyncType,
  type AiaoRxIdentity,
  type EntitySyncOverride,
  type EntityType
} from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { AiaoRxAdapterSupabase, type SupabasePublicSnapshotSource } from '@aiao/rx-adapter-supabase';
import type { SupabaseSession } from '@aiao/rx-adapter-supabase/session';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { CartItem, CartKey, MyOrder, PendingOperation, PublishedCatalogItem } from '../model/entities';
import { supabaseScope, type PublicConfig } from './public-config';

/** 本地适配器：sqlite-wasm 主线程 + IndexedDB，与管理端的工作台副本相同。 */
export const LOCAL_ADAPTER = 'sqlite-wasm';
/** 远端适配器：Supabase 的日志同步。 */
export const REMOTE_ADAPTER = 'supabase';

const local = { adapter: LOCAL_ADAPTER };
const remote = { adapter: REMOTE_ADAPTER };

/** 会话层持有的 Supabase 客户端：适配器与应用自己的 RPC 调用都用它。 */
export type SessionClient = SupabaseSession['client'];
/** 经日志同步的实体：拉取（只读副本）与推送（购物车）都走它；服务端按分区给数据。 */
const synced = (entity: EntityType): EntitySyncOverride => ({ entity, sync: { type: SyncType.Full, local, remote } });
/** 只在本机的实体：显式写只存本地（继承库级的 None + 两端会被判成全量同步）。 */
const localOnly = (entity: EntityType): EntitySyncOverride => ({ entity, sync: { type: SyncType.None, local } });

const visitorIdentity = (config: PublicConfig): AiaoRxIdentity => ({
  scope: supabaseScope(config),
  subject: RX_ANONYMOUS_SUBJECT
});

/** 按配置库名和项目 origin 分配固定长度的本机库名，满足 SQLite IndexedDB 的字节上限。 */
export function visitorDatabaseName(baseName: string, config: PublicConfig): string {
  const key = new TextEncoder().encode(JSON.stringify([baseName, supabaseScope(config)]));
  return `storefront-visitor-${sha256Hex(key).slice(0, 20)}`;
}

/** sqlite-wasm 的 wasm 地址：构建把它拷到站点下的 `sqlite-wasm/`（project.json 的 assets），按页面的 base 解析。 */
const wasmUrl = (): string => new URL('sqlite-wasm/wa-sqlite-async.wasm', document.baseURI).href;

function withLocalAdapter(rx: AiaoRx): AiaoRx {
  return rx.adapter(LOCAL_ADAPTER, db => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl: wasmUrl() }));
}

/**
 * 远端适配器：主干批读（`public` 或本人分区），不做连接时的 RLS 自检。
 *
 * @remarks
 * 自检每次连接各花一次请求，只确认表开着行级安全、不看策略内容；部署由安装步骤保证并核对：`install` 装完自动跑
 * `verify-install`，逐表比对行级安全开关与策略（ADMIN-US-281）。管理端的订单库同样不做自检。
 */
function withRemoteAdapter(
  rx: AiaoRx,
  client: () => Promise<SessionClient>,
  bucketExchange: 'public' | 'user',
  publicSnapshot?: SupabasePublicSnapshotSource
): AiaoRx {
  return rx.adapter(
    REMOTE_ADAPTER,
    async db =>
      new AiaoRxAdapterSupabase(db, {
        client: await client(),
        bucketExchange,
        rlsCheck: false,
        ...(publicSnapshot ? { publicSnapshot } : {})
      })
  );
}

/**
 * 访客库（ADMIN-US-283）：不绑定账号的只读本机库，只登记公开商品这一个只读实体，经 `public` 分区同步。
 *
 * @remarks
 * 访客与登录的用户看到的公开商品都来自这个库。它用一个没有会话的 Supabase 客户端（访客会话层的客户端，公开配置里的地址与公开密钥），
 * 身份是匿名主体（`anon`），不保存也不刷新令牌；登录与否都不会让它换身份。访客加入不了私有频道，没有实时通知，靠自动同步的时机拉取。
 * 尚未连接：调用方先连本地适配器（离线可看），远端在自动同步时再连。
 *
 * @param name - 这个项目的本机库名
 * @param config - 公开配置
 * @param anonClient - 取没有会话的客户端（只在连远端时调用）
 * @param publicSnapshot - 公开目录的版本清单与共享快照（US-248）：平台先看清单，本机已是最新就不发请求，第一次打开取共享快照
 * @returns 尚未连接的访客库
 */
export function createVisitorDatabase(
  name: string,
  config: PublicConfig,
  anonClient: () => Promise<SessionClient>,
  publicSnapshot: SupabasePublicSnapshotSource
): AiaoRx {
  const rx = new AiaoRx({
    dbName: name,
    identity: visitorIdentity(config),
    entities: [PublishedCatalogItem],
    sync: { type: SyncType.None, local, remote },
    syncOverrides: [synced(PublishedCatalogItem)]
  });
  rx.use(aiaoRxPluginHistory).use(aiaoRxPluginSync);
  return withRemoteAdapter(withLocalAdapter(rx), anonClient, 'public', publicSnapshot);
}

/** 用户库登记的实体（每个实例一份克隆：同一个实体类不能注册到两个 AiaoRx 实例，退出时删库要另建一个实例）。 */
export interface UserEntities {
  readonly CartItem: typeof CartItem;
  readonly MyOrder: typeof MyOrder;
  readonly PendingOperation: typeof PendingOperation;
  readonly CartKey: typeof CartKey;
}

/** 用户库与它登记的实体类。 */
export interface UserDatabase {
  readonly rx: AiaoRx;
  readonly entities: UserEntities;
}

/**
 * 用户库（ADMIN-US-285、ADMIN-US-286）：按身份建的本机库，库名带账号身份的摘要，换一个账号就是另一个库。
 *
 * @remarks
 * - 购物车（可写）与订单副本（只读）经日志同步，服务端只给本人的个人分区 `user:<用户>`；
 * - 待提交的下单与取消、购物车密钥只在本机；
 * - 库绑定这个身份（平台 US-035）：换了账号就打不开；写入人取 `context.userId`，推送时服务端核对它就是调用者；
 * - 远端用会话层持有的那一个 Supabase 客户端（与登录同一个），登录的用户能加入自己个人分区的私有频道，别的设备的改动靠实时通知。
 *
 * @param name - 库名（会话层按身份算出，`session.databaseName()`）
 * @param identity - 本机库的身份
 * @param client - 会话层的 Supabase 客户端
 * @returns 尚未连接的用户库
 */
export function createUserDatabase(
  name: string,
  identity: AiaoRxIdentity,
  client: () => Promise<SessionClient>
): UserDatabase {
  const [cart, orders, operations, keys] = cloneEntityClasses([CartItem, MyOrder, PendingOperation, CartKey]);
  const entities: UserEntities = {
    CartItem: cart as typeof CartItem,
    MyOrder: orders as typeof MyOrder,
    PendingOperation: operations as typeof PendingOperation,
    CartKey: keys as typeof CartKey
  };
  const rx = new AiaoRx({
    dbName: name,
    identity,
    context: { userId: identity.subject },
    entities: [cart, orders, operations, keys],
    sync: { type: SyncType.None, local, remote },
    syncOverrides: [synced(cart), synced(orders), localOnly(operations), localOnly(keys)]
  });
  rx.use(aiaoRxPluginHistory).use(aiaoRxPluginSync);
  return { rx: withRemoteAdapter(withLocalAdapter(rx), client, 'user'), entities };
}

/** 能删存储的本地适配器（平台 `AiaoRxAdapterLocalBase.dropStorage()`）。 */
interface DroppableAdapter {
  dropStorage(): Promise<void>;
}

const droppable = (adapter: object): adapter is DroppableAdapter =>
  typeof (adapter as Partial<DroppableAdapter>).dropStorage === 'function';

/**
 * 删掉此设备上这个账号的用户库（退出时，ADMIN-US-285 AC#9）：按同一个库名与身份建一个未连接的实例，取本地适配器删库。
 * 调用方先关掉开着的那个实例；库还被别的连接占着时平台抛错。
 *
 * @param name - 库名
 * @param identity - 身份
 * @throws 本地适配器不支持删库、或删除失败时抛错
 */
export async function dropUserDatabase(name: string, identity: AiaoRxIdentity): Promise<void> {
  const { rx } = createUserDatabase(name, identity, () => Promise.reject(new Error('not connected')));
  const adapter: object = await rx.getAdapter(LOCAL_ADAPTER);
  if (!droppable(adapter)) throw new Error('The local adapter cannot drop its storage.');
  await adapter.dropStorage();
}
