/**
 * @fileoverview 集成用例怎么发命令（ADMIN-US-290 阶段 E2，E2-10）：走平台的十三种经浏览器用的同一个 `CommandRoute` 发到进程内的平台命令入口
 * ——先读平台的状态、由共用的翻译层翻成请求、结果与错误换回 Admin 的；其余十六种交给仓储。装配同命令入口的运行时（`runtime.ts`），连真的
 * PostgreSQL。
 *
 * 用例原来都经 `CollaborationRepository.operation()` 发命令，那里只剩 Admin 自己的十六种：换成 {@link entryCommands} 之后断言不用改。
 */
import { TeamPullClient } from '@aiao/rx-plugin-team';
import { teamCommitHandler } from '@aiao/rx-plugin-team/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Pool } from 'pg';
import { CommandRoute } from '../client/command-route.js';
import { requestBodyLimit } from '../commit.js';
import type { QuotaSettings } from '../model.js';
import { isTeamCommandType } from '../team-commands/families.js';
import type { CommandExecutor } from './local-commands.js';
import { defaultQuota } from './quota.js';
import { pgReads } from './reads.testing.js';
import { CollaborationRepository } from './repository.js';
import { adminTeamDatabase } from './team-database.js';
import { adminTeamExtension } from './team-extension.js';

/** {@link entryCommands} 的选项。 */
export interface EntryCommandOptions {
  /** 部署级的配额，默认 {@link defaultQuota} */
  readonly quota?: QuotaSettings;
  /** 翻译之前读取用的连接池：读取要切到 authenticated 角色，命令以协作专用角色连接时另给迁移所有者的；缺省与命令同一个 */
  readonly reads?: Pool;
}

/** 推送与查回执都不经 supabase-js，平台的上传客户端却必填：用到了就报错。 */
export const noSupabase = {
  rpc: () => {
    throw new Error('commands never go through supabase-js');
  }
} as unknown as SupabaseClient;

/**
 * 一个库上的两个命令入口，合成一个执行命令的函数。
 *
 * 平台的命令入口对没料到的错误只答 500，不写原因；这里交回原来的错误，用例因此能核对注入的失败。
 *
 * @param pool - 两个命令入口的连接池
 * @param options - 见 {@link EntryCommandOptions}
 * @returns 执行命令：交回 Admin 的结果，被拒时抛出 `CollaborationError`
 *
 * @example
 * ```ts
 * const commands = entryCommands(db.pool);
 * await commands.operation(admin, teamId, appId, { type: 'policy', stages: [], expectedVersion: 1, operationId });
 * ```
 */
export function entryCommands(
  pool: Pool,
  { quota = defaultQuota, reads: readPool = pool }: EntryCommandOptions = {}
): CommandExecutor {
  const repository = new CollaborationRepository(pool, { quota });
  const reads = pgReads(readPool);
  const database = adminTeamDatabase(pool);
  const extension = adminTeamExtension({ quota });
  return {
    operation: async (user, teamId, appId, command) => {
      if (!isTeamCommandType(command.type)) return repository.operation(user, teamId, appId, command);
      const unexpected: unknown[] = [];
      // 令牌就是用户标识，验签不在这里核对
      const handler = teamCommitHandler({
        database,
        extension,
        verifier: { verify: async token => ({ sub: token }) },
        origins: [],
        bodyLimit: requestBodyLimit,
        onError: error => void unexpected.push(error),
        deployOnlySchema: true,
        regenerateOnPush: true,
        onlyActiveReviewersBlock: true
      });
      const base = 'http://entry.test';
      const route = new CommandRoute({
        api: { base, command: () => Promise.reject(new Error(`${command.type} is not an Admin command`)) },
        reads: reads.reader(user),
        context: () => user.id,
        token: async () => user.id,
        userId: () => user.id,
        supabase: () => noSupabase,
        pulls: client => new TeamPullClient(client),
        transport: () => ({ fetch: async (url, init) => handler(new Request(url, init)), outcome: () => 'answered' })
      });
      return route.send({ teamId, appId, name: teamId }, command).catch((error: unknown) => {
        throw unexpected.at(0) ?? error;
      });
    }
  };
}
