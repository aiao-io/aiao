/**
 * 商城的全栈夹具：主干上的商品、购物车与下单的上限、用户下的订单、订单命令的上限，以及接管部署的工作台与清理时的公开投影。经夹具服务的
 * 扩展点登记（协作包 `./testing/fixtures` 的 `FixtureExtension`），应用的 e2e 配置以 `fixtures` 指向本文件。
 *
 * 路由只在一次性栈上有：它们以迁移所有者的身份写库，已部署目标不给连接。每条都只动本轮建的工作台与账号。
 *
 * @typedef {import('@aiao/rx-collaboration/testing/fixtures').FixtureTools} FixtureTools
 * @typedef {import('@aiao/rx-collaboration/testing/fixtures').FixtureExtension} FixtureExtension
 */

/** 购物车与下单的默认上限（迁移 202612130285、202612130286 的默认值）。 */
export const storefrontDefaultLimits = { cartRows: 50, cartQuantity: 999, cartRate: 60, pending: 5, daily: 20 };

/** 订单命令的默认上限（迁移 202612130284 里 `admin_private.order_limits` 的默认值）：一张订单至多几条订单项、单行数量的上限。 */
export const orderDefaultLimits = { items: 20, quantity: 999 };

/**
 * 公开投影（ADMIN-US-282）按差集回到「部署的那一个工作台主干上可见范围为公开的商品」：与迁移 202612130282 末尾的安装即修复是同一组语句
 * （`tests/shop-fixtures.spec.ts` 逐字核对），本来一致时不写任何东西。接管部署的工作台之后与清理之后各执行一次：发布触发器只跟着
 * 当时排第一的工作台，换了部署的那一个时没有谁让投影跟上。
 */
export const publishedCatalogRepair = [
  `DELETE FROM public.published_catalog_items p
WHERE NOT EXISTS (
  SELECT 1 FROM rx_team.records s, admin_private.deployed_workspace() d
  WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
    AND admin_private.canonical_uuid(s.entity_id) AND s.entity_id::uuid = p.id
    AND COALESCE(s.fields ->> 'visibility', '') = 'public'
)`,
  `INSERT INTO public.published_catalog_items AS p (id, name, category, price)
SELECT s.entity_id::uuid, s.fields ->> 'name', s.fields ->> 'category', (s.fields ->> 'price')::numeric(12, 2)
FROM rx_team.records s, admin_private.deployed_workspace() d
WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
  AND admin_private.canonical_uuid(s.entity_id) AND COALESCE(s.fields ->> 'visibility', '') = 'public'
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
  WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price)`
];
/** 本轮团队主干上的商品从公开投影撤下（清理时先于删工作区行：删工作区行时 team_cleanup() 删主干记录）。 */
const unpublishTeams = `DELETE FROM public.published_catalog_items p USING rx_team.records s
WHERE s.team_id = ANY($1::text[]) AND s.entity = 'CatalogItem'
  AND admin_private.canonical_uuid(s.entity_id) AND s.entity_id::uuid = p.id`;

/** @typedef {import('pg').Pool | import('pg').PoolClient} Database */

/** @param {Database} client */
async function repairPublished(client) {
  for (const sql of publishedCatalogRepair) await client.query(sql);
}
/** 库里有没有公开投影：已部署目标可能还是没有它的旧版本。 @param {Database} client */
async function hasPublished(client) {
  const { rows } = await client.query(
    "SELECT pg_catalog.to_regclass('public.published_catalog_items') IS NOT NULL AS present"
  );
  return rows[0].present;
}

/**
 * 上限的取值：没给的一项取默认值，不带参数即恢复默认。
 *
 * @template {Record<string, number>} T
 * @param {string} what 报错里的称呼
 * @param {T} defaults
 * @param {URLSearchParams} query
 * @returns {T}
 */
function limitsOf(what, defaults, query) {
  const limits = Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [name, Number(query.get(name) ?? value)])
  );
  if (Object.values(limits).some(value => !Number.isInteger(value) || value < 1))
    throw new Error(`${what} must be positive integers`);
  return /** @type {T} */ (limits);
}

/**
 * 主干上的一条商品（平台的 `rx_team.records`），等同于一次合并的结果，公开的随之发布到公开投影；`fields` 为 null 时删除。用户端的用例不经
 * 管理端的界面上架，管理端的合并与发布在 ADMIN-US-282 的用例里验。
 */
async function writeProduct(pool, { teamId, appId }, id, fields) {
  if (fields === null) {
    await pool.query(
      "DELETE FROM rx_team.records WHERE team_id = $1 AND app_id = $2 AND entity = 'CatalogItem' AND entity_id = $3",
      [teamId, appId, id]
    );
    return;
  }
  await pool.query(
    `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
     VALUES ($1, $2, 'catalog', 'CatalogItem', $3, $4)
     ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
    [teamId, appId, id, JSON.stringify(fields)]
  );
}

/**
 * 用户下的订单（ADMIN-US-287 的夹具）：在一个事务里写进工作台的订单表与订单项表，来源是用户、带下单人与脱敏邮箱。平台的同步触发器照常记日志，
 * 成员在订单页拉取之后看到它们；用户端的下单命令（ADMIN-US-286）不经这里。每张订单写完订单项之后调用 `admin_private.order_changed()`，与下单
 * 命令同样给下单人生成订单副本（ADMIN-US-287 AC#14、AC#15 核对副本随处理变化、随删除消失）。
 */
async function insertCustomerOrders(pool, { teamId, appId }, orders) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const order of orders) await insertCustomerOrder(client, { teamId, appId }, order);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
async function insertCustomerOrder(client, { teamId, appId }, order) {
  const { id, number, amount, status, note = null, customerId, customerEmail, items = [] } = order;
  await client.query(
    `INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, status, note, source, "customerId", "customerEmail")
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'customer', $8, $9)`,
    [id, teamId, appId, number, amount, status, note, customerId, customerEmail]
  );
  for (const item of items)
    await client.query(
      `INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [item.id, teamId, appId, id, item.name, item.unitPrice, item.quantity]
    );
  await client.query('SELECT admin_private.order_changed($1)', [id]);
}

/**
 * 一次性栈上的路由。
 *
 * @param {import('pg').Pool} pool 迁移所有者的连接池
 * @param {FixtureTools} tools
 */
function shopRoutes(pool, { ownsTeam, ownsUser, adoptUser, newOtp }) {
  /** 查询串里的工作台：只认本轮建的团队。 */
  const workspaceOf = (what, query) => {
    const [teamId, appId] = ['teamId', 'appId'].map(name => query.get(name));
    if (!teamId || !appId) throw new Error(`${what} needs teamId and appId`);
    if (!ownsTeam(teamId)) throw new Error(`${what} only writes to teams this fixture created`);
    return { teamId, appId };
  };
  const rowsOf = async (query, sql) => {
    const userId = query.get('userId');
    if (!userId || !ownsUser(userId)) throw new Error('Storefront rows only read accounts this fixture created');
    return (await pool.query(sql, [userId])).rows;
  };

  return {
    // ?teamId=…&appId=…&id=…&name=…&category=…&price=…&visibility=public|internal，`&remove=1` 删除
    '/__storefront-product': async query => {
      const workspace = workspaceOf('Storefront product', query);
      const id = query.get('id');
      if (!id) throw new Error('Storefront product needs an id');
      const fields = {
        name: query.get('name'),
        category: query.get('category') ?? '',
        price: Number(query.get('price')),
        cost: Number(query.get('cost') ?? '1'),
        visibility: query.get('visibility') ?? 'public'
      };
      const written = query.get('remove') === '1' ? null : fields;
      await writeProduct(pool, workspace, id, written);
      return { id, fields: written };
    },
    // ?cartRows=…&cartQuantity=…&cartRate=…&pending=…&daily=…：整个栈共用一份，用例结束时恢复默认
    '/__storefront-limits': async query => {
      const limits = limitsOf('Storefront limits', storefrontDefaultLimits, query);
      await pool.query(
        'UPDATE admin_private.cart_limits SET max_rows = $1, max_quantity = $2, max_writes_per_minute = $3',
        [limits.cartRows, limits.cartQuantity, limits.cartRate]
      );
      await pool.query('UPDATE admin_private.checkout_limits SET max_pending = $1, max_daily = $2', [
        limits.pending,
        limits.daily
      ]);
      // 写入频率按分钟计数：调整上限时清掉计数，后面的用例从零开始
      await pool.query('DELETE FROM admin_private.cart_writes');
      return limits;
    },
    // ?userId=…：这个账号在服务端的购物车行，核对「片刻之后服务端与页面一致」
    '/__storefront-cart': query =>
      rowsOf(
        query,
        `SELECT id::text AS id, "productId"::text AS "productId", quantity, "updatedBy", rx_bucket AS bucket
         FROM public.storefront_cart_items WHERE "userId" = $1 ORDER BY "productId"`
      ),
    // ?userId=…：这个账号的订单副本
    '/__storefront-orders': query =>
      rowsOf(
        query,
        `SELECT id::text AS id, number, amount::text AS amount, status, note, items, rx_bucket AS bucket
         FROM public.storefront_my_orders WHERE "userId" = $1 ORDER BY "placedAt", id`
      ),
    // ?email=new-…@example.test（ADMIN-US-285 AC#1）：用户端自己注册的账号。还没有时交回 { id: null }；有了就登记进本轮的清理、签出一个新的验证码
    '/__storefront-account': async query => {
      const email = query.get('email');
      if (!email || !/^new-[\w-]+@example\.test$/.test(email))
        throw new Error('Storefront account fixture only reads new-…@example.test emails');
      const { rows } = await pool.query('SELECT id::text AS id FROM auth.users WHERE lower(email) = lower($1)', [
        email
      ]);
      if (!rows.length) return { id: null };
      const [{ id }] = rows;
      adoptUser(id);
      return { id, email, otp: await newOtp(email) };
    },
    // ?teamId=…&appId=…&orders=<JSON 数组>（ADMIN-US-287 AC#1～AC#4）：每项是 { id, number, amount, status, note?, customerId, customerEmail,
    // items: [{ id, name, unitPrice, quantity }] }。管理端的订单命令不接受来源与下单人，全栈里不经用户端造不出用户订单
    '/__customer-orders': async query => {
      const workspace = workspaceOf('Customer orders', query);
      const orders = JSON.parse(query.get('orders') ?? 'null');
      if (!Array.isArray(orders) || !orders.length) throw new Error('Customer orders need a non-empty orders array');
      await insertCustomerOrders(pool, workspace, orders);
      return { inserted: orders.length };
    },
    // ?items=…&quantity=…（ADMIN-US-284 AC#23）：整个栈共用一份，调低的用例独占一个栈（`@exclusive`，单个 worker），结束时恢复默认
    '/__order-limits': async query => {
      const limits = limitsOf('Order limits', orderDefaultLimits, query);
      await pool.query('UPDATE admin_private.order_limits SET max_items = $1, max_quantity = $2 WHERE singleton', [
        limits.items,
        limits.quantity
      ]);
      return limits;
    }
  };
}

/**
 * @param {FixtureTools} tools
 * @returns {FixtureExtension}
 */
export default function shopFixtures(tools) {
  return {
    routes: tools.owner ? shopRoutes(tools.owner, tools) : {},
    // 换了部署的那一个：上一个测试工作台的公开商品撤下，投影只剩这个工作台的（它还没有商品）
    afterTakeover: repairPublished,
    // 先撤本轮团队的商品：删主干记录时发布触发器只撤当时部署的那一个工作台的，几个测试团队一起删时其余团队的公开商品会留在投影里
    beforeRemoval: async (client, teams) => {
      if (await hasPublished(client)) await client.query(unpublishTeams, [teams]);
    },
    // 再对齐到之后部署的那一个：测试团队排第一期间（接管过、或随机标识恰好排在前面），原来部署的那一个的公开商品已撤下，没有谁让它们回来
    afterRemoval: async client => {
      if (await hasPublished(client)) await repairPublished(client);
    }
  };
}
