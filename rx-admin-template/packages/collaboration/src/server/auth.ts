import { CollaborationError } from '../model.js';
import type { AuthLookup } from './identity.js';

/** GoTrue 返回的用户里，接受邀请时用到的字段。 */
interface AuthUser {
  id?: unknown;
  email?: unknown;
  email_confirmed_at?: unknown;
}

/** 等 Auth 应答（含读完响应体）的默认上限：超时即中止请求，按 Auth 暂不可用处理。 */
const defaultTimeoutMs = 5000;
/** 不表示令牌被拒的 4xx：请求超时（408）与限流（429），会话本身是好的，稍后按原请求重试即可。 */
const transientStatuses = new Set([408, 429]);

/**
 * 接受邀请时向 Supabase Auth 确认账号（`GET <SUPABASE_URL>/auth/v1/user`）：与 supabase-js 的 `auth.getUser(token)` 同一个接口与同样的结果形状，
 * 只用 `fetch`，命令入口因此不必把 supabase-js 打进 Edge Function。用公开 key（`apikey`）与用户自己的 access token 调用，不用 service role。
 * Auth 拒绝该令牌（408 / 429 以外的 4xx，如 401 / 403、受众不符的 400、旧版 GoTrue 找不到账号的 404）时返回 `user: null` 加错误，
 * 由调用方按会话失效处理；Auth 不可达、超过 `timeoutMs`（默认 5000 毫秒）未应答、5xx、408 / 429，或 2xx 的响应体不是 JSON 对象
 * （网关错误页等）时抛出 `unavailable`，客户端按原请求重试。
 */
export function authLookup(options: {
  url: string;
  key: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): AuthLookup {
  const request = options.fetch ?? fetch;
  const endpoint = `${options.url.replace(/\/+$/, '')}/auth/v1/user`;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  const unavailable = () => new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
  return {
    async getUser(token) {
      const response = await request(endpoint, {
        headers: { apikey: options.key, authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs)
      }).catch(() => {
        throw unavailable();
      });
      if (response.status >= 500 || transientStatuses.has(response.status)) throw unavailable();
      if (!response.ok) return { data: { user: null }, error: { status: response.status } };
      const body: unknown = await response.json().catch(() => undefined);
      if (body === null || typeof body !== 'object') throw unavailable();
      const user = body as AuthUser;
      if (typeof user.id !== 'string') return { data: { user: null }, error: { status: response.status } };
      return {
        data: {
          user: {
            id: user.id,
            email: typeof user.email === 'string' ? user.email : undefined,
            email_confirmed_at: typeof user.email_confirmed_at === 'string' ? user.email_confirmed_at : null
          }
        },
        error: null
      };
    }
  };
}
