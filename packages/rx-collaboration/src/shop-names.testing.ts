/**
 * 商城的名字：商城整体在管理台模板的 `packages/shop-server`（ADMIN-US-293），协作包里一处都不该再有（US-344 AC#7）。表名、实体名与错误码按它的
 * 安装基线与迁移列全，另加它独有的公开函数与挂在主干记录上的两个触发器。它的内部函数与以后新加的表，由商城服务的
 * `tests/collaboration-package.spec.ts` 从它自己的基线与迁移里读出来核对，这里不用跟着改。
 *
 * 不列 `CatalogItem`：它是平台 demo（`apps/dev-rx-supabase`）登记的实体，也在随包的样例数据模式里，协作包的用例拿它当「别的应用登记的」。
 */
const tables = [
  'admin_orders',
  'admin_order_items',
  'published_catalog_items',
  'storefront_cart_items',
  'storefront_my_orders',
  'catalog_item_ids',
  'order_limits',
  'order_receipts',
  'cart_keys',
  'cart_limits',
  'cart_writes',
  'checkout_limits',
  'checkout_placements'
];
const entities = ['AdminOrder', 'AdminOrderItem', 'CartItem', 'MyOrder', 'PublishedCatalogItem'];
const functions = [
  'admin_order_command',
  'admin_order_emails',
  'storefront_cancel_order',
  'storefront_cart_key',
  'storefront_place_order',
  'check_catalog_item',
  'publish_catalog_item'
];
/** 应用的触发器一律用 `ZA001` 拒绝，命令引擎不认识它的任何一条业务规则。`ZA282` 已经停用，引擎写死过它。 */
const errorCodes = ['ZA282', 'ZA284', 'ZA286'];

/** 商城的名字，见文件说明。 */
export const shopNames: readonly string[] = Object.freeze([...tables, ...entities, ...functions, ...errorCodes]);

/** 前后还连着字母、数字或下划线的是别的标识符，不算。 */
const pattern = new RegExp(`(?<![A-Za-z0-9_])(?:${shopNames.join('|')})(?![A-Za-z0-9_])`, 'g');

/** 一份文本里用到的商城名字（含注释），按出现的次序；`line` 从 1 起。 */
export const shopNamesIn = (source: string): { readonly line: number; readonly name: string }[] =>
  source.split('\n').flatMap((text, index) => [...text.matchAll(pattern)].map(([name]) => ({ line: index + 1, name })));
