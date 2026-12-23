import type { SupabaseClient } from '@supabase/supabase-js';

/** 桩频道：记下监听、订阅回调与上报的在线状态，由用例触发广播、Presence 同步与订阅状态。 */
export class FakeChannel {
  #status?: (status: string) => void;
  readonly handlers: { type: string; event: string; callback: (message: unknown) => void }[] = [];
  readonly tracked: Record<string, unknown>[] = [];
  presence: Record<string, unknown[]> = {};

  constructor(
    readonly topic: string,
    readonly options: unknown
  ) {}

  on(type: string, filter: { event: string }, callback: (message: unknown) => void): this {
    this.handlers.push({ type, event: filter.event, callback });
    return this;
  }

  subscribe(callback: (status: string) => void): this {
    this.#status = callback;
    return this;
  }

  presenceState(): Record<string, unknown[]> {
    return this.presence;
  }

  track(payload: Record<string, unknown>): Promise<string> {
    this.tracked.push(payload);
    return Promise.resolve('ok');
  }

  /** 触发订阅状态（`SUBSCRIBED`、`CHANNEL_ERROR` …）。 */
  status(status: string): void {
    this.#status?.(status);
  }

  /** 触发一条广播或 Presence 同步。 */
  emit(type: string, event: string, message: unknown = {}): void {
    this.handlers.filter(handler => handler.type === type && handler.event === event).forEach(h => h.callback(message));
  }
}

/** 桩查询：记下表名、选的列与条件，`maybeSingle()` 交出 {@link FakeSupabase.next}。 */
export class FakeQuery {
  readonly filters: [string, unknown][] = [];
  columns = '';

  constructor(
    readonly table: string,
    readonly owner: FakeSupabase
  ) {}

  select(columns: string): this {
    this.columns = columns;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }

  maybeSingle(): Promise<FakeSupabase['next']> {
    return Promise.resolve(this.owner.next);
  }
}

/** 桩客户端：建频道、移除频道、RPC、表查询与当前会话。 */
export class FakeSupabase {
  readonly channels: FakeChannel[] = [];
  readonly removed: FakeChannel[] = [];
  readonly calls: { fn: string; args: Record<string, unknown> }[] = [];
  readonly queries: FakeQuery[] = [];
  next: {
    data: unknown;
    error: { message: string; details?: string | null; code?: string } | null;
    /** RPC 的 HTTP 状态（PostgREST 的 `status`，0 表示没有收到响应）；不写时不交出这一项。 */
    status?: number;
  } = {
    data: null,
    error: null
  };
  /** `auth.getSession()` 交出的会话；为 null 时没有会话。 */
  session: { access_token: string } | null = null;
  readonly auth = {
    getSession: () => Promise.resolve({ data: { session: this.session }, error: null })
  };

  /** 当作 Supabase 客户端交给被测代码（只用到下面几个方法）。 */
  get client(): SupabaseClient {
    return this as unknown as SupabaseClient;
  }

  /** 最近建的频道。 */
  get last(): FakeChannel {
    const channel = this.channels.at(-1);
    if (!channel) throw new Error('no channel was opened');
    return channel;
  }

  channel(topic: string, options: unknown): FakeChannel {
    const channel = new FakeChannel(topic, options);
    this.channels.push(channel);
    return channel;
  }

  removeChannel(channel: FakeChannel): Promise<string> {
    this.removed.push(channel);
    return Promise.resolve('ok');
  }

  from(table: string): FakeQuery {
    const query = new FakeQuery(table, this);
    this.queries.push(query);
    return query;
  }

  rpc(fn: string, args: Record<string, unknown>): Promise<FakeSupabase['next'] & { status: number }> {
    this.calls.push({ fn, args });
    // 没写状态时按 PostgREST 的成功与失败给一个（200 / 400），桩用例只关心数据与错误体
    return Promise.resolve({ ...this.next, status: this.next.status ?? (this.next.error ? 400 : 200) });
  }
}
