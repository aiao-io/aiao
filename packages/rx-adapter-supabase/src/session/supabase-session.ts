/**
 * @fileoverview Supabase 会话层（US-237）：一页一个 supabase-js 客户端，负责登录确认、会话恢复、离线身份、
 * 跨标签页的退出与换号、退出拦截，并按当前身份给出本地库名。
 */
import { getAiaoRxIdentityDatabaseName, RX_ANONYMOUS_SUBJECT, type AiaoRxIdentity } from '@aiao/rx';
import type { AuthChangeEvent, Session, SupabaseClient, SupabaseClientOptions } from '@supabase/supabase-js';
import { BehaviorSubject, Subject, type Observable } from 'rxjs';
import { normalizeSupabaseScope } from '../supabase-scope.js';
import { clearSessionRecord, readSessionRecord, writeSessionRecord } from './session-record.js';
import { SupabaseSessionError } from './supabase-session-error.js';
import type {
  SupabaseSessionChannel,
  SupabaseSessionOptions,
  SupabaseSessionSnapshot,
  SupabaseSessionStorage,
  SupabaseSessionUser,
  SupabaseSignInAction
} from './supabase-session.types.js';

/** 快照里除代次以外的部分：代次由 {@link SupabaseSession} 按身份是否变化来算。 */
type SessionState = Omit<SupabaseSessionSnapshot, 'generation'>;

/** 一次确认的结果：只有 `confirmed` 说明交来的会话就是当前身份。 */
type AcceptOutcome = 'confirmed' | 'restored' | 'rejected' | 'email_not_confirmed' | 'signed-out' | 'superseded';

/** 同一个浏览器里另一个标签页主动退出时广播的消息。 */
interface SignOutMessage {
  readonly type: 'sign-out';
  readonly subject: string;
}

const isSignOutMessage = (data: unknown): data is SignOutMessage =>
  (data as Partial<SignOutMessage> | null)?.type === 'sign-out' &&
  typeof (data as Partial<SignOutMessage>).subject === 'string';

/**
 * 连不上 Auth：请求被中断（页面在确认身份时被刷新或离开）、断网，或网关 5xx。说明不了会话是否失效，不能据此退出。
 * 判据与 supabase-js 的 `isAuthRetryableFetchError` 相同；按错误名判断，会话层不必为此静态引入 supabase-js。
 */
const unreachable = (error: unknown): boolean =>
  (error as { name?: unknown } | null)?.name === 'AuthRetryableFetchError';

/**
 * supabase-js 的提交守卫丢弃了这次刷新：刷新途中本机存储里的会话变了——同一浏览器的另一个标签页先刷新成功、换了令牌，或并发退出
 * 清掉了它。刷新本身没有被拒绝，会话是否有效以存储里现在的那份为准。同样按错误名判断。
 */
const discardedRefresh = (error: unknown): boolean =>
  (error as { name?: unknown } | null)?.name === 'AuthRefreshDiscardedError';

const identityKey = (identity: AiaoRxIdentity | null): string =>
  identity === null ? '' : `${identity.scope}\n${identity.subject}`;

const sameUser = (a: SupabaseSessionUser | null, b: SupabaseSessionUser | null): boolean =>
  a === b || (a !== null && b !== null && a.id === b.id && a.email === b.email && a.anonymous === b.anonymous);

const sameState = (a: SessionState, b: SessionState): boolean =>
  a.status === b.status &&
  a.online === b.online &&
  a.expiresAt === b.expiresAt &&
  identityKey(a.identity) === identityKey(b.identity) &&
  sameUser(a.user, b.user);

/** 后台确认（认证事件触发的那些）出的意外错误：不吞，交给全局错误处理。 */
const rethrowLater = (error: unknown): void => {
  setTimeout(() => {
    throw error;
  });
};

const loadCreateClient = async (
  url: string,
  key: string,
  options?: SupabaseClientOptions<'public'>
): Promise<SupabaseClient> => {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(url, key, options);
};

/**
 * Supabase 会话层：应用连 Supabase 的标准逻辑（US-237）。
 *
 * @remarks
 * - **一页一个客户端**：{@link SupabaseSession.client} 是唯一的 supabase-js 客户端，交给 `AiaoRxAdapterSupabase`
 *   的 `client` 选项，也给应用自己的 REST / RPC 调用。
 * - **身份口径**：`identity.scope` 与适配器 `callerIdentity()` 用同一个函数从项目 URL 算出，逐字相同；库名由
 *   {@link SupabaseSession.databaseName} 按身份给出，库与身份的绑定由 US-035 保证。
 * - **会话恢复与离线身份**：在线时以 Auth 确认过的用户为准，并在本机记下用户与会话到期时刻（不存令牌）；
 *   离线冷启动只沿用未过期的那份。连不上 Auth（请求被中断、断网、网关 5xx）不算会话失效，按离线处理、不清本机记录；
 *   只有 Auth 明确拒绝才退出。会话层只报告身份与在线状态，解锁哪些本机数据由应用按自己的规则决定。
 * - **换号**：身份每变一次代次加一，并在 {@link SupabaseSession.identityChange$} 上发一次；比代次就能丢弃旧身份的迟到回调。
 *   换号后由应用整页重新载入、按新身份开库。
 * - **跨标签页**：主动退出经跨标签页通道广播，其他标签页离线也随之退出；登录与换号由 supabase-js 自己在标签页之间广播，
 *   其他标签页确认之后发出同一个身份变化。各标签页开着的库原样保留。
 *
 * @example
 * ```ts
 * const session = new SupabaseSession({ url, key, visitor: true });
 * await session.start();
 * const rx = new AiaoRx({
 *   dbName: session.databaseName('todo', { maxBytes: WA_SQLITE_MAX_DATABASE_NAME_BYTES }),
 *   identity: session.snapshot.identity ?? undefined,
 *   ...
 * });
 * rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: session.client }));
 * session.identityChange$.subscribe(() => location.reload());
 * ```
 */
export class SupabaseSession {
  readonly #url: string;
  readonly #key: string;
  readonly #visitor: boolean;
  readonly #requireConfirmedEmail: boolean;
  readonly #clientOptions: SupabaseClientOptions<'public'> | undefined;
  readonly #storage: SupabaseSessionStorage;
  readonly #recordKey: string;
  readonly #channelName: string;
  readonly #isOnline: () => boolean;
  readonly #createChannel: (name: string) => SupabaseSessionChannel;
  readonly #createClient: NonNullable<SupabaseSessionOptions['createClient']>;
  readonly #guards = new Set<() => void>();
  readonly #snapshot$: BehaviorSubject<SupabaseSessionSnapshot>;
  readonly #identityChange$ = new Subject<SupabaseSessionSnapshot>();
  #client: SupabaseClient | undefined;
  #channel: SupabaseSessionChannel | undefined;
  #unsubscribe: (() => void) | undefined;
  #started: Promise<SupabaseSessionSnapshot> | undefined;
  /** 确认的代：每次开始一次确认或退出都加一，晚到的旧确认据此丢弃 */
  #epoch = 0;
  #confirming?: { token: string; outcome: Promise<AcceptOutcome> };
  #disposed = false;

  /** 身份的 `scope`：项目 URL 的 origin */
  readonly scope: string;
  /** 当前快照，订阅时先收到一次 */
  readonly snapshot$: Observable<SupabaseSessionSnapshot>;
  /** 身份变化（代次加一）时发出新快照；不重放 */
  readonly identityChange$: Observable<SupabaseSessionSnapshot>;

  /** 当前快照 */
  get snapshot(): SupabaseSessionSnapshot {
    return this.#snapshot$.value;
  }

  /**
   * 唯一的 supabase-js 客户端。
   *
   * @throws {@link SupabaseSessionError} `not_started`：{@link SupabaseSession.start} 之前
   */
  get client(): SupabaseClient {
    if (!this.#client) throw new SupabaseSessionError('not_started', 'Call start() before using the Supabase client.');
    return this.#client;
  }

  /**
   * @param options - 项目、登录规则与运行环境
   * @throws {@link SupabaseConfigError} 项目 URL 不是合法的绝对 URL
   */
  constructor(options: SupabaseSessionOptions) {
    this.scope = normalizeSupabaseScope(options.url);
    this.#url = options.url.trim();
    this.#key = options.key;
    this.#visitor = options.visitor === true;
    this.#requireConfirmedEmail = options.requireConfirmedEmail === true;
    this.#clientOptions = options.clientOptions;
    this.#storage = options.storage ?? localStorage;
    const prefix = options.storageKey ?? `rx-supabase-session:${this.scope}`;
    this.#recordKey = `${prefix}:identity`;
    this.#channelName = `${prefix}:channel`;
    this.#isOnline = options.isOnline ?? (() => navigator.onLine);
    this.#createChannel = options.createChannel ?? (name => new BroadcastChannel(name));
    this.#createClient = options.createClient ?? loadCreateClient;
    this.#snapshot$ = new BehaviorSubject<SupabaseSessionSnapshot>({ ...this.#initialState(), generation: 0 });
    this.snapshot$ = this.#snapshot$.asObservable();
    this.identityChange$ = this.#identityChange$.asObservable();
  }

  /**
   * 建客户端并恢复身份：在线时经 Auth 确认本机会话，离线时沿用本机记下且未过期的身份。
   *
   * @returns 启动完成时的快照
   * @remarks 可以重复调用，只在第一次真正执行；失败（例如加载 supabase-js 失败）不缓存，下一次调用重新尝试。
   */
  start(): Promise<SupabaseSessionSnapshot> {
    this.#started ??= this.#start().catch((error: unknown) => {
      this.#started = undefined;
      // 失败可能发生在挂上监听之后：先撤掉这一次的，重试时再挂，不留两份
      this.#unlisten();
      throw error;
    });
    return this.#started;
  }

  /**
   * 按应用给的登录方式登录，并等 Auth 确认身份。
   *
   * @param action - 拿 `auth` 调 supabase-js 的某个登录方法，原样交回结果
   * @returns 确认之后的快照
   * @throws 登录方式交回的错误原样抛出；{@link SupabaseSessionError}：`no_session`、`email_not_confirmed`、`rejected`、
   *   `unreachable`、`superseded`，此时不留半登录状态
   */
  async signIn(action: SupabaseSignInAction): Promise<SupabaseSessionSnapshot> {
    const { data, error } = await action(this.client.auth);
    if (error) throw error;
    if (!data.session) {
      throw new SupabaseSessionError(
        'no_session',
        'The sign-in returned no session (for example, the project requires the email to be confirmed first).'
      );
    }
    const outcome = await this.#accept(data.session);
    if (outcome !== 'confirmed') throw signInFailure(outcome);
    return this.snapshot;
  }

  /**
   * 退出：先跑登记过的拦截，都放行才清掉本机身份与本机会话，并通知同一个浏览器的其他标签页。
   *
   * @throws 拦截抛出的错误原样抛出，此时不退出，身份与本机会话都不变
   * @remarks 只清本机会话（`scope: 'local'`），不吊销账号在别的设备上的登录，也不需要联网。
   */
  async signOut(): Promise<void> {
    const client = this.client;
    for (const guard of this.#guards) guard();
    await this.#endSession(client);
  }

  /**
   * 应用的后端拒绝了当前会话（例如命令入口对这个令牌报 401）：不跑退出拦截，清掉本机身份与本机会话，
   * 并通知同一个浏览器的其他标签页。
   *
   * @remarks 与 {@link SupabaseSession.signOut} 的区别只在不跑拦截：会话已经失效，未保存的输入拦不住它。
   */
  async invalidate(): Promise<void> {
    await this.#endSession(this.client);
  }

  /**
   * 登记退出前的拦截，例如还有没保存的输入：拦截抛错就不退出。
   *
   * @param guard - 放行时不返回值，拦下时抛错
   * @returns 撤销这项拦截
   */
  guardSignOut(guard: () => void): () => void {
    this.#guards.add(guard);
    return () => {
      this.#guards.delete(guard);
    };
  }

  /**
   * 网络恢复后刷新会话并重新确认身份。
   *
   * @remarks 离线时只更新在线状态；在线确认过的访客或未登录也只更新在线状态。身份还没经 Auth 确认的访客或未登录
   *   （例如登录交回了会话、确认身份时连不上 Auth）照样刷新会话重新确认。刷新时连不上 Auth 只标为离线、保留身份；
   *   Auth 明确拒绝才退出。
   */
  async reconnect(): Promise<void> {
    const client = this.client;
    const { user, online } = this.snapshot;
    if (!this.#isOnline() || (!user && online)) {
      this.#set({ ...this.#stateOf(this.snapshot), online: this.#isOnline() && !user });
      return;
    }
    const { data, error } = await client.auth.refreshSession();
    if (error && unreachable(error)) {
      this.#set({ ...this.#stateOf(this.snapshot), online: false });
      return;
    }
    if (error && discardedRefresh(error)) {
      // 两个标签页同时联网、同时用同一个刷新令牌刷新：先提交的那页换了存储里的令牌，本页的刷新被丢弃。用存储里的新会话重新确认；
      // 存储已被清掉（并发退出）时随之退出
      const { data: stored } = await client.auth.getSession();
      await (stored.session ? this.#accept(stored.session) : this.#reject());
      return;
    }
    if (error || !data.session) {
      await this.#reject();
      return;
    }
    await this.#accept(data.session);
  }

  /**
   * `generation` 是否还是当前代次：异步回调回来时先比一下，旧身份的结果就丢掉。
   *
   * @param generation - 发起时的 {@link SupabaseSessionSnapshot.generation}
   */
  isCurrent(generation: number): boolean {
    return generation === this.snapshot.generation;
  }

  /**
   * 当前身份的本地库名：`getAiaoRxIdentityDatabaseName(baseName, identity, options)`。
   *
   * @param baseName - 应用自己的库名
   * @param options - `maxBytes`：本地后端对库名（含 `@0_1` 后缀）的字节上限，例如 `WA_SQLITE_MAX_DATABASE_NAME_BYTES`
   * @throws {@link SupabaseSessionError} `no_identity`：未登录且没启用访客
   * @throws {@link AiaoRxError} 连同后缀超出 `maxBytes`，报错写明上限与实际长度
   */
  databaseName(baseName: string, options?: { readonly maxBytes?: number }): string {
    const identity = this.snapshot.identity;
    if (!identity) {
      throw new SupabaseSessionError(
        'no_identity',
        'There is no identity to name a local database for: sign in first, or enable visitor access.'
      );
    }
    return getAiaoRxIdentityDatabaseName(baseName, identity, options);
  }

  /** 释放：不再响应认证事件与其他标签页，快照流结束。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#unlisten();
    this.#snapshot$.complete();
    this.#identityChange$.complete();
  }

  async #start(): Promise<SupabaseSessionSnapshot> {
    const client = await this.#createClient(this.#url, this.#key, this.#clientOptions);
    // 等待途中被释放（例如严格模式双挂载）：不挂监听、不确认，迟到的结果不改写后来者记下的本机身份与共用的会话
    if (this.#disposed) return this.snapshot;
    this.#client = client;
    this.#listen(client);
    if (!this.#isOnline()) {
      this.#restore();
      return this.snapshot;
    }
    const { data, error } = await client.auth.getSession();
    if (this.#disposed) return this.snapshot;
    if (error && unreachable(error)) this.#restore();
    else if (error) await this.#reject();
    else await this.#accept(data.session);
    return this.snapshot;
  }

  #listen(client: SupabaseClient): void {
    const { data } = client.auth.onAuthStateChange((event, session) => this.#onAuthEvent(event, session));
    this.#unsubscribe = () => data.subscription.unsubscribe();
    const channel = this.#createChannel(this.#channelName);
    channel.addEventListener('message', event => this.#onChannelMessage(event.data));
    this.#channel = channel;
  }

  #unlisten(): void {
    this.#unsubscribe?.();
    this.#channel?.close();
    this.#unsubscribe = undefined;
    this.#channel = undefined;
  }

  #onAuthEvent(event: AuthChangeEvent, session: Session | null): void {
    if (this.#disposed || event === 'INITIAL_SESSION') return;
    if (event === 'SIGNED_OUT') {
      // 离线时会话自然过期：已确认的身份留在本机继续可用，联网后重新确认
      if (this.#isOnline() || !this.snapshot.user) this.#signedOut();
      return;
    }
    // 认证事件的回调里不直接调 Auth：supabase-js 在派发事件时持有会话锁
    queueMicrotask(() => {
      this.#accept(session).catch(rethrowLater);
    });
  }

  #onChannelMessage(data: unknown): void {
    if (this.#disposed || !isSignOutMessage(data) || this.snapshot.user?.id !== data.subject) return;
    this.#signedOut();
    // 本标签页的 supabase-js 会话也要注销：会话存储按标签页隔离（sessionStorage、persistSession: false）时它还活着，
    // 随后的 TOKEN_REFRESHED 会把刚退出的账号确认回来。本机会话在请求之前就清掉，连不上 Auth 只是没吊销服务端的刷新令牌
    this.client.auth.signOut({ scope: 'local' }).then(({ error }) => {
      if (error && !unreachable(error)) rethrowLater(error);
    }, rethrowLater);
  }

  /** 确认一份会话：在线经 Auth `getUser` 确认并记下身份；离线或连不上 Auth 沿用本机记录；Auth 拒绝即退出。 */
  async #accept(session: Session | null): Promise<AcceptOutcome> {
    if (session && this.#confirming?.token === session.access_token) return this.#confirming.outcome;
    this.#confirming = undefined;
    if (!session || !this.#isOnline()) return this.#confirm(session);
    const current = { token: session.access_token, outcome: this.#confirm(session) };
    this.#confirming = current;
    try {
      return await current.outcome;
    } finally {
      if (this.#confirming === current) this.#confirming = undefined;
    }
  }

  async #confirm(session: Session | null): Promise<AcceptOutcome> {
    const epoch = ++this.#epoch;
    if (!session) {
      this.#signedOut();
      return 'signed-out';
    }
    if (!this.#isOnline()) return this.#restore(session.user.id);
    const { data, error } = await this.client.auth.getUser(session.access_token);
    if (epoch !== this.#epoch || this.#disposed) return 'superseded';
    if (error && unreachable(error)) return this.#restore(session.user.id);
    if (error || !data.user) return this.#reject();
    const confirmed = Boolean(data.user.email && data.user.email_confirmed_at);
    if (this.#requireConfirmedEmail && !confirmed) {
      await this.#reject();
      return 'email_not_confirmed';
    }
    const user: SupabaseSessionUser = {
      id: data.user.id,
      email: data.user.email ?? null,
      anonymous: data.user.is_anonymous === true
    };
    const expiresAt = (session.expires_at ?? 0) * 1000;
    writeSessionRecord(this.#storage, this.#recordKey, { user, expiresAt });
    this.#set(this.#signedInState(user, true, expiresAt));
    return 'confirmed';
  }

  /** 沿用本机记下且未过期的身份（属于 `userId` 时）；没有就是访客或未登录，本机记录不动。 */
  #restore(userId?: string): 'restored' {
    const record = readSessionRecord(this.#storage, this.#recordKey);
    const usable =
      record !== null && record.expiresAt > Date.now() && (userId === undefined || record.user.id === userId);
    this.#set(usable ? this.#signedInState(record.user, false, record.expiresAt) : this.#guestState(false));
    return 'restored';
  }

  /** 结束本机会话：回到访客或未登录，通知其他标签页，再清掉 supabase-js 的本机会话。 */
  async #endSession(client: SupabaseClient): Promise<void> {
    const subject = this.snapshot.user?.id;
    this.#signedOut();
    if (subject !== undefined) this.#channel?.postMessage({ type: 'sign-out', subject } satisfies SignOutMessage);
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw error;
  }

  /** Auth 拒绝了会话：清掉本机身份与本机会话，不留半登录状态。 */
  async #reject(): Promise<'rejected'> {
    this.#signedOut();
    const { error } = await this.client.auth.signOut({ scope: 'local' });
    if (error) throw error;
    return 'rejected';
  }

  /** 没有登录身份了：让在途的确认作废，清掉本机身份，回到访客或未登录。 */
  #signedOut(): void {
    this.#confirming = undefined;
    this.#epoch++;
    clearSessionRecord(this.#storage, this.#recordKey);
    this.#set(this.#guestState(this.#isOnline()));
  }

  /**
   * 启动之前的快照：本机记下的最近一次身份，到期了也照用。
   *
   * @remarks
   * 记下的到期时刻是访问令牌的，刷新令牌通常还有效：在线启动多半确认回同一个人，首屏按它建库就不用再换一次库。
   * 离线启动能不能沿用，由 {@link SupabaseSession.start} 按到期时刻判定。
   */
  #initialState(): SessionState {
    const record = readSessionRecord(this.#storage, this.#recordKey);
    const state = record ? this.#signedInState(record.user, false, record.expiresAt) : this.#guestState(false);
    return { ...state, status: 'starting' };
  }

  #signedInState(user: SupabaseSessionUser, online: boolean, expiresAt: number): SessionState {
    return { status: 'signed-in', identity: { scope: this.scope, subject: user.id }, user, online, expiresAt };
  }

  #guestState(online: boolean): SessionState {
    if (!this.#visitor) return { status: 'signed-out', identity: null, user: null, online, expiresAt: null };
    const identity = { scope: this.scope, subject: RX_ANONYMOUS_SUBJECT };
    return { status: 'visitor', identity, user: null, online, expiresAt: null };
  }

  #stateOf(snapshot: SupabaseSessionSnapshot): SessionState {
    const { status, identity, user, online, expiresAt } = snapshot;
    return { status, identity, user, online, expiresAt };
  }

  /** 发出新快照：身份变了代次加一并发身份变化；什么都没变就不发。 */
  #set(state: SessionState): void {
    if (this.#disposed) return;
    const previous = this.snapshot;
    const changed = identityKey(previous.identity) !== identityKey(state.identity);
    if (!changed && sameState(this.#stateOf(previous), state)) return;
    const snapshot: SupabaseSessionSnapshot = { ...state, generation: previous.generation + (changed ? 1 : 0) };
    this.#snapshot$.next(snapshot);
    if (changed) this.#identityChange$.next(snapshot);
  }
}

function signInFailure(outcome: Exclude<AcceptOutcome, 'confirmed'>): SupabaseSessionError {
  if (outcome === 'email_not_confirmed') {
    return new SupabaseSessionError('email_not_confirmed', 'The email address of this account has not been confirmed.');
  }
  if (outcome === 'restored') {
    return new SupabaseSessionError(
      'unreachable',
      'Signed in, but the identity could not be confirmed: Auth is unreachable.'
    );
  }
  if (outcome === 'superseded') {
    return new SupabaseSessionError(
      'superseded',
      'Another sign-in or sign-out finished while this one was being confirmed.'
    );
  }
  return new SupabaseSessionError('rejected', 'Auth rejected the session returned by the sign-in.');
}
