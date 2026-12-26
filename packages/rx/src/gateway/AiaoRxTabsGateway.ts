import { BroadcastTopic, createBroadcastTopic, LeaderElection } from '@aiao/utils';
import { Subscription } from 'rxjs';
import {
  AiaoRxEvent,
  CapabilityEnabledEvent,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  isCrossTabEvent,
  PeerLeftEvent
} from '../rx-events.js';
import { tryGetEntityStatus } from '../rx-utils.js';
import {
  GATEWAY_MESSAGE_CAPABILITY_ENABLED,
  GATEWAY_MESSAGE_ENTITY_EVENT,
  GATEWAY_MESSAGE_FIRST_CONNECTED_AT,
  GATEWAY_MESSAGE_HELLO,
  GATEWAY_MESSAGE_PRESENT,
  GatewayMessage
} from './gateway.interface.js';
import { PeerPresence } from './peer-presence.js';

/**
 * 网关配置
 */
export interface AiaoRxTabsGatewayOptions {
  /** 数据库名称（作为频道名称前缀） */
  dbName: string;
  /** 客户端 ID */
  clientId: string;
}

/**
 * 事件派发回调
 */
type EventDispatcher = (event: AiaoRxEvent) => void;

/**
 * 事件监听器注册函数
 */
type EventListenerRegistrar = (type: string, listener: (event: AiaoRxEvent) => void) => void;

/**
 * 事件监听器移除函数
 */
type EventListenerRemover = (type: string, listener: (event: AiaoRxEvent) => void) => void;

/**
 * 校验 BroadcastChannel 收到的数据是否为合法网关消息。
 * 跨 tab 消息属于不可信输入，反序列化后可能是 null 或任意结构，
 * 必须先校验再分发，否则后续 `'entities' in event` 等操作会抛错。
 */
const isGatewayMessage = (value: unknown): value is GatewayMessage => {
  if (typeof value !== 'object' || value === null) return false;
  const msg = value as Record<string, unknown>;
  return typeof msg['type'] === 'string' && typeof msg['clientId'] === 'string' && typeof msg['messageId'] === 'string';
};

/**
 * 校验跨 tab 传来的 event 是否为合法的 AiaoRxEvent 形状
 */
const isAiaoRxEventLike = (value: unknown): value is AiaoRxEvent =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';

const isolateBinaryViews = (value: unknown, seen = new WeakSet<object>()): unknown => {
  if (value instanceof Uint8Array) return value.slice();
  if (typeof value !== 'object' || value === null || value instanceof Date || seen.has(value)) return value;

  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      value[index] = isolateBinaryViews(item, seen);
    });
    return value;
  }

  Object.keys(value).forEach(key => {
    Reflect.set(value, key, isolateBinaryViews(Reflect.get(value, key), seen));
  });
  return value;
};

const cloneGatewayEvent = (event: AiaoRxEvent): AiaoRxEvent =>
  isolateBinaryViews(structuredClone(event)) as AiaoRxEvent;

/** 值是不是核心构造的实体实例（Proxy，结构化克隆不了）。 */
const isEntityInstance = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && tryGetEntityStatus(value) !== undefined;

/** 关系对象：一个实体实例，或装着实体实例的数组。 */
const isRelationValue = (value: unknown): boolean =>
  isEntityInstance(value) || (Array.isArray(value) && value.some(isEntityInstance));

/**
 * 实体事件负载（patch / inversePatch）的出站快照：普通对象，不含关系对象。
 *
 * @remarks
 * `notifyExternalUpdate` 的 patch 类型是 `Partial<InstanceType<T>>`，直接传实体实例是合法输入，
 * 而实体实例是 Proxy，`postMessage` 克隆不了，会同步抛 `DataCloneError`。逐键拷成普通对象；
 * 指向别的实体实例的属性不跨 tab——克隆不了，在另一个 tab 里也只会变成一个冒充实体的普通对象，
 * 关系身份由外键列携带。其余值（bigint、Date、二进制视图）原样交给结构化克隆。
 */
const snapshotPayload = (payload: unknown): unknown => {
  if (typeof payload !== 'object' || payload === null) return payload;
  return Object.fromEntries(Object.entries(payload).filter(([, value]) => !isRelationValue(value)));
};

/**
 * 出站实体事件的可结构化克隆副本（表集标签、来源标记等其余字段原样保留）。
 *
 * @param event - 本地产生的实体事件
 * @returns 可以交给 `postMessage` 的副本；没有 `entities` 的事件原样返回
 */
const toOutboundEvent = (event: AiaoRxEvent): AiaoRxEvent => {
  if (!('entities' in event) || !Array.isArray(event.entities)) return event;
  const entities = event.entities.map((entity: { patch?: unknown; inversePatch?: unknown }) => ({
    ...entity,
    patch: snapshotPayload(entity.patch),
    inversePatch: snapshotPayload(entity.inversePatch)
  }));
  return { ...event, entities } as AiaoRxEvent;
};

/**
 * AiaoRx 多 Tab 网关
 *
 * 统一管理多 tab 之间的事件广播和元数据同步：
 * 1. 实体变更事件广播（CREATE/UPDATE/REMOVE）
 * 2. 首次连接时间同步（Leader 响应 Hello）
 * 3. 发现别的 tab 离开（{@link PeerPresence}），派 {@link PeerLeftEvent}
 *
 * 通过单一 BroadcastChannel 处理所有消息，使用 discriminated union 区分消息类型
 */
export class AiaoRxTabsGateway {
  /** 已处理 messageId 的去重窗口上限；超出后按接收顺序淘汰最旧的一条 */
  static readonly #MAX_SEEN_MESSAGE_IDS = 256;

  readonly #topic: BroadcastTopic<GatewayMessage>;
  readonly #leaderElection: LeaderElection;
  readonly #clientId: string;
  readonly #dbName: string;
  readonly #subscriptions: Subscription[] = [];
  readonly #seenMessageIds = new Set<string>();

  #presence?: PeerPresence;
  #removeEventListener?: EventListenerRemover;
  #forwardHandler?: (event: AiaoRxEvent) => void;

  #initialized = false;
  #destroyed = false;

  #isLeader = false;
  #firstConnectedAt?: Date;
  #messageCounter = 0;

  /**
   * 标记当前是否正在处理远程事件
   * 用于防止将接收到的远程事件再次广播出去
   */
  #processingRemoteEvent = false;

  /**
   * 获取首次连接时间
   */
  get firstConnectedAt(): Date | undefined {
    return this.#firstConnectedAt;
  }

  /**
   * 获取是否为 Leader
   */
  get isLeader(): boolean {
    return this.#isLeader;
  }

  constructor(options: AiaoRxTabsGatewayOptions) {
    this.#clientId = options.clientId;
    this.#dbName = options.dbName;
    this.#topic = createBroadcastTopic<GatewayMessage>(`${options.dbName}_gateway`);
    this.#leaderElection = new LeaderElection(`${options.dbName}_leader`);
  }

  /**
   * 初始化网关
   *
   * @param dispatchEvent - 事件派发函数（用于将接收到的事件分发给本地）
   * @param addEventListener - 事件监听器注册函数（用于监听本地事件并广播）
   * @param removeEventListener - 事件监听器移除函数（destroy() 摘除本地转发监听器时使用，必填 ——
   *   缺失会导致 destroy() 永久漏摘监听器，残留监听器在 topic 被回收后再 emit 会抛错并冒泡到保存路径）
   */
  init(
    dispatchEvent: EventDispatcher,
    addEventListener: EventListenerRegistrar,
    removeEventListener: EventListenerRemover
  ): void {
    if (this.#destroyed) {
      throw new Error('AiaoRxTabsGateway 已被 destroy()，不能重新 init()，请创建新实例');
    }
    if (this.#initialized) {
      throw new Error('AiaoRxTabsGateway 已经 init() 过，不能重复调用');
    }
    if (typeof removeEventListener !== 'function') {
      throw new TypeError('AiaoRxTabsGateway.init() 缺少 removeEventListener，destroy() 将无法摘除本地事件转发监听器');
    }

    this.#initialized = true;
    this.#removeEventListener = removeEventListener;
    const presence = new PeerPresence(this.#dbName, this.#clientId, {
      present: () => this.#sendPresent(),
      left: clientIds => dispatchEvent(new PeerLeftEvent(clientIds))
    });
    this.#presence = presence;
    this.#setupMessageHandler(dispatchEvent, presence);
    this.#setupLocalEventForwarding(addEventListener);
    this.#setupLeaderElection();
    this.#sendHello();
    // 排在消息处理器之后：宣布在场之后，别的 tab 的在场消息随时会来
    presence.start();
  }

  /**
   * 广播「某个能力刚被启用」，让同源的其他连接接通它（FR-037）
   *
   * @param capability - 能力名，与 `AiaoRxSystemContribution.capability` 同值
   *
   * @remarks
   * **这是一条显式的、单向的消息，不走 {@link AiaoRxTabsGateway.#setupLocalEventForwarding}。**
   * 那条路转发的是实体事件，防回声靠两道闸：瞬时的 `#processingRemoteEvent`，以及事件自身的
   * `origin: 'cross-tab'` 标记。两道对本消息都不成立 —— 它不带 `entities`，
   * {@link isCrossTabEvent} 对它恒为 `false`；而瞬时标志在事务期间入队、到 COMMIT 才重放的
   * 那条路上早已复位。于是两个 tab 会开始互相回声，且每次回声都换一个 `messageId`，
   * 去重窗口一条都拦不住。所以接收端收到之后**不再广播**（见 {@link AiaoRxTabsGateway.#setupMessageHandler}）。
   *
   * 销毁后调用是安全的 no-op：`#topic.close()` 之后没有订阅者，发出去也没人收。
   */
  broadcastCapabilityEnabled(capability: string): void {
    if (this.#destroyed) return;

    this.#topic.emit({
      type: GATEWAY_MESSAGE_CAPABILITY_ENABLED,
      messageId: this.#generateMessageId(),
      clientId: this.#clientId,
      capability
    });
  }

  /**
   * 销毁网关，释放资源；幂等 —— 重复调用是安全的 no-op
   *
   * @param closed - 连接真正关掉的那一刻，默认已经关掉。停机时先拆网关、后关适配器，这之间提交的写入没有广播，
   *   在场锁要等连接关掉才放，别的 tab 重查时才读得到它们
   */
  destroy(closed: Promise<unknown> = Promise.resolve()): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#presence?.stop(closed);

    this.#subscriptions.forEach(sub => sub.unsubscribe());
    // UTL-009：channel 的所有权不再绑在 observer 计数上（退订不再顺带 close），
    // 所以持有方必须显式关闭，否则 destroy() 之后 channel 泄漏。
    this.#topic.close();
    this.#subscriptions.length = 0;
    this.#leaderElection.dispose();

    if (this.#forwardHandler) {
      this.#removeEventListener?.(ENTITY_LOCAL_CREATE_EVENT, this.#forwardHandler);
      this.#removeEventListener?.(ENTITY_LOCAL_UPDATE_EVENT, this.#forwardHandler);
      this.#removeEventListener?.(ENTITY_LOCAL_REMOVE_EVENT, this.#forwardHandler);
    }
  }

  /**
   * 生成唯一消息 ID
   */
  #generateMessageId(): string {
    return `${this.#clientId}:${Date.now()}:${this.#messageCounter++}`;
  }

  /**
   * 判断 messageId 是否已处理过；首次见到时记入去重窗口。
   * 窗口按 Set 插入顺序 FIFO 淘汰，避免长会话下无界增长。
   */
  #isDuplicateMessage(messageId: string): boolean {
    if (this.#seenMessageIds.has(messageId)) return true;

    this.#seenMessageIds.add(messageId);
    if (this.#seenMessageIds.size > AiaoRxTabsGateway.#MAX_SEEN_MESSAGE_IDS) {
      const oldest = this.#seenMessageIds.values().next().value;
      if (oldest !== undefined) this.#seenMessageIds.delete(oldest);
    }
    return false;
  }

  /**
   * 广播实体事件
   * 只有本地产生的事件才会被广播，远程接收的事件不会再次广播
   */
  #broadcastEntityEvent(event: AiaoRxEvent): void {
    // 如果当前正在处理远程事件，则不广播（防止循环）
    if (this.#processingRemoteEvent) return;
    // 事务期间入队的远端事件，重放时已经脱离上面那个瞬时标志的覆盖范围，
    // 只能靠事件自身的 cross-tab 标记拦住 —— 否则会把别的 tab 的写入回灌给包括源 tab 在内的所有 tab
    if (isCrossTabEvent(event)) return;

    this.#topic.emit({
      type: GATEWAY_MESSAGE_ENTITY_EVENT,
      messageId: this.#generateMessageId(),
      clientId: this.#clientId,
      event: toOutboundEvent(event)
    });
  }

  /**
   * 发送 Hello 消息请求元数据
   */
  #sendHello(): void {
    this.#topic.emit({
      type: GATEWAY_MESSAGE_HELLO,
      messageId: this.#generateMessageId(),
      clientId: this.#clientId
    });
  }

  /**
   * 宣布自己在场：在场锁已经到手
   */
  #sendPresent(): void {
    this.#topic.emit({
      type: GATEWAY_MESSAGE_PRESENT,
      messageId: this.#generateMessageId(),
      clientId: this.#clientId
    });
  }

  /**
   * 响应 Hello 消息，广播首次连接时间
   */
  #respondFirstConnectedAt(): void {
    if (!this.#firstConnectedAt) return;

    this.#topic.emit({
      type: GATEWAY_MESSAGE_FIRST_CONNECTED_AT,
      messageId: this.#generateMessageId(),
      clientId: this.#clientId,
      firstConnectedAt: this.#firstConnectedAt.toISOString()
    });
  }

  /**
   * 设置消息处理器
   */
  #setupMessageHandler(dispatchEvent: EventDispatcher, presence: PeerPresence): void {
    const sub = this.#topic.message$.subscribe(message => {
      // 跨 tab 消息为不可信输入，先做结构校验
      if (!isGatewayMessage(message)) return;
      // 忽略自己发出的消息
      if (message.clientId === this.#clientId) return;
      // 重叠订阅窗口（如生命周期交接期间）或上游重放可能重复投递同一条消息，
      // messageId 是 clientId:timestamp:counter 的全局唯一值，按此去重
      if (this.#isDuplicateMessage(message.messageId)) return;

      switch (message.type) {
        case GATEWAY_MESSAGE_ENTITY_EVENT:
          if (!isAiaoRxEventLike(message.event)) break;
          // 标记正在处理远程事件，防止 dispatchEvent 触发的监听器再次广播
          this.#processingRemoteEvent = true;
          try {
            dispatchEvent(this.#markEventAsCrossTab(message.event));
          } finally {
            this.#processingRemoteEvent = false;
          }
          break;

        case GATEWAY_MESSAGE_HELLO:
          // Leader 响应 Hello 请求
          if (this.#isLeader) {
            this.#respondFirstConnectedAt();
          }
          break;

        case GATEWAY_MESSAGE_PRESENT:
          presence.watch(message.clientId);
          break;

        case GATEWAY_MESSAGE_FIRST_CONNECTED_AT:
          if (typeof message.firstConnectedAt !== 'string') break;
          this.#updateFirstConnectedAt(new Date(message.firstConnectedAt));
          break;

        case GATEWAY_MESSAGE_CAPABILITY_ENABLED:
          // 载荷是不可信输入：能力名不是字符串就整条丢掉，而不是派发一个 capability 为
          // undefined 的事件 —— 那会让接收端拿它去比对能力名，比出一个恒假的结果，
          // 于是钩子永远装不上，且一条错误都不会有。
          if (typeof message.capability !== 'string') break;
          // 不置 #processingRemoteEvent，也不再广播：防回声在这条路上靠单向（见
          // broadcastCapabilityEnabled 的 @remarks）。
          dispatchEvent(new CapabilityEnabledEvent(message.capability));
          break;
      }
    });

    this.#subscriptions.push(sub);
  }

  /**
   * 设置本地事件转发（监听本地事件并广播）
   */
  #setupLocalEventForwarding(addEventListener: EventListenerRegistrar): void {
    const forward = (event: AiaoRxEvent) => this.#broadcastEntityEvent(event);
    this.#forwardHandler = forward;

    addEventListener(ENTITY_LOCAL_CREATE_EVENT, forward);
    addEventListener(ENTITY_LOCAL_UPDATE_EVENT, forward);
    addEventListener(ENTITY_LOCAL_REMOVE_EVENT, forward);
  }

  /**
   * 设置 Leader 选举
   */
  #setupLeaderElection(): void {
    this.#leaderElection.elect(isLeader => {
      this.#isLeader = isLeader;
      if (!isLeader) return;

      // 成为 Leader 时，如果首次连接时间未设置，则设置为当前时间
      if (!this.#firstConnectedAt) {
        this.#updateFirstConnectedAt(new Date());
      }
      // 主动广播，确保其他 tab（可能在选举完成前发送了 Hello）能收到
      this.#respondFirstConnectedAt();
    });
  }

  #updateFirstConnectedAt(candidate: Date): void {
    if (Number.isNaN(candidate.getTime())) return;
    if (!this.#firstConnectedAt || candidate.getTime() < this.#firstConnectedAt.getTime()) {
      this.#firstConnectedAt = candidate;
    }
  }

  #markEventAsCrossTab(event: AiaoRxEvent): AiaoRxEvent {
    const clonedEvent = cloneGatewayEvent(event);
    if (!('entities' in clonedEvent) || !Array.isArray(clonedEvent.entities)) {
      return clonedEvent;
    }

    const entities = clonedEvent.entities.map(entity => ({ ...entity, origin: 'cross-tab' as const }));
    // BroadcastChannel 反序列化后，event.constructor 是 Object（不是原始类）。
    // 使用对象展开保留序列化后的 `type` 字段，不调用 new EventCtor()。
    return { ...clonedEvent, entities } as AiaoRxEvent;
  }
}
