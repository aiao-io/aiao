import { TeamCommitClient, TeamPullClient, type TeamPull } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import type pg from 'pg';
import { CollaborationError, type Command, type Identity } from '../src/model.js';
import type { GoldenContext } from '../src/server/command-golden.testing.js';
import { commandHandler, errorResponse, type CommandHandler } from '../src/server/handler.js';
import type { Identities } from '../src/server/identity.js';
import { defaultQuota } from '../src/server/quota.js';
import type { CollaborationRepository } from '../src/server/repository.js';
import { pgAdminCommandApp } from '../src/server/team-app-store.js';
import { adminCommandExtension } from '../src/server/team-command-extension.js';
import { teamCommandEntry } from '../src/server/team-entry.js';
import {
  isPlatformCommand,
  runPlatformCommand,
  type PlatformCommand,
  type PlatformFacts,
  type PlatformPartition
} from '../src/team-commands.js';

/**
 * 基准的平台路线（ADMIN-US-290 阶段 E2，D-46 判据 C24 的复测）：十二种上移命令（`team-commands.ts` 的 `platformCommandTypes`）与浏览器同一条
 * 路——客户端的命令映射 {@link runPlatformCommand}、平台的 `TeamCommitClient` / `TeamPullClient`、同一个运行时处理函数
 * （`commandHandler` 装 `teamCommandEntry`，与 `runtime.ts` 的装配相同，只是来源与上报换成测试用的），请求落在 `teams/:团队/apps/:应用/...`；
 * Admin 专属命令照旧走 Admin 自己的命令入口。进程内的 `fetch` 不含网络，这与阶段 C 基准里进程内的命令入口是同一种口径。
 */

/** 进程内的入口地址：只用来拼请求的地址，处理函数不看主机。 */
const origin = 'http://bench.local';

/**
 * 基准里命令发出时客户端要知道的几项：基准的场景里没有冲突选择（`resolutions` 一律为空）、变更请求都是新建的（送审走一步送审），改保护的命令
 * 自己带 `keepApprovals`，所以三项都是空的；要知道变更请求的修订号时读平台（{@link PlatformRoute.pull}），与浏览器从读取层拿到的是同一个值。
 */
export const noFacts: PlatformFacts = { locate: () => undefined, pull: () => undefined, keepApprovals: undefined };

/** 平台的命令入口（运行时同一个装配）与到它的客户端。 */
export class PlatformRoute {
  /** 装了平台入口的命令处理函数：`teams/...` 交给平台，其余走 Admin 自己的路由。 */
  readonly handler: CommandHandler;

  /**
   * @param pool - 命令入口的连接池（平台与 Admin 共用同一个池，与 `runtime.ts` 一致）
   * @param repository - Admin 的仓储（Admin 专属命令）
   * @param identities - 令牌校验
   */
  constructor(
    readonly pool: pg.Pool,
    readonly repository: CollaborationRepository,
    identities: Identities
  ) {
    const onError = (error: unknown) => {
      console.error(error);
    };
    this.handler = commandHandler({
      repository,
      identities,
      origins: [],
      publicConfig: { supabaseUrl: 'http://localhost', supabaseKey: 'anon', quota: defaultQuota },
      onError,
      team: teamCommandEntry({
        pool,
        identities,
        origins: [],
        basePath: '',
        onError,
        extension: adminCommandExtension({ quota: defaultQuota }),
        app: sql => pgAdminCommandApp(sql)
      })
    });
  }

  /** 用 `token` 的身份连到平台入口的两个客户端（提交交换的 `supabase` 只在下发时用，这里不需要）。 */
  clients(token: string): { readonly commits: TeamCommitClient; readonly pulls: TeamPullClient } {
    const options = {
      url: origin,
      accessToken: async () => token,
      fetch: (input: RequestInfo | URL, init?: RequestInit) => this.handler(new Request(input, init))
    };
    return {
      commits: new TeamCommitClient({ ...options, supabase: {} as SupabaseClient }),
      pulls: new TeamPullClient(options)
    };
  }

  /**
   * 经平台入口执行一条上移命令，返回 Admin 的结果（响应里的 `extension`）。
   *
   * @throws CollaborationError 平台的拒绝已换成 Admin 错误
   */
  run(
    token: string,
    partition: PlatformPartition,
    command: PlatformCommand,
    facts: PlatformFacts = noFacts
  ): Promise<Record<string, unknown>> {
    return runPlatformCommand(this.clients(token), partition, command, facts);
  }

  /** 读一个变更请求（平台的 GET）：发依赖修订号的命令之前取它的修订号与当前预览。 */
  async pull(token: string, partition: PlatformPartition, prId: string): Promise<TeamPull> {
    return (await this.clients(token).pulls.read(partition, prId)).pull;
  }
}

/** 一个工作台的作用域。 */
interface Scope {
  readonly teamId: string;
  readonly appId: string;
}

/**
 * 以一个个 {@link Identity} 的身份发命令的平台路线：每个身份有自己的令牌（身份就是令牌的校验结果），上移命令经平台，Admin 专属命令经仓储。
 */
export class ActorRoute extends PlatformRoute {
  private readonly tokens: Map<string, Identity>;

  /**
   * @param pool - 命令入口的连接池
   * @param repository - Admin 的仓储
   */
  constructor(pool: pg.Pool, repository: CollaborationRepository) {
    const tokens = new Map<string, Identity>();
    super(pool, repository, {
      verify: async token => {
        const found = tokens.get(token);
        if (!found) throw new Error(`未登记的令牌：${token}`);
        return found;
      }
    });
    this.tokens = tokens;
  }

  /** 这个身份的令牌（第一次用时登记）。 */
  tokenOf(actor: Identity): string {
    const token = `bench-${actor.id}`;
    this.tokens.set(token, actor);
    return token;
  }

  /**
   * 以 `actor` 在工作台上执行一条协作命令：上移命令经平台，Admin 专属命令经仓储。
   *
   * @param actor - 调用者
   * @param workspace - 工作台
   * @param command - 命令（带 `operationId`）
   * @returns Admin 命令的结果
   */
  operation(actor: Identity, workspace: Scope, command: Command): Promise<Record<string, unknown>> {
    if (isPlatformCommand(command)) return this.run(this.tokenOf(actor), workspace, command);
    return this.repository.operation(actor, workspace.teamId, workspace.appId, command);
  }

  /** 以 `actor` 的身份读一个变更请求。 */
  pullOf(actor: Identity, workspace: Scope, prId: string): Promise<TeamPull> {
    return this.pull(this.tokenOf(actor), workspace, prId);
  }
}

/** 录制上下文加上平台路线：测量要读变更请求的修订号时用 {@link PlatformContext.route}。 */
export interface PlatformContext extends GoldenContext {
  readonly route: PlatformRoute;
}

/**
 * 平台路线的录制上下文：命令入口收 Admin 形状的命令（`send()` 原样可用），上移命令改经客户端映射与平台入口，Admin 专属命令照旧走 `base` 的
 * 命令入口；平台的拒绝按 Admin 的写法（`errorResponse()`）回成 `{ error, message, details }`，调用方看到的状态与正文与阶段 C 相同。
 *
 * @param base - 录制上下文（`goldenContext()`）；令牌表与它共用
 * @returns 上移命令经平台的录制上下文
 */
export function platformContext(base: GoldenContext): PlatformContext {
  const identities: Identities = {
    verify: async token => {
      const found = base.tokens.get(token);
      if (!found) throw new CollaborationError('unauthenticated', '请登录');
      return found;
    }
  };
  const route = new PlatformRoute(base.db.pool, base.repository, identities);
  return {
    ...base,
    route,
    handler: async request => {
      const command = (await request.clone().json()) as Command;
      if (!isPlatformCommand(command)) return base.handler(request);
      const [, teamId, appId] = new URL(request.url).pathname.split('/').filter(Boolean);
      const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
      if (token === undefined) return errorResponse(new CollaborationError('unauthenticated', '请登录'));
      try {
        return Response.json(await route.run(token, { teamId, appId }, command), { status: 200 });
      } catch (error) {
        if (error instanceof CollaborationError) return errorResponse(error);
        throw error;
      }
    }
  };
}
