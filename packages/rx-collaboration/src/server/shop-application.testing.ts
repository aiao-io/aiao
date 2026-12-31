import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
