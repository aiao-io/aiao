import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { BehaviorSubject, Subject, type Observable } from 'rxjs';
import type {
  TeamChangeEvent,
  TeamChannelState,
  TeamChannelStatus,
  TeamPresence,
  TeamRevokeEvent,
  TeamSession,
  TeamViewContext
} from './types.js';

/** 团队标识的写法：字母、数字、下划线与连字符（与参考 SQL 的 teams_topic_safe 同一规则）。 */
const teamIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 团队私有频道的频道名：`rx:team:<团队>`。去掉 `rx:` 前缀就是作用域键 `team:<团队>`，频道授权按授权快照里的这个作用域判定。
 *
 * @param teamId - 团队标识
 * @returns 频道名
 * @throws Error 团队标识含字母、数字、下划线与连字符之外的字符
 */
export function teamChannelTopic(teamId: string): string {
  if (!teamIdPattern.test(teamId)) throw new Error(`Invalid team id: ${teamId}`);
  return `rx:team:${teamId}`;
}

/**
 * 团队在授权快照里的作用域键：`team:<团队>`（`rx_caller_grants()` 一个作用域一行）。
 *
 * @param teamId - 团队标识
 * @returns 作用域键
 */
export function teamScope(teamId: string): string {
  return teamChannelTopic(teamId).slice('rx:'.length);
}

/** 会话、成员标识的写法：自报的取值只认这一种形状，不合规的不进状态。 */
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
/** 记录标识与应用登记的在线字段的取值：null，或 1～256 个字符的字符串。 */
const recordIdOf = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length > 0 && value.length <= 256);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');
const revisionOf = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** 在线字段名的写法与个数上限（US-343）。 */
const presenceFieldPattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const presenceFieldsLimit = 16;

/**
 * 校验应用登记的在线字段名（US-343）：至多 16 个、不重复，每个以字母开头、只含字母数字与下划线、至多 64 个字符。
 *
 * @param fields - 登记的字段名
 * @throws Error 不合规
 * @internal
 */
export function assertTeamPresenceFields(fields: readonly string[]): void {
  const valid =
    fields.length <= presenceFieldsLimit &&
    new Set(fields).size === fields.length &&
    fields.every(field => presenceFieldPattern.test(field));
  if (!valid)
    throw new Error(
      `Invalid presence fields ${JSON.stringify(fields)}: at most ${presenceFieldsLimit} unique names matching ${presenceFieldPattern}`
    );
}

/** 登记过的每个字段一项：给了的取给的值，没给的为 null（只读自有属性，不碰原型上的同名键）。 */
const fieldValues = (registered: readonly string[], given: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    registered.map(field => [field, Object.hasOwn(given, field) ? (given[field] as string | null) : null])
  );

/** 收到的在线信息里应用登记的字段：只认登记过的键，取值同记录标识的规则；不合规为 undefined（整条丢弃）。 */
function receivedFields(value: unknown, registered: readonly string[]): Record<string, string | null> | undefined {
  if (value !== undefined && (typeof value !== 'object' || value === null || Array.isArray(value))) return undefined;
  const given = recordOf(value);
  const valid = Object.entries(given).every(([field, item]) => registered.includes(field) && recordIdOf(item));
  return valid ? fieldValues(registered, given) : undefined;
}

/** 一个会话最后一次上报的在线信息；形状不合规为 undefined。没登记字段时不看、也不交出 `fields`。 */
function sessionOf(sessionId: string, meta: unknown, registered: readonly string[]): TeamPresence | undefined {
  const { userId, recordId, fields } = recordOf(meta);
  if (!identifier(sessionId) || !identifier(userId) || !recordIdOf(recordId)) return undefined;
  if (registered.length === 0) return { sessionId, userId, recordId };
  const values = receivedFields(fields, registered);
  return values && { sessionId, userId, recordId, fields: values };
}

/**
 * 解析一条 `changed` 广播：只认修订号、类别与标识三项，不合规的载荷整条丢弃。不带修订号的（上传之后的 `refs`，US-343）
 * 修订号为 null；带了就要是正整数。
 *
 * @param payload - 广播载荷
 * @returns 变更通知；不合规为 undefined
 */
export function parseTeamChange(payload: unknown): TeamChangeEvent | undefined {
  const { revision, kinds, ids } = recordOf(payload);
  if (!strings(kinds) || !strings(ids)) return undefined;
  if (revision === undefined) return { revision: null, kinds, ids };
  return revisionOf(revision) ? { revision, kinds, ids } : undefined;
}

/**
 * 解析一条 `revoked` 广播：只认修订号、被撤权的成员标识与其中仍持有 read 的成员（`keepsRead`，US-343，可以不带），
 * 不合规的载荷整条丢弃。
 *
 * @param payload - 广播载荷
 * @returns 撤权事件；不合规为 undefined
 */
export function parseTeamRevocation(payload: unknown): TeamRevokeEvent | undefined {
  const { revision, userIds, keepsRead } = recordOf(payload);
  if (!revisionOf(revision) || !strings(userIds)) return undefined;
  if (keepsRead === undefined) return { revision, userIds };
  return strings(keepsRead) ? { revision, userIds, keepsRead } : undefined;
}

/**
 * Presence 的全集按会话展开，只保留形状合规的会话（每个会话取最后一次上报），按会话标识排序。
 *
 * @param state - `channel.presenceState()`
 * @param fields - 应用登记的在线字段（US-343）：给了时每个会话带 `fields`（登记过的每个字段一项，没上报的为 null），
 *   上报了未登记的字段或不合规的取值（不是 null 或 1～256 个字符的字符串）的整条丢弃；不给时与之前相同
 * @returns 在线会话
 */
export function teamPresenceOf(
  state: Record<string, readonly unknown[]>,
  fields: readonly string[] = []
): TeamPresence[] {
  const sessions: TeamPresence[] = [];
  for (const [sessionId, metas] of Object.entries(state)) {
    const session = sessionOf(sessionId, metas.at(-1), fields);
    if (session) sessions.push(session);
  }
  return sessions.sort((a, b) => (a.sessionId < b.sessionId ? -1 : 1));
}

const statusOf: Readonly<Record<string, TeamChannelStatus>> = {
  SUBSCRIBED: 'joined',
  CHANNEL_ERROR: 'denied',
  CLOSED: 'denied',
  TIMED_OUT: 'timed-out'
};

const initialState: TeamChannelState = Object.freeze({
  status: 'idle',
  presence: [],
  lastChange: null,
  lastRevocation: null,
  revoked: false
});

/** {@link TeamChannel} 的选项。 */
export interface TeamChannelOptions {
  /** 团队标识。 */
  teamId: string;
  /** 当前用户与本页面的会话标识。 */
  session: TeamSession;
  /** 收到点名本会话成员的撤权事件时调用，只被降级的也调（插件用它重读授权快照）。 */
  onRevoked?: (event: TeamRevokeEvent) => void;
  /**
   * 应用登记的在线字段（US-343，如 `['prId', 'branchId']`）：`view()` 带上它们一并上报，在线列表的每个会话带 `fields`；
   * 发送前与接收后都按它过滤。至多 16 个、不重复，每个以字母开头、只含字母数字与下划线。不给时与之前相同。
   */
  presenceFields?: readonly string[];
}

/** 本会话要上报的位置（会话的成员标识另加）。 */
interface ViewReport {
  readonly recordId: string | null;
  readonly fields?: Readonly<Record<string, string | null>>;
}

/**
 * 团队私有频道 `rx:team:<团队>` 的框架无关订阅接口：变更通知、撤权事件与在线成员。
 *
 * @remarks
 * - 只有团队的可读成员能加入（`realtime.messages` 上的频道策略按授权快照判定），非成员加入时状态变为 `denied`；
 * - 广播只由服务端写入：`changed` 只含修订号、类别与标识（上传之后的 `refs` 不带修订号），`revoked` 只含修订号、被撤权的成员
 *   与其中仍持有 read 的成员；不合规的载荷整条丢弃；
 * - 撤权（US-343）：本会话的成员失去 read 时置 `revoked`，只被降级时不置；两种都调 `onRevoked`（插件据此重读授权快照）。
 *   别的成员失去 read 时，他的会话立即从在线列表去掉、不等在线超时，直到他的会话都离开频道之后才不再记着他；
 * - Presence：本会话以会话标识为键上报正在看的记录与应用登记的在线字段，每次（重新）订阅成功后重新上报；断线后服务端在空闲超时内移除；
 * - 加入之后被服务端关闭（`CLOSED`，例如令牌刷新之后重新鉴权）时换一个新频道重新加入（ADMIN-US-290 E1 的平台后续）；还没加入就被
 *   关闭或订阅被拒时是 `denied`，不再重试；
 * - {@link TeamChannel.state$} 是 BehaviorSubject 支撑的状态流，订阅当场拿到当前快照；Angular / React / Vue 的绑定都只订阅它。
 *
 * 离开（{@link TeamChannel.leave}）之后旧频道迟到的回调一律丢弃，之后还能再加入；结束（{@link TeamChannel.dispose}）之后不能再加入。
 *
 * @example
 * ```ts
 * const channel = new TeamChannel(supabase, { teamId: 'acme', session: { userId, sessionId: crypto.randomUUID() } });
 * channel.join();
 * channel.view({ recordId: 'order-42' });
 * channel.state$.subscribe(state => render(state.presence));
 * ```
 */
export class TeamChannel {
  readonly #client: SupabaseClient;
  readonly #options: TeamChannelOptions;
  readonly #state$ = new BehaviorSubject<TeamChannelState>(initialState);
  readonly #changes$ = new Subject<TeamChangeEvent>();
  readonly #revocations$ = new Subject<TeamRevokeEvent>();
  readonly #fields: readonly string[];
  /** 失去 read 的别的成员：他们的会话不进在线列表，直到一次同步里没有他们的会话。 */
  readonly #gone = new Set<string>();
  #channel: RealtimeChannel | undefined;
  #epoch = 0;
  #context: ViewReport;
  #tracked: string | undefined;
  /** 最近一次同步的在线会话（没去掉失去 read 的成员）。 */
  #sessions: readonly TeamPresence[] = [];
  #disposed = false;

  /** 频道名 `rx:team:<团队>`。 */
  readonly topic: string;
  /** 状态流：订阅当场交出当前快照，之后每次变化交出新快照。 */
  readonly state$: Observable<TeamChannelState> = this.#state$.asObservable();
  /** 变更通知流（不重放）。 */
  readonly changes$: Observable<TeamChangeEvent> = this.#changes$.asObservable();
  /** 撤权事件流（不重放）。 */
  readonly revocations$: Observable<TeamRevokeEvent> = this.#revocations$.asObservable();

  /** 当前快照。 */
  get snapshot(): TeamChannelState {
    return this.#state$.value;
  }

  /**
   * @param client - 以当前用户身份连接的 Supabase 客户端
   * @param options - 团队、会话、撤权回调与应用登记的在线字段
   * @throws Error 团队标识或登记的在线字段名不合规
   */
  constructor(client: SupabaseClient, options: TeamChannelOptions) {
    this.#client = client;
    this.#options = options;
    this.topic = teamChannelTopic(options.teamId);
    this.#fields = options.presenceFields ?? [];
    assertTeamPresenceFields(this.#fields);
    this.#context = this.#reportOf({ recordId: null });
  }

  /**
   * 加入频道并开始上报在线状态；已加入时先离开再重新加入。
   *
   * @throws Error 频道已结束（{@link TeamChannel.dispose}）：状态流已经结束，加入打开的订阅没人照得到也没人收拾，要新开一个频道
   */
  join(): void {
    if (this.#disposed) throw new Error(`TeamChannel ${this.topic} is disposed: open a new channel to join again`);
    this.leave();
    const epoch = this.#epoch;
    const current = () => epoch === this.#epoch;
    const channel = this.#client.channel(this.topic, {
      config: { private: true, presence: { key: this.#options.session.sessionId } }
    });
    this.#channel = channel;
    this.#update({ status: 'joining' });
    channel
      .on('broadcast', { event: 'changed' }, message => {
        const event = current() ? parseTeamChange(recordOf(message)['payload']) : undefined;
        if (event) this.#changed(event);
      })
      .on('broadcast', { event: 'revoked' }, message => {
        const event = current() ? parseTeamRevocation(recordOf(message)['payload']) : undefined;
        if (event) this.#revoked(event);
      })
      .on('presence', { event: 'sync' }, () => {
        if (current()) this.#synced(teamPresenceOf(channel.presenceState(), this.#fields));
      })
      .subscribe(status => {
        if (!current()) return;
        // 加入之后被服务端关闭（例如令牌刷新之后重新鉴权）：realtime-js 不会重订阅关掉的频道，换一个新频道重新加入；
        // 还没加入就被关闭的（重新鉴权被拒）照旧是 denied，不空转
        if (status === 'CLOSED' && this.snapshot.status === 'joined') {
          this.join();
          return;
        }
        const next = statusOf[status] ?? 'joining';
        if (next !== 'joined') this.#sessions = [];
        this.#update(next === 'joined' ? { status: next } : { status: next, presence: [] });
        if (next !== 'joined') return;
        this.#tracked = undefined;
        this.#report();
      });
  }

  /**
   * 上报本会话正在看的记录与应用登记的在线字段：与上次上报不同才重新上报；还没订阅成功时先记下，订阅成功后上报。
   *
   * @param context - 正在看的记录与在线字段（没给的登记字段按 null 上报）
   * @throws Error 在线字段没登记，或取值不是 null 或 1～256 个字符的字符串（不上报，上次的位置不变）
   */
  view(context: TeamViewContext): void {
    this.#context = this.#reportOf(context);
    if (this.snapshot.status === 'joined') this.#report();
  }

  /** 离开频道（服务端随之移除本会话的在线状态，其他成员收到离开）；之后旧频道的回调不再生效。 */
  leave(): void {
    this.#epoch++;
    this.#tracked = undefined;
    this.#sessions = [];
    const channel = this.#channel;
    this.#channel = undefined;
    if (channel) void this.#client.removeChannel(channel);
    if (this.snapshot.status !== 'idle') this.#update({ status: 'idle', presence: [] });
  }

  /** 离开频道并结束三条流；之后不能再加入。 */
  dispose(): void {
    this.#disposed = true;
    this.leave();
    this.#state$.complete();
    this.#changes$.complete();
    this.#revocations$.complete();
  }

  #changed(event: TeamChangeEvent): void {
    this.#update({ lastChange: event });
    this.#changes$.next(event);
  }

  /** 撤权：失去 read 的别的成员从在线列表去掉；本会话的成员失去 read 才置 `revoked`，只被降级也回调。 */
  #revoked(event: TeamRevokeEvent): void {
    const { userId } = this.#options.session;
    const kept = event.keepsRead ?? [];
    const lostRead = event.userIds.filter(id => !kept.includes(id));
    const others = lostRead.filter(id => id !== userId);
    for (const id of others) this.#gone.add(id);
    this.#update({
      lastRevocation: event,
      ...(others.length > 0 ? { presence: this.#visible() } : {}),
      ...(lostRead.includes(userId) ? { revoked: true } : {})
    });
    this.#revocations$.next(event);
    if (event.userIds.includes(userId)) this.#options.onRevoked?.(event);
  }

  /** 一次 Presence 同步：会话都离开了的成员不再记着，其余失去 read 的成员照样去掉。 */
  #synced(sessions: readonly TeamPresence[]): void {
    this.#sessions = sessions;
    const online = new Set(sessions.map(session => session.userId));
    for (const id of this.#gone) if (!online.has(id)) this.#gone.delete(id);
    this.#update({ presence: this.#visible() });
  }

  #visible(): TeamPresence[] {
    return this.#sessions.filter(session => !this.#gone.has(session.userId));
  }

  /** 要上报的位置：在线字段按登记校验、补齐（没给的为 null）；没登记字段时只有记录。 */
  #reportOf(context: TeamViewContext): ViewReport {
    const given = context.fields ?? {};
    const invalid = Object.entries(given).find(([field, value]) => !this.#fields.includes(field) || !recordIdOf(value));
    if (invalid)
      throw new Error(
        `Presence field ${invalid[0]} is not registered in presenceFields or its value is not null or a string of 1-256 characters`
      );
    if (this.#fields.length === 0) return { recordId: context.recordId };
    return { recordId: context.recordId, fields: fieldValues(this.#fields, given) };
  }

  #update(patch: Partial<TeamChannelState>): void {
    this.#state$.next(Object.freeze({ ...this.#state$.value, ...patch }));
  }

  #report(): void {
    const channel = this.#channel;
    if (!channel) return;
    const payload = { userId: this.#options.session.userId, ...this.#context };
    const key = JSON.stringify(payload);
    if (key === this.#tracked) return;
    this.#tracked = key;
    void channel.track(payload);
  }
}
