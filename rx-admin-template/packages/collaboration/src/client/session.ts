import { isNetworkError, type AiaoRxIdentity } from '@aiao/rx';
import {
  SupabaseSession,
  SupabaseSessionError,
  type SupabaseSessionOptions,
  type SupabaseSessionSnapshot,
  type SupabaseSignInAction
} from '@aiao/rx-adapter-supabase/session';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Subscription } from 'rxjs';
import { CollaborationError, demand, type Identity } from '../model.js';
import { CollaborationApi } from './api.js';
import { TaskLedger } from './task-ledger.js';

/** 提示的语气：一般说明、成功、需要留意（如实时连接中断）与失败。 */
export type MessageTone = 'info' | 'success' | 'warning' | 'error';

/** 命令入口下发的公开配置：Supabase 地址与公开 key（anon / publishable）。 */
export interface AuthConfig {
  supabaseUrl: string;
  supabaseKey: string;
}

/**
 * Supabase Auth（GoTrue）的错误码到协作词条与错误类别。
 *
 * @remarks
 * GoTrue 的 `message` 是英文、随版本变化，直接显示会让中文界面冒出一句英文原文；错误码才是稳定的契约。
 * 类别刻意不用 `unauthenticated`：协作控制器遇到它会让会话失效，而这里是登录之前的输入错误。
 */
const authFailures: Readonly<Record<string, { code: string; message: string }>> = {
  otp_expired: { code: 'invalid', message: '验证码已过期或无效，请重新获取' },
  email_address_invalid: { code: 'invalid', message: '邮箱地址无效' },
  over_email_send_rate_limit: { code: 'limit', message: '发送过于频繁，请稍后再试' },
  over_request_rate_limit: { code: 'limit', message: '请求过于频繁，请稍后再试' }
};

/**
 * 把 Supabase Auth 返回的错误换成带协作词条的 {@link CollaborationError}；不认识的错误码统一提示「登录失败」，
 * 原始错误码与 HTTP 状态留在 `details` 里，供运维排查。
 */
function authFailure(error: Error & { code?: unknown; status?: unknown }): CollaborationError {
  const authCode = typeof error.code === 'string' ? error.code : null;
  const known = authCode !== null && Object.hasOwn(authFailures, authCode) ? authFailures[authCode] : undefined;
  const { code, message } = known ?? { code: 'unavailable', message: '登录失败，请稍后重试' };
  return new CollaborationError(code, message, {
    authCode,
    status: typeof error.status === 'number' ? error.status : null
  });
}

/** 公开配置的形状：两个字段都是非空字符串才算；缓存值来自本机存储，命令入口的答复也可能来自未配置的部署，都不能直接信任。 */
function authConfigOf(value: unknown): AuthConfig | null {
  if (typeof value !== 'object' || value === null) return null;
  const { supabaseUrl, supabaseKey } = value as Record<keyof AuthConfig, unknown>;
  if (typeof supabaseUrl !== 'string' || typeof supabaseKey !== 'string' || !supabaseUrl || !supabaseKey) return null;
  return { supabaseUrl, supabaseKey };
}

/** 本机缓存里的公开配置；不是 JSON 时与形状不对一样按没有缓存处理。 */
function parseConfig(cached: string): AuthConfig | null {
  try {
    return authConfigOf(JSON.parse(cached));
  } catch {
    return null;
  }
}

/**
 * 验证码登录失败的协作词条：会话层的确认失败按类别给，邮箱没验证按会话失效处理；其余是 GoTrue 交回的错误。
 */
function verifyFailure(error: unknown): CollaborationError {
  if (!(error instanceof SupabaseSessionError)) return authFailure(error as Error & { code?: unknown });
  if (error.code === 'email_not_confirmed') return new CollaborationError('unauthenticated', '请重新验证邮箱');
  return new CollaborationError('unavailable', '登录失败，请稍后重试', { sessionCode: error.code });
}

/**
 * 读公开配置时的错误是不是「连不上」：命令入口的客户端报 `unavailable`，或宿主自己的 `loadConfig` 里 `fetch` 断网、超时。
 *
 * @remarks
 * `fetch` 断网抛的是 `TypeError`，读到 undefined 的属性也是。哪些算断网用平台的 `isNetworkError()`：它只认各浏览器断网时的消息，
 * 认不出的照常上抛。平台不把 `AbortError` 算在内，因为那可能是调用方主动取消；这里没有别的取消方，中止只会来自 `loadConfig` 自己
 * 设的时限，而且 Safari 对 `AbortSignal.timeout()` 抛的就是 `AbortError`。
 */
function configUnreachable(error: unknown): boolean {
  if (error instanceof CollaborationError) return error.code === 'unavailable';
  return isNetworkError(error) || (error instanceof DOMException && error.name === 'AbortError');
}

/** {@link AuthSession} 的选项，都可以不给。 */
export interface AuthSessionOptions {
  /**
   * 读取公开配置；默认经协作命令入口的 `${base}/config` 读取。只在浏览器在线时调用。
   *
   * @remarks
   * 连不上时会话改用此设备上次读到的公开配置，应用因此能离线进入。抛出这些错误算连不上：
   *
   * - `fetch` 在断网、超时、中止时自己抛出的错误：原样上抛，包成别的错误就认不出来；
   * - {@link CollaborationError} 且 `code` 是 `unavailable`：服务有答复但暂时不可用（503、504、维护页），由实现判断并抛出。
   *
   * 其余错误（未配置、无权、答复不是 JSON、代码写错）有缓存也原样抛出，{@link AuthSession.initialize} 随之失败。
   * 没有缓存时一律原样抛出。要自己设时限：连着网络却到不了服务时，请求可能一直没有结果（默认的读取每次请求限 10 秒）。
   */
  readonly loadConfig?: () => Promise<AuthConfig>;
  /**
   * 建 Supabase 客户端；默认由会话层建。登录由宿主的 SDK 统一管理（例如平台统一登录）时传入它建的客户端，页面里因此始终只有一个。
   * 收到的第三个参数是会话层要求的选项（本机会话的存储键等），应原样采用。
   */
  readonly createClient?: SupabaseSessionOptions['createClient'];
  /**
   * 锁定一个账号在此设备上的工作台副本（{@link TaskLedger.lock}）：冷启动没有确认出本机记下的账号时调用；默认锁 `localStorage` 里的
   * 本机分支记录。
   */
  readonly lockCopies?: (userId: string) => void;
}

/**
 * 应用的全局登录会话（ADMIN-US-201）：邮箱验证码登录、会话恢复与退出，整个应用共用一个。
 *
 * @remarks
 * 会话本身由平台会话层 {@link SupabaseSession}（`@aiao/rx-adapter-supabase/session`，平台 US-237）提供（ADMIN-US-223）：
 * 一页一个 Supabase 客户端；在线时经 Auth 确认身份、要求邮箱已验证，并在本机记下用户与会话到期时刻；
 * 离线冷启动只沿用未过期的那份；连不上 Auth 按离线处理；主动退出广播给同一浏览器的其他页面；未保存的输入拦住退出。
 * 这里只保留 Admin 自己的部分：从命令入口取公开配置（离线时用缓存的那份）、登录提示与 GoTrue 错误的产品词条、
 * 以及协作界面用的 `identity` / `change` 事件。
 *
 * 身份每次确认或变化都派发 `identity` 事件（团队协作据此登记任务账本、重读可访问团队），离线沿用的身份联网确认之后也派发一次；
 * 任何可见状态变化都派发 `change`。supabase-js 由会话层延迟加载，不进应用的首屏入口。
 */
export class AuthSession extends EventTarget {
  private started?: Promise<void>;
  private ready = false;
  private platform?: SupabaseSession;
  /** 平台会话层是按哪份公开配置建的；配置变了就换一个。 */
  private platformConfig?: AuthConfig;
  private subscription?: Subscription;
  /** 最近一次派发 `identity` 时的身份与确认状态，相同就不再派发。 */
  private identityState = 'none';
  /** 退出前的检查（编辑界面还有没保存的输入等），任一抛错即拒绝退出；由平台会话层在退出前执行。 */
  private readonly guards = new Set<() => void>();
  private readonly loadConfig: () => Promise<AuthConfig>;
  private readonly lockCopies: (userId: string) => void;
  private readonly createClient: AuthSessionOptions['createClient'];
  /** 登录相关的最近一条提示（验证码已发送、验证码错误等），登录页显示它。 */
  message = '';
  messageTone: MessageTone = 'info';

  /** Supabase 客户端：平台会话层持有的那一个；{@link AuthSession.initialize} 完成后才存在。 */
  get auth(): SupabaseClient | undefined {
    return this.ready ? this.platform?.client : undefined;
  }

  /** 当前已确认的身份；未登录、已退出或会话失效时为 null。 */
  get user(): Identity | null {
    const snapshot = this.platform?.snapshot;
    if (!this.ready || snapshot?.status !== 'signed-in' || !snapshot.user?.email) return null;
    return { id: snapshot.user.id, email: snapshot.user.email, verified: true };
  }

  /** 身份是否经过联网确认：离线冷启动恢复的身份为 false；初始化之前按浏览器的在线状态。 */
  get online(): boolean {
    return this.ready && this.platform ? this.platform.snapshot.online : navigator.onLine;
  }

  /** 当前身份的到期时刻（毫秒）：在线时取会话的，离线时取本机记录的；没有身份时为 0。 */
  get expiresAt(): number {
    return (this.ready && this.platform?.snapshot.expiresAt) || 0;
  }

  /** 是否已登录（有确认过的身份）。 */
  get signedIn(): boolean {
    return this.user !== null;
  }

  /**
   * @param base 协作 HTTP 接口的路径前缀（公开配置从 `${base}/config` 读取）。
   * @param options 公开配置的来源、客户端的建法与本机副本的锁定方式，见 {@link AuthSessionOptions}。
   */
  constructor(
    readonly base: string,
    options: AuthSessionOptions = {}
  ) {
    super();
    this.loadConfig =
      options.loadConfig ??
      (() =>
        new CollaborationApi(
          base,
          async () => '',
          () => 0
        ).config());
    this.lockCopies = options.lockCopies ?? (userId => new TaskLedger(localStorage).lock(userId));
    this.createClient = options.createClient;
    this.adoptCached();
  }

  /**
   * 本机库的身份（ADMIN-US-222）：按它命名并绑定本机工作台库与团队库，换了账号就是另一个库。
   *
   * @returns `scope` 是 Supabase 项目 URL 的 origin，与 `rx-adapter-supabase` 的 `callerIdentity()` 同一口径；
   *   `subject` 是账号 id。没有身份（从没登录过、已退出、会话失效）时为 null
   *
   * @remarks
   * {@link AuthSession.initialize} 完成之前，取平台会话层给出的本机记下的最近一次身份：应用要在首屏之前同步建库，
   * 这时还没有联网确认。登录门禁随后按会话重新确认，确认出别的账号时应用重新载入页面、换到那个账号的库。
   */
  databaseIdentity(): AiaoRxIdentity | null {
    if (!this.platform) this.adoptCached();
    return this.platform?.snapshot.identity ?? null;
  }

  /**
   * 打开 `userId` 的本机库要用的身份（ADMIN-US-222）：会话已经不是这个用户（另一个页面换了账号、或已经退出）时
   * 按会话失效处理，不替别人打开库。
   *
   * @param userId - 要打开的库所属的账号 id
   * @returns 这个账号的库身份，口径同 {@link AuthSession.databaseIdentity}
   * @throws CollaborationError `unauthenticated`：会话没有身份，或不是这个账号
   */
  databaseIdentityFor(userId: string): AiaoRxIdentity {
    const identity = this.databaseIdentity();
    demand(identity?.subject === userId, 'unauthenticated', '会话已失效，请重新登录');
    return identity;
  }

  /** 设置登录提示与语气（不派发事件，调用方随后 `changed()`）；传空串即清除。 */
  notify(message: string, tone: MessageTone = 'info'): void {
    this.message = message;
    this.messageTone = tone;
  }

  /** 通知界面重绘（派发 `change`）。 */
  changed(): void {
    this.dispatchEvent(new Event('change'));
  }

  /**
   * 取公开配置并启动平台会话层恢复身份；可以重复调用，只在第一次真正执行，之后返回同一个结果。
   * 在线时读取公开配置（并缓存）、经 Auth 确认身份；离线时用缓存的配置与未过期的本机身份，首次使用必须联网。
   */
  initialize(): Promise<void> {
    // 失败（例如读不到公开配置）不缓存：下一次调用重新尝试
    this.started ??= this.start().catch((error: unknown) => {
      this.started = undefined;
      throw error;
    });
    return this.started;
  }

  /**
   * 登记退出前的检查：检查抛错（例如 `unsaved`）即拒绝退出，错误交给调用方显示。
   * @returns 撤销这项检查的函数。
   */
  guardLogout(check: () => void): () => void {
    this.guards.add(check);
    return () => this.guards.delete(check);
  }

  /** 执行退出检查，但不清除会话；退出前清理设备数据时先调用它，避免有未保存输入却先删库。 */
  assertCanLogout(): void {
    this.checkGuards();
  }

  /** 向邮箱发送一次性验证码。 */
  async sendCode(email: string): Promise<void> {
    const auth = this.auth;
    demand(auth, 'configuration', '认证未配置');
    const { error } = await auth.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) throw authFailure(error);
    this.notify('验证码已发送，请检查邮箱', 'success');
    this.changed();
  }

  /**
   * 用任意登录方式建立会话（邮箱密码、平台统一登录等）：等身份经 Auth 确认之后才返回，成功后清掉登录提示。
   *
   * @param action - 执行登录并交回 supabase-js 的结果，例如 `auth => auth.signInWithPassword({ email, password })`
   * @throws 登录方式交回的错误原样抛出，由宿主的登录页给出说明；确认身份失败时抛出平台会话层的 `SupabaseSessionError`；
   *   还没有初始化时抛出 `configuration`
   */
  async signIn(action: SupabaseSignInAction): Promise<void> {
    await this.readyPlatform().signIn(action);
    this.notify('');
    this.changed();
  }

  /** 校验邮箱验证码并建立会话；成功后清掉登录提示。 */
  async verify(email: string, token: string): Promise<void> {
    this.readyPlatform();
    try {
      await this.signIn(auth => auth.verifyOtp({ email, token, type: 'email' }));
    } catch (error) {
      throw verifyFailure(error);
    }
  }

  /**
   * 网络恢复后刷新会话并重新确认身份；离线、未初始化或已在线确认过的访客只更新在线状态，
   * 身份尚未经 Auth 确认的会话照样刷新确认，刷新时连不上 Auth 也只标为离线。
   */
  async reconnect(): Promise<void> {
    if (!this.ready || !this.platform) {
      this.changed();
      return;
    }
    await this.platform.reconnect();
    this.changed();
  }

  /** 主动退出：先跑登记过的检查，都放行才清除身份与本机会话，并通知同一浏览器的其他页面。 */
  async logout(): Promise<void> {
    if (!this.ready || !this.platform) {
      this.checkGuards();
      return;
    }
    await this.platform.signOut();
  }

  /**
   * 退出前检查已由本机清理流程执行后的退出，不重复运行守卫。
   *
   * @remarks 仅供清理流程最后一步使用；常规主动退出应调用 {@link AuthSession.logout}。
   */
  async logoutAfterCheck(): Promise<void> {
    if (!this.ready || !this.platform) return;
    await this.platform.invalidate();
  }

  /**
   * 身份不再成立（命令入口判会话失效、被拒绝）：不跑退出检查，立即清除身份，随后清除本机会话并通知其他页面。
   */
  signOut(): void {
    if (!this.ready || !this.platform) return;
    void this.platform.invalidate().catch((error: unknown) => {
      this.notify(error instanceof Error ? error.message : '退出失败，请刷新页面后重试', 'error');
      this.changed();
    });
  }

  /** 释放：不再跟随平台会话层，会话层随之释放。 */
  dispose(): void {
    this.subscription?.unsubscribe();
    this.platform?.dispose();
  }

  private configKey(): string {
    return `admin-collaboration-config:${this.base}`;
  }

  /** 本机缓存的公开配置：最近一次联网读到的；没有时为 null。损坏或形状不对的缓存值清掉，按没有缓存处理。 */
  private readConfig(): AuthConfig | null {
    const cached = localStorage.getItem(this.configKey());
    if (cached === null) return null;
    const config = parseConfig(cached);
    if (!config) localStorage.removeItem(this.configKey());
    return config;
  }

  /** 首屏之前就要按身份建库（ADMIN-US-222）：有缓存的公开配置就建会话层，它给出本机记下的最近一次身份。 */
  private adoptCached(): void {
    const cached = this.readConfig();
    if (cached) this.adopt(cached);
  }

  private async start(): Promise<void> {
    const config = await this.resolveConfig();
    const platform = this.adopt(config);
    // 冷启动之前本机记下的账号（平台会话层启动之前的快照，到期了也照给）
    const recorded = platform.snapshot.status === 'starting' ? platform.snapshot.user?.id : undefined;
    try {
      await platform.start();
    } finally {
      this.lockUnconfirmed(platform.snapshot, recorded);
    }
    this.ready = true;
    this.refresh();
  }

  /**
   * 冷启动且会话已过期、缺失或无已验证上下文（契约 C01）：启动结束时没有确认出本机记下的那个账号——Auth 拒绝了本机会话（包括邮箱已不再
   * 验证）、本机会话缺失、离线时本机身份已过期，或确认出的是另一个账号——就锁定原账号在此设备上的工作台副本：分支记录与团队库都保留、
   * 不展示，「此设备上的数据」里那一行为已锁定；同一账号联网重新登录、确认仍有权限之后解锁（{@link TaskLedger.unlock}）。
   * 拒绝之后清本机会话失败、启动随之抛错时照样锁；启动还没有结果（例如 supabase-js 没加载出来）时不动。
   *
   * @param snapshot - 启动结束（或失败）时平台会话层的快照
   * @param recorded - 启动之前本机记下的账号；没有记下时为 undefined
   */
  private lockUnconfirmed(snapshot: SupabaseSessionSnapshot, recorded: string | undefined): void {
    if (recorded === undefined || snapshot.status === 'starting') return;
    if (snapshot.status === 'signed-in' && snapshot.user?.id === recorded) return;
    this.lockCopies(recorded);
  }

  /**
   * 在线时读公开配置并缓存；离线时只能用缓存的那份，首次使用必须联网。
   * 浏览器自认在线却连不上（{@link configUnreachable}：断网、超时、服务暂不可用）时与离线一样用缓存的那份，
   * 身份随后由会话层按「连不上 Auth 按离线处理」判定；服务明确答复的失败照常抛出。
   */
  private async resolveConfig(): Promise<AuthConfig> {
    if (!navigator.onLine) return this.cachedConfig();
    const loaded = await this.loadOnline();
    if (!loaded) return this.cachedConfig();
    const config = authConfigOf(loaded);
    demand(config, 'configuration', '协作服务尚未配置或响应格式不正确');
    localStorage.setItem(this.configKey(), JSON.stringify(config));
    return config;
  }

  /** 读公开配置；连不上且此设备有缓存的那份时为 null，没有缓存时原样抛出。`loadConfig` 不是 async、同步抛出时也一样。 */
  private async loadOnline(): Promise<AuthConfig | null> {
    try {
      return await this.loadConfig();
    } catch (error) {
      if (configUnreachable(error) && this.readConfig()) return null;
      throw error;
    }
  }

  private cachedConfig(): AuthConfig {
    const cached = this.readConfig();
    demand(cached, 'offline', '首次使用需要联网登录');
    return cached;
  }

  /** 按公开配置建平台会话层并跟随它；配置与已建的相同时沿用。 */
  private adopt(config: AuthConfig): SupabaseSession {
    const current = this.platform;
    const same =
      this.platformConfig?.supabaseUrl === config.supabaseUrl && this.platformConfig.supabaseKey === config.supabaseKey;
    if (current && same) return current;
    this.subscription?.unsubscribe();
    current?.dispose();
    const platform = new SupabaseSession({
      url: config.supabaseUrl,
      key: config.supabaseKey,
      requireConfirmedEmail: true,
      storageKey: `admin-collaboration-session:${this.base}`,
      createClient: this.createClient,
      clientOptions: {
        auth: {
          storageKey: `admin-collaboration-auth:${config.supabaseUrl}`,
          detectSessionInUrl: false,
          autoRefreshToken: true
        }
      }
    });
    platform.guardSignOut(() => this.checkGuards());
    this.platform = platform;
    this.platformConfig = config;
    this.subscription = platform.snapshot$.subscribe(() => this.refresh());
    return platform;
  }

  /** 平台会话层的快照变了：身份或确认状态变了就派发 `identity`，任何变化都派发 `change`。 */
  private refresh(): void {
    const user = this.user;
    const state = user ? `${user.id}|${this.online ? 'online' : 'offline'}` : 'none';
    if (state !== this.identityState) {
      this.identityState = state;
      this.dispatchEvent(new Event('identity'));
    }
    this.changed();
  }

  private checkGuards(): void {
    for (const check of this.guards) check();
  }

  private readyPlatform(): SupabaseSession {
    demand(this.ready && this.platform, 'configuration', '认证未配置');
    return this.platform;
  }
}

const sessions = new Map<string, AuthSession>();

/**
 * 应用共用的全局会话：同一接口前缀只有一个实例（一个页面里只能有一个 Supabase 认证客户端）。
 * 登录页、顶栏账号菜单、路由守卫与团队协作都从这里取。
 * @param base 协作 HTTP 接口的路径前缀，默认 `/collaboration-api`。
 */
export function authSession(base = '/collaboration-api'): AuthSession {
  let session = sessions.get(base);
  if (!session) {
    session = new AuthSession(base);
    sessions.set(base, session);
  }
  return session;
}

/**
 * 登记应用自己建的会话（带自己的登录客户端等选项），之后 {@link authSession} 都取到它；要在第一次取会话之前调用。
 *
 * @param session - 应用建的会话，按它的 `base` 登记
 * @throws Error 这个接口前缀已经有会话：再登记一个会让页面里出现两个认证客户端
 */
export function registerAuthSession(session: AuthSession): void {
  if (sessions.has(session.base)) throw new Error(`An auth session for ${session.base} already exists`);
  sessions.set(session.base, session);
}
