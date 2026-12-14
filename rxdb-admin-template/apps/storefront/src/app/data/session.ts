import {
  SupabaseSession,
  SupabaseSessionError,
  type SupabaseSessionOptions
} from '@aiao/rxdb-adapter-supabase/session';
import type { PublicConfig } from './public-config';

/**
 * 用户端的登录会话（ADMIN-US-285）：建在平台会话层之上（平台 US-237），邮箱验证码登录、要求邮箱已验证。
 *
 * @remarks
 * 存储键与管理端不同（管理端是 `admin-collaboration-session:*` 与 `admin-collaboration-auth:*`）：同一个浏览器里管理端登录管理员、
 * 用户端登录普通用户，两边互不顶替；同源部署时也一样（AC#12）。
 *
 * @param config - 公开配置
 * @param prefix - 本机存储键的前缀（`app.config.json` 的 `storagePrefix`）
 * @returns 会话层的选项
 */
export function storefrontSessionOptions(config: PublicConfig, prefix: string): SupabaseSessionOptions {
  return {
    url: config.supabaseUrl,
    key: config.supabaseKey,
    requireConfirmedEmail: true,
    storageKey: `${prefix}.session`,
    clientOptions: {
      auth: { storageKey: `${prefix}.auth`, detectSessionInUrl: false, autoRefreshToken: true, persistSession: true }
    }
  };
}

/**
 * 建用户端的会话层，选项见 {@link storefrontSessionOptions}。
 *
 * @param config - 公开配置
 * @param prefix - 本机存储键的前缀
 * @returns 尚未启动的会话层
 */
export function createStorefrontSession(config: PublicConfig, prefix: string): SupabaseSession {
  return new SupabaseSession(storefrontSessionOptions(config, prefix));
}

/**
 * 访客库用的会话层：启用访客、没有会话（不保存也不刷新令牌），以公开密钥访问公开分区（ADMIN-US-283 技术笔记「没有会话的客户端」）。
 * 与登录会话分开：登录与否都不改变访客库的身份；它的键也与登录会话、管理端都不同。
 *
 * @param config - 公开配置
 * @param prefix - 本机存储键的前缀
 * @returns 尚未启动的访客会话层（启动不需要联网：没有会话就是访客）
 */
export function createVisitorSession(config: PublicConfig, prefix: string): SupabaseSession {
  return new SupabaseSession({
    url: config.supabaseUrl,
    key: config.supabaseKey,
    visitor: true,
    storageKey: `${prefix}.visitor`,
    clientOptions: {
      auth: {
        storageKey: `${prefix}.visitor-auth`,
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    }
  });
}

/** 登录失败的原因：界面按它给一句话。 */
export type LoginFailure = 'invalid' | 'email' | 'limit' | 'unconfirmed' | 'offline' | 'failed';

/** GoTrue 的错误码（稳定的契约；`message` 是英文、随版本变化，不直接显示）。 */
const authFailures: Readonly<Record<string, LoginFailure>> = {
  otp_expired: 'invalid',
  email_address_invalid: 'email',
  validation_failed: 'email',
  over_email_send_rate_limit: 'limit',
  over_request_rate_limit: 'limit'
};

/**
 * 发验证码与登录时的错误归类。
 *
 * @param error - supabase-js 交回的错误，或会话层的 {@link SupabaseSessionError}
 * @returns 失败原因
 */
export function loginFailureOf(error: unknown): LoginFailure {
  if (error instanceof SupabaseSessionError) {
    if (error.code === 'email_not_confirmed') return 'unconfirmed';
    return error.code === 'unreachable' ? 'offline' : 'failed';
  }
  const { code, status, name } = (error ?? {}) as { code?: unknown; status?: unknown; name?: unknown };
  if (typeof code === 'string' && Object.hasOwn(authFailures, code)) return authFailures[code];
  // 连不上 Auth：supabase-js 交回 AuthRetryableFetchError（状态 0）
  if (name === 'AuthRetryableFetchError' || status === 0) return 'offline';
  return 'failed';
}
