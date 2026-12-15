import type { OperationRecord } from './operation-queue';

/** 一句给用户看的提示：词条键与参数，由界面按当前语言写出。 */
export interface Notice {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

/** 平台推送交回的按记录被拒（`SyncRejection` 里页面用到的字段）。 */
export interface PushRejection {
  /** SQLSTATE：`42501` 被拒，`RX001` 行已不存在，`23503` 依赖失败。 */
  readonly code: string;
  readonly reason: 'denied' | 'gone' | 'dependency';
  /** 服务端的原始消息。 */
  readonly message: string;
}

/**
 * 购物车上限的拒绝：迁移 `202612130285_storefront_cart.sql` 的触发器以 42501 按记录拒绝，平台的推送只把服务端的消息原文
 * （`MESSAGE_TEXT`，不带 `DETAIL`）交回客户端，所以按消息原文认出是哪一种上限并取出上限值。
 */
const cartLimits: readonly (readonly [RegExp, string])[] = [
  [/cart can hold at most (\d+) items/, 'notice.cart.rows'],
  [/cart quantity must be between 1 and (\d+)/, 'notice.cart.quantity'],
  [/cart writes are limited to (\d+) per minute/, 'notice.cart.rate']
];

/**
 * 购物车的一处改动被服务端拒绝之后给的一句提示（ADMIN-US-285 AC#7、AC#18）：本机已经回到云端的状态，这里只说原因。
 *
 * @param rejection - 平台推送交回的被拒记录
 * @param productName - 是哪一件商品；不知道时为 null
 * @returns 提示
 */
export function cartRejectionNotice(rejection: PushRejection, productName: string | null): Notice {
  const name = productName ?? '';
  if (rejection.reason === 'gone') return { key: 'notice.cart.gone', params: { name } };
  for (const [pattern, key] of cartLimits) {
    const limit = pattern.exec(rejection.message)?.[1];
    if (limit) return { key, params: { name, limit: Number(limit) } };
  }
  return { key: 'notice.cart.denied', params: { name } };
}

/**
 * 被服务端拒绝的下单或取消给的一句提示（ADMIN-US-286 AC#5、AC#6、AC#14、AC#21～AC#23）：整单没有生效，写明原因与是哪一件。
 *
 * @param operation - 被拒的操作（带服务端的原因与商品）
 * @param productName - 被拒的商品名：取结算时的快照，找不到时取这台设备上见过的名称；都没有时为 null
 * @returns 提示
 */
export function operationRejectionNotice(operation: OperationRecord, productName: string | null): Notice {
  const name = productName ?? '';
  if (operation.kind === 'cancel') {
    if (operation.reason === 'state') return { key: 'notice.cancel.state' };
    if (operation.reason === 'not_found') return { key: 'notice.cancel.notFound' };
    return { key: identity(operation.reason) ?? 'notice.cancel.rejected' };
  }
  switch (operation.reason) {
    case 'price_changed':
      return { key: 'notice.checkout.priceChanged', params: { name } };
    case 'unavailable':
      return { key: 'notice.checkout.unavailable', params: { name } };
    // 下单的两种上限（迁移 `202612130286` 的 `checkout_limits`）各有原因，上限值由服务端写在消息里
    case 'limit-pending':
      return { key: 'notice.checkout.limitPending', params: { limit: operation.limit ?? 0 } };
    case 'limit-daily':
      return { key: 'notice.checkout.limitDaily', params: { limit: operation.limit ?? 0 } };
    default:
      return { key: identity(operation.reason) ?? 'notice.checkout.invalid' };
  }
}

/** 身份不对（发起人不是调用者、没登录或邮箱未验证）：两种操作同一句。 */
function identity(reason: string | null): string | null {
  return reason === 'initiator' || reason === 'unauthenticated' ? 'notice.operation.identity' : null;
}

/**
 * 被拒的下单指的是哪一件商品：服务端在消息里带上商品标识，按结算时的快照找名称。
 *
 * @param operation - 被拒的操作
 * @param knownNames - 这台设备上见过的商品名
 */
export function rejectedProductName(
  operation: OperationRecord,
  knownNames: ReadonlyMap<string, string>
): string | null {
  if (!operation.productId) return null;
  const line = operation.lines.find(item => item.productId === operation.productId);
  return line?.name ?? knownNames.get(operation.productId) ?? null;
}
