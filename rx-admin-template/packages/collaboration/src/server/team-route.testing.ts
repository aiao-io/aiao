/**
 * 集成用例的平台路线（ADMIN-US-290 阶段 E2）：录制上下文（`command-golden.testing.ts` 的 {@link GoldenContext}）照旧收 Admin 的命令，
 * 上移命令经客户端同一份映射（`../team-commands.ts` 的 {@link runPlatformCommand}，平台的客户端 `TeamCommitClient` / `TeamPullClient`）
 * 发到平台的命令入口（`teamCommitHandler` 装 Admin 的命令扩展 {@link adminCommandExtension}），平台的回答按客户端的写法翻回 Admin 的
 * 形状（成功取结果的 `extension`，拒绝取 Admin 的错误）；Admin 专属命令照旧经 Admin 的命令入口。阶段 C 的金样与场景因此原样核对阶段
 * E2 的服务端与客户端映射。只给用例用。
 *
 * 客户端「此刻的状态」由这里从库里读：平台 PR 的修订号（用例发的是 Admin 编号的预期修订号，按「落后几个」换到平台的编号，过期的命令照样
 * 过期）、上一份主干保护是否保留批准、记录在哪个命名空间与实体。
 */
import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import {
  pgTeamDatabase,
  pgTeamStore,
  TeamCommitError,
  teamCommitHandler,
  type TeamCommitPartition
} from '@aiao/rx-plugin-team/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CollaborationError, type Command, type PullRequest } from '../model.js';
import {
  isPlatformCommand,
  runPlatformCommand,
  type PlatformCommand,
  type PlatformFacts,
  type RecordLocation
} from '../team-commands.js';
import type { GoldenContext } from './command-golden.testing.js';
import { errorResponse } from './handler.js';
import { defaultQuota } from './quota.js';
import { pgAdminCommandApp } from './team-app-store.js';
import { adminCommandExtension } from './team-command-extension.js';

/** 客户端读到的一条 PR：平台的修订号与 Admin 的状态。 */
interface PullFact {
  readonly revision: number;
  readonly status: PullRequest['status'];
}

/** 这条命令针对的变更请求标识（送审另看同标识的草稿）。 */
function targetOf(command: PlatformCommand): string | null {
  if (command.type === 'submit') return command.id;
  return 'prId' in command ? command.prId : null;
}

/** 平台 PR 的状态在 Admin 里的写法。 */
const statusOf = (state: string, draft: boolean): PullRequest['status'] =>
  state === 'open' ?
    draft ? 'draft'
    : 'review'
  : (state as PullRequest['status']);

/** 读客户端此刻的状态：PR、上一份主干保护与记录的位置。 */
async function factsOf(
  context: GoldenContext,
  partition: TeamCommitPartition,
  command: PlatformCommand
): Promise<{ facts: PlatformFacts; pull: PullFact | undefined }> {
  const client = await context.db.pool.connect();
  try {
    const store = pgTeamStore(client);
    const prId = targetOf(command);
    const pull = prId === null ? null : await store.readPull(partition, prId, false);
    const fact =
      pull === null ? undefined : { revision: pull.revision, status: statusOf(pull.state, pull.draft === true) };
    const workbench = await store.readWorkbench(partition);
    const { rows } = await client.query<{ entity_id: string; namespace: string; entity: string }>(
      `SELECT entity_id, namespace, entity FROM rx_team.records WHERE team_id = $1 AND app_id = $2
       UNION SELECT entity_id, namespace, entity FROM rx_team.commit_changes WHERE team_id = $1 AND app_id = $2`,
      [partition.teamId, partition.appId]
    );
    const locations = new Map<string, RecordLocation>(
      rows.map(row => [row.entity_id, { namespace: row.namespace, entity: row.entity }])
    );
    return {
      pull: fact,
      facts: {
        locate: recordId => locations.get(recordId),
        pull: id => (id === prId ? fact : undefined),
        keepApprovals: workbench?.policy.keepApprovals
      }
    };
  } finally {
    client.release();
  }
}

/**
 * 用例发的 Admin 编号的预期修订号换到平台的编号：平台此刻的修订号减去 Admin 此刻与预期之差（客户端发的就是它读到的平台修订号）。
 */
async function platformRevisions(
  context: GoldenContext,
  partition: TeamCommitPartition,
  command: PlatformCommand,
  pull: PullFact | undefined
): Promise<PlatformCommand> {
  if (command.type !== 'pr_state' && command.type !== 'candidate' && command.type !== 'auto_merge') return command;
  if (pull === undefined) return command;
  const { rows } = await context.db.pool.query<{ revision: number }>(
    'SELECT revision FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
    [partition.teamId, partition.appId, command.prId]
  );
  const admin = rows[0]?.revision ?? command.expectedRevision;
  return { ...command, expectedRevision: pull.revision - (admin - command.expectedRevision) };
}

/**
 * 平台路线的录制上下文：在 `base` 的 Admin 命令入口前面接一层，上移命令改经客户端的映射与平台的命令入口。
 *
 * @param base - Admin 命令入口的录制上下文（`goldenContext()`）
 * @returns 收 Admin 命令、上移命令经平台执行的录制上下文
 */
export function teamRouteContext(base: GoldenContext): GoldenContext {
  const platform = teamCommitHandler({
    database: pgTeamDatabase(base.db.pool, {}, sql => pgAdminCommandApp(sql)),
    extension: adminCommandExtension({ quota: defaultQuota }),
    verifier: {
      verify: async token => {
        const found = base.tokens.get(token);
        if (!found) throw new TeamCommitError('unauthenticated', '请登录');
        return { sub: found.id };
      }
    },
    origins: [],
    regenerateOnPush: true,
    deployOnlySchema: true,
    onError: error => {
      console.error(error);
    }
  });
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => platform(new Request(input, init));
  return {
    ...base,
    handler: async request => {
      const command = (await request.clone().json()) as Command;
      if (!isPlatformCommand(command)) return base.handler(request);
      const [, teamId, appId] = new URL(request.url).pathname.split('/').filter(Boolean);
      const partition = { teamId, appId };
      const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;
      const options = { url: 'http://golden.test', accessToken: async () => token, fetch };
      const clients = {
        commits: new TeamCommitClient({ ...options, supabase: {} as SupabaseClient }),
        pulls: new TeamPullClient(options)
      };
      try {
        const { facts, pull } = await factsOf(base, partition, command);
        const sent = await platformRevisions(base, partition, command, pull);
        return Response.json(await runPlatformCommand(clients, partition, sent, facts), { status: 200 });
      } catch (error) {
        if (error instanceof CollaborationError) return errorResponse(error);
        throw error;
      }
    }
  };
}
