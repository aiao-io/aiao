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
import type { Pool } from 'pg';
import { CollaborationError, type Command, type Identity, type PullRequest } from '../model.js';
import {
  isPlatformCommand,
  runPlatformCommand,
  type PlatformCommand,
  type PlatformFacts,
  type RecordLocation
} from '../team-commands.js';
import type { GoldenContext } from './command-golden.testing.js';
import type { EngineOptions } from './engine.js';
import { errorResponse } from './handler.js';
import { defaultQuota } from './quota.js';
import { CollaborationRepository } from './repository.js';
import { pgAdminCommandApp } from './team-app-store.js';
import { adminCommandExtension } from './team-command-extension.js';
import type { AdminOnlyCommand } from './team-rules.js';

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
  pool: Pool,
  partition: TeamCommitPartition,
  command: PlatformCommand
): Promise<{ facts: PlatformFacts; pull: PullFact | undefined }> {
  const client = await pool.connect();
  try {
    const store = pgTeamStore(client);
    const prId = targetOf(command);
    const pull = prId === null ? null : await store.readPull(partition, prId, false);
    const fact =
      pull === null ? undefined : { revision: pull.revision, status: statusOf(pull.state, pull.draft === true) };
    const workbench = await store.readWorkbench(partition);
    // 记录的位置只有生成预览时的冲突选择要（`candidate`）：只查选择里提到的记录，不整表读
    const recordIds =
      command.type === 'candidate' ? [...new Set(command.resolutions.map(item => item.key.split('/')[0]))] : [];
    const { rows } = await client.query<{ entity_id: string; namespace: string; entity: string }>(
      `SELECT entity_id, namespace, entity FROM rx_team.records
         WHERE team_id = $1 AND app_id = $2 AND entity_id = ANY($3::text[])
       UNION SELECT entity_id, namespace, entity FROM rx_team.commit_changes
         WHERE team_id = $1 AND app_id = $2 AND entity_id = ANY($3::text[])`,
      [partition.teamId, partition.appId, recordIds]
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
  pool: Pool,
  partition: TeamCommitPartition,
  command: PlatformCommand,
  pull: PullFact | undefined
): Promise<PlatformCommand> {
  if (command.type !== 'pr_state' && command.type !== 'candidate' && command.type !== 'auto_merge') return command;
  if (pull === undefined) return command;
  const { rows } = await pool.query<{ revision: number }>(
    'SELECT revision FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
    [partition.teamId, partition.appId, command.prId]
  );
  const admin = rows[0]?.revision ?? command.expectedRevision;
  return { ...command, expectedRevision: pull.revision - (admin - command.expectedRevision) };
}

/** {@link RoutedRepository} 给调用者发的令牌前缀。 */
const routedTokenPrefix = 'routed:';

/** 一条上移命令经平台命令入口执行的路线：令牌对应的调用者标识、库与客户端此刻的状态（{@link platformRoute}）。 */
interface PlatformRoute {
  /** 以 `token` 的持有者执行一条上移命令；拒绝以 `CollaborationError` 抛出 */
  readonly run: (
    token: string | null,
    partition: TeamCommitPartition,
    command: PlatformCommand
  ) => Promise<Record<string, unknown>>;
}

/**
 * 装一条平台路线：平台的命令入口（装 Admin 的命令扩展）、客户端的映射与客户端此刻的状态都建在 `pool` 上，令牌由 `subjectOf` 换成调用者标识。
 *
 * @param pool - 库的连接池
 * @param subjectOf - 令牌对应的调用者标识；不认得的令牌返回 `null`
 * @param options - 部署注入的配额设置与特殊业务检查（同仓储的选项）
 * @param clientPool - 模拟客户端此刻的状态从哪个连接池读，缺省为 `pool`
 */
function platformRoute(
  pool: Pool,
  subjectOf: (token: string) => string | null,
  options: EngineOptions = {},
  clientPool: Pool = pool
): PlatformRoute {
  const platform = teamCommitHandler({
    database: pgTeamDatabase(pool, {}, sql => pgAdminCommandApp(sql)),
    extension: adminCommandExtension({ quota: options.quota ?? defaultQuota, checks: options.checks }),
    verifier: {
      verify: async token => {
        const sub = subjectOf(token);
        if (sub === null) throw new TeamCommitError('unauthenticated', '请登录');
        return { sub };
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
    run: (token, partition, command) =>
      runOnPlatform(clientPool, { url: 'http://golden.test', fetch }, token, partition, command)
  };
}

/** 平台命令入口的位置：基础地址与发请求的函数（缺省为全局的 `fetch`）。 */
export interface PlatformTransport {
  readonly url: string;
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * 经客户端同一份映射（`../team-commands.ts`）把一条上移命令发到平台的命令入口：客户端此刻的状态（平台 PR 的修订号、上一份主干保护、记录的
 * 位置）从 `pool` 读，平台的回答翻回 Admin 的形状（成功取结果的 `extension`，变更请求的修订号换回 Admin 的编号，拒绝以 Admin 的
 * `CollaborationError` 抛出）。
 *
 * @param pool - 库的连接池（读客户端此刻的状态）
 * @param transport - 平台命令入口的位置
 * @param token - 调用者的令牌；`null` 为不带令牌
 * @param partition - 团队与应用
 * @param command - 上移命令（Admin 编号的预期修订号换成平台的）
 * @returns Admin 形状的结果
 */
export async function runOnPlatform(
  pool: Pool,
  transport: PlatformTransport,
  token: string | null,
  partition: TeamCommitPartition,
  command: PlatformCommand
): Promise<Record<string, unknown>> {
  const options = { url: transport.url, accessToken: async () => token, fetch: transport.fetch };
  const clients = {
    commits: new TeamCommitClient({ ...options, supabase: {} as SupabaseClient }),
    pulls: new TeamPullClient(options)
  };
  const { facts, pull } = await factsOf(pool, partition, command);
  const sent = await platformRevisions(pool, partition, command, pull);
  return adminRevisionOf(pool, partition, await runPlatformCommand(clients, partition, sent, facts));
}

/**
 * 结果里变更请求的修订号换回 Admin 的编号（`pull_meta.revision`）：平台命令入口交回的是平台 PR 的修订号（客户端以它作下一条命令的预期修订号），
 * 而集成用例（金样、读取投影与各份用例）一直按 Admin 的编号给预期修订号、拿结果的修订号喂下一条命令，两边编号不同，混着用会对不上。
 * 审核的结果带 `reviewId`、修订号是审核的，不换。
 */
async function adminRevisionOf(
  pool: Pool,
  partition: TeamCommitPartition,
  result: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const prId = result['prId'];
  if (typeof prId !== 'string' || typeof result['revision'] !== 'number' || Object.hasOwn(result, 'reviewId'))
    return result;
  const { rows } = await pool.query<{ revision: number }>(
    'SELECT revision FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
    [partition.teamId, partition.appId, prId]
  );
  return rows.length === 0 ? result : { ...result, revision: rows[0].revision };
}

/**
 * 平台路线的录制上下文：在 `base` 的 Admin 命令入口前面接一层，上移命令改经客户端的映射与平台的命令入口。
 *
 * @param base - Admin 命令入口的录制上下文
 * @returns 收 Admin 命令、上移命令经平台执行的录制上下文
 */
export function teamRouteContext(base: GoldenContext): GoldenContext {
  const route = platformRoute(base.db.pool, token => base.tokens.get(token)?.id ?? null);
  return {
    ...base,
    handler: async request => {
      const command = (await request.clone().json()) as Command;
      if (!isPlatformCommand(command)) return base.handler(request);
      const [, teamId, appId] = new URL(request.url).pathname.split('/').filter(Boolean);
      const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;
      try {
        return Response.json(await route.run(token, { teamId, appId }, command), { status: 200 });
      } catch (error) {
        if (error instanceof CollaborationError) return errorResponse(error);
        throw error;
      }
    }
  };
}

/**
 * 直接调仓储的集成用例用的仓储（ADMIN-US-290 阶段 E2）：Admin 的命令入口（`operation()`）只收 16 种 Admin 专属命令，这个子类的
 * `operation()` 收全部 29 种，上移命令改经客户端的映射与平台的命令入口执行（同 {@link teamRouteContext}），Admin 专属命令照旧交给仓储。
 * 调用者以他的标识换一枚只在这条路线里有效的令牌。其余方法（初始化、数据模式登记、配额）与仓储相同。
 */
export class RoutedRepository extends CollaborationRepository {
  readonly #route: PlatformRoute;
  /**
   * @param pool - 库的连接池（平台路线与仓储共用）
   * @param options - 部署注入的引擎扩展
   * @param clientPool - 模拟客户端「此刻的状态」（平台 PR 的修订号、记录的位置）从哪个连接池读，缺省为 `pool`；用例要数服务端发出的语句时
   *   给一个不被记录的，客户端的读取不算服务端的语句
   */
  constructor(pool: Pool, options?: EngineOptions, clientPool: Pool = pool) {
    super(pool, options);
    this.#route = platformRoute(
      pool,
      token => (token.startsWith(routedTokenPrefix) ? token.slice(routedTokenPrefix.length) : null),
      options,
      clientPool
    );
  }
  /**
   * 执行一条命令：上移命令经平台命令入口，Admin 专属命令经仓储。
   *
   * @param user - 调用者
   * @param teamId - 团队
   * @param appId - 应用
   * @param command - 任一种命令
   */
  override operation(
    user: Identity,
    teamId: string,
    appId: string,
    command: Command
  ): Promise<Record<string, unknown>> {
    if (isPlatformCommand(command))
      return this.#route.run(`${routedTokenPrefix}${user.id}`, { teamId, appId }, command);
    return super.operation(user, teamId, appId, command as AdminOnlyCommand);
  }
}
