import type { CheckoutLine, OrderLine, OrderStatus } from './entities';
import { subtotal, sum } from './money';
import { isOutstanding, type OperationRecord } from './operation-queue';

/** 订单副本里页面用到的字段（用户库 `MyOrder`）。 */
export interface OrderReplica {
  readonly id: string;
  readonly number: string;
  readonly amount: number;
  readonly status: OrderStatus;
  readonly note: string | null;
  readonly items: readonly OrderLine[];
  readonly placedAt: Date;
}

/**
 * 「我的订单」一行的状态：服务端的四种，外加 `queued`（离线结算之后还没提交，或已提交、订单副本还没带回来）。
 */
export type OrderViewStatus = OrderStatus | 'queued';

/** 「我的订单」里的一张订单。 */
export interface OrderView {
  readonly id: string;
  /** 订单号：服务端给出；还没提交时为 null。 */
  readonly number: string | null;
  readonly status: OrderViewStatus;
  readonly note: string | null;
  readonly lines: readonly OrderLine[];
  readonly amount: number;
  readonly placedAt: Date;
  /** 用户取消了它、取消还没提交（取消待提交）。 */
  readonly cancelQueued: boolean;
  /** 可以取消：待处理、且没有排着的取消。 */
  readonly canCancel: boolean;
}

const linesOf = (lines: readonly CheckoutLine[]): OrderLine[] =>
  lines.map(line => ({ name: line.name, unitPrice: line.unitPrice, quantity: line.quantity }));

/**
 * 「我的订单」区的内容（ADMIN-US-286 AC#15）：订单副本叠上待提交的下单与取消。
 *
 * @remarks
 * - 还没提交、或已提交而订单副本还没拉回来的下单：显示为待提交，明细与合计按结算时的快照；
 * - 有排着的取消的订单：标为取消待提交，不能再取消；
 * - 被拒的操作不叠加（订单不留，取消回到云端的状态），原因由提示写明。
 *
 * @param replicas - 订单副本
 * @param operations - 待提交的操作
 * @returns 按下单时间从新到旧
 */
export function ordersView(replicas: readonly OrderReplica[], operations: readonly OperationRecord[]): OrderView[] {
  const known = new Set(replicas.map(order => order.id));
  const cancels = new Set(
    operations.filter(item => item.kind === 'cancel' && isOutstanding(item)).map(item => item.orderId)
  );
  const queued = operations
    .filter(item => item.kind === 'checkout' && (isOutstanding(item) || item.state === 'applied'))
    .filter(item => !known.has(item.orderId))
    .map((item): OrderView => ({
      id: item.orderId,
      number: item.number,
      status: 'queued',
      note: null,
      lines: linesOf(item.lines),
      amount: sum(item.lines.map(line => subtotal(line.unitPrice, line.quantity))),
      placedAt: new Date(item.queuedAt),
      cancelQueued: false,
      canCancel: false
    }));
  const placed = replicas.map((order): OrderView => ({
    id: order.id,
    number: order.number,
    status: order.status,
    note: order.note,
    lines: order.items,
    amount: order.amount,
    placedAt: order.placedAt,
    cancelQueued: cancels.has(order.id),
    canCancel: order.status === 'pending' && !cancels.has(order.id)
  }));
  return [...queued, ...placed].sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());
}

/**
 * 购物车里进了还在提交中的订单的商品（ADMIN-US-286 AC#15）：标出来、不计入合计、提交前不能改。已生效、订单副本还没拉回来的
 * 也算（服务端已经清掉了这些行，等拉取把清掉的结果带回来）。
 *
 * @param operations - 待提交的操作
 * @returns 按商品标识，值是结算时的快照
 */
export function pendingCheckoutLines(operations: readonly OperationRecord[]): Map<string, CheckoutLine> {
  const lines = new Map<string, CheckoutLine>();
  for (const operation of operations) {
    if (operation.kind !== 'checkout' || !(isOutstanding(operation) || operation.state === 'applied')) continue;
    for (const line of operation.lines) lines.set(line.productId, line);
  }
  return lines;
}
