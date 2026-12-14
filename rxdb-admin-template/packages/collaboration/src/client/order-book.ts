/**
 * 订单簿（ADMIN-US-284、ADMIN-US-287，契约 C14「订单：服务端优先」）：订单页的状态与动作。订单库里的只读副本加上成员记下的订单操作，
 * 叠成页面上的订单；记下、撤销与重做只改本机的操作；推送按记下的顺序把操作逐个交给服务端的订单命令，按回执汇总；拉取由平台的日志
 * 同步把副本拉到最新，已生效的操作随之撤下。
 *
 * @remarks
 * 一个订单操作的状态（{@link OrderOperationState}）：
 * - `pending`：未推送，只在此设备；可以撤销；
 * - `undone`：撤销了，等着重做；再记下新操作时丢弃（与编辑器的撤销栈相同）；
 * - `unconfirmed`：请求已发出、响应没回来（结果待确认，契约 C13「待确认请求」）：下一次推送或拉取之前先以同一个幂等键重发核对，
 *   以服务端的回执为准，不重复生效；
 * - `applied`：服务端已接受；页面照旧叠着它，直到下一次拉取让副本取代它；
 * - `rejected`：服务端拒绝（附原因）；不再叠到页面上、进被拒清单，成员核对后移出清单；建单与成员建的订单的改单可以从清单里重新
 *   编辑（{@link OrderBook.revision}、{@link OrderBook.revise}），保存记下一个新操作、移出清单。
 *
 * 推送逐个发：一个被拒不影响后面的，但同一张订单上排在它后面的操作随它一起被拒（依赖它的结果，例如先建单再改单）。没有编辑权
 * （`forbidden`）的操作进被拒清单；发起人不是调用者（换了账号）时推送立即停下，操作原样留在本机（AC#5、AC#17）。没收到响应时以同一个
 * 幂等键自动重试（间隔见 {@link OrderBookDependencies.retryDelays}）：重试收到回执就按回执落地；等重试期间换了账号，重试被服务端按
 * 发起人拒绝，推送以身份不符结束，操作仍是未推送（AC#17）；重试都没回应（或离线了）才把那一个标为结果待确认，推送停下（AC#19）。
 * 进出只由显式动作触发：联网恢复后不自动推送，实时通知只增加待拉取数（契约 C07「显式边界」）。授权快照变了（降权、恢复编辑权）
 * 即重算写入口，不用拉取（AC#10、AC#20）。推送汇总说的是那一次推送：之后未推送的操作变了（记下、撤销、重做）就撤下，页面随之重新
 * 提示有未推送的订单操作（AC#8）。
 */
import { CollaborationError, demand, type Permission } from '../model.js';
import { snapshotGrants, spaceFeatureState, type SpaceFeatureKey } from '../space-features.js';
import type { OrderSource, OrderStatus } from './order-entities.js';

/** 订单（只读副本里的一行，换成界面用的形态）。 */
export interface OrderRecord {
  readonly id: string;
  readonly number: string;
  /** 金额（合计） */
  readonly amount: number;
  /** 修订号：改单与删除带着它，服务端上已经变了就被拒 */
  readonly revision: number;
  readonly status: OrderStatus;
  /** 处理备注；用户订单的备注下单的用户看得到 */
  readonly note: string | null;
  readonly source: OrderSource;
  /** 下单人的脱敏邮箱（用户订单才有） */
  readonly customerEmail: string | null;
  /** 下单时间（毫秒） */
  readonly placedAt: number;
}

/** 订单项（只读副本里的一行）：品名与单价是下单时的快照。 */
export interface OrderItemRecord {
  readonly id: string;
  readonly orderId: string;
  readonly name: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

/** 记下操作时给出的订单项：新的订单项由订单簿生成标识。 */
export interface OrderItemInput {
  readonly id: string;
  readonly name: string;
  readonly unitPrice: number;
  readonly quantity: number;
}

/** 状态动作与处理备注（ADMIN-US-287）。 */
export type OrderTransition = 'confirm' | 'complete' | 'cancel' | 'note';

/** 一个订单操作改什么：与服务端订单命令的字段一一对应（发起人、幂等键与工作台在推送时补上）。 */
export type OrderChange =
  | {
      readonly type: 'create';
      readonly order: { readonly number: string; readonly amount: number };
      readonly items: readonly OrderItemInput[];
    }
  | {
      readonly type: 'update';
      readonly baseRevision: number;
      /** 改的字段；`status` 只对成员建的订单生效（不受状态机约束，靠修订号裁决并发），用户订单的改单带着它由服务端拒绝 */
      readonly order?: { readonly number?: string; readonly amount?: number; readonly status?: OrderStatus };
      readonly items?: { readonly upsert?: readonly OrderItemInput[]; readonly delete?: readonly string[] };
    }
  | { readonly type: 'delete'; readonly baseRevision: number }
  | { readonly type: OrderTransition; readonly note?: string };

/** 订单操作的类型。 */
export type OrderOperationType = OrderChange['type'];

/** 订单操作在本机的状态，见模块说明。 */
export type OrderOperationState = 'pending' | 'undone' | 'unconfirmed' | 'applied' | 'rejected';

/**
 * 被拒的原因：服务端回执里的五种（云端已不存在、已被他人修改、不合规则、状态不允许、已存在）与没有权限，加上本机给出的两种：
 * 同一张订单上前一个操作被拒（`dependency`），服务端报了回执之外的错误（`error`）。
 */
export type OrderRejectReason =
  'not_found' | 'stale' | 'invalid' | 'state' | 'exists' | 'forbidden' | 'dependency' | 'error';

/** 订单库里的一个订单操作。 */
export interface OrderOperationRecord {
  /** 本机行的标识 */
  readonly id: string;
  /** 幂等键：记下时生成，重发沿用 */
  readonly key: string;
  /** 发起人：记下时的账号（订单库绑定的身份） */
  readonly initiator: string;
  /** 在本机记下的顺序 */
  readonly seq: number;
  readonly orderId: string;
  readonly change: OrderChange;
  readonly state: OrderOperationState;
  readonly reason: OrderRejectReason | null;
  /** 服务端给人看的说明（被拒时） */
  readonly message: string | null;
  /** 生效之后服务端给出的修订号 */
  readonly revision: number | null;
  /** 记下的时间（毫秒） */
  readonly recordedAt: number;
}

/** 新记下的订单操作（订单库补上本机行的标识）。 */
export type NewOrderOperation = Omit<OrderOperationRecord, 'id'>;

/** 订单库此刻的内容。 */
export interface OrderSnapshot {
  readonly orders: readonly OrderRecord[];
  readonly items: readonly OrderItemRecord[];
  readonly operations: readonly OrderOperationRecord[];
}

/** 订单操作的一处修改（推送的结果、撤销与重做）。 */
export type OrderOperationPatch = Partial<Pick<OrderOperationRecord, 'state' | 'reason' | 'message' | 'revision'>>;

/**
 * 订单簿对订单库的全部依赖：生产里由 `openOrderDatabase()` 包装真实的 RxDB，单测里换成内存桩。
 */
export interface OrderStore {
  /** 读出副本与订单操作。 */
  load(): Promise<OrderSnapshot>;
  /** 订阅订单库的变化（拉取落库、本页或另一个标签页记下操作）；返回取消订阅。 */
  onChange(listener: () => void): () => void;
  /** 记下一个操作：记下要 `edit`（本机判定，没有时以权限错误拒绝，平台 US-029）。 */
  addOperation(operation: NewOrderOperation): Promise<void>;
  /** 改一个操作的状态（推送的结果、撤销与重做）。 */
  updateOperation(id: string, patch: OrderOperationPatch): Promise<void>;
  /** 移除操作（拉取之后的已生效操作、被拒清单里核对过的、重做栈）。 */
  removeOperations(ids: readonly string[]): Promise<void>;
  /** 调用者在这个工作台有没有某项权限（订单库自己的授权快照；入口经功能权限表判定，见 {@link orderFeature}）。 */
  permits(permission: Permission): boolean;
  /** 授权快照的状态。 */
  grantsStatus(): 'unknown' | 'known';
  /** 订阅授权快照的变化（重读到降权或恢复编辑权）；返回取消订阅。 */
  onGrants(listener: () => void): () => void;
  /** 联网时重读授权快照；离线或读不到时沿用。 */
  refreshGrants(): Promise<void>;
  /** 拉取：平台的日志同步把副本拉到最新。 */
  pull(): Promise<void>;
  /** 待拉取的变更数（实时通知累加，拉取后归零）。 */
  pullable(): number;
  /** 订阅待拉取数的变化；返回取消订阅。 */
  onPullable(listener: () => void): () => void;
  /** 联网时按远端水位重数待拉取数。 */
  refreshPullable(): Promise<void>;
}

/** 订单命令的回执（服务端 `admin_order_command()` 的返回）。 */
export interface OrderReceipt {
  readonly key: string;
  readonly status: 'applied' | 'rejected';
  readonly reason?: Exclude<OrderRejectReason, 'dependency' | 'error'>;
  readonly message?: string;
  readonly revision?: number;
}

/**
 * 发一个订单命令的结果：回执；没有编辑权；发起人不是调用者（换了账号）；登录已失效；没收到响应（断网、超时、网关错误）；
 * 其余错误（服务端没有执行，附说明）。
 */
export type OrderReply =
  | { readonly kind: 'receipt'; readonly receipt: OrderReceipt }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'initiator' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'no-response' }
  | { readonly kind: 'failed'; readonly message: string };

/** 交给服务端的订单命令（`admin_order_command(p_command)`）。 */
export type OrderCommand = Readonly<Record<string, unknown>>;

/** 发一个订单命令。 */
export type OrderCommandSender = (command: OrderCommand) => Promise<OrderReply>;

/** 页面上的一张订单：副本加上还没被拉取取代的操作。 */
export interface OrderView extends OrderRecord {
  readonly items: readonly OrderItemRecord[];
  /**
   * 本机的标记：`unpushed` 有未推送的操作；`unconfirmed` 有结果待确认的操作；`applied` 服务端已接受、等拉取；`none` 与云端一致。
   * 几种并存时取前一种。
   */
  readonly marker: 'none' | 'unpushed' | 'unconfirmed' | 'applied';
  /** 只在此设备：云端还没有这张订单（建单还没生效） */
  readonly local: boolean;
}

/** 被拒清单里的一项。 */
export interface RejectedOperation {
  readonly id: string;
  readonly orderId: string;
  /** 订单号（记下时的；订单已不在页面上时也能核对） */
  readonly number: string;
  readonly type: OrderOperationType;
  readonly reason: OrderRejectReason;
  readonly message: string | null;
  /** 可以从清单里重新编辑（{@link OrderBook.revision}）：建单，与页面上还在、云端也还在的成员建的订单的改单 */
  readonly revisable: boolean;
}

/** 从被拒清单重新编辑：表单的初值与保存时记下什么。 */
export interface OrderRevision {
  /** 被拒的操作 */
  readonly id: string;
  /** 改单的订单；被拒的是建单时为 null（保存时新建一张） */
  readonly orderId: string | null;
  /**
   * 表单的初值：建单是记下时的内容，改单是被拒的改法叠在页面上此刻的订单上（被拒的改单带着状态时连同状态；表单没有状态这一项，
   * 保存时照样记下它，见 {@link OrderBook.revise}）
   */
  readonly draft: OrderUpdateDraft;
}

/** 一次推送的汇总（按操作）：已生效、被拒、结果待确认各几个，以及推送有没有中途停下、为什么。 */
export interface OrderPushSummary {
  readonly applied: number;
  readonly rejected: number;
  readonly unconfirmed: number;
  /** `identity`：发起人不是调用者；`signed-out`：登录已失效；`network`：没收到响应；null：全部发完 */
  readonly stopped: 'identity' | 'signed-out' | 'network' | null;
}

/** 订单页的状态快照（不可变，变化时整体替换）。 */
export interface OrderBookState {
  /** 第一次读出订单库之前为 false */
  readonly ready: boolean;
  readonly orders: readonly OrderView[];
  /** 未推送的操作数（只在此设备） */
  readonly unpushed: number;
  /** 结果待确认的操作数 */
  readonly unconfirmed: number;
  /** 待拉取的变更数 */
  readonly pullable: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly rejected: readonly RejectedOperation[];
  /** 正在推送或拉取 */
  readonly running: 'push' | 'pull' | null;
  /**
   * 最近一次推送的汇总；还没推送过为 null。之后未推送的操作变了（本页或另一个标签页记下、撤销、重做、从被拒清单重新编辑）就撤下、
   * 回到 null，直到下一次推送：汇总说的是那一次推送，不替之后记下的操作说话（AC#8）。拉取、核对被拒清单与授权变化不撤
   */
  readonly summary: OrderPushSummary | null;
  /** 最近一次推送或拉取的失败说明（已经过词条表）；没有为 null */
  readonly failure: string | null;
  readonly online: boolean;
  readonly grants: 'unknown' | 'known';
  /** 有编辑权：记下操作与推送 */
  readonly canEdit: boolean;
  /** 有成员管理权：删除已取消的用户订单 */
  readonly canManage: boolean;
}

/** 订单簿的依赖。 */
export interface OrderBookDependencies {
  readonly store: OrderStore;
  readonly send: OrderCommandSender;
  /** 记下操作的账号（发起人） */
  readonly userId: string;
  /** 工作台：命令里的团队与应用 */
  readonly workspace: { readonly teamId: string; readonly appId: string };
  /** 此刻是否在线 */
  readonly online: () => boolean;
  /** 订阅在线状态的变化；返回取消订阅 */
  readonly onOnline?: (listener: () => void) => () => void;
  /** 未推送与结果待确认的操作数变了（写进本机记录，退出确认与「此设备上的数据」读它） */
  readonly onUnpushed?: (count: number) => void;
  /** 生成标识（单测替换），缺省 `crypto.randomUUID()` */
  readonly uuid?: () => string;
  /** 此刻（单测替换），缺省 `Date.now` */
  readonly now?: () => number;
  /** 没收到响应时自动重试前各等多久（毫秒），次数即重试次数；缺省 {@link defaultRetryDelays} */
  readonly retryDelays?: readonly number[];
  /** 等待（单测替换），缺省 `setTimeout` */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** 没收到响应时的自动重试：先等 1 秒、再等 3 秒，以同一个幂等键各重发一次。 */
export const defaultRetryDelays: readonly number[] = [1000, 3000];

/** 新建订单的输入（表单）。 */
export interface OrderDraft {
  readonly number: string;
  readonly amount: number;
  readonly items: readonly {
    readonly id?: string;
    readonly name: string;
    readonly unitPrice: number;
    readonly quantity: number;
  }[];
}

/**
 * 改单的输入：表单给的订单号、金额与订单项（给出的是改完之后的全部），加上可选的状态。状态只对成员建的订单生效：成员建的订单的改单
 * 不受状态机约束（ADMIN-US-287），可以把状态改成四种中的任何一种，并发靠改单带着的修订号裁决（旧的被拒）；确认、完成、取消与处理备注
 * 不带修订号，对两种来源都按状态机（{@link transitionTarget}）。界面不给改状态的入口，经订单簿绕过界面记下的照样推送，用户订单的改单
 * 带着状态由服务端拒绝。
 */
export interface OrderUpdateDraft extends OrderDraft {
  /** 改成的状态；不给或与页面上此刻的相同时不改 */
  readonly status?: OrderStatus;
}

/** 叠到页面上的操作（未推送、结果待确认与已生效），按记下的顺序。 */
const overlaid: readonly OrderOperationState[] = ['pending', 'unconfirmed', 'applied'];
/** 标记的优先顺序：前面的盖过后面的。 */
const markerRank = ['unconfirmed', 'unpushed', 'applied', 'none'] as const;
const markerOf = (state: OrderOperationState): OrderView['marker'] =>
  state === 'pending' ? 'unpushed'
  : state === 'unconfirmed' ? 'unconfirmed'
  : 'applied';
const stronger = (a: OrderView['marker'], b: OrderView['marker']) =>
  markerRank.indexOf(a) <= markerRank.indexOf(b) ? a : b;

/**
 * 状态机：状态动作之后的状态；动作在当前状态下不合规时为 null（备注不改状态）。两种来源一样（与服务端的订单命令同一套规则，迁移
 * `202612130284_orders.sql`）：状态动作不带修订号，状态机是它们唯一的并发裁决。订单页按它显隐状态动作与处理备注的入口，叠加按它。
 *
 * @param status - 当前状态
 * @param type - 动作
 * @returns 动作之后的状态；不合规时为 null
 */
export function transitionTarget(status: OrderStatus, type: OrderTransition): OrderStatus | null {
  if (type === 'confirm') return status === 'pending' ? 'confirmed' : null;
  if (type === 'complete') return status === 'confirmed' ? 'completed' : null;
  return (
    status === 'pending' || status === 'confirmed' ?
      type === 'cancel' ?
        'cancelled'
      : status
    : null
  );
}

/** 叠操作时的可变订单。 */
type Draft = { -readonly [K in keyof OrderView]: OrderView[K] };

const byPosition = (a: { seq: number }, b: { seq: number }) => a.seq - b.seq;

/** 把一个操作叠到订单上（订单不在时，只有建单会生成它）。 */
function applyChange(views: Map<string, Draft>, operation: OrderOperationRecord): void {
  const { change, orderId } = operation;
  const view = views.get(orderId);
  if (change.type === 'create') {
    if (!view) views.set(orderId, createdView(operation, change));
    else view.marker = stronger(view.marker, markerOf(operation.state));
    return;
  }
  if (!view) return;
  if (change.type === 'delete') {
    views.delete(orderId);
    return;
  }
  view.marker = stronger(view.marker, markerOf(operation.state));
  view.revision = operation.revision ?? view.revision + 1;
  if (change.type === 'update') {
    view.number = change.order?.number ?? view.number;
    view.amount = change.order?.amount ?? view.amount;
    view.status = change.order?.status ?? view.status;
    view.items = mergedItems(view.items, orderId, change.items);
    return;
  }
  view.status = transitionTarget(view.status, change.type) ?? view.status;
  if (change.note !== undefined) view.note = change.note.trim() || null;
}

/** 建单操作叠出的订单：云端还没有它。 */
function createdView(operation: OrderOperationRecord, change: Extract<OrderChange, { type: 'create' }>): Draft {
  return {
    id: operation.orderId,
    number: change.order.number,
    amount: change.order.amount,
    revision: operation.revision ?? 1,
    status: 'pending',
    note: null,
    source: 'member',
    customerEmail: null,
    placedAt: operation.recordedAt,
    items: change.items.map(item => ({ ...item, orderId: operation.orderId })),
    marker: markerOf(operation.state),
    local: operation.state !== 'applied'
  };
}

/** 改单里的订单项：新增或修改的按标识替换或追加，删除的去掉。 */
function mergedItems(
  items: readonly OrderItemRecord[],
  orderId: string,
  change: Extract<OrderChange, { type: 'update' }>['items']
): OrderItemRecord[] {
  const removed = new Set(change?.delete ?? []);
  const next = items.filter(item => !removed.has(item.id));
  for (const item of change?.upsert ?? []) {
    const at = next.findIndex(existing => existing.id === item.id);
    const record = { ...item, orderId };
    if (at === -1) next.push(record);
    else next[at] = record;
  }
  return next;
}

/**
 * 页面上的订单：副本加上未推送、结果待确认与已生效的操作（按记下的顺序叠上去），按下单时间从新到旧。
 *
 * @param snapshot - 订单库此刻的内容
 * @returns 订单
 */
export function overlayOrders(snapshot: OrderSnapshot): OrderView[] {
  const itemsOf = new Map<string, OrderItemRecord[]>();
  for (const item of snapshot.items) itemsOf.set(item.orderId, [...(itemsOf.get(item.orderId) ?? []), item]);
  const views = new Map<string, Draft>(
    snapshot.orders.map(order => [
      order.id,
      { ...order, items: itemsOf.get(order.id) ?? [], marker: 'none' as const, local: false }
    ])
  );
  const active = snapshot.operations.filter(operation => overlaid.includes(operation.state)).sort(byPosition);
  for (const operation of active) applyChange(views, operation);
  return [...views.values()].sort((a, b) => b.placedAt - a.placedAt || a.number.localeCompare(b.number));
}

/** 撤销时取的操作：叠在页面上的最后一个操作，它还没推送才能撤销（推送之后锁定，AC#7）。 */
function undoable(operations: readonly OrderOperationRecord[]): OrderOperationRecord | undefined {
  const last = operations
    .filter(operation => overlaid.includes(operation.state))
    .sort(byPosition)
    .at(-1);
  return last?.state === 'pending' ? last : undefined;
}

/** 重做时取的操作：最早撤销的那一个之前的都已重做，按顺序取最靠前的撤销项。 */
function redoable(operations: readonly OrderOperationRecord[]): OrderOperationRecord | undefined {
  return operations.filter(operation => operation.state === 'undone').sort(byPosition)[0];
}

/** 被拒清单：被拒的操作，订单号取记下时页面上的（建单取自己的）。 */
function rejectedOf(snapshot: OrderSnapshot, orders: readonly OrderView[]): RejectedOperation[] {
  const numbers = new Map(snapshot.orders.map(order => [order.id, order.number]));
  for (const order of orders) numbers.set(order.id, order.number);
  return snapshot.operations
    .filter(operation => operation.state === 'rejected')
    .sort(byPosition)
    .map(operation => ({
      id: operation.id,
      orderId: operation.orderId,
      number:
        operation.change.type === 'create' ? operation.change.order.number : (numbers.get(operation.orderId) ?? ''),
      type: operation.change.type,
      reason: operation.reason ?? 'error',
      message: operation.message,
      revisable: !!revisionOf(operation, orders)
    }));
}

/**
 * 一个被拒的操作重新编辑时的表单初值：建单取记下时的内容（订单项去掉标识，保存时另生成）；改单要那张订单还在页面上、是成员建的，
 * 取被拒的改法叠在它此刻的样子上（拉取之后就是云端最新的），被拒的改法带着状态时连同状态。状态动作、处理备注与删除没有表单，只能核对。
 */
function revisionOf(operation: OrderOperationRecord, orders: readonly OrderView[]): OrderRevision | null {
  const { change, orderId } = operation;
  if (change.type === 'create') {
    const items = change.items.map(({ name, unitPrice, quantity }) => ({ name, unitPrice, quantity }));
    return { id: operation.id, orderId: null, draft: { ...change.order, items } };
  }
  const view = orders.find(order => order.id === orderId);
  // 云端已不存在的订单：拉取之前页面上还有它，改了再推送只会再被拒一次
  if (change.type !== 'update' || !view || view.source !== 'member' || operation.reason === 'not_found') return null;
  const draft: OrderUpdateDraft = {
    number: change.order?.number ?? view.number,
    amount: change.order?.amount ?? view.amount,
    items: mergedItems(view.items, orderId, change.items).map(({ id, name, unitPrice, quantity }) => ({
      id,
      name,
      unitPrice,
      quantity
    })),
    ...(change.order?.status !== undefined && { status: change.order.status })
  };
  return { id: operation.id, orderId, draft };
}

/** 推送时发给服务端的命令：发起人、幂等键与工作台加上操作的内容。 */
function commandOf(operation: OrderOperationRecord, workspace: OrderBookDependencies['workspace']): OrderCommand {
  const base = { key: operation.key, initiator: operation.initiator, teamId: workspace.teamId, appId: workspace.appId };
  const { type, ...change } = operation.change;
  if (type === 'create') {
    const created = operation.change as Extract<OrderChange, { type: 'create' }>;
    return { ...base, type, order: { id: operation.orderId, ...created.order }, items: created.items };
  }
  return { ...base, type, orderId: operation.orderId, ...change };
}

const emptyState: OrderBookState = {
  ready: false,
  orders: [],
  unpushed: 0,
  unconfirmed: 0,
  pullable: 0,
  canUndo: false,
  canRedo: false,
  rejected: [],
  running: null,
  summary: null,
  failure: null,
  online: false,
  grants: 'unknown',
  canEdit: false,
  canManage: false
};

/** 推送中途停下时的说明。 */
const stoppedMessages: Readonly<Record<NonNullable<OrderPushSummary['stopped']>, string>> = {
  identity: '账号已切换：没有推送的订单操作仍在此设备，用记下它们的账号重新登录后可以核对并继续推送',
  'signed-out': '登录已失效：重新登录后再推送订单',
  network: '没有收到服务端的回应：这个操作标为结果待确认，联网后再推送或拉取时先核对'
};

/** 订单簿：订单页的状态与动作，见模块说明。 */
export class OrderBook {
  readonly #deps: OrderBookDependencies;
  readonly #listeners = new Set<() => void>();
  readonly #unsubscribe: (() => void)[] = [];
  #state: OrderBookState = emptyState;
  #snapshot: OrderSnapshot = { orders: [], items: [], operations: [] };
  /** 上次读出订单库时未推送的操作（{@link pendingKey}）：变了就撤下推送汇总 */
  #pending = '';
  /** 写入与读取排成一队：记下、撤销、推送的结果不互相穿插 */
  #queue: Promise<unknown> = Promise.resolve();
  #disposed = false;

  /** 当前快照。 */
  get state(): OrderBookState {
    return this.#state;
  }

  constructor(deps: OrderBookDependencies) {
    this.#deps = deps;
    this.#unsubscribe.push(deps.store.onChange(() => void this.reload()));
    this.#unsubscribe.push(deps.store.onPullable(() => this.#publish({})));
    // 降权与恢复编辑权：写入口不用拉取即随订单库的授权快照重算，已记下的操作不动（AC#10、AC#20）
    this.#unsubscribe.push(deps.store.onGrants(() => this.#publish({})));
    if (deps.onOnline) this.#unsubscribe.push(deps.onOnline(() => this.#publish({})));
  }

  /**
   * 订阅变化。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** 停止订阅订单库（页面卸载、订单库锁定时）；之后不再通知，进行中的推送发完手上这一个就停。 */
  dispose(): void {
    this.#disposed = true;
    for (const unsubscribe of this.#unsubscribe.splice(0)) unsubscribe();
    this.#listeners.clear();
  }

  /**
   * 手上的写入与推送都落地之后完成（关库之前等它：推送的回执要写进订单库）。
   *
   * @returns 队列空了时完成
   */
  idle(): Promise<void> {
    return this.#queue.then(() => undefined);
  }

  /** 重读订单库。 */
  reload(): Promise<void> {
    return this.#enqueue(() => this.#load());
  }

  /**
   * 新建一张订单（连同订单项）：记成一个建单操作。
   *
   * @param draft - 订单号、金额与订单项
   * @returns 新订单的标识
   */
  async create(draft: OrderDraft): Promise<string> {
    const orderId = this.#uuid();
    await this.#record(orderId, this.#createChange(draft));
    return orderId;
  }

  /**
   * 修改一张成员建的订单：订单号、金额与订单项（给出的订单项是改完之后的全部；与页面上现有的比对出新增、修改与删除），以及状态
   * （不受状态机约束、带着修订号，见 {@link OrderUpdateDraft}）。界面只对成员建的订单给出修改入口、不给改状态的入口，这里不拦：
   * 裁决在服务端（绕过界面记下的用户订单的改单照样推送、由服务端拒绝，ADMIN-US-287 AC#5）。
   *
   * @param orderId - 订单
   * @param draft - 改完之后的订单号、金额与订单项，可选的状态
   */
  async update(orderId: string, draft: OrderUpdateDraft): Promise<void> {
    const change = this.#updateChange(orderId, draft);
    if (change) await this.#record(orderId, change);
  }

  /**
   * 被拒清单里一项重新编辑时的表单初值（见 {@link OrderRevision}）；状态动作、删除与订单已不在页面上的改单不能重新编辑，为 null。
   *
   * @param id - 被拒的操作
   * @returns 表单初值
   */
  revision(id: string): OrderRevision | null {
    const operation = this.#snapshot.operations.find(item => item.id === id && item.state === 'rejected');
    return operation ? revisionOf(operation, this.#state.orders) : null;
  }

  /**
   * 从被拒清单重新编辑之后保存：被拒的是建单时新建一张（新的订单标识），是改单时按页面上此刻的订单记下改单（带着此刻的修订号）；
   * 记下之后把被拒的那一项移出清单。没有改动的改单不记操作，只移出清单。被拒的改单带着状态时，表单（没有状态这一项）交回的内容
   * 不带状态，照样按被拒的状态记下，不悄悄丢掉。
   *
   * @param id - 被拒的操作
   * @param draft - 改正之后的订单号、金额与订单项；不带状态时沿用被拒的改单里的
   * @returns 记下操作的订单
   * @throws `invalid`：这一项不能重新编辑（{@link OrderBook.revision} 为 null）；`forbidden`：没有编辑权
   */
  revise(id: string, draft: OrderUpdateDraft): Promise<string> {
    return this.#enqueue(async () => {
      const revision = this.revision(id);
      demand(revision, 'invalid', '这个被拒的操作不能重新编辑');
      const orderId = revision.orderId ?? this.#uuid();
      const change =
        revision.orderId ?
          this.#updateChange(orderId, { ...draft, status: draft.status ?? revision.draft.status })
        : this.#createChange(draft);
      if (change) await this.#recordNow(orderId, change);
      await this.#deps.store.removeOperations([id]);
      await this.#load();
      return orderId;
    });
  }

  /**
   * 删除一张订单：成员建的随时可删；用户订单只有已取消的、且要成员管理权。界面按这条规则显隐入口，这里不拦：裁决在服务端
   * （绕过界面记下的操作照样推送、由服务端拒绝，ADMIN-US-287 AC#5）。
   *
   * @param orderId - 订单
   */
  async remove(orderId: string): Promise<void> {
    const view = this.#view(orderId);
    await this.#record(orderId, { type: 'delete', baseRevision: view.revision });
  }

  /**
   * 状态动作或处理备注：确认、完成、取消，或只写处理备注。状态机（两种来源一样，{@link transitionTarget}）由界面显隐入口、服务端裁决，
   * 这里不拦。
   *
   * @param orderId - 订单
   * @param type - 动作
   * @param note - 处理备注；不给时不改备注
   */
  async transition(orderId: string, type: OrderTransition, note?: string): Promise<void> {
    this.#view(orderId);
    await this.#record(orderId, { type, ...(note !== undefined && { note }) });
  }

  /** 撤销最后一个未推送的操作（推送之后不能撤销）。 */
  undo(): Promise<void> {
    return this.#enqueue(async () => {
      const operation = undoable(this.#snapshot.operations);
      if (!operation) return;
      await this.#deps.store.updateOperation(operation.id, { state: 'undone' });
      await this.#load();
    });
  }

  /** 重做最近撤销的操作。 */
  redo(): Promise<void> {
    return this.#enqueue(async () => {
      const operation = redoable(this.#snapshot.operations);
      if (!operation) return;
      await this.#deps.store.updateOperation(operation.id, { state: 'pending' });
      await this.#load();
    });
  }

  /**
   * 从被拒清单移出（核对过了）。
   *
   * @param id - 被拒的操作；不给时清空清单
   */
  dismiss(id?: string): Promise<void> {
    return this.#enqueue(async () => {
      const ids = this.#snapshot.operations
        .filter(operation => operation.state === 'rejected' && (id === undefined || operation.id === id))
        .map(operation => operation.id);
      if (ids.length) await this.#deps.store.removeOperations(ids);
      await this.#load();
    });
  }

  /**
   * 推送：先以原幂等键重发结果待确认的操作，再按记下的顺序发未推送的操作，逐个按回执落地（见模块说明）。
   *
   * @returns 这次推送的汇总
   * @throws `offline`：离线；`forbidden`：本机判定没有编辑权；`running`：正在推送或拉取
   */
  async push(): Promise<OrderPushSummary> {
    demand(this.#deps.online(), 'offline', '需要联网才能推送订单');
    demand(orderFeature(this.#deps.store, 'orders-write'), 'forbidden', '没有编辑权，不能推送订单操作');
    return this.#run('push', async () => {
      const { rejectedForbidden, ...result } = await this.#send(['unconfirmed', 'pending']);
      if (rejectedForbidden) await this.#deps.store.refreshGrants().catch(() => undefined);
      this.#publish({ summary: result, failure: result.stopped ? stoppedText(result.stopped) : null });
      return result;
    });
  }

  /**
   * 拉取：先核对结果待确认的操作（不重复生效），再拉副本；拉到之后已生效的操作由副本取代、撤下。
   *
   * @throws `offline`：离线；`running`：正在推送或拉取；核对时没收到响应或换了账号时 `uncertain`，不拉取
   */
  async pull(): Promise<void> {
    demand(this.#deps.online(), 'offline', '需要联网才能拉取订单');
    return this.#run('pull', async () => {
      const confirmed = await this.#send(['unconfirmed']);
      if (confirmed.stopped) {
        this.#publish({ failure: stoppedText(confirmed.stopped) });
        throw new CollaborationError('uncertain', stoppedMessages[confirmed.stopped]);
      }
      await this.#deps.store.pull();
      const settled = (await this.#deps.store.load()).operations.filter(operation => operation.state === 'applied');
      if (settled.length) await this.#deps.store.removeOperations(settled.map(operation => operation.id));
      await this.#load();
      await this.#deps.store.refreshPullable().catch(() => undefined);
      this.#publish({ failure: null });
    });
  }

  /** 记下一个操作（排进队列）。 */
  #record(orderId: string, change: OrderChange): Promise<void> {
    return this.#enqueue(() => this.#recordNow(orderId, change));
  }

  /** 记下一个操作：丢弃重做栈，顺序接在最后。调用方已在队列里。 */
  async #recordNow(orderId: string, change: OrderChange): Promise<void> {
    demand(orderFeature(this.#deps.store, 'orders-write'), 'forbidden', '没有编辑权，不能记下订单操作');
    const operations = this.#snapshot.operations;
    const undone = operations.filter(operation => operation.state === 'undone').map(operation => operation.id);
    if (undone.length) await this.#deps.store.removeOperations(undone);
    const seq = Math.max(0, ...operations.map(operation => operation.seq)) + 1;
    await this.#deps.store.addOperation({
      key: this.#uuid(),
      initiator: this.#deps.userId,
      seq,
      orderId,
      change,
      state: 'pending',
      reason: null,
      message: null,
      revision: null,
      recordedAt: (this.#deps.now ?? Date.now)()
    });
    await this.#load();
  }

  /** 建单：订单号、金额与订单项，新的订单项生成标识。 */
  #createChange(draft: OrderDraft): OrderChange {
    const items = draft.items.map(item => ({ ...item, id: item.id ?? this.#uuid() }));
    return { type: 'create', order: { number: draft.number, amount: draft.amount }, items };
  }

  /**
   * 改单：与页面上此刻的订单比对出改了什么（订单号、金额、状态；给出的订单项是改完之后的全部：新增、修改与删除），带着此刻的修订号；
   * 什么都没改时为 null（不记操作：服务端照样会把修订号加一，白占一个操作）。
   */
  #updateChange(orderId: string, draft: OrderUpdateDraft): OrderChange | null {
    const view = this.#view(orderId);
    const kept = new Set(draft.items.flatMap(item => (item.id ? [item.id] : [])));
    const before = new Map(view.items.map(item => [item.id, item]));
    const upsert = draft.items
      .map(item => ({ ...item, id: item.id ?? this.#uuid() }))
      .filter(item => !sameItem(before.get(item.id), item));
    const removed = view.items.filter(item => !kept.has(item.id)).map(item => item.id);
    const order = {
      ...(draft.number !== view.number && { number: draft.number }),
      ...(draft.amount !== view.amount && { amount: draft.amount }),
      ...(draft.status !== undefined && draft.status !== view.status && { status: draft.status })
    };
    const items = { ...(upsert.length && { upsert }), ...(removed.length && { delete: removed }) };
    if (!Object.keys(order).length && !Object.keys(items).length) return null;
    return {
      type: 'update',
      baseRevision: view.revision,
      ...(Object.keys(order).length && { order }),
      ...(Object.keys(items).length && { items })
    };
  }

  /**
   * 按顺序发出给定状态的操作，逐个落地回执；同一张订单上前一个被拒，后面的随之被拒，不再发出。
   */
  async #send(states: readonly OrderOperationState[]): Promise<OrderPushSummary & { rejectedForbidden: boolean }> {
    const queue = (await this.#deps.store.load()).operations
      .filter(operation => states.includes(operation.state))
      .sort((a, b) => states.indexOf(a.state) - states.indexOf(b.state) || a.seq - b.seq);
    const failedOrders = new Set<string>();
    const tally = { applied: 0, rejected: 0, unconfirmed: 0, stopped: null as OrderPushSummary['stopped'] };
    let rejectedForbidden = false;
    for (const operation of queue) {
      if (this.#disposed) break;
      if (failedOrders.has(operation.orderId)) {
        await this.#reject(operation, 'dependency', null);
        tally.rejected++;
        continue;
      }
      const reply = await this.#deliver(commandOf(operation, this.#deps.workspace));
      const outcome = await this.#land(operation, reply);
      // 没有编辑权的被拒不连带后面的：它们各自发出、各自由服务端拒绝（AC#20）
      if (outcome === 'rejected' && reply.kind !== 'forbidden') failedOrders.add(operation.orderId);
      if (reply.kind === 'forbidden') rejectedForbidden = true;
      if (outcome === 'applied' || outcome === 'rejected' || outcome === 'unconfirmed') tally[outcome]++;
      if (outcome === 'unconfirmed') tally.stopped = 'network';
      if (outcome === 'identity' || outcome === 'signed-out') tally.stopped = outcome;
      if (tally.stopped) break;
    }
    await this.#load();
    return { ...tally, rejectedForbidden };
  }

  /**
   * 发一个命令：没收到响应时按 {@link OrderBookDependencies.retryDelays} 等一会儿，以同一个幂等键重发；离线了、页面卸载了或重试用完
   * 才交回没收到响应。等重试的期间换了账号，重试收到的就是发起人不是调用者（AC#17）。
   */
  async #deliver(command: OrderCommand): Promise<OrderReply> {
    const attempt = () => this.#deps.send(command).catch((): OrderReply => ({ kind: 'no-response' }));
    const sleep = this.#deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    let reply = await attempt();
    for (const delay of this.#deps.retryDelays ?? defaultRetryDelays) {
      if (reply.kind !== 'no-response' || this.#disposed || !this.#deps.online()) break;
      await sleep(delay);
      reply = await attempt();
    }
    return reply;
  }

  /** 一个操作的回执落地：返回它的结果，或推送要停下的原因。 */
  async #land(
    operation: OrderOperationRecord,
    reply: OrderReply
  ): Promise<'applied' | 'rejected' | 'unconfirmed' | 'identity' | 'signed-out'> {
    const store = this.#deps.store;
    if (reply.kind === 'receipt' && reply.receipt.status === 'applied') {
      await store.updateOperation(operation.id, {
        state: 'applied',
        revision: reply.receipt.revision ?? null,
        reason: null,
        message: null
      });
      return 'applied';
    }
    if (reply.kind === 'receipt') {
      await this.#reject(operation, reply.receipt.reason ?? 'error', reply.receipt.message ?? null);
      return 'rejected';
    }
    if (reply.kind === 'forbidden') {
      await this.#reject(operation, 'forbidden', null);
      return 'rejected';
    }
    if (reply.kind === 'failed') {
      await this.#reject(operation, 'error', reply.message);
      return 'rejected';
    }
    if (reply.kind === 'no-response') {
      await store.updateOperation(operation.id, { state: 'unconfirmed' });
      return 'unconfirmed';
    }
    return reply.kind === 'initiator' ? 'identity' : 'signed-out';
  }

  #reject(operation: OrderOperationRecord, reason: OrderRejectReason, message: string | null): Promise<void> {
    return this.#deps.store.updateOperation(operation.id, { state: 'rejected', reason, message });
  }

  /** 推送与拉取互斥，期间页面停用两个入口。 */
  async #run<T>(running: 'push' | 'pull', work: () => Promise<T>): Promise<T> {
    demand(this.#state.running === null, 'running', '订单正在推送或拉取');
    this.#publish({ running });
    try {
      return await this.#enqueue(work);
    } catch (error) {
      this.#publish({ failure: failureText(error) });
      throw error;
    } finally {
      this.#publish({ running: null });
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async #load(): Promise<void> {
    if (this.#disposed) return;
    this.#snapshot = await this.#deps.store.load();
    const operations = this.#snapshot.operations;
    const orders = overlayOrders(this.#snapshot);
    const count = (state: OrderOperationState) => operations.filter(operation => operation.state === state).length;
    // 未推送的操作变了：上一次推送的汇总不再说明眼下的情形，撤下（推送自己随后写上这一次的汇总）
    const pending = pendingKey(operations);
    const changed = pending !== this.#pending;
    this.#pending = pending;
    this.#publish({
      ...(changed && { summary: null }),
      ready: true,
      orders,
      unpushed: count('pending'),
      unconfirmed: count('unconfirmed'),
      canUndo: !!undoable(operations),
      canRedo: !!redoable(operations),
      rejected: rejectedOf(this.#snapshot, orders)
    });
    this.#deps.onUnpushed?.(count('pending') + count('unconfirmed'));
  }

  #publish(patch: Partial<OrderBookState>): void {
    if (this.#disposed) return;
    const { store } = this.#deps;
    this.#state = {
      ...this.#state,
      ...patch,
      pullable: store.pullable(),
      online: this.#deps.online(),
      grants: store.grantsStatus(),
      canEdit: orderFeature(store, 'orders-write'),
      canManage: orderFeature(store, 'orders-delete-cancelled')
    };
    for (const listener of [...this.#listeners]) listener();
  }

  #view(orderId: string): OrderView {
    const view = this.#state.orders.find(order => order.id === orderId);
    demand(view, 'not_found', '云端已不存在这张订单');
    return view;
  }

  #uuid(): string {
    return (this.#deps.uuid ?? (() => crypto.randomUUID()))();
  }
}

/**
 * 订单页的一个功能此刻可不可用：读订单库自己的授权快照，经功能权限表判定（ADMIN-US-284 的两行与 ADMIN-US-287 追加的一行），与工作台的
 * 入口同一个判定函数；只决定界面呈现，裁决在服务端的订单命令。
 *
 * @param store - 订单库
 * @param key - 订单的功能键
 * @returns 是否可用
 */
export function orderFeature(
  store: Pick<OrderStore, 'grantsStatus' | 'permits'>,
  key: Extract<SpaceFeatureKey, `orders-${string}`>
): boolean {
  return spaceFeatureState(key, snapshotGrants(store)).state === 'available';
}

/** 未推送的操作（标识按记下的顺序）的比较键：记下、撤销、重做与推送都会改变它，拉取与核对被拒清单不会。 */
function pendingKey(operations: readonly OrderOperationRecord[]): string {
  return operations
    .filter(operation => operation.state === 'pending')
    .sort(byPosition)
    .map(operation => operation.id)
    .join(',');
}

/** 两条订单项的内容是否相同（改单只发有变化的）。 */
function sameItem(before: OrderItemRecord | undefined, after: OrderItemInput): boolean {
  return (
    !!before && before.name === after.name && before.unitPrice === after.unitPrice && before.quantity === after.quantity
  );
}

/** 推送中途停下的说明（经词条表）。 */
function stoppedText(stopped: NonNullable<OrderPushSummary['stopped']>): string {
  return stoppedMessages[stopped];
}

/** 推送或拉取失败的说明：错误自己的消息，没有时写「操作失败」。 */
function failureText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '操作失败';
}
