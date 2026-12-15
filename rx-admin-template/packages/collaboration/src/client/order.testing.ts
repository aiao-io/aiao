/**
 * 订单簿与订单页的测试替身：内存订单库（{@link MemoryOrderStore}）与按迁移 `202612130284_orders.sql` 的规则裁决的内存服务端
 * （{@link FakeOrderServer}）。只给单测用。
 */
import {
  transitionTarget,
  type NewOrderOperation,
  type OrderCommand,
  type OrderItemInput,
  type OrderItemRecord,
  type OrderOperationPatch,
  type OrderOperationRecord,
  type OrderReceipt,
  type OrderRecord,
  type OrderReply,
  type OrderSnapshot,
  type OrderStore,
  type OrderTransition
} from './order-book.js';
import type { OrderStatus } from './order-entities.js';

/** 订单的四种状态（迁移里订单表的 CHECK）。 */
const orderStatuses: readonly OrderStatus[] = ['pending', 'confirmed', 'completed', 'cancelled'];

/** 状态动作被拒时的说明（同迁移）。 */
const stateMessages: Readonly<Record<OrderTransition, string>> = {
  confirm: '只有待处理的订单能确认',
  complete: '只有已确认的订单能完成',
  cancel: '只有待处理与已确认的订单能取消',
  note: '已完成与已取消的订单不能再改'
};

let serial = 0;
/** 测试里的标识：按次序递增、形如 UUID。 */
export const testUuid = (): string => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;

/** 服务端上的一张订单（含订单项）。 */
export interface ServerOrder extends OrderRecord {
  readonly items: OrderItemRecord[];
  createdBy: string;
  updatedBy: string;
}

/** 内存服务端：按订单命令的规则裁决，按幂等键记回执；可以模拟没有编辑权、换号、丢响应与断网。 */
export class FakeOrderServer {
  readonly orders = new Map<string, ServerOrder>();
  readonly receipts = new Map<string, { user: string; receipt: OrderReceipt }>();
  /** 每个账号的权限 */
  readonly permissions = new Map<string, string[]>();
  /** 收到的命令（含重发） */
  readonly commands: OrderCommand[] = [];
  /** 调用者（会话里的账号） */
  caller = 'editor';
  /** 断网：请求发不出去 */
  offline = false;
  /** 下一次（或接下来几次）执行之后丢掉响应 */
  dropResponses = 0;
  /** 丢掉响应之后连不上了（随后的自动重试都连不上，ADMIN-US-284 AC#19） */
  unreachableAfterDrop = false;
  /** 单行数量的上限（`admin_private.order_limits.max_quantity`，AC#23 的夹具调低它） */
  maxQuantity = 999;

  constructor(readonly workspace = { teamId: 'team', appId: 'app' }) {}

  /** 服务端上的一张订单（夹具）：用户订单带脱敏邮箱。 */
  seed(order: Partial<ServerOrder> & { id: string; number: string }): ServerOrder {
    const full: ServerOrder = {
      amount: 0,
      revision: 1,
      status: 'pending',
      note: null,
      source: 'member',
      customerEmail: null,
      placedAt: Date.parse('2026-12-01T00:00:00Z'),
      items: [],
      createdBy: 'seed',
      updatedBy: 'seed',
      ...order
    };
    this.orders.set(full.id, full);
    return full;
  }

  /** 交给订单簿的发送函数（调用者是此刻的 {@link FakeOrderServer.caller}）。 */
  readonly send = async (command: OrderCommand): Promise<OrderReply> => {
    this.commands.push(command);
    if (this.offline) return { kind: 'no-response' };
    if (command['initiator'] !== this.caller) return { kind: 'initiator' };
    const key = String(command['key']);
    const prior = this.receipts.get(key);
    if (prior) return prior.user === this.caller ? { kind: 'receipt', receipt: prior.receipt } : { kind: 'initiator' };
    const permissions = this.permissions.get(this.caller) ?? [];
    if (!permissions.includes('edit')) return { kind: 'forbidden' };
    const receipt = this.#apply(command, key, permissions);
    this.receipts.set(key, { user: this.caller, receipt });
    if (this.dropResponses > 0) {
      this.dropResponses--;
      this.offline = this.unreachableAfterDrop;
      return { kind: 'no-response' };
    }
    return { kind: 'receipt', receipt };
  };

  /** 拉取：副本里的订单与订单项（服务端此刻的全部）。 */
  replica(): { orders: OrderRecord[]; items: OrderItemRecord[] } {
    const orders = [...this.orders.values()];
    return {
      orders: orders.map(order => ({
        id: order.id,
        number: order.number,
        amount: order.amount,
        revision: order.revision,
        status: order.status,
        note: order.note,
        source: order.source,
        customerEmail: order.customerEmail,
        placedAt: order.placedAt
      })),
      items: orders.flatMap(order => order.items.map(item => ({ ...item })))
    };
  }

  #apply(command: OrderCommand, key: string, permissions: readonly string[]): OrderReceipt {
    const type = String(command['type']);
    const rejected = (reason: NonNullable<OrderReceipt['reason']>, message: string): OrderReceipt => ({
      key,
      status: 'rejected',
      reason,
      message
    });
    if (type === 'create') return this.#create(command, key) ?? rejected('exists', '这张订单已经存在');
    const order = this.orders.get(String(command['orderId']));
    if (!order) return rejected('not_found', '云端已不存在这张订单');
    if (['confirm', 'complete', 'cancel', 'note'].includes(type)) return this.#transition(order, command, key);
    if (order.revision !== command['baseRevision']) return rejected('stale', '这张订单已被他人修改');
    if (type === 'delete') {
      if (order.source === 'customer' && order.status !== 'cancelled')
        return rejected('state', '用户下的订单只有已取消的才能删除');
      if (order.source === 'customer' && !permissions.includes('manage'))
        return rejected('forbidden', '删除用户下的订单要有成员管理权限');
      this.orders.delete(order.id);
      return { key, status: 'applied' };
    }
    if (order.source === 'customer') return rejected('invalid', '用户下的订单明细与金额不可改');
    return this.#update(order, command, key);
  }

  #create(command: OrderCommand, key: string): OrderReceipt | null {
    const fields = command['order'] as { id: string; number: string; amount: number };
    if (this.orders.has(fields.id)) return null;
    const items = (command['items'] as OrderItemInput[]).map(item => ({ ...item, orderId: fields.id }));
    // 同迁移的订单项校验：一条超过上限，整张不生成，写明是哪一条
    const over = items.findIndex(item => item.quantity > this.maxQuantity);
    if (over !== -1)
      return {
        key,
        status: 'rejected',
        reason: 'invalid',
        message: `第 ${over + 1} 条订单项（${items[over].name}）的数量要在 1～${this.maxQuantity} 之间`
      };
    this.orders.set(fields.id, {
      id: fields.id,
      number: fields.number,
      amount: fields.amount,
      revision: 1,
      status: 'pending',
      note: null,
      source: 'member',
      customerEmail: null,
      placedAt: Date.now(),
      items,
      createdBy: this.caller,
      updatedBy: this.caller
    });
    return { key, status: 'applied', revision: 1 };
  }

  /** 改单（到这里的都是成员建的订单，修订号已核对）：同迁移，只接受订单号、金额与状态，状态不受状态机约束、四种中的任何一种都行。 */
  #update(order: ServerOrder, command: OrderCommand, key: string): OrderReceipt {
    const fields = (command['order'] ?? {}) as { number?: string; amount?: number; status?: unknown };
    if (Object.keys(fields).some(field => !['number', 'amount', 'status'].includes(field)))
      return {
        key,
        status: 'rejected',
        reason: 'invalid',
        message: '改单只能改订单号、金额与状态；工作台归属不能修改'
      };
    if ('status' in fields && !orderStatuses.includes(fields.status as OrderStatus))
      return { key, status: 'rejected', reason: 'invalid', message: '订单状态只能是待处理、已确认、已完成或已取消' };
    const items = (command['items'] ?? {}) as { upsert?: OrderItemInput[]; delete?: string[] };
    const removed = new Set(items.delete ?? []);
    const next = order.items.filter(item => !removed.has(item.id));
    for (const item of items.upsert ?? []) {
      const at = next.findIndex(existing => existing.id === item.id);
      const record = { ...item, orderId: order.id };
      if (at === -1) next.push(record);
      else next[at] = record;
    }
    const updated: ServerOrder = {
      ...order,
      number: fields.number ?? order.number,
      amount: fields.amount ?? order.amount,
      status: (fields.status as OrderStatus | undefined) ?? order.status,
      revision: order.revision + 1,
      items: next,
      updatedBy: this.caller
    };
    this.orders.set(order.id, updated);
    return { key, status: 'applied', revision: updated.revision };
  }

  /** 状态动作与处理备注：同迁移，不看修订号，两种来源都按状态机裁决。 */
  #transition(order: ServerOrder, command: OrderCommand, key: string): OrderReceipt {
    const type = command['type'] as OrderTransition;
    const next = transitionTarget(order.status, type);
    if (!next) return { key, status: 'rejected', reason: 'state', message: stateMessages[type] };
    const note = 'note' in command ? String(command['note']).trim() || null : order.note;
    const updated = { ...order, status: next, note, revision: order.revision + 1, updatedBy: this.caller };
    this.orders.set(order.id, updated);
    return { key, status: 'applied', revision: updated.revision };
  }
}

/** 内存订单库：副本由 {@link MemoryOrderStore.pull} 从服务端整份取来；记下操作要 `edit`。 */
export class MemoryOrderStore implements OrderStore {
  readonly #changes = new Set<() => void>();
  readonly #pullable = new Set<() => void>();
  readonly #grants = new Set<() => void>();
  orders: OrderRecord[] = [];
  items: OrderItemRecord[] = [];
  operations: OrderOperationRecord[] = [];
  /** 本机的授权快照 */
  granted = new Set<string>(['read', 'edit']);
  status: 'unknown' | 'known' = 'known';
  pullableCount = 0;
  refreshedGrants = 0;
  closed = false;

  constructor(
    readonly server: FakeOrderServer | null = null,
    readonly grantsAfterRefresh?: () => string[]
  ) {}

  async load(): Promise<OrderSnapshot> {
    return {
      orders: this.orders.map(order => ({ ...order })),
      items: this.items.map(item => ({ ...item })),
      operations: this.operations.map(operation => ({ ...operation }))
    };
  }
  onChange(listener: () => void): () => void {
    this.#changes.add(listener);
    return () => void this.#changes.delete(listener);
  }
  async addOperation(operation: NewOrderOperation): Promise<void> {
    if (!this.granted.has('edit')) throw new Error('PermissionDenied: create requires edit');
    this.operations.push({ ...operation, id: testUuid() });
  }
  async updateOperation(id: string, patch: OrderOperationPatch): Promise<void> {
    this.operations = this.operations.map(operation => (operation.id === id ? { ...operation, ...patch } : operation));
  }
  async removeOperations(ids: readonly string[]): Promise<void> {
    this.operations = this.operations.filter(operation => !ids.includes(operation.id));
  }
  permits(permission: string): boolean {
    return this.granted.has(permission);
  }
  grantsStatus(): 'unknown' | 'known' {
    return this.status;
  }
  onGrants(listener: () => void): () => void {
    this.#grants.add(listener);
    return () => void this.#grants.delete(listener);
  }
  async refreshGrants(): Promise<void> {
    this.refreshedGrants++;
    if (!this.grantsAfterRefresh) return;
    this.granted = new Set(this.grantsAfterRefresh());
    this.grantsChanged();
  }
  async pull(): Promise<void> {
    if (!this.server || this.server.offline) throw new Error('fetch failed');
    const replica = this.server.replica();
    this.orders = replica.orders;
    this.items = replica.items;
    this.setPullable(0);
  }
  pullable(): number {
    return this.pullableCount;
  }
  onPullable(listener: () => void): () => void {
    this.#pullable.add(listener);
    return () => void this.#pullable.delete(listener);
  }
  async refreshPullable(): Promise<void> {
    return undefined;
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  /** 实时通知到达：待拉取数变化。 */
  setPullable(count: number): void {
    this.pullableCount = count;
    for (const listener of [...this.#pullable]) listener();
  }
  /** 授权快照变了（重读到降权或恢复编辑权）。 */
  grantsChanged(): void {
    for (const listener of [...this.#grants]) listener();
  }
  /** 订单库被别处改了（拉取落库、另一个标签页）。 */
  changed(): void {
    for (const listener of [...this.#changes]) listener();
  }
}
