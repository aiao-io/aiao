import {
  getEntityMetadata,
  getEntityPermission,
  getEntityPermissionRule,
  SyncType,
  type AiaoRx,
  type AiaoRxIdentity
} from '@aiao/rx';
import { ORDER_REMOTE_ADAPTER, orderDatabaseName } from '@aiao/rx-admin-template-orders';
import { teamAccessScope, teamDatabaseName, type TeamScope } from '@aiao/rx-collaboration';
import { afterEach, describe, expect, it } from 'vitest';
import { appConfig } from '../app-config';
import { createOrderDatabase } from './order-database';

/**
 * 订单库工厂（ADMIN-US-284 AC#16）：三端同一组断言。约定照协作包的 `orderDatabaseOptions()`：库名与工作台副本分开、绑定身份、库级作用域是
 * 工作台，订单与订单项是只读副本（全量同步、只许系统写），订单操作只存本地、记下要 edit；装 history 与 sync 插件，不登记远端、不初始化。
 */
const scope: TeamScope = { userId: '0191b2c4-7f3a-7c1e-9d4b-2a6f8e1c5b30', teamId: 'team-north', appId: 'assets' };
const identityOf = (given: TeamScope): AiaoRxIdentity => ({
  scope: 'https://project.supabase.co',
  subject: given.userId
});

const opened: AiaoRx[] = [];
function create(given: TeamScope = scope): AiaoRx {
  const database = createOrderDatabase(given, identityOf(given));
  opened.push(database);
  return database;
}
afterEach(async () => {
  await Promise.all(opened.splice(0).map(database => database.destroy()));
});

describe('订单库工厂', () => {
  it('库名以应用的库名为前缀、与工作台副本分开，sqlite-wasm 的路径放得下；不同作用域各是一个库', () => {
    const { dbName } = create().config;
    expect(dbName.startsWith(orderDatabaseName(appConfig.dbName, scope))).toBe(true);
    expect(dbName.startsWith(teamDatabaseName(appConfig.dbName, scope))).toBe(false);
    expect(`${dbName}.sqlite.db-journal`.length).toBeLessThanOrEqual(63);
    const names = [
      scope,
      { ...scope, userId: '0191b2c4-7f3a-7c1e-9d4b-2a6f8e1c5b31' },
      { ...scope, appId: 'tickets' }
    ].map(given => create(given).config.dbName);
    expect(new Set(names).size).toBe(names.length);
  });

  it('绑定身份，上下文的用户是作用域里的真实用户，库级作用域是工作台；尚未初始化', () => {
    const database = create();
    expect(database.config.identity).toEqual(identityOf(scope));
    expect(database.config.context?.userId).toBe(scope.userId);
    expect(database.config.access?.scope).toBe(teamAccessScope(scope));
    expect(database.initialized).toBe(false);
  });

  it('订单与订单项全量同步、只许系统写；订单操作只存本地、记下要 edit；远端是协作包登记的 Supabase', () => {
    const database = create();
    expect(database.config.sync).toMatchObject({
      type: SyncType.Full,
      local: { adapter: 'sqlite-wasm' },
      remote: { adapter: ORDER_REMOTE_ADAPTER }
    });
    const [order, item, operation] = database.config.entities.map(entity => getEntityMetadata(entity));
    expect([order.name, item.name, operation.name]).toEqual(['AdminOrder', 'AdminOrderItem', 'AdminOrderOperation']);
    for (const replica of [order, item])
      for (const action of ['create', 'update', 'delete'] as const)
        expect(getEntityPermission(replica, action)).toBe('system');
    expect(getEntityPermissionRule(operation, 'create')).toEqual({ requires: 'edit' });
    expect(database.config.syncOverrides?.map(override => override.sync.type)).toEqual([
      SyncType.Full,
      SyncType.Full,
      SyncType.None
    ]);
  });

  it('装 history 与 sync 两个插件', () => {
    const database = create();
    expect(database.getPlugins('history')).toHaveLength(1);
    expect(database.getPlugins('sync')).toHaveLength(1);
  });
});
