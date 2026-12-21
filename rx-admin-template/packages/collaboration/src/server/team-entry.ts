/**
 * @fileoverview 平台命令入口在 Admin 运行时里的装配（ADMIN-US-290 阶段 E2，D-49）：浏览器改调平台的
 * `teams/:teamId/apps/:appId/...`（`@aiao/rx-plugin-team` 的 `teamCommitHandler`：提交、数据 PR、工作台、回执与只读查询），Admin 自己的
 * `POST workspaces/:团队/:应用/commands` 只留下平台没有的命令。两个入口（Node `start.ts` 与 Edge Function `edge.ts`）经 `runtime.ts` 共用
 * 这一份，路径上第一段是 `teams` 的请求由 `handler.ts` 分流到这里。
 *
 * 平台入口与 Admin 共用同一个连接池（`admin_collaboration` 角色，继承 `rx_team_commands`，迁移 `202611290001_team_grants.sql`）、同一份
 * 令牌校验与同一个错误上报器；扩展与 Admin 存储（附表、分支登记与用量）在平台的同一个事务里读写，两个参数由装配处一处给出（见
 * {@link TeamEntryOptions}）。
 */
import type { RequestContext } from '@aiao/error-reporting';
import { teamDefaultMergePolicy } from '@aiao/rx-plugin-team';
import {
  pgTeamDatabase,
  teamCommitHandler,
  type TeamAppMode,
  type TeamCommitRequestHandler,
  type TeamCommitVerifier,
  type TeamServerExtension,
  type TeamSqlExecutor,
  type TeamSqlPool
} from '@aiao/rx-plugin-team/server';
import { SupabaseJwtError } from '@aiao/supabase-jwt';
import { CollaborationError } from '../model.js';
import { bodyLimit } from './handler.js';
import type { Identities } from './identity.js';
import { transactionLimits } from './repository.js';

/** {@link teamCommandEntry} 的装配项；`X` 是应用存储的类型（Admin 是 `AdminAppStore`）。 */
export interface TeamEntryOptions<X> {
  /** Admin 命令入口的连接池：平台的事务与 Admin 的事务是同一个角色、同一个池。 */
  pool: TeamSqlPool;
  /** Admin 的令牌校验（本地验签）：平台入口按它认调用者，不另设一份。 */
  identities: Identities;
  /** 允许的工作台来源：与 Admin 入口同一份。 */
  origins: readonly string[];
  /** 入口自身的路径前缀（Edge Function 的函数名）：与 Admin 入口同一个。 */
  basePath: string;
  /** 内部错误（500）的记录钩子：与 Admin 入口同一个上报器。 */
  onError: (error: unknown, request: RequestContext) => void | Promise<void>;
  /** 平台钩子上常设的应用扩展（Admin 是 `adminTeamExtension()`）。没有默认值，装配处必须给。 */
  extension: TeamServerExtension<X>;
  /** 应用存储的工厂（Admin 是 `pgAdminAppStore()`）：与扩展要的是同一种存储。没有默认值，装配处必须给。 */
  app: (sql: TeamSqlExecutor, mode: TeamAppMode) => X;
}

/**
 * 把 Admin 的身份校验换成平台要的校验器：平台只要 `{ sub }`，并且只认 `@aiao/supabase-jwt` 的验签错误——不通过回 401、暂不可用回 503。
 * Admin 的验签错误（`unauthenticated`、`unavailable`）换成对应的验签错误；别的错误原样抛出，由平台入口按内部错误处理。
 *
 * @param identities - Admin 的身份校验
 * @returns 平台的校验器
 */
export function teamVerifier(identities: Identities): TeamCommitVerifier {
  return {
    async verify(token) {
      try {
        const identity = await identities.verify(token);
        return { sub: identity.id };
      } catch (error) {
        if (!(error instanceof CollaborationError)) throw error;
        if (error.code === 'unauthenticated') throw new SupabaseJwtError('invalid');
        if (error.code === 'unavailable') throw new SupabaseJwtError('unavailable');
        throw error;
      }
    }
  };
}

/**
 * 建出平台的命令入口，挂在 Admin 的运行时里（`runtime.ts` 装配，`handler.ts` 把 `teams/...` 分流过来）：
 * - 存储：`pgTeamDatabase()`，事务时限与 Admin 的命令事务一样（`repository.ts` 的 `transactionLimits`：语句 30 秒、等锁 10 秒，经 `SET LOCAL`，
 *   连接池可以是 transaction 模式）；
 * - 请求体上限与 Admin 的一样（4 MiB，{@link bodyLimit}）；
 * - 默认合并规则：平台默认（一个阶段一名审核者批准、不保留已有批准）加 Admin 的合并形状 `squash`（与 `repository.ts` 初始化工作台时一致）；
 * - `deployOnlySchema`：schema 只经部署登记（`deployTeamSchema()`），成员会话登记一律拒绝；
 * - `regenerateOnPush`：审核中推送当场重算候选，与 Admin 现行的行为一致。
 *
 * @param options - 见 {@link TeamEntryOptions}
 * @returns fetch 风格的处理函数
 *
 * @example
 * ```ts
 * const team = teamCommandEntry({
 *   pool, identities, origins, basePath, onError,
 *   extension: adminTeamExtension({ quota }),
 *   app: sql => pgAdminAppStore(sql)
 * });
 * const handler = commandHandler({ ...options, team });
 * ```
 */
export function teamCommandEntry<X>(options: TeamEntryOptions<X>): TeamCommitRequestHandler {
  return teamCommitHandler<X>({
    database: pgTeamDatabase(
      options.pool,
      { statementTimeoutMs: transactionLimits.statementTimeoutMs, lockTimeoutMs: transactionLimits.lockTimeoutMs },
      options.app
    ),
    extension: options.extension,
    verifier: teamVerifier(options.identities),
    origins: options.origins,
    basePath: options.basePath,
    bodyLimit,
    onError: options.onError,
    defaultPolicy: { ...teamDefaultMergePolicy, mergeMethod: 'squash' },
    deployOnlySchema: true,
    regenerateOnPush: true
  });
}
