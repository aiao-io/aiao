import type { CheckoutLine } from './entities';
import { subtotal, sum } from './money';

/** 页面上的一件公开商品（访客库里的公开投影副本）。 */
export interface CatalogProduct {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly price: number;
}

/** 购物车里的一行（用户库里的购物车副本）。 */
export interface CartRow {
  readonly id: string;
  readonly productId: string;
  readonly quantity: number;
  readonly createdAt: Date;
}

/**
 * 购物车一行在页面上的状态：
 * - `available`：商品当前公开，按当前售价计入合计，可以改数量、移除、结算；
 * - `unpublished`：商品已撤下（改为内部或删除，在用户端是同一种移除），标为已下架、不计入合计，只能移除；
 * - `pending-order`：进了一张还在提交的订单（离线结算），标出来、不计入合计、提交前不能改；
 * - `unknown`：这台设备上还没同步到任何公开商品（首次打开需要联网），名称与售价未知、不计入合计。
 */
export type CartLineState = 'available' | 'unpublished' | 'pending-order' | 'unknown';

/** 购物车一行在页面上的样子。 */
export interface CartLine {
  readonly id: string;
  readonly productId: string;
  readonly quantity: number;
  readonly state: CartLineState;
  /** 商品名：当前公开商品的名称；在提交中的订单里时取结算时的快照；已下架时取这台设备上见过的名称；不知道时为 null。 */
  readonly name: string | null;
  /** 单价：同上；不知道时为 null。 */
  readonly unitPrice: number | null;
  /** 小计：只有 `available` 的行有，其余为 null。 */
  readonly subtotal: number | null;
}

/** 购物车区的全部内容。 */
export interface CartSummary {
  readonly lines: readonly CartLine[];
  /** 合计：只计 `available` 的行。 */
  readonly total: number;
  /** 结算要提交的明细：`available` 的行，单价是页面上的当前售价。 */
  readonly checkout: readonly CheckoutLine[];
}

/**
 * 购物车区的内容（ADMIN-US-285 AC#5、ADMIN-US-286 AC#15）：购物车行配上公开商品的名称与售价，随公开商品自动更新。
 *
 * @param rows - 购物车行
 * @param products - 公开商品（按记录标识）
 * @param pending - 还在提交中的订单里的商品（按商品标识，值是结算时的快照）
 * @param catalogKnown - 这台设备上是否同步到过公开商品：没同步过时不能断定商品已下架
 * @param knownNames - 这台设备上见过的商品名（按商品标识）：已下架的行仍写明是哪一件
 * @returns 各行、合计与结算明细；行按加入的先后排列
 */
export function cartView(
  rows: readonly CartRow[],
  products: ReadonlyMap<string, CatalogProduct>,
  pending: ReadonlyMap<string, CheckoutLine>,
  catalogKnown: boolean,
  knownNames: ReadonlyMap<string, string> = new Map()
): CartSummary {
  const lines = [...rows]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map(row => {
      const line = lineOf(row, products.get(row.productId), pending.get(row.productId), catalogKnown);
      return line.name === null ? { ...line, name: knownNames.get(row.productId) ?? null } : line;
    });
  const available = lines.filter(line => line.state === 'available');
  return {
    lines,
    total: sum(available.map(line => line.subtotal ?? 0)),
    checkout: available.map(line => ({
      productId: line.productId,
      name: line.name ?? '',
      unitPrice: line.unitPrice ?? 0,
      quantity: line.quantity
    }))
  };
}

function lineOf(
  row: CartRow,
  product: CatalogProduct | undefined,
  pending: CheckoutLine | undefined,
  catalogKnown: boolean
): CartLine {
  const base = { id: row.id, productId: row.productId, quantity: row.quantity };
  if (pending)
    return { ...base, state: 'pending-order', name: pending.name, unitPrice: pending.unitPrice, subtotal: null };
  if (product)
    return {
      ...base,
      state: 'available',
      name: product.name,
      unitPrice: product.price,
      subtotal: subtotal(product.price, row.quantity)
    };
  return { ...base, state: catalogKnown ? 'unpublished' : 'unknown', name: null, unitPrice: null, subtotal: null };
}
