/**
 * @fileoverview 集成测试里读取层的平台入口（ADMIN-US-290 阶段 E2，D-49 第 2 项）：与浏览器同一份 `TeamPullClient` 与 `TeamCommitClient`，只是网络换成进程内——
 * 命令入口的 GET 交给装了 Admin 常设扩展的 `teamCommitHandler`（连接池就是被测库，调用者身份用请求头里的令牌，验签换成「令牌即用户标识」），提交下发经
 * {@link pgReadSource} 以 authenticated 角色调平台的 `rx_team_commit_page`。
 */
import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import { pgTeamDatabase, teamCommitHandler } from '@aiao/rx-plugin-team/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Pool } from 'pg';
import type { PlatformReads } from '../platform-reads.js';
import { pgReadSource } from './pg-read.js';
import { defaultQuota } from './quota.js';
import { pgAdminAppStore } from './team-app-store.js';
import { adminTeamExtension } from './team-extension.js';

/** 进程内命令入口的地址：只用来拼路径，请求不出进程。 */
const entry = 'http://platform.test';

/**
 * 以 `userId` 的身份读平台的入口：同一个调用者的几次读取共用一个处理函数。
 *
 * @param pool - 被测库的连接池
 * @param userId - 调用者的用户标识；null 时读取方法都以未登录失败
 * @returns 给 `CollaborationReader` 的第二个参数
 */
export function pgPlatformReads(pool: Pool, userId: string | null): () => PlatformReads {
  const handler = teamCommitHandler({
    database: pgTeamDatabase(pool, {}, sql => pgAdminAppStore(sql)),
    extension: adminTeamExtension({ quota: defaultQuota }),
    verifier: { verify: async token => ({ sub: token }) },
    origins: [],
    regenerateOnPush: true
  });
  const accessToken = async () => userId;
  const source = pgReadSource(pool, userId);
  // supabase-js 把数据库的错误交回 `error`（`message` 是 RAISE 的文本，`code` 是 SQLSTATE），不抛出
  const supabase = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      try {
        return { data: await source.call(fn, args), error: null };
      } catch (error) {
        const failure = error as { message?: string; code?: string };
        return { data: null, error: { message: failure.message ?? String(error), code: failure.code ?? '' } };
      }
    }
  } as unknown as SupabaseClient;
  const platform: PlatformReads = {
    pulls: new TeamPullClient({
      url: entry,
      accessToken,
      fetch: async (input, init) => handler(new Request(input, init))
    }),
    commits: new TeamCommitClient({ supabase, url: entry, accessToken })
  };
  return () => platform;
}
