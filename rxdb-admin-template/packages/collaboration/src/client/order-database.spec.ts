import {
  getEntityAccessScope,
  getEntityMetadata,
  getEntityPermission,
  getEntityPermissionRule,
  PermissionDeniedError,
  RxDB,
  SyncType,
  type RxDBIdentity
} from '@aiao/rxdb';
import { RxDBAdapterPGlite } from '@aiao/rxdb-adapter-pglite';
import { rxDBPluginHistory } from '@aiao/rxdb-plugin-history';
import { rxDBPluginSync } from '@aiao/rxdb-plugin-sync';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { teamAccessScope } from '../model.js';
import { OrderBook } from './order-book.js';
import {
  openOrderDatabase,
  ORDER_REMOTE_ADAPTER,
  orderCommandSender,
  orderDatabaseName,
  orderDatabaseOptions,
  type OrderDatabase,
  type OrderDatabaseFactory
} from './order-database.js';
import { AdminOrder, AdminOrderOperation } from './order-entities.js';
import { FakeOrderServer } from './order.testing.js';
import { teamDatabaseName, type TeamScope } from './team-database.js';
import { grantsSession, teamIdentity } from './team-fixture.testing.js';

/**
 * 订单库（ADMIN-US-284）：三端工厂共用的配置（库名、身份、库级作用域、副本只许系统写、订单操作记下要 edit、同步方式），打开时核对工厂
 * 的约定，以及订单命令的发送把服务端的应答分成回执、没有编辑权、发起人不是调用者、没收到响应与其余错误。
 */
const scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'app' };
const identity = teamIdentity(scope);
const opened: OrderDatabase[] = [];
afterEach(async () => {
  for (const database of opened.splice(0)) await database.close();
});

/** Node 里的订单库工厂（PGlite 内存库），约定与三端相同。 */
const pgliteOrderFactory =
  (plugins = true): OrderDatabaseFactory =>
  (given: TeamScope, bound: RxDBIdentity) => {
    const database = new RxDB(
      orderDatabaseOptions(`t${Math.random().toString(36).slice(2, 8)}`, given, bound, 'pglite')
    );
    if (plugins) database.use(rxDBPluginHistory).use(rxDBPluginSync);
    return database.adapter('pglite', async db => new RxDBAdapterPGlite(db, { store: 'memory' }));
  };

/** 订单与订单项经远端同步：连上远端时订阅变更通知，这里换成桩频道；授权函数照桩会话应答。 */
function stubRealtime(auth: unknown): void {
  const client = auth as Record<string, unknown>;
  const channel = {
    on: () => channel,
    subscribe: (callback?: (status: string) => void) => {
      callback?.('SUBSCRIBED');
      return channel;
    },
    unsubscribe: async () => 'ok'
  };
  client['channel'] = () => channel;
  client['removeChannel'] = async () => 'ok';
}

describe('订单库的配置（三端工厂共用）', () => {
  it('库名与工作台副本分开、同样不超过 41 个字节；绑定身份；库级作用域是工作台；订单与订单项全量同步，订单操作只存本地', () => {
    const options = orderDatabaseOptions('admin-workbench', scope, identity, 'sqlite-wasm');
    expect(options.dbName).toBe(orderDatabaseName('admin-workbench', scope));
    expect(options.dbName).not.toBe(teamDatabaseName('admin-workbench', scope));
    expect(new TextEncoder().encode(options.dbName).length).toBeLessThanOrEqual(41);
    // 前缀的上限与工作台副本相同（20 个字节，三端里最长的是 admin-workbench-vue）
    expect(orderDatabaseName('admin-workbench-vue1', scope)).toHaveLength(41);
    expect(options).toMatchObject({
      identity,
      context: { userId: scope.userId },
      access: { scope: teamAccessScope(scope) },
      sync: { type: SyncType.Full, local: { adapter: 'sqlite-wasm' }, remote: { adapter: ORDER_REMOTE_ADAPTER } }
    });
    const names = options.entities.map(entity => getEntityMetadata(entity).name);
    expect(names).toEqual(['AdminOrder', 'AdminOrderItem', 'AdminOrderOperation']);
    const [order, item, operation] = options.entities;
    // 克隆体：原类不被改动，每次调用都是新类
    expect(order).not.toBe(AdminOrder);
    expect(orderDatabaseOptions('admin-workbench', scope, identity, 'sqlite-wasm').entities[0]).not.toBe(order);
    for (const replica of [order, item])
      for (const op of ['create', 'update', 'delete'] as const)
        expect(getEntityPermission(getEntityMetadata(replica), op)).toBe('system');
    expect(getEntityPermissionRule(getEntityMetadata(operation), 'create')).toEqual({ requires: 'edit' });
    expect(getEntityPermission(getEntityMetadata(operation), 'update')).toBe('both');
    expect(options.entities.every(entity => getEntityAccessScope(getEntityMetadata(entity))?.kind === 'database')).toBe(
      true
    );
    expect(getEntityPermissionRule(getEntityMetadata(AdminOrderOperation), 'create')).toEqual({ requires: 'edit' });
    expect(getEntityPermission(getEntityMetadata(AdminOrder), 'update')).toBe('system');
    expect(options.syncOverrides?.map(override => override.sync.type)).toEqual([
      SyncType.Full,
      SyncType.Full,
      SyncType.None
    ]);
    // 与服务端的同步登记同名：命名空间 public、实体名 AdminOrder / AdminOrderItem、表名 admin_orders / admin_order_items
    expect([order, item].map(entity => getEntityMetadata(entity))).toMatchObject([
      { namespace: 'public', tableName: 'admin_orders' },
      { namespace: 'public', tableName: 'admin_order_items' }
    ]);
  });
});

describe('打开订单库', () => {
  it('离线打开：不连远端；副本应用写不进去；授权快照未知时本机记下操作当场被拒（AC#3）', async () => {
    const grants = grantsSession(scope);
    grants.goOffline();
    const database = await openOrderDatabase(pgliteOrderFactory(), scope, identity, grants.session);
    opened.push(database);
    expect(grants.requests).toEqual([]);
    expect(await database.load()).toEqual({ orders: [], items: [], operations: [] });
    expect(database.grantsStatus()).toBe('unknown');
    expect(database.permits('edit')).toBe(false);
    await expect(
      database.addOperation({
        key: crypto.randomUUID(),
        initiator: scope.userId,
        seq: 1,
        orderId: crypto.randomUUID(),
        change: { type: 'create', order: { number: 'A', amount: 0 }, items: [] },
        state: 'pending',
        reason: null,
        message: null,
        revision: null,
        recordedAt: Date.now()
      })
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const orders = database.rxdb.entityManager.getRepository(database.rxdb.config.entities[0]);
    const order = database.rxdb.entityManager.instantiate(database.rxdb.config.entities[0], {
      teamId: 'team',
      appId: 'app',
      number: 'X',
      amount: 1,
      revision: 1,
      status: 'pending',
      source: 'member',
      placedAt: new Date()
    });
    await expect(orders.create(order as never)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(database.pullable()).toBe(0);
    await expect(database.pull()).rejects.toMatchObject({ code: 'offline' });
  });

  it('在线打开：连上远端读授权快照；有 edit 时订单操作的记下、改与删都落在本机库，订单簿在真实订单库上记下并推送（ADMIN-US-284 AC#1）', async () => {
    const grants = grantsSession(scope);
    stubRealtime(grants.session.auth);
    const database = await openOrderDatabase(pgliteOrderFactory(), scope, identity, grants.session);
    opened.push(database);
    expect(grants.requests).toContain('rpc:rxdb_caller_grants');
    expect(database.grantsStatus()).toBe('known');
    expect(database.permits('edit')).toBe(true);
    // 授权函数另交出调用者自己的个人分区（ADMIN-US-285）：快照照收，订单库只按工作台判定
    expect(database.rxdb.grants.snapshot.grants).toEqual([
      { scope: teamAccessScope(scope), permissions: ['edit', 'read'] },
      { scope: `user:${scope.userId}`, permissions: ['edit', 'read'] }
    ]);
    const server = new FakeOrderServer({ teamId: scope.teamId, appId: scope.appId });
    server.caller = scope.userId;
    server.permissions.set(scope.userId, ['read', 'edit']);
    const book = new OrderBook({
      store: database,
      send: server.send,
      userId: scope.userId,
      workspace: { teamId: scope.teamId, appId: scope.appId },
      online: () => true
    });
    await book.reload();
    const id = await book.create({ number: 'N-1', amount: 3, items: [{ name: '甲', unitPrice: 3, quantity: 1 }] });
    expect(book.state.orders).toMatchObject([{ id, marker: 'unpushed', local: true }]);
    const [recorded] = (await database.load()).operations;
    expect(recorded).toMatchObject({ orderId: id, initiator: scope.userId, seq: 1, state: 'pending' });
    expect(recorded.change).toMatchObject({ type: 'create', order: { number: 'N-1', amount: 3 } });
    expect(await book.push()).toEqual({ applied: 1, rejected: 0, unconfirmed: 0, stopped: null });
    expect((await database.load()).operations).toMatchObject([{ state: 'applied', revision: 1 }]);
    await database.removeOperations([recorded.id]);
    expect((await database.load()).operations).toEqual([]);
    book.dispose();
  });

  it('重读到降权与恢复编辑权：通知订阅者（内容没变不通知），订单簿不用拉取即重算写入口（AC#10、AC#20）', async () => {
    const grants = grantsSession(scope);
    stubRealtime(grants.session.auth);
    const database = await openOrderDatabase(pgliteOrderFactory(), scope, identity, grants.session);
    opened.push(database);
    const changes = vi.fn();
    const stop = database.onGrants(changes);
    expect(changes).not.toHaveBeenCalled();
    grants.set(['read']);
    await database.refreshGrants();
    expect(changes).toHaveBeenCalledTimes(1);
    expect(database.permits('edit')).toBe(false);
    // 个人分区上的 edit 一直都在（ADMIN-US-285），不让订单操作可记
    expect(database.rxdb.grants.snapshot.has(`user:${scope.userId}`, 'edit')).toBe(true);
    await database.refreshGrants();
    expect(changes).toHaveBeenCalledTimes(1);
    grants.set(['read', 'edit']);
    await database.refreshGrants();
    expect(changes).toHaveBeenCalledTimes(2);
    expect(database.permits('edit')).toBe(true);
    stop();
    grants.set(['read']);
    await database.refreshGrants();
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it('工厂不合约定时抛出 configuration：身份不是作用域里的用户、没装 sync 插件、库级作用域不对', async () => {
    const grants = grantsSession(scope);
    grants.goOffline();
    const other = teamIdentity({ ...scope, userId: crypto.randomUUID() });
    await expect(openOrderDatabase(pgliteOrderFactory(), scope, other, grants.session)).rejects.toMatchObject({
      code: 'configuration'
    });
    await expect(openOrderDatabase(pgliteOrderFactory(false), scope, identity, grants.session)).rejects.toMatchObject({
      code: 'configuration'
    });
    const wrongScope: OrderDatabaseFactory = (given, bound) =>
      pgliteOrderFactory()({ ...given, teamId: 'elsewhere' }, bound);
    await expect(openOrderDatabase(wrongScope, scope, identity, grants.session)).rejects.toMatchObject({
      code: 'configuration'
    });
  });
});

describe('订单命令的发送', () => {
  const client = (reply: { data?: unknown; error?: object | null; status: number }) => ({
    rpc: async (name: string, args: unknown) => {
      calls.push({ name, args });
      return { data: reply.data ?? null, error: reply.error ?? null, status: reply.status };
    }
  });
  const calls: { name: string; args: unknown }[] = [];
  const command = { key: 'k', initiator: 'u', type: 'create' };

  it('调用 admin_order_command(p_command)，回执原样交回', async () => {
    const send = orderCommandSender(
      client({ data: { key: 'k', type: 'create', status: 'applied', orderId: 'o', revision: 1 }, status: 200 }) as never
    );
    expect(await send(command)).toEqual({ kind: 'receipt', receipt: { key: 'k', status: 'applied', revision: 1 } });
    expect(calls.at(-1)).toEqual({ name: 'admin_order_command', args: { p_command: command } });
    const rejected = orderCommandSender(
      client({
        data: { key: 'k', status: 'rejected', reason: 'stale', message: '这张订单已被他人修改', orderId: 'o' },
        status: 200
      }) as never
    );
    expect(await rejected(command)).toEqual({
      kind: 'receipt',
      receipt: { key: 'k', status: 'rejected', reason: 'stale', message: '这张订单已被他人修改' }
    });
  });

  it('权限错误按 DETAIL 区分：没有编辑权、发起人不是调用者、登录已失效', async () => {
    const reply = (details: string) =>
      orderCommandSender(client({ error: { code: '42501', details, message: 'x' }, status: 403 }) as never)(command);
    expect(await reply('forbidden')).toEqual({ kind: 'forbidden' });
    expect(await reply('initiator')).toEqual({ kind: 'initiator' });
    expect(await reply('unauthenticated')).toEqual({ kind: 'signed-out' });
  });

  it('没收到响应与网关错误按没收到响应交回；其余错误附说明；回执形态不对时报结果不确定', async () => {
    const send = (status: number, error: object) => orderCommandSender(client({ error, status }) as never)(command);
    expect(await send(0, { message: 'TypeError: Failed to fetch' })).toEqual({ kind: 'no-response' });
    expect(await send(504, { message: 'Gateway Timeout' })).toEqual({ kind: 'no-response' });
    expect(await send(400, { code: '22023', message: 'order operation needs an idempotency key' })).toEqual({
      kind: 'failed',
      message: 'order operation needs an idempotency key'
    });
    await expect(orderCommandSender(client({ data: 'nope', status: 200 }) as never)(command)).rejects.toMatchObject({
      code: 'uncertain'
    });
  });
});
