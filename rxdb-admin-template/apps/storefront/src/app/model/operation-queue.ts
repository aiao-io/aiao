import type { CheckoutLine, OperationKind, OperationState } from './entities';

/** 一条待提交的操作（用户库 `PendingOperation` 的字段）。 */
export interface OperationRecord {
  readonly id: string;
  readonly kind: OperationKind;
  readonly state: OperationState;
  readonly orderId: string;
  readonly key: string;
  readonly initiator: string;
  readonly queuedAt: number;
  readonly lines: readonly CheckoutLine[];
  readonly reason: string | null;
  readonly reasonText: string | null;
  readonly productId: string | null;
  /** 到上限被拒时服务端给的上限值（消息里的 `limit=<n>`），其余为 null。 */
  readonly limit: number | null;
  readonly number: string | null;
}

/** 可以改的字段：状态与它带出来的结果。 */
export type OperationPatch = Partial<
  Pick<OperationRecord, 'state' | 'reason' | 'reasonText' | 'productId' | 'limit' | 'number'>
>;

/** 待提交操作的存放处（用户库里只在本机的实体）。 */
export interface OperationStore {
  /** 全部操作，按记下的先后。 */
  list(): Promise<readonly OperationRecord[]>;
  /** 改一条。 */
  update(id: string, patch: OperationPatch): Promise<void>;
  /** 删一条。 */
  remove(id: string): Promise<void>;
}

/** PostgREST 交回的错误（supabase-js 的 `PostgrestError`）；连不上时 `code` 是空的。 */
export interface CommandError {
  readonly code?: string | null;
  readonly details?: string | null;
  readonly hint?: string | null;
  readonly message?: string | null;
}

/** 一次命令调用的结果（supabase-js 的 `rpc()` 交回的形状）。 */
export interface CommandResult {
  readonly data: unknown;
  readonly error: CommandError | null;
}

/** 提交下单与取消的入口：服务端的两个受控函数（经 PostgREST），不经协作命令入口。 */
export interface CommandTransport {
  /** `public.storefront_place_order(p_order jsonb)`。 */
  placeOrder(order: {
    readonly id: string;
    readonly initiator: string;
    readonly items: readonly { readonly productId: string; readonly quantity: number; readonly unitPrice: number }[];
  }): Promise<CommandResult>;
  /** `public.storefront_cancel_order(p_command jsonb)`。 */
  cancelOrder(command: {
    readonly key: string;
    readonly initiator: string;
    readonly orderId: string;
  }): Promise<CommandResult>;
}

/**
 * 一次提交的结果：
 * - `applied`：服务端已生效（重复提交同一个标识也返回原回执）；
 * - `rejected`：服务端按规则拒绝（SQLSTATE `ZA286`，原因在 `details`）或身份不对（`42501`：发起人不是调用者、没登录或邮箱未验证），
 *   整单没有生效，不再重试；
 * - `transport`：没拿到服务端的裁决（断网、超时、网关错误），原样留在队列里，下一轮重试（幂等，重复提交只生效一次）。
 */
export type SubmitOutcome =
  | { readonly kind: 'applied'; readonly number: string | null }
  | {
      readonly kind: 'rejected';
      readonly reason: string;
      readonly productId: string | null;
      readonly text: string | null;
      readonly limit: number | null;
    }
  | { readonly kind: 'transport' };

const productPattern = /product=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/;
const limitPattern = / limit=(\d+)$/;

/**
 * 把一次命令调用的结果归类（迁移 `202612130286_storefront_checkout.sql` 的约定）。
 *
 * @param result - `rpc()` 交回的结果
 * @returns 生效、被拒或没拿到裁决
 */
export function submitOutcomeOf(result: CommandResult): SubmitOutcome {
  const { error } = result;
  if (!error) {
    const number = (result.data as { number?: unknown } | null)?.number;
    return { kind: 'applied', number: typeof number === 'string' ? number : null };
  }
  if (error.code === 'ZA286' || error.code === '42501')
    return {
      kind: 'rejected',
      reason: error.details || (error.code === '42501' ? 'unauthenticated' : 'invalid'),
      productId: productPattern.exec(error.message ?? '')?.[1] ?? null,
      text: error.hint || null,
      limit: limitOf(error.message ?? '')
    };
  return { kind: 'transport' };
}

/** 到上限被拒时消息末尾的上限值。 */
function limitOf(message: string): number | null {
  const match = limitPattern.exec(message);
  return match ? Number(match[1]) : null;
}

/** 没拿到服务端的裁决：这一轮停在这里，剩下的操作原样排着，下一轮按原来的顺序重试。 */
export class CommandUnreachableError extends Error {
  constructor() {
    super('The storefront commands are unreachable; queued operations stay queued.');
    this.name = 'CommandUnreachableError';
  }
}

/** 还在排队（含上一轮提交到一半的）的操作：退出时要确认、购物车里要标出来的就是它们。 */
export const isOutstanding = (operation: Pick<OperationRecord, 'state'>): boolean =>
  operation.state === 'queued' || operation.state === 'sending';

/**
 * 回执丢了的结算（ADMIN-US-286 AC#9）：提交时连接断在服务端提交之后，这一条回到了排队，而拉取已经带回了它的订单副本。
 * 订单标识只属于这一次结算，副本在就说明服务端已经生效：它不再是待提交的——拉取之后清掉、不再重提，退出时也不算会丢失。
 *
 * @param operation - 一条操作
 * @param placedOrderIds - 用户库里已有订单副本的订单
 */
export const committedCheckout = (
  operation: Pick<OperationRecord, 'kind' | 'state' | 'orderId'>,
  placedOrderIds: ReadonlySet<string>
): boolean => operation.kind === 'checkout' && isOutstanding(operation) && placedOrderIds.has(operation.orderId);

/**
 * 按记下的顺序提交排队中的下单与取消（ADMIN-US-286 AC#15、AC#21～AC#23）。
 *
 * @remarks
 * 状态机：`queued` → `sending` →（`applied` | `rejected` | 回到 `queued`）。上一轮停在 `sending` 的（页面在提交途中关掉）照样重提：
 * 下单按订单标识、取消按幂等键都是幂等的，服务端只生效一次。没拿到裁决时这一条回到 `queued`、后面的不再提交，抛
 * {@link CommandUnreachableError}，由自动同步标为暂时连不上、稍后重试，顺序不乱。
 *
 * @param store - 待提交操作的存放处
 * @param transport - 服务端的两个命令
 * @returns 这一轮生效的操作标识（下一次拉取把订单副本带回来之后清掉）
 * @throws {@link CommandUnreachableError}
 */
export async function submitQueued(store: OperationStore, transport: CommandTransport): Promise<string[]> {
  const applied: string[] = [];
  for (const operation of await store.list()) {
    if (!isOutstanding(operation)) continue;
    await store.update(operation.id, { state: 'sending' });
    const outcome = submitOutcomeOf(await send(operation, transport).catch(() => ({ data: null, error: {} })));
    if (outcome.kind === 'transport') {
      await store.update(operation.id, { state: 'queued' });
      throw new CommandUnreachableError();
    }
    if (outcome.kind === 'applied') {
      await store.update(operation.id, { state: 'applied', number: outcome.number });
      applied.push(operation.id);
      continue;
    }
    await store.update(operation.id, {
      state: 'rejected',
      reason: outcome.reason,
      reasonText: outcome.text,
      productId: outcome.productId,
      limit: outcome.limit
    });
  }
  return applied;
}

function send(operation: OperationRecord, transport: CommandTransport): Promise<CommandResult> {
  if (operation.kind === 'cancel')
    return transport.cancelOrder({ key: operation.key, initiator: operation.initiator, orderId: operation.orderId });
  return transport.placeOrder({
    id: operation.orderId,
    initiator: operation.initiator,
    items: operation.lines.map(line => ({
      productId: line.productId,
      quantity: line.quantity,
      unitPrice: line.unitPrice
    }))
  });
}

/**
 * 拉取之后清掉已生效的操作：订单副本已经带回了它们的结果（新订单、已取消），页面不再叠加显示。
 *
 * @param store - 待提交操作的存放处
 * @param ids - 拉取之前生效的操作
 */
export async function settleApplied(store: OperationStore, ids: readonly string[]): Promise<void> {
  for (const id of ids) await store.remove(id);
}
