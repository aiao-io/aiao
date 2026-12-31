import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { platformSqlDirectory } from './install.js';
import { readMigrations } from './migrate.js';

/** 商城的应用目录：商品目录、订单与购物车的迁移、安装基线与回滚说明。要商城的用例安装与核对时都显式给出它。 */
export const shopApplication = fileURLToPath(new URL('../../shop', import.meta.url));

/** 带商城的安装与核对的选项。 */
export const withShop = Object.freeze({ application: shopApplication });

/** 商城的迁移，按执行的次序。 */
export const shopMigrations = Object.freeze([
  '202612130281_caller_buckets.sql',
  '202612130282_public_catalog.sql',
  '202612130284_orders.sql',
  '202612130285_storefront_cart.sql',
  '202612130286_storefront_checkout.sql',
  '202612140288_order_emails.sql'
]);

/** 读商城的迁移，按执行的次序。 */
export const readShopMigrations = () => readMigrations(path.join(shopApplication, 'migrations'));

/** 商城登记日志同步的表与实体。 */
export const shopEntities = Object.freeze([
  ['admin_orders', 'AdminOrder'],
  ['admin_order_items', 'AdminOrderItem'],
  ['storefront_cart_items', 'CartItem'],
  ['storefront_my_orders', 'MyOrder'],
  ['published_catalog_items', 'PublishedCatalogItem']
] as const);

/** 商城的五个实体在平台的同步日志与变更历史里各有几行。 */
export async function shopLogRows(pool: pg.Pool): Promise<{ entity: string; log: number; history: number }[]> {
  const { rows } = await pool.query<{ entity: string; log: number; history: number }>(
    `SELECT e.entity,
       (SELECT count(*)::int FROM public.rx_change c WHERE c.namespace = 'public' AND c.entity = e.entity) AS log,
       (SELECT count(*)::int FROM public.rx_change_history h WHERE h.namespace = 'public' AND h.entity = e.entity) AS history
     FROM unnest($1::text[]) AS e(entity) ORDER BY 1`,
    [shopEntities.map(([, entity]) => entity)]
  );
  return rows;
}

/** 在一个事务里执行几份平台脚本。 */
export async function runPlatformScripts(pool: pg.Pool, scripts: readonly string[]): Promise<void> {
  const directory = await platformSqlDirectory();
  const bodies = await Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));
  const client = await pool.connect();
  try {
    await client.query(['BEGIN;', ...bodies, 'COMMIT;'].join('\n'));
  } finally {
    client.release(true);
  }
}

/** 照 `shop/migrations.json` 的回滚说明从库里撤掉商城：从最后一份往前执行各条的语句，再按 202612130281 那一条重跑两份平台脚本。 */
export async function rollBackShop(pool: pg.Pool): Promise<void> {
  const { migrations } = JSON.parse(await readFile(path.join(shopApplication, 'migrations.json'), 'utf8')) as {
    migrations: { name: string; rollback: string }[];
  };
  for (const { name, rollback } of [...migrations].reverse()) {
    // 说明里用反引号括起来的那一段语句，可以有多条。放在一条消息里执行，任一条失败整体回滚
    const sql = /`([^`]+)`/.exec(rollback)?.[1];
    if (!sql) throw new Error(`${name} 的回滚说明里没有可执行的语句`);
    await pool.query(sql);
  }
  await runPlatformScripts(pool, ['02-rx-sync-functions.sql', 'production/rx-change-grants.sql']);
}
