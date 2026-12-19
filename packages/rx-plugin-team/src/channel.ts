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
const recordIdOf = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length > 0 && value.length <= 256);
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');
const revisionOf = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/**
 * 解析一条 `changed` 广播：只认修订号、类别与标识三项，不合规的载荷整条丢弃。
 *
 * @param payload - 广播载荷
 * @returns 变更通知；不合规为 undefined
 */
export function parseTeamChange(payload: unknown): TeamChangeEvent | undefined {
  const { revision, kinds, ids } = recordOf(payload);
  return revisionOf(revision) && strings(kinds) && strings(ids) ? { revision, kinds, ids } : undefined;
}

/**
 * 解析一条 `revoked` 广播：只认修订号与被撤权的成员标识，不合规的载荷整条丢弃。
 *
 * @param payload - 广播载荷
 * @returns 撤权事件；不合规为 undefined
 */
export function parseTeamRevocation(payload: unknown): TeamRevokeEvent | undefined {
  const { revision, userIds } = recordOf(payload);
  return revisionOf(revision) && strings(userIds) ? { revision, userIds } : undefined;
}

/**
 * Presence 的全集按会话展开，只保留形状合规的会话（每个会话取最后一次上报），按会话标识排序。
 *
 * @param state - `channel.presenceState()`
 * @returns 在线会话
 */
export function teamPresenceOf(state: Record<string, readonly unknown[]>): TeamPresence[] {
  const sessions: TeamPresence[] = [];
  for (const [sessionId, metas] of Object.entries(state)) {
    const { userId, recordId } = recordOf(metas.at(-1));
    if (identifier(sessionId) && identifier(userId) && recordIdOf(recordId))
      sessions.push({ sessionId, userId, recordId });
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
  /** 收到点名本会话成员的撤权事件时调用（插件用它重读授权快照）。 */
  onRevoked?: (event: TeamRevokeEvent) => void;
}

/**
 * 团队私有频道 `rx:team:<团队>` 的框架无关订阅接口：变更通知、撤权事件与在线成员。
 *
 * @remarks
 * - 只有团队的可读成员能加入（`realtime.messages` 上的频道策略按授权快照判定），非成员加入时状态变为 `denied`；
 * - 广播只由服务端写入：`changed` 只含修订号、类别与标识，`revoked` 只含修订号与被撤权的成员；不合规的载荷整条丢弃；
 * - Presence：本会话以会话标识为键上报正在看的记录，每次（重新）订阅成功后重新上报；断线后服务端在空闲超时内移除；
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
  #channel: RealtimeChannel | undefined;
  #epoch = 0;
  #context: TeamViewContext = { recordId: null };
  #tracked: string | undefined;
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
   * @param options - 团队、会话与撤权回调
   * @throws Error 团队标识不合规
   */
  constructor(client: SupabaseClient, options: TeamChannelOptions) {
    this.#client = client;
    this.#options = options;
    this.topic = teamChannelTopic(options.teamId);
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
        if (current()) this.#update({ presence: teamPresenceOf(channel.presenceState()) });
      })
      .subscribe(status => {
        if (!current()) return;
        const next = statusOf[status] ?? 'joining';
        this.#update(next === 'joined' ? { status: next } : { status: next, presence: [] });
        if (next !== 'joined') return;
        this.#tracked = undefined;
        this.#report();
      });
  }

  /**
   * 上报本会话正在看的记录：与上次上报不同才重新上报；还没订阅成功时先记下，订阅成功后上报。
   *
   * @param context - 正在看的记录
   */
  view(context: TeamViewContext): void {
    this.#context = { recordId: context.recordId };
    if (this.snapshot.status === 'joined') this.#report();
  }

  /** 离开频道（服务端随之移除本会话的在线状态，其他成员收到离开）；之后旧频道的回调不再生效。 */
  leave(): void {
    this.#epoch++;
    this.#tracked = undefined;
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

  #revoked(event: TeamRevokeEvent): void {
    const self = event.userIds.includes(this.#options.session.userId);
    this.#update({ lastRevocation: event, ...(self ? { revoked: true } : {}) });
    this.#revocations$.next(event);
    if (self) this.#options.onRevoked?.(event);
  }

  #update(patch: Partial<TeamChannelState>): void {
    this.#state$.next(Object.freeze({ ...this.#state$.value, ...patch }));
  }

  #report(): void {
    const channel = this.#channel;
    if (!channel) return;
    const payload = { userId: this.#options.session.userId, recordId: this.#context.recordId };
    const key = JSON.stringify(payload);
    if (key === this.#tracked) return;
    this.#tracked = key;
    void channel.track(payload);
  }
}
