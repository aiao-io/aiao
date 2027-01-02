import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

/**
 * 商城给全栈夹具服务的扩展（`shop/fixtures.mjs`）：接管与清理前后让公开投影跟上部署的那一个工作台（ADMIN-US-282），路由只在一次性栈上有、
 * 只动本轮建的团队与账号。真库上的接管与清理见 `src/server/e2e-fixtures.integration.spec.ts`。
 */
interface Extension {
  readonly routes: Readonly<Record<string, (query: URLSearchParams) => Promise<unknown>>>;
  afterTakeover(pool: unknown): Promise<void>;
  beforeRemoval(pool: unknown, teams: readonly string[]): Promise<void>;
  afterRemoval(pool: unknown, teams: readonly string[]): Promise<void>;
}
/** 纯 JS 的 Node 脚本，没有类型声明：按地址动态导入，不拉进类型检查，用到的那几处写在这里。 */
const {
  default: shopFixtures,
  orderDefaultLimits,
  publishedCatalogRepair,
  storefrontDefaultLimits
} = (await import(new URL('../shop/fixtures.mjs', import.meta.url).href)) as {
  default: (tools: object) => Extension;
  orderDefaultLimits: Readonly<Record<string, number>>;
  publishedCatalogRepair: readonly string[];
  storefrontDefaultLimits: Readonly<Record<string, number>>;
};
interface Query {
  sql: string;
  values?: unknown[];
}
/** 假的连接池：记下每一条查询，`rows` 给出这条查询的行。 */
function fakePool(rows: (sql: string) => unknown[] = () => []) {
  const queries: Query[] = [];
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    queries.push({ sql, values });
    return { rows: sql.includes('to_regclass') && !rows(sql).length ? [{ present: true }] : rows(sql) };
  });
  return { queries, query, connect: async () => ({ query, release: () => undefined }) };
}
const [team, user] = [randomUUID(), randomUUID()];
/** 登记在一次性栈上的扩展：`team` 与 `user` 是本轮建的。 */
function shop(pool = fakePool()) {
  const adopted: string[] = [];
  const extension = shopFixtures({
    owner: pool,
    ownsTeam: (id: string) => id === team,
    ownsUser: (id: string) => id === user,
    adoptUser: (id: string) => adopted.push(id),
    newOtp: async () => '123456'
  });
  const call = (path: string, query: Record<string, string> = {}) => extension.routes[path](new URLSearchParams(query));
  return { extension, pool, adopted, call };
}
const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const migration = (name: string) =>
  squash(readFileSync(new URL(`../shop/migrations/${name}.sql`, import.meta.url), 'utf8'));

describe('公开投影跟着部署的那一个工作台', () => {
  it('修复语句与迁移 202612130282 末尾的安装即修复逐字相同（空白归一）', () => {
    expect(publishedCatalogRepair).toHaveLength(2);
    for (const sql of publishedCatalogRepair)
      expect(migration('202612130282_public_catalog')).toContain(`${squash(sql)};`);
  });

  it('接管之后按差集对齐；清理先把本轮团队的商品撤下，删完再对齐一次', async () => {
    const { extension, pool } = shop();
    await extension.afterTakeover(pool);
    expect(pool.queries.map(({ sql }) => sql)).toEqual(publishedCatalogRepair);
    pool.queries.length = 0;
    await extension.beforeRemoval(pool, [team]);
    expect(pool.queries.at(-1)?.sql).toContain('DELETE FROM public.published_catalog_items p USING rx_team.records s');
    expect(pool.queries.at(-1)?.values).toEqual([[team]]);
    pool.queries.length = 0;
    await extension.afterRemoval(pool, [team]);
    expect(pool.queries.slice(-2).map(({ sql }) => sql)).toEqual(publishedCatalogRepair);
  });

  it('库里还没有公开投影（已部署目标可能是 202612130282 之前的版本）：清理什么都不做', async () => {
    const pool = fakePool(() => [{ present: false }]);
    const { extension } = shop(pool);
    await extension.beforeRemoval(pool, [team]);
    await extension.afterRemoval(pool, [team]);
    expect(pool.queries.every(({ sql }) => sql.includes('to_regclass'))).toBe(true);
  });
});

describe('路由', () => {
  it('已部署目标不给连接：一条路由都没有，清理照旧登记', () => {
    const extension = shopFixtures({});
    expect(extension.routes).toEqual({});
    expect(extension.beforeRemoval).toBeTypeOf('function');
  });

  it('默认上限就是迁移里的默认值；不带参数即恢复默认，不是正整数的拒绝', async () => {
    const { cartRows, cartQuantity, cartRate, pending, daily } = storefrontDefaultLimits;
    const cart = migration('202612130285_storefront_cart');
    for (const [column, value] of [
      ['max_rows', cartRows],
      ['max_quantity', cartQuantity],
      ['max_writes_per_minute', cartRate]
    ])
      expect(cart).toContain(`${column} integer NOT NULL DEFAULT ${value} `);
    const checkout = migration('202612130286_storefront_checkout');
    expect(checkout).toContain(`max_pending integer NOT NULL DEFAULT ${pending} `);
    expect(checkout).toContain(`max_daily integer NOT NULL DEFAULT ${daily} `);
    const orders = migration('202612130284_orders');
    expect(orders).toContain(`max_items integer NOT NULL DEFAULT ${orderDefaultLimits.items} `);
    expect(orders).toContain(`max_quantity integer NOT NULL DEFAULT ${orderDefaultLimits.quantity} `);

    const { call, pool } = shop();
    expect(await call('/__storefront-limits')).toEqual(storefrontDefaultLimits);
    expect(await call('/__order-limits', { quantity: '5' })).toEqual({ ...orderDefaultLimits, quantity: 5 });
    expect(pool.queries.at(-1)?.values).toEqual([orderDefaultLimits.items, 5]);
    pool.queries.length = 0;
    await expect(call('/__order-limits', { items: '0' })).rejects.toThrow('Order limits must be positive integers');
    await expect(call('/__storefront-limits', { daily: 'x' })).rejects.toThrow('must be positive integers');
    expect(pool.queries).toEqual([]);
  });

  it('不是本轮建的团队、账号与不合规矩的邮箱：都在写库之前拒绝', async () => {
    const { call, pool } = shop();
    const other = { teamId: randomUUID(), appId: 'assets' };
    await expect(call('/__storefront-product', { ...other, id: randomUUID() })).rejects.toThrow('this fixture created');
    await expect(call('/__customer-orders', { ...other, orders: '[{}]' })).rejects.toThrow('this fixture created');
    await expect(call('/__customer-orders', { teamId: team, appId: 'assets', orders: '[]' })).rejects.toThrow(
      'non-empty orders array'
    );
    for (const path of ['/__storefront-cart', '/__storefront-orders'])
      await expect(call(path, { userId: randomUUID() })).rejects.toThrow('this fixture created');
    await expect(call('/__storefront-account', { email: 'admin@example.test' })).rejects.toThrow('new-…@example.test');
    expect(pool.queries).toEqual([]);
  });

  it('用户端自己注册的账号：还没有时交回空的标识；有了就登记进本轮的清理、带上验证码', async () => {
    const email = 'new-someone@example.test';
    const missing = shop();
    expect(await missing.call('/__storefront-account', { email })).toEqual({ id: null });
    expect(missing.adopted).toEqual([]);
    const found = shop(fakePool(sql => (sql.includes('auth.users') ? [{ id: user }] : [])));
    expect(await found.call('/__storefront-account', { email })).toEqual({ id: user, email, otp: '123456' });
    expect(found.adopted).toEqual([user]);
  });

  it('用户下的订单在一个事务里写完，每张都经 order_changed() 生成副本', async () => {
    const { call, pool } = shop();
    const items = [{ id: randomUUID(), name: '螺丝', unitPrice: 1, quantity: 2 }];
    const order = { id: randomUUID(), number: 'C-1', amount: 2, status: 'pending', customerId: user, items };
    const orders = JSON.stringify([order, { ...order, id: randomUUID(), items: undefined }]);
    expect(await call('/__customer-orders', { teamId: team, appId: 'assets', orders })).toEqual({ inserted: 2 });
    expect(
      pool.queries.map(({ sql }) => /^(BEGIN|COMMIT|INSERT INTO [\w.]+|SELECT [\w.]+)/.exec(sql.trim())?.[0])
    ).toEqual([
      'BEGIN',
      'INSERT INTO public.admin_orders',
      'INSERT INTO public.admin_order_items',
      'SELECT admin_private.order_changed',
      'INSERT INTO public.admin_orders',
      'SELECT admin_private.order_changed',
      'COMMIT'
    ]);
  });
});
