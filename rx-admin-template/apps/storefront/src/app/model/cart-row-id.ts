import type { UUID } from '@aiao/rx';

/** 摘要函数的最小形状：浏览器的 `crypto.subtle`，单测可以换成 Node 的 Web Crypto。 */
export type DigestFunction = Pick<SubtleCrypto, 'digest'>;

/**
 * 购物车行的记录标识（ADMIN-US-285）：由账号自己的购物车密钥与商品派生，两台设备各自加入同一件商品时推上去的是同一个标识，
 * 服务端按标识落到同一行。
 *
 * @remarks
 * 取 `SHA-256("<购物车密钥>:<商品标识>")` 的前 16 字节按 UUID 写出，版本位写 `8`、变体位写 `a`，与服务端集成用例
 * （`packages/rx-collaboration/src/server/storefront.integration.spec.ts` 的 `cartRowId`）逐字相同。不用平台关联行的公开公式
 * （由用户与商品派生）：存在性探针对任何登录账号都回答某个标识在不在，知道用户标识与商品标识的人就能探出别人的购物车。
 * 密钥只交给本人，别人算不出这个标识。
 *
 * @param cartKey - 账号自己的购物车密钥（`public.storefront_cart_key()` 的返回值）
 * @param productId - 公开商品的记录标识
 * @param subtle - Web Crypto 的摘要入口，默认浏览器的 `crypto.subtle`
 * @returns 小写的 UUID 文本
 */
export async function cartRowId(
  cartKey: string,
  productId: string,
  subtle: DigestFunction = globalThis.crypto.subtle
): Promise<UUID> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${cartKey}:${productId}`));
  const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
