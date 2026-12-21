import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlatformFacts } from '../src/team-commands.js';

/**
 * 基准里命令发出时客户端要知道的几项：基准的场景里没有冲突选择（`resolutions` 一律为空）、变更请求都是新建的（送审走一步送审），改保护的命令
 * 自己带 `keepApprovals`，所以三项都是空的；要知道变更请求的修订号时读平台（`pulls.read`），与浏览器从读取层拿到的是同一个值。
 *
 * 进程内的平台路线（`platform-route.ts`）与直接推送的测量入口（`scripts/direct-push/entry.ts`，打进 Edge 的 worker）共用这一份；
 * 纯 JS 的 `scripts/platform-route.mjs` 引不到 TS，在自己那里写同一个字面量。
 */
export const noFacts: PlatformFacts = { locate: () => undefined, pull: () => undefined, keepApprovals: undefined };

/**
 * 用 `token` 的身份连到 `url` 的平台入口的两个客户端（提交交换的 `supabase` 只在下发时用，基准里不需要）。
 *
 * @param options - 入口地址（含路径前缀）、访问令牌与发请求用的 fetch
 * @returns 提交与变更请求两个平台客户端
 */
export function platformClients(options: {
  readonly url: string;
  readonly token: string;
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}): { readonly commits: TeamCommitClient; readonly pulls: TeamPullClient } {
  const base = { url: options.url, accessToken: async () => options.token, fetch: options.fetch };
  return {
    commits: new TeamCommitClient({ ...base, supabase: {} as SupabaseClient }),
    pulls: new TeamPullClient(base)
  };
}
