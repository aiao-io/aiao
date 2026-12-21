// 容量基准里读取层的平台入口（ADMIN-US-290 阶段 E2，D-49 第 2 项）：与 `src/server/pg-platform-reads.testing.ts` 同一做法——浏览器用的
// `TeamPullClient` 与 `TeamCommitClient`，网络换成进程内：命令入口的 GET 交给装了 Admin 常设扩展的 `teamCommitHandler`（连接池就是被测库，验签换成
// 「令牌即用户标识」），提交下发经 `pgReadSource` 以 authenticated 角色调平台的 `rx_team_commit_page`。基准的计时因此含平台这一半的读取；
// 团队页的响应字节数只计 PostgREST 一半（平台一半在进程内，不经网络）。
import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import { pgTeamDatabase, teamCommitHandler } from '@aiao/rx-plugin-team/server';
import { pgReadSource } from '../dist/server/server/pg-read.js';
import { defaultQuota } from '../dist/server/server/quota.js';
import { pgAdminAppStore } from '../dist/server/server/team-app-store.js';
import { adminTeamExtension } from '../dist/server/server/team-extension.js';

const entry = 'http://platform.test';

/**
 * 以 `userId` 的身份读平台的入口。
 * @param {import('pg').Pool} pool 被测库的连接池
 * @param {string | null} userId 调用者的用户标识
 * @returns {() => import('../dist/server/platform-reads.js').PlatformReads} 给 `CollaborationReader` 的第二个参数
 */
export function pgPlatformReads(pool, userId) {
  const handler = teamCommitHandler({
    database: pgTeamDatabase(pool, {}, sql => pgAdminAppStore(sql)),
    extension: adminTeamExtension({ quota: defaultQuota }),
    verifier: { verify: async token => ({ sub: token }) },
    origins: [],
    regenerateOnPush: true
  });
  const accessToken = async () => userId;
  const source = pgReadSource(pool, userId);
  const supabase = {
    rpc: async (fn, args) => {
      try {
        return { data: await source.call(fn, args), error: null };
      } catch (error) {
        return { data: null, error: { message: error?.message ?? String(error), code: error?.code ?? '' } };
      }
    }
  };
  const platform = {
    pulls: new TeamPullClient({
      url: entry,
      accessToken,
      fetch: async (input, init) => handler(new Request(input, init))
    }),
    commits: new TeamCommitClient({ supabase, url: entry, accessToken })
  };
  return () => platform;
}
