/**
 * 订单库（ADMIN-US-284，契约 C14「订单：服务端优先」）：每个「身份 × 工作台」一个本机库，与工作台副本分开。装订单与订单项的只读副本
 * （经平台的日志同步拉取，按工作台分区）与成员记下、还没推送的订单操作（只在本机）。订单不进工作台副本：平台 working-tree 会把同步
 * 拉下来的变更当作编辑进工作树、提交进变更请求。
 *
 * @remarks
 * 约定对照 {@link teamDatabaseOptions}：库名含身份与工作台（{@link orderDatabaseName}），库与身份绑定（平台 US-035），库级作用域取工作台
 * 的作用域键（平台 US-039）；订单与订单项的克隆体三种写操作都只许系统写（拉取落库），订单操作的克隆体新增要 `edit`（记下操作的本机判定，
 * 平台 US-029；服务端照样核对），改与删不设规则（推送的结果、撤销、清理被拒清单在失去编辑权之后也要能落地）。远端是全局会话的同一个
 * Supabase 客户端（D-10 第 2 条：一个页面只有一个认证客户端），由本模块在连接前登记；工厂只装 history 与 sync 两个插件、登记本地适配器。
 */
import {
  cloneEntityClasses,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  getEntityAccessScope,
  getEntityMetadata,
  getEntityPermission,
  getEntityPermissionRule,
  isNetworkError,
  RxDBIdentityMismatchError,
  SyncType,
  type EntityPermissionOptions,
  type EntitySyncOverride,
  type EntityType,
  type RxDB,
  type RxDBIdentity,
  type RxDBOptions
} from '@aiao/rxdb';
import { RxDBAdapterSupabase, SupabaseDataError } from '@aiao/rxdb-adapter-supabase';
import type { VersionManager } from '@aiao/rxdb-plugin-history';
import type { SyncManager } from '@aiao/rxdb-plugin-sync';
import type { SupabaseClient } from '@supabase/supabase-js';
import { firstValueFrom, skip, type Subscription } from 'rxjs';
import { CollaborationError, demand, teamAccessScope } from '../model.js';
import type {
  NewOrderOperation,
  OrderChange,
  OrderCommandSender,
  OrderItemRecord,
  OrderOperationPatch,
  OrderOperationRecord,
  OrderOperationState,
  OrderRecord,
  OrderReply,
  OrderStore
} from './order-book.js';
import {
  AdminOrder,
  AdminOrderItem,
  AdminOrderOperation,
  type OrderSource,
  type OrderStatus
} from './order-entities.js';
import { teamDatabaseName, type TeamGrantsSession, type TeamScope } from './team-database.js';

/**
 * 应用提供的订单库工厂：按作用域返回一个**尚未初始化**的 RxDB。三端的实现逐字相同：
 * `new RxDB(orderDatabaseOptions(前缀, scope, identity, 本地适配器名))`，装 `@aiao/rxdb-plugin-history` 与 `@aiao/rxdb-plugin-sync`
 * （拉取与待拉取数），登记本地适配器（与工作台副本相同的 sqlite-wasm `vfs: 'idb'`）。不调用 `init()` / `connect()`，不登记远端。
 *
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份：后端标识取自全局会话，主体是 `scope.userId`
 */
export type OrderDatabaseFactory = (scope: TeamScope, identity: RxDBIdentity) => RxDB;

/** 订单库的远端适配器名：{@link openOrderDatabase} 以全局会话的 Supabase 客户端登记 `RxDBAdapterSupabase`。 */
export const ORDER_REMOTE_ADAPTER = 'supabase';

/** 只读副本：三种写操作都只许系统写（拉取落库），应用写不进去。 */
const replicaWrites = {
  create: 'system',
  update: 'system',
  delete: 'system'
} as const satisfies EntityPermissionOptions;

/** 订单操作：记下要 `edit`；推送的结果、撤销与清理不设规则。 */
const operationWrites = { create: { requires: 'edit' } } as const satisfies EntityPermissionOptions;

/**
 * 订单库的库名：`<前缀>-<作用域与「orders」的 80 位散列>`，与工作台副本（作用域的散列）不同，长度与前缀的上限都与工作台副本相同
 * （sqlite-wasm 的路径上限容不下多一个字的前缀）。
 *
 * @param prefix - 应用的本机库名（与工作台副本同一个前缀）
 * @param scope - 用户 × 团队 × 应用
 * @returns 库名
 */
export function orderDatabaseName(prefix: string, scope: TeamScope): string {
  return teamDatabaseName(prefix, scope, 'orders');
}

/**
 * 订单库的 RxDB 配置：三端的工厂与协作包的测试共用这一份，约定见 {@link OrderDatabaseFactory}。
 *
 * @param prefix - 库名前缀（应用的本机库名）
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份，原样绑定
 * @param localAdapter - 本地适配器名
 * @returns 尚未构造实例的配置
 */
export function orderDatabaseOptions(
  prefix: string,
  scope: TeamScope,
  identity: RxDBIdentity,
  localAdapter: string
): RxDBOptions {
  const local = { adapter: localAdapter };
  const remote = { adapter: ORDER_REMOTE_ADAPTER };
  const replicas = cloneEntityClasses([AdminOrder, AdminOrderItem], {
    access: { scope: 'database' },
    permissions: replicaWrites
  });
  const operations = cloneEntityClasses([AdminOrderOperation], {
    access: { scope: 'database' },
    permissions: operationWrites
  });
  return {
    dbName: orderDatabaseName(prefix, scope),
    identity,
    context: { userId: scope.userId },
    access: { scope: teamAccessScope(scope) },
    entities: [...replicas, ...operations],
    sync: { type: SyncType.Full, local, remote },
    syncOverrides: [
      ...replicas.map((entity): EntitySyncOverride => ({ entity, sync: { type: SyncType.Full, local, remote } })),
      ...operations.map((entity): EntitySyncOverride => ({ entity, sync: { type: SyncType.None, local } }))
    ]
  };
}

/** 订单库：订单簿的 {@link OrderStore} 加上底下的 RxDB 与关库。 */
export interface OrderDatabase extends OrderStore {
  readonly scope: TeamScope;
  readonly rxdb: RxDB;
  /** 关闭订单库：断开连接、释放实例。 */
  close(): Promise<void>;
}

/**
 * 打开订单库：调用应用的工厂，核对约定，登记远端，连接本地适配器；会话在线时再连上远端（核对身份、读授权快照、订阅变更通知）。
 * 连不上远端（离线、服务端暂时答不上来）不挡打开，沿用库里的授权快照，下一次拉取或推送之前再连。
 *
 * @param factory - 应用的订单库工厂
 * @param scope - 用户 × 团队 × 应用
 * @param identity - 本机库的身份，主体必须是 `scope.userId`
 * @param session - 全局会话：Supabase 客户端与在线状态
 * @returns 订单库
 * @throws `configuration`：工厂交回的库不合约定（已初始化、身份或作用域不对、没装 history 或 sync 插件、实体的写权限不对）；
 *   库里绑定的是别的身份时原样抛出平台的身份不匹配
 */
export async function openOrderDatabase(
  factory: OrderDatabaseFactory,
  scope: TeamScope,
  identity: RxDBIdentity,
  session: TeamGrantsSession
): Promise<OrderDatabase> {
  demand(identity.subject === scope.userId, 'configuration', '订单库配置不正确');
  const client = session.auth;
  demand(client, 'configuration', '认证未配置');
  const rxdb = factory(scope, identity);
  const local = assertOrderContract(rxdb, scope, identity);
  rxdb.adapter(ORDER_REMOTE_ADAPTER, db => new RxDBAdapterSupabase(db, { client, rlsCheck: false }));
  try {
    await rxdb.connect(local);
    // history 与 sync 插件在连接纪元内挂载；没装时读到的是 undefined（核心不做兜底）
    const sync: SyncManager | undefined = rxdb.syncManager;
    const versions: VersionManager | undefined = rxdb.versionManager;
    demand(sync && versions, 'configuration', '订单库配置不正确');
    const connected = session.online && (await connectRemote(rxdb));
    return rxdbOrderStore(rxdb, scope, session, connected);
  } catch (error) {
    await rxdb.destroy();
    throw error;
  }
}

/**
 * 连上远端：连接时核对身份、读一次授权快照、订阅变更通知。服务端这次答不上来或连不上时不挡，返回 false；身份不匹配与配置错误照常抛出。
 *
 * @returns 是否连上了
 */
async function connectRemote(rxdb: RxDB): Promise<boolean> {
  try {
    await rxdb.connect(ORDER_REMOTE_ADAPTER);
    return true;
  } catch (error) {
    if (error instanceof SupabaseDataError || isNetworkError(error)) return false;
    throw error;
  }
}

/** 工厂交回的库合不合约定（见 {@link OrderDatabaseFactory}），不合约定抛出 `configuration`；返回本地适配器名。 */
function assertOrderContract(rxdb: RxDB, scope: TeamScope, identity: RxDBIdentity): string {
  const { config } = rxdb;
  const local = config.sync.local?.adapter;
  const names = config.entities.map(entity => getEntityMetadata(entity).name);
  demand(
    !rxdb.initialized &&
      config.identity?.scope === identity.scope &&
      config.identity.subject === identity.subject &&
      config.context?.userId === scope.userId &&
      config.access?.scope === teamAccessScope(scope) &&
      config.sync.remote?.adapter === ORDER_REMOTE_ADAPTER &&
      local !== undefined &&
      names.join() === 'AdminOrder,AdminOrderItem,AdminOrderOperation' &&
      config.entities.every(entity => getEntityAccessScope(getEntityMetadata(entity))?.kind === 'database') &&
      config.entities.slice(0, 2).every(isReplica) &&
      getEntityPermissionRule(getEntityMetadata(config.entities[2]), 'create')?.requires === 'edit',
    'configuration',
    '订单库配置不正确'
  );
  return local;
}

/** 只读副本：三种写操作都只许系统写。 */
const isReplica = (entity: EntityType): boolean =>
  (['create', 'update', 'delete'] as const).every(
    operation => getEntityPermission(getEntityMetadata(entity), operation) === 'system'
  );

/** 本地写入事件：实体新建、修改与删除成功之后各发一次。 */
const writeEvents = [ENTITY_LOCAL_CREATE_EVENT, ENTITY_LOCAL_UPDATE_EVENT, ENTITY_LOCAL_REMOVE_EVENT] as const;

/** 读全部行用的查询。 */
const everything = { where: { combinator: 'and' as const, rules: [] } };

/** 实体读出的行。 */
type Row = Record<string, unknown>;

const time = (value: unknown): number => (value instanceof Date ? value.getTime() : new Date(String(value)).getTime());
const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** 订单行换成界面用的形态。 */
function orderOf(row: Row): OrderRecord {
  return {
    id: String(row['id']),
    number: String(row['number']),
    amount: Number(row['amount']),
    revision: Number(row['revision']),
    status: row['status'] as OrderStatus,
    note: text(row['note']),
    source: row['source'] as OrderSource,
    customerEmail: text(row['customerEmail']),
    placedAt: time(row['placedAt'])
  };
}

/** 订单项行换成界面用的形态。 */
function itemOf(row: Row): OrderItemRecord {
  return {
    id: String(row['id']),
    orderId: String(row['orderId']),
    name: String(row['name']),
    unitPrice: Number(row['unitPrice']),
    quantity: Number(row['quantity'])
  };
}

/** 订单操作行换成订单簿的形态：内容是 JSON 文本。 */
function operationOf(row: Row): OrderOperationRecord {
  return {
    id: String(row['id']),
    key: String(row['key']),
    initiator: String(row['initiator']),
    seq: Number(row['seq']),
    orderId: String(row['orderId']),
    change: JSON.parse(String(row['payload'])) as OrderChange,
    state: row['state'] as OrderOperationState,
    reason: text(row['reason']) as OrderOperationRecord['reason'],
    message: text(row['message']),
    revision: row['revision'] === null || row['revision'] === undefined ? null : Number(row['revision']),
    recordedAt: time(row['recordedAt'])
  };
}

/** 订单库里按实体名找注册的克隆。 */
function typeOf(rxdb: RxDB, name: string): EntityType {
  const found = rxdb.config.entities.find(entity => getEntityMetadata(entity).name === name);
  demand(found, 'configuration', '订单库配置不正确');
  return found;
}

/**
 * 已连接本地的 RxDB 包装成 {@link OrderDatabase}。
 *
 * @param remoteConnected - 打开时是否已连上远端；没连上时第一次在线的拉取、推送或刷新先连上它
 */
function rxdbOrderStore(
  rxdb: RxDB,
  scope: TeamScope,
  session: TeamGrantsSession,
  remoteConnected: boolean
): OrderDatabase {
  const accessScope = teamAccessScope(scope);
  const types = {
    order: typeOf(rxdb, 'AdminOrder'),
    item: typeOf(rxdb, 'AdminOrderItem'),
    operation: typeOf(rxdb, 'AdminOrderOperation')
  };
  const repository = (type: EntityType) => rxdb.entityManager.getRepository(type);
  const rows = async (type: EntityType): Promise<Row[]> =>
    (await firstValueFrom(repository(type).findAll(everything as never))) as unknown as Row[];
  const operationEntity = async (id: string) => firstValueFrom(repository(types.operation).get(id as never));
  let connected = remoteConnected;
  let pullable = 0;
  const pullableListeners = new Set<() => void>();
  const pullableSubscription: Subscription = rxdb.versionManager.pullableCount$.subscribe(count => {
    pullable = count;
    for (const listener of [...pullableListeners]) listener();
  });
  /** 在线时先连上远端：打开时离线、或那次服务端答不上来 */
  const ensureRemote = async (): Promise<boolean> => {
    if (!connected && session.online) connected = await connectRemote(rxdb);
    return connected;
  };
  return {
    scope,
    rxdb,
    async load() {
      const [orders, items, operations] = await Promise.all([
        rows(types.order),
        rows(types.item),
        rows(types.operation)
      ]);
      return { orders: orders.map(orderOf), items: items.map(itemOf), operations: operations.map(operationOf) };
    },
    // 订单库的本地写入（记下、推送的结果、撤销；另一个标签页经跨标签页网关转发过来的同样触发）。不挂活查询：活查询的结果有缓存，
    // 挂着它时 `load()` 读到的是还没跟上这次写入的那一份；拉取落库之后由订单簿自己重读
    onChange(listener) {
      const relay = () => listener();
      for (const type of writeEvents) rxdb.addEventListener(type, relay);
      return () => {
        for (const type of writeEvents) rxdb.removeEventListener(type, relay);
      };
    },
    async addOperation(operation: NewOrderOperation) {
      const { change, recordedAt, ...fields } = operation;
      const entity = rxdb.entityManager.instantiate(types.operation, {
        ...fields,
        type: change.type,
        payload: JSON.stringify(change),
        recordedAt: new Date(recordedAt)
      });
      await repository(types.operation).create(entity as never);
    },
    async updateOperation(id: string, patch: OrderOperationPatch) {
      const entity = await operationEntity(id);
      await repository(types.operation).update(entity as never, patch as never);
    },
    async removeOperations(ids: readonly string[]) {
      for (const id of ids) await repository(types.operation).remove((await operationEntity(id)) as never);
    },
    permits: permission => rxdb.grants.snapshot.has(accessScope, permission),
    grantsStatus: () => rxdb.grants.snapshot.status,
    // 授权快照只在内容变化时发出；订阅时交出的当前值不算变化
    onGrants(listener) {
      const subscription = rxdb.grants.snapshot$.pipe(skip(1)).subscribe(() => listener());
      return () => subscription.unsubscribe();
    },
    async refreshGrants() {
      if (!session.online) return;
      const fresh = !connected;
      if (!(await ensureRemote()) || fresh) return;
      await rxdb.grants.refresh().catch((error: unknown) => {
        if (!isNetworkError(error)) throw error;
      });
    },
    async pull() {
      demand(await ensureRemote(), 'offline', '没有连上服务端：联网后再拉取订单');
      try {
        await rxdb.syncManager.pull({ fetchAll: true });
      } catch (error) {
        throw pullFailure(error);
      }
    },
    pullable: () => pullable,
    onPullable(listener) {
      pullableListeners.add(listener);
      return () => void pullableListeners.delete(listener);
    },
    async refreshPullable() {
      if (!(await ensureRemote())) return;
      await rxdb.syncManager.refreshPullableCount().catch((error: unknown) => {
        if (!isNetworkError(error)) throw error;
      });
    },
    async close() {
      pullableSubscription.unsubscribe();
      pullableListeners.clear();
      await rxdb.destroy();
    }
  };
}

/** 拉取失败的说法：断网与身份不符写明下一步，其余原样抛出。 */
function pullFailure(error: unknown): unknown {
  if (isNetworkError(error)) return new CollaborationError('offline', '没有连上服务端：联网后再拉取订单');
  if (error instanceof RxDBIdentityMismatchError)
    return new CollaborationError('identity', '此设备上的订单库属于另一个账号：用原账号登录后再拉取');
  return error;
}

/** PostgREST 错误里订单命令用到的部分。 */
interface CommandError {
  readonly code?: string;
  readonly details?: string | null;
  readonly message?: string;
}

/**
 * 服务端订单命令（`admin_order_command(p_command)`）的发送：经全局会话的 Supabase 客户端调用。没有收到响应（断网、超时）与网关错误
 * （5xx）按「没收到响应」交回，由订单簿标为结果待确认、下次以同一个幂等键核对；权限错误按 `DETAIL` 区分没有编辑权、发起人不是调用者
 * 与登录已失效；其余错误服务端没有执行（整体回滚），附说明交回。
 *
 * @param client - 全局会话的 Supabase 客户端
 * @returns 发送函数
 */
export function orderCommandSender(client: Pick<SupabaseClient, 'rpc'>): OrderCommandSender {
  return async command => {
    const { data, error, status } = await client.rpc('admin_order_command', { p_command: command });
    if (error) return replyOfError(error, status);
    return { kind: 'receipt', receipt: receiptOf(data) };
  };
}

function replyOfError(error: CommandError, status: number): OrderReply {
  if (status === 0 || status >= 500) return { kind: 'no-response' };
  if (error.code === '42501' && error.details === 'initiator') return { kind: 'initiator' };
  if (error.code === '42501' && error.details === 'unauthenticated') return { kind: 'signed-out' };
  if (error.code === '42501' || status === 401 || status === 403) return { kind: 'forbidden' };
  return { kind: 'failed', message: error.message ?? '推送失败' };
}

/** 回执的形态：不是回执（服务端版本不对）时按「结果不确定」报错，订单簿把这个操作标为结果待确认。 */
function receiptOf(data: unknown): Extract<OrderReply, { kind: 'receipt' }>['receipt'] {
  const receipt = data as Record<string, unknown> | null;
  demand(
    receipt && (receipt['status'] === 'applied' || receipt['status'] === 'rejected'),
    'uncertain',
    '请求结果不确定，请确认或重试原请求'
  );
  return {
    key: String(receipt['key']),
    status: receipt['status'],
    ...(typeof receipt['reason'] === 'string' && {
      reason: receipt['reason'] as NonNullable<Extract<OrderReply, { kind: 'receipt' }>['receipt']['reason']>
    }),
    ...(typeof receipt['message'] === 'string' && { message: receipt['message'] }),
    ...(typeof receipt['revision'] === 'number' && { revision: receipt['revision'] })
  };
}
