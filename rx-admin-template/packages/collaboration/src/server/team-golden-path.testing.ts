/**
 * @fileoverview 上移命令的金样经组合入口重放时的执行路径（ADMIN-US-290 阶段 E2 的 T22，构建计划 §6.2）：处理函数是
 * `compositeHandler()`，与 `runtime.ts` 同样装配，在进程内调用、连真的 PostgreSQL。走平台的十三种命令经浏览器发命令用的同一个
 * `CommandRoute`：先读平台的状态，用共用的翻译层翻成请求，经真的平台客户端与传输发到 `/teams`，结果与错误换回 Admin 的；其余十六种照旧
 * 发到 Admin 的命令入口。
 */
import { TeamPullClient } from '@aiao/rx-plugin-team';
import { teamCommitHandler, type TeamCommitVerifier } from '@aiao/rx-plugin-team/server';
import { SupabaseJwtError } from '@aiao/supabase-jwt';
import type { SupabaseClient } from '@supabase/supabase-js';
import type pg from 'pg';
import { CommandRoute } from '../client/command-route.js';
import { requestBodyLimit } from '../commit.js';
import { demand, type Audit, type Command, type Identity } from '../model.js';
import { isTeamCommandType, type TeamCommand } from '../team-commands/families.js';
import { teamRequestOf } from '../team-commands/request.js';
import {
  adminEntry,
  adminReceipts,
  answerOf,
  goldenContext,
  tokenOf,
  type Answer,
  type Bench,
  type CommandSender,
  type GoldenContext,
  type Sending
} from './command-golden.testing.js';
import { compositeHandler } from './composite-handler.js';
import { defaultQuota } from './quota.js';
import { pgReads } from './reads.testing.js';
import { CollaborationRepository } from './repository.js';
import { adminTeamDatabase } from './team-database.js';
import { adminTeamExtension } from './team-extension.js';
import { completeResult } from './team-finish.testing.js';
import type { TestDatabase } from './test-database.testing.js';

/** 浏览器访问命令入口的地址，带开发代理的前缀：组合入口自己去掉。 */
const base = 'http://golden.test/collaboration-api';

/** 查表的验签：令牌对不上人时与真的验签一样按无效拒绝。 */
const verifierOf = (tokens: ReadonlyMap<string, Identity>): TeamCommitVerifier => ({
  verify: async token => {
    const found = tokens.get(token);
    if (found === undefined) throw new SupabaseJwtError('invalid');
    return { sub: found.id };
  }
});

/** 推送与查回执都不经 supabase-js，平台的上传客户端却必填：用到了就报错。 */
const noSupabase = {
  rpc: () => {
    throw new Error('commands never go through supabase-js');
  }
} as unknown as SupabaseClient;

/** 一条命令写下的审计，按先后；重发时是第一次写下的。 */
async function auditOf(pool: pg.Pool, bench: Bench, operationId: string): Promise<Audit[]> {
  const { rows } = await pool.query<{ details: Audit }>(
    `SELECT details FROM public.admin_audit
     WHERE team_id = $1 AND app_id = $2 AND details ->> 'operationId' = $3 ORDER BY seq`,
    [bench.teamId, bench.appId, operationId]
  );
  return rows.map(row => row.details);
}

/** 不带令牌的请求：浏览器没有会话时在本机就拒绝，这里直接发给入口，回应就是答案。 */
async function anonymous({ context, bench, command }: Sending): Promise<Answer> {
  const { path, body } = await teamRequestOf(command as unknown as TeamCommand, {});
  const response = await context.handler(
    new Request(`${base}/teams/${bench.teamId}/apps/${bench.appId}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** 平台存的结果里没有的主干保护全文从审计里补上（{@link completeResult}），其余原样。 */
async function sendTeamCommand(sending: Sending): Promise<Answer> {
  const { context, bench, actor } = sending;
  if (actor === null) return anonymous(sending);
  const command = sending.command as unknown as Command;
  const pool = context.db.pool;
  const generation = {};
  const route = new CommandRoute({
    api: { base, command: () => Promise.reject(new Error(`${command.type} is not an Admin command`)) },
    reads: pgReads(pool).reader(actor),
    context: () => generation,
    token: async () => tokenOf(actor),
    userId: () => actor.id,
    supabase: () => noSupabase,
    pulls: options => new TeamPullClient(options)
  });
  return answerOf(async () => {
    const result = await route.send({ teamId: bench.teamId, appId: bench.appId, name: bench.slug }, command);
    return completeResult(result, await auditOf(pool, bench, command.operationId));
  });
}

/** 工作台在平台上的回执条数：推送的与变更请求命令的。 */
async function platformReceipts(pool: pg.Pool, bench: Bench): Promise<number> {
  const { rows } = await pool.query<{ receipts: string }>(
    `SELECT (SELECT count(*) FROM rx_team.commit_operations WHERE team_id = $1 AND app_id = $2)
          + (SELECT count(*) FROM rx_team.pull_operations WHERE team_id = $1 AND app_id = $2) AS receipts`,
    [bench.teamId, bench.appId]
  );
  return Number(rows[0].receipts);
}

/** 走平台的命令的执行路径。回执连 Admin 的一起数：一条命令正好多一条，多写一条 Admin 的就对不上金样。 */
const teamEntry: CommandSender = {
  send: sendTeamCommand,
  receipts: async (pool, bench) => (await platformReceipts(pool, bench)) + (await adminReceipts(pool, bench))
};

/** 处理函数里的意外错误打出来：响应不带细节，金样对不上时一眼看到原因。 */
const onError = (error: unknown) => {
  console.error(error);
};

/**
 * 金样经组合入口重放的上下文：两边的处理函数都以协作专用角色连库，部署入口仍以迁移所有者。
 *
 * 平台的客户端经全局 `fetch` 发请求，调用方要把它换成 `context.handler`（见 {@link handlerFetch}）。
 *
 * @param db - 一次性库
 * @param service - 协作专用角色的连接池
 * @returns 上下文
 */
export function compositeGoldenContext(db: TestDatabase, service: pg.Pool): GoldenContext {
  const { handler: admin, tokens } = goldenContext(db, new CollaborationRepository(service));
  const team = teamCommitHandler({
    database: adminTeamDatabase(service, { onClientError: onError }),
    extension: adminTeamExtension({ quota: defaultQuota }),
    verifier: verifierOf(tokens),
    origins: [],
    bodyLimit: requestBodyLimit,
    onError,
    deployOnlySchema: true,
    regenerateOnPush: true,
    onlyActiveReviewersBlock: true
  });
  return {
    db,
    repository: new CollaborationRepository(db.pool),
    handler: compositeHandler({ admin, team, basePath: '' }),
    tokens,
    senderOf: type => (isTeamCommandType(type as Command['type']) ? teamEntry : adminEntry)
  };
}

/**
 * 换上全局 `fetch` 的替身：请求交给处理函数，只收这条执行路径自己的地址。
 *
 * @param handler - 组合入口
 */
export const handlerFetch =
  (handler: GoldenContext['handler']): typeof globalThis.fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    demand(request.url.startsWith(`${base}/teams/`), 'internal', 'unexpected request', { url: request.url });
    return handler(request);
  };
