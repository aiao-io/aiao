/**
 * @fileoverview 命令与查回执用的会话令牌（ADMIN-US-290 阶段 E2，构建计划 §4.1）。走平台的命令连查回执也要自己带令牌，不再经 supabase-js
 * 的只读查询，所以换不了新令牌的两种原因要在这里分开：控制器见到 `unauthenticated` 会退出登录并锁定工作台。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { demand } from '../model.js';
import { adminMessages } from '../team-commands/errors.js';

/**
 * supabase-js 换新令牌时连不上 Auth（断网、超时或网关 5xx）：会话还在，没有失效。判据与它的 `isAuthRetryableFetchError` 相同；按错误名判断，
 * 首屏入口不必为此静态引入 supabase-js（同平台会话层 `supabase-session.ts`）。
 */
const authUnreachable = (error: Error | null): boolean => error?.name === 'AuthRetryableFetchError';

/**
 * 当前会话的访问令牌，过期时由 supabase-js 换新。
 *
 * @param client - 当前会话的 supabase-js 客户端
 * @param userId - 当前用户；存着的会话是另一个账号的时不用它
 * @returns 访问令牌
 * @throws CollaborationError 令牌已过期而连不上 Auth、换不了新的（`unavailable`，会话还在，稍后重试）；没有会话、Auth 拒绝换新或换了
 *   账号（`unauthenticated`）
 *
 * @example
 * ```ts
 * const route = new CommandRoute({ token: () => sessionToken(client, user.id), ...rest });
 * ```
 */
export async function sessionToken(client: SupabaseClient, userId: string | undefined): Promise<string> {
  const { data, error } = await client.auth.getSession();
  demand(!authUnreachable(error), 'unavailable', adminMessages.unavailable);
  demand(!error && data.session && data.session.user.id === userId, 'unauthenticated', '请重新登录');
  return data.session.access_token;
}
