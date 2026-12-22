/**
 * @fileoverview Admin 持有的平台事务（ADMIN-US-290 阶段 E2，构建计划 X2）：平台的命令入口（`teamCommitHandler`）拿它当 `database`。
 *
 * 平台自带的 `pgTeamDatabase()` 不重试并发冲突，时限是 10 秒 / 5 秒，也不设事务空闲超时。这里沿用 Admin 命令入口的做法
 * （`repository.ts` 的 {@link commandTransaction} 与 {@link retried}，同一份）：一次往返开事务并设 30 秒 / 10 秒 / 15 秒的时限，平台的
 * 每条命令经 `pgTeamBoundDatabase()` 在里面执行，可重试的并发冲突整笔回滚、从头再执行，至多四次。平台在事务之外才归类错误
 * （`runExtended()`），所以重试放在 `transaction` 里面对它不可见。
 */
import { pgTeamBoundDatabase, TeamCommitError, type TeamPullDatabase } from '@aiao/rx-plugin-team/server';
import type { Pool } from 'pg';
import { unavailable, unavailableReason } from './availability.js';
import { attempts, commandTransaction, retried, type CommandTransactionOptions } from './repository.js';
import { RetryCommand } from './scope.js';
import { freshScratch, pgAdminAppStore, type AdminCommandStore } from './team-app-store.js';
import { adminRefusal, teamUnavailableReason } from './team-errors.js';

/** {@link adminTeamDatabase} 的选项：事务的时限、连接断开时的上报与尝试次数，都默认同 Admin 的命令入口。 */
export interface AdminTeamDatabaseOptions extends CommandTransactionOptions {
  /** 一条命令最多执行的次数，默认 {@link attempts} */
  readonly attempts?: number;
}

/** 数据库错误里归类要用的字段（pg 的 DatabaseError 与套接字错误）。 */
type ErrorFields = Readonly<Record<'code' | 'schema' | 'table', unknown>>;

/** 跨工作台的商品标识冲突：两个合并同时认领同一个标识，后到的一方撞上 `admin_private.catalog_item_ids` 的主键。 */
const isCatalogClash = ({ code, schema, table }: ErrorFields) =>
  code === '23505' && schema === 'admin_private' && table === 'catalog_item_ids';

/**
 * 平台一步里的 `unavailable` 只带 SQLSTATE：补上 Admin 的原因，与开事务、取连接、提交时的失败同一个形状。SQLSTATE 认不得的按内部错误抛出
 * （{@link teamUnavailableReason}）。
 */
const withReason = ({ message, details }: TeamCommitError) =>
  new TeamCommitError('unavailable', message, { ...details, reason: teamUnavailableReason(details['sqlstate']) });

/**
 * 重试用尽或不能重试的失败换成平台认得的错误：平台的拒绝原样，平台的 `unavailable` 补上原因（{@link withReason}）；商品标识冲突（对方
 * 一直没有提交完）按已被占用拒绝；提交、开事务与取连接时的连接池、连接、超时与并发类失败，以及钩子要求重来的 {@link RetryCommand}，
 * 换成平台的 `unavailable`（入口回 503 加 Retry-After）；其余原样，由平台交给扩展的 `mapError`，认不得即 500。
 */
function platformError(error: unknown): unknown {
  if (error instanceof TeamCommitError) return error.code === 'unavailable' ? withReason(error) : error;
  if (!(error instanceof Error)) return error;
  const fields = error as Error & ErrorFields;
  if (isCatalogClash(fields))
    return adminRefusal('invalid', '商品的记录标识已被别的工作台占用', { reason: 'id-taken' });
  const reason = error instanceof RetryCommand ? 'conflict' : unavailableReason(error);
  if (reason === undefined) return error;
  const sqlstate = typeof fields.code === 'string' ? fields.code : null;
  return new TeamCommitError('unavailable', unavailable(reason).message, { reason, sqlstate });
}

/**
 * 建出平台命令入口用的数据库：每条平台命令一个 Admin 的事务，连同同一条连接上的 Admin 存储。
 *
 * @remarks
 * 事务体（平台的一条命令连同扩展的钩子）可能执行几次：每次都是新的连接、新的平台存储与 Admin 存储，钩子不得把一次尝试里的东西留到
 * 下一次，也不得在事务之外产生副作用。平台每次要只读或可写的 Admin 存储都新建一个；一次尝试里它们共用一份暂存（`scratch()`），
 * `beforePullCommand` 的守卫读到的状态 `afterCommand` 因此接着用。
 *
 * 交出的 `unavailable` 详情都是 `{ reason, sqlstate }`：`reason` 是 Admin 的暂时不可用原因（`availability.ts`），`sqlstate` 是数据库或
 * 套接字给的错误码，没有为 `null`。只有 `reason` 每次都认得，转成 Admin 错误时用它，不从 `sqlstate` 反推。
 *
 * @param pool - 连接池，连接以协作专用角色登录
 * @param options - 见 {@link AdminTeamDatabaseOptions}
 * @returns 交给 `teamCommitHandler` 的 `database`
 *
 * @example
 * ```ts
 * const team = teamCommitHandler({
 *   database: adminTeamDatabase(pool, { onClientError: error => void report(error, 'pool', null) }),
 *   extension: adminTeamExtension({ quota }),
 *   verifier,
 *   origins
 * });
 * ```
 */
export function adminTeamDatabase(
  pool: Pool,
  options: AdminTeamDatabaseOptions = {}
): TeamPullDatabase<AdminCommandStore> {
  return {
    transaction: work =>
      retried(
        () =>
          commandTransaction(
            pool,
            client => {
              const scratch = freshScratch();
              return pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql, scratch)).transaction(work);
            },
            options
          ),
        options.attempts ?? attempts,
        platformError
      )
  };
}
