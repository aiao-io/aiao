/**
 * @fileoverview 会话层（US-237）的公开类型。
 */
import type { AiaoRxIdentity } from '@aiao/rx';
import type { AuthError, Session, SupabaseClient, SupabaseClientOptions } from '@supabase/supabase-js';

/**
 * 会话状态。
 *
 * - `starting`：{@link SupabaseSession.start} 还没完成；身份是本机记下的最近一次身份（没有时按访客或未登录）
 * - `signed-in`：登录身份，在线确认过，或离线时沿用本机记下且未过期的身份
 * - `visitor`：没有会话、启用了访客，以 anon 身份访问公开数据
 * - `signed-out`：没有会话、没启用访客
 */
export type SupabaseSessionStatus = 'starting' | 'signed-in' | 'visitor' | 'signed-out';

/** 登录用户。 */
export interface SupabaseSessionUser {
  /** 用户 id，即 `AiaoRxIdentity.subject` */
  readonly id: string;
  /** 邮箱；匿名用户没有 */
  readonly email: string | null;
  /** Supabase 匿名登录的用户 */
  readonly anonymous: boolean;
}

/** 会话快照：某一时刻是谁、按哪个身份开库、是否在线确认过。 */
export interface SupabaseSessionSnapshot {
  /** 会话状态，见 {@link SupabaseSessionStatus} */
  readonly status: SupabaseSessionStatus;
  /**
   * 本机库的身份：登录用户是 `{ scope, subject: 用户 id }`，访客是 `subject` 为 `anon` 的那一个，未登录为 `null`。
   * `scope` 与适配器 `callerIdentity()` 报告的逐字相同。
   */
  readonly identity: AiaoRxIdentity | null;
  /** 登录用户；访客与未登录为 `null` */
  readonly user: SupabaseSessionUser | null;
  /** 当前身份由一次成功的 Auth 往来确认；离线、连不上 Auth 或按本机记录沿用时为 `false` */
  readonly online: boolean;
  /**
   * 登录身份的会话到期时刻（毫秒）：在线确认时取会话的到期时刻，离线时取本机记录的；令牌刷新后随之更新。
   * 访客与未登录为 `null`。应用据此判定离线时还能解锁多久的本机数据（例如 Admin 的 C01 冷启动）。
   */
  readonly expiresAt: number | null;
  /** 身份代次：`identity` 每变一次加一，上下线与重复确认不变 */
  readonly generation: number;
}

/** 本机身份记录的存储：只存用户 id、邮箱、是否匿名与到期时刻，不存令牌。 */
export interface SupabaseSessionStorage {
  /** 读一项；没有时为 `null` */
  getItem(key: string): string | null;
  /** 写一项 */
  setItem(key: string, value: string): void;
  /** 删一项 */
  removeItem(key: string): void;
}

/** 跨标签页通道：`BroadcastChannel` 的子集。 */
export interface SupabaseSessionChannel {
  /** 发给同名通道上的其他标签页（不发给自己） */
  postMessage(message: unknown): void;
  /** 收其他标签页发来的消息 */
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
  /** 关闭通道，之后不再收消息 */
  close(): void;
}

/** 登录方式交回的结果：supabase-js 登录方法返回值的子集。 */
export interface SupabaseSignInResult {
  /** 登录成功时的数据 */
  readonly data: {
    /** 登录建立的会话；失败或需要后续步骤（例如确认邮箱）时为 `null` */
    readonly session: Session | null;
  };
  /** 登录失败的原因 */
  readonly error: AuthError | Error | null;
}

/**
 * 应用给的登录方式：拿会话层的 `auth` 调 supabase-js 的登录方法，原样交回结果。
 *
 * @example
 * ```ts
 * await session.signIn(auth => auth.verifyOtp({ email, token, type: 'email' }));
 * await session.signIn(auth => auth.signInWithPassword({ email, password }));
 * await session.signIn(auth => auth.signInAnonymously());
 * ```
 */
export type SupabaseSignInAction = (auth: SupabaseClient['auth']) => Promise<SupabaseSignInResult>;

/** {@link SupabaseSession} 的选项。 */
export interface SupabaseSessionOptions {
  /** Supabase 项目 URL；身份的 `scope` 取它的 origin，与适配器的 `callerIdentity()` 同口径 */
  readonly url: string;
  /** 公开的 anon / publishable key */
  readonly key: string;
  /** 没有会话时以访客（anon）身份访问公开数据；不启用时没有会话就是未登录 */
  readonly visitor?: boolean;
  /** 邮箱验证过才算登录；匿名用户与没有邮箱的账号都不算 */
  readonly requireConfirmedEmail?: boolean;
  /** 原样交给 supabase-js `createClient` 的选项（`auth.storageKey` 等） */
  readonly clientOptions?: SupabaseClientOptions<'public'>;
  /** 本机身份记录与跨标签页通道的键前缀；默认 `rx-supabase-session:<scope>` */
  readonly storageKey?: string;
  /** 本机身份记录的存储；默认 `localStorage` */
  readonly storage?: SupabaseSessionStorage;
  /** 是否在线；默认 `navigator.onLine` */
  readonly isOnline?: () => boolean;
  /** 建跨标签页通道；默认 `new BroadcastChannel(name)` */
  readonly createChannel?: (name: string) => SupabaseSessionChannel;
  /** 建 supabase-js 客户端；默认延迟加载 `@supabase/supabase-js` 的 `createClient` */
  readonly createClient?: (
    url: string,
    key: string,
    options?: SupabaseClientOptions<'public'>
  ) => SupabaseClient | Promise<SupabaseClient>;
}
