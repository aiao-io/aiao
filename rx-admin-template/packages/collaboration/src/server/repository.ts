import { deployTeamSchema, pgTeamBoundDatabase, pgTeamStore, TeamCommitError } from '@aiao/rx-plugin-team/server';
import { parseCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../commit.js';
import {
  CollaborationError,
  demand,
  signalKinds,
  type Command,
  type Commit,
  type Identity,
  type QuotaOverride,
  type Workspace
} from '../model.js';
import { nearLimitRatio, quotaLimits } from '../quota-limits.js';
import { roleIds, rolePresets, type RoleId } from '../roles.js';
import type { AdminCommand } from '../team-commands/families.js';
import { unavailable, unavailableReason } from './availability.js';
import { bootstrap, type EngineOptions } from './engine.js';
import { setQuotaAction } from './input.js';
import { PgCommitStore } from './pg-store.js';
import { PgWorkspaceWriter, type Queryable } from './pg-workspace.js';
import { defaultQuota } from './quota.js';
import { deploySchema } from './schema-deploy.js';
import { RetryCommand } from './scope.js';
import { runCommand } from './service.js';
import type { CommandStore } from './store.js';
import { pgAdminAppStore } from './team-app-store.js';
import { teamUnavailableReason } from './team-errors.js';
import { teamSchemaOf } from './team-schema.js';

/**
 * Admin 写进平台团队行的成员规则（ADMIN-US-290 阶段 M，M2；平台 US-341）：「最后一名管理员」要持有全部六项权限（不是平台默认的只有
 * manage：只持有成员管理的成员授予不了合并与审核，主干会永久无人能合并），邀请只能授予五个角色预设（按 `roleIds` 的顺序）。平台的成员
 * 命令在自己的事务里按它裁决，绕过界面也绕不过。
 */
export const memberRules = Object.freeze({
  lastAdmin: [...rolePresets.admin],
  invitationSets: roleIds.map(id => [...rolePresets[id]])
});

/** Admin 工作台在平台上的主干名（ADMIN-US-290 阶段 C）：共享分支 `shared`。 */
export const adminTrunk = 'shared';
/**
 * 初始化时写平台存储的部署身份（ADMIN-US-290 阶段 C，构建计划 §4.6）：工作台的第一次登记、主干的根与共享引用都记在它名下，与成员的
 * 用户标识不可能相同（平台的 `deploy:` 前缀）。
 *
 * @param teamId - 团队标识
 * @returns `deploy:bootstrap:<团队>`
 */
export const bootstrapDeployId = (teamId: string) => `deploy:bootstrap:${teamId}`;

/** 账号不存在与邮箱没有确认是同一句说明。 */
const noConfirmedAccount = '找不到这个账号，或者它的邮箱还没有确认';

/** `admin_private.add_member()` 的拒绝换成协作错误：它的 `DETAIL` 说明是哪一种，别的错误原样交出。 */
function memberRefusal(error: unknown): unknown {
  const { message, detail } = error as { readonly message?: unknown; readonly detail?: unknown };
  if (message === 'not_found' && detail === 'no such team') return new CollaborationError('not_found', '工作台不存在');
  if (message === 'not_found') return new CollaborationError('not_found', noConfirmedAccount);
  if (message === 'state') return new CollaborationError('exists', '此账号已经是别的角色的成员，请到成员页调整');
  return error;
}

/** 能带参数查询的连接：`pg` 的连接或连接池。 */
export interface AccountSource {
  query: (sql: string, values: string[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * 按标识取认证服务里邮箱已确认的账号：初始化首名管理员之前核对（`bootstrap.ts` 不带参数）。规则同 `admin_private.add_member()`，读
 * `auth.users`，不经认证服务的管理接口，不要它的密钥。
 *
 * @param db - 迁移所有者的连接：与安装用同一个角色，协作包自己的函数也以它读 `auth.users`
 * @param userId - 账号标识，大小写不论
 * @returns 账号；标识是库里的写法，邮箱去掉首尾空白、小写
 * @throws CollaborationError 没有这个账号，或它的邮箱没有确认（`not_found`）；读不到 `auth.users` 时原样抛出数据库的错误
 */
export async function confirmedAccount(db: AccountSource, userId: string): Promise<Identity> {
  const { rows } = await db.query(
    `SELECT u.id::text AS id, pg_catalog.lower(pg_catalog.btrim(u.email)) AS email FROM auth.users u
      WHERE u.id::text = pg_catalog.lower($1) AND u.email_confirmed_at IS NOT NULL AND pg_catalog.btrim(u.email) <> ''`,
    [userId]
  );
  const found = rows[0] as { id: string; email: string } | undefined;
  demand(found, 'not_found', noConfirmedAccount);
  return { ...found, verified: true };
}

/** 服务端生成的标识（审计事件、候选、合并提交等）一律用 UUIDv7，按生成时间有序。 */
const newId = () => uuidv7();
/** 一条命令最多执行的次数：遇到需要重来的并发情形（见 {@link retryable}）时回滚并从头再试。 */
export const attempts = 4;
/** 数据库报告的并发冲突：死锁、序列化失败、并发插入同一主键。 */
const conflictStates: readonly unknown[] = ['40P01', '40001', '23505'];
/**
 * 可以整体重试的失败：加锁后发现需要的行集合变了（{@link RetryCommand}），或数据库报告的并发冲突——
 * 死锁（40P01）、序列化失败（40001）、并发插入同一主键（23505，例如两条请求同时建同 ID 的任务、或复用同一个操作 ID）。
 * 平台在保存点里执行的一步（ADMIN-US-290 阶段 C，构建计划 C1）把这几种换成带 SQLSTATE 的 `unavailable`，同样整体重试。
 * 重试从头加载，第二次就会看到对方已提交的结果，按正常的业务规则裁决（例如「已存在」或原回执）。
 */
function retryable(error: unknown): boolean {
  if (error instanceof RetryCommand) return true;
  if (error instanceof TeamCommitError)
    return error.code === 'unavailable' && conflictStates.includes(error.details['sqlstate']);
  if (error instanceof CollaborationError || !(error instanceof Error)) return false;
  return conflictStates.includes((error as Error & { code?: unknown }).code);
}
/**
 * 每个事务的时限，与事务一起开启（`SET LOCAL`，随事务结束失效）：Supavisor / PgBouncer 的 transaction 模式下连接不保留会话状态，
 * 也不转发 statement_timeout 之类的启动参数，所以不靠会话级设置。等锁超过 10 秒、单条语句超过 30 秒、事务中途空闲超过 15 秒
 * （例如入口进程在事务中途被平台终止）都会让数据库回滚这个事务，命令按「暂时不可用」返回，客户端稍后用原幂等键重发。
 */
export const transactionLimits = { statementTimeoutMs: 30_000, lockTimeoutMs: 10_000, idleTimeoutMs: 15_000 };
/** 一个事务的时限（毫秒），默认 {@link transactionLimits}。 */
export type TransactionLimits = Readonly<typeof transactionLimits>;
/** 开启命令事务并设置时限：一条简单查询，与单独的 BEGIN 同样只有一次往返。 */
const begin = (limits: TransactionLimits) =>
  [
    'BEGIN',
    `SET LOCAL statement_timeout = ${limits.statementTimeoutMs}`,
    `SET LOCAL lock_timeout = ${limits.lockTimeoutMs}`,
    `SET LOCAL idle_in_transaction_session_timeout = ${limits.idleTimeoutMs}`
  ].join('; ');
/** {@link commandTransaction} 的选项。 */
export interface CommandTransactionOptions {
  /** 事务的时限，默认 {@link transactionLimits} */
  readonly limits?: TransactionLimits;
  /** 借出期间连接被对端断开时另外调一次（上报用）；不给时只销毁这条连接 */
  readonly onClientError?: (error: Error) => void;
}
/**
 * 在一个事务里执行 `work`：开启时设置时限（{@link transactionLimits}），失败时回滚。
 * 连接在借出期间被对端断开（例如 Supavisor / PgBouncer 排队超时后关闭连接）时，pg 在这个连接上发出 error 事件；
 * 借出期间连接池不替它监听，没有监听者的 error 事件会让 Node 进程或 Edge Function 的 worker 直接崩溃，所以这里接住它、
 * 把连接记为已损坏，归还时从连接池里销毁（回滚失败时同样处理）。抛出的仍是原始错误，由 {@link retried} 的 `surface` 归类。
 *
 * @param pool - 连接池
 * @param work - 事务体，拿到这条连接
 * @param options - 见 {@link CommandTransactionOptions}
 * @returns 事务体的结果
 */
export async function commandTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
  options: CommandTransactionOptions = {}
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  const lost = (error: Error) => {
    broken ??= error;
    options.onClientError?.(error);
  };
  client.on('error', lost);
  try {
    await client.query(begin(options.limits ?? transactionLimits));
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((failure: unknown) => {
      broken = failure instanceof Error ? failure : new Error(String(failure));
    });
    throw error;
  } finally {
    client.off('error', lost);
    client.release(broken);
  }
}
/**
 * 整体重试一段工作：可重试的冲突（{@link retryable}）再做一次；用尽或不能重试的失败经 `surface` 交出。
 *
 * @param work - 一次尝试；每次都从头执行，不得依赖上一次留下的东西
 * @param limit - 最多执行的次数
 * @param surface - 交给调用方之前把错误归类
 * @returns 成功的那一次的结果
 */
export async function retried<T>(
  work: () => Promise<T>,
  limit: number,
  surface: (error: unknown) => unknown
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= limit || !retryable(error)) throw surface(error);
    }
  }
}
/**
 * 重试用尽或不能重试的失败交给调用方之前：连接池耗尽、连接中断、数据库超时与重试用尽的并发冲突转成可重试的 `unavailable`
 * （见 `availability.ts`，HTTP 层回 503 加 Retry-After），其余原样抛出。
 */
function surfaced(error: unknown): unknown {
  if (error instanceof RetryCommand) return unavailable('conflict');
  if (error instanceof TeamCommitError && error.code === 'unavailable')
    return unavailable(teamUnavailableReason(error.details['sqlstate']));
  const reason = unavailableReason(error);
  return reason ? unavailable(reason) : error;
}

/**
 * 协作数据的 PostgreSQL 仓储，只负责写：初始化与命令。ADMIN-US-290 阶段 C 起共享数据、提交、引用、PR、候选、审核与工作台存在平台的
 * `rx_team`，Admin 只留分支登记与状态、讨论、通知、回执、审计、用量与附表；命令只加载并锁定它涉及的行（平台的锁顺序，见 `scope.ts`），
 * 写回只改动差异，成本因此与工作区的历史长度无关；每条改变状态的命令在同一事务里经 Realtime 广播失效通知（见 `pg-workspace.ts`）。
 * 读取不经这里：浏览器经 Supabase 的只读投影读取，可见范围由投影的成员资格条件裁决（迁移 `202611170004_supabase_native.sql`）。
 * 走平台的 13 种命令也不经这里：平台的命令入口在自己的事务里执行（`composite-handler.ts`）。`options` 是部署级的设置（配额）。
 */
export class CollaborationRepository {
  constructor(
    private readonly pool: Pool,
    private readonly options: EngineOptions = {}
  ) {}
  /**
   * 初始化工作区（可信服务端部署命令调用，以迁移所有者连接；ADMIN-US-290 阶段 C，构建计划 §4.6）：同一事务里依次
   * 1. 按团队与应用取事务级咨询锁；
   * 2. 经 `rx_team.ensure_team()` 建出平台的团队行与初始管理员（六项权限俱全的平台成员），经 `rx_team.set_member_rules()` 写下 Admin
   *    的成员规则（{@link memberRules}：最后一名管理员要持有六项权限、邀请只能授予五个角色预设，阶段 M）；
   * 3. 经平台的存储写下主干的根（没有父、没有作者、没有单元的 `baseline` 提交）与指向它的共享引用 `shared`；
   * 4. 经平台的 `deployTeamSchema()`（绑在这个事务上，部署身份 {@link bootstrapDeployId}）登记工作台：主干 `shared`，清单由 Admin 的
   *    清单翻译（`team-schema.ts`），合并规则是初始档的审批阶段、不保留批准、压缩合并（D-25 第 5 项）；
   * 5. 写精简后的工作区行、第一版数据模式的 Admin 描述（`schema_meta`）、版本行与初始化审计。
   * 成员只在平台的成员表里，策略与数据模式版本在平台的工作台行上，这里都不另写。参数与已有工作区的稳定键一致时返回既有工作区，不重置
   * 策略、权限与数据模式，也不再写根（新版本经部署登记）；成员规则照样再写一次（与库里相同时平台不改团队行），部署重跑初始化即可把
   * 规则校正回 Admin 的版本。
   */
  async initialize(input: Parameters<typeof bootstrap>[0]) {
    return this.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        JSON.stringify([input.teamId, input.appId])
      ]);
      const previous = await client.query<{ name: string; bootstrap_key: string; initial_admin_id: string }>(
        'SELECT name, bootstrap_key, initial_admin_id FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
        [input.teamId, input.appId]
      );
      const existing = previous.rows[0];
      if (existing) {
        demand(
          existing.bootstrap_key === input.bootstrapKey &&
            existing.initial_admin_id === input.admin.id &&
            existing.name === input.name,
          'idempotency',
          '初始化参数与已有工作台归属不一致'
        );
        await this.setMemberRules(client, input.teamId);
        return { teamId: input.teamId, appId: input.appId };
      }
      const { state, root } = bootstrap(input, { now: Date.now(), id: newId });
      await client.query('SELECT rx_team.ensure_team($1, $2, $3, $4)', [
        input.teamId,
        input.name,
        input.admin.id,
        input.admin.email
      ]);
      await this.setMemberRules(client, input.teamId);
      await this.create(client, state, root);
      return { teamId: input.teamId, appId: input.appId };
    });
  }
  /**
   * 部署时登记数据模式（ADMIN-US-246 步骤三，AC#3、AC#4）：只由部署命令行调用，执行者是部署身份 `deploy:<发布标识>`，不是任何成员。
   * - 工作台已是这个编号、清单相同：`current`，什么都不写；编号相同、内容不同：以 `idempotency` 拒绝并写明工作区。
   * - 主干全部满足新清单：`upgraded`，同一事务里升到新编号并留一条审计；演练（`dryRun`）时同样核对，但整笔回滚、什么都不写。
   * - 主干有不满足的记录：`rejected`，带前 100 条违规与总数，工作台保持原编号、不留审计。
   * 幂等键由发布标识与编号派生：同一发布重跑时按回执返回，不再写审计。
   */
  async registerSchema(input: {
    readonly teamId: string;
    readonly appId: string;
    readonly schema: Workspace['schema'];
    readonly releaseId: string;
    readonly dryRun: boolean;
  }): Promise<SchemaRegistration> {
    // 与命令同样整体重试可重试的冲突（另一个部署同时登记、死锁、序列化失败），每次重读当前的版本；用尽或不能重试的按 surfaced() 交出
    return this.retried(() => this.registerSchemaOnce(input));
  }
  /**
   * 部署时设置工作台的配额覆盖值（ADMIN-US-248 AC#5、AC#6）：只由部署命令行以迁移所有者的连接调用（`bootstrap.ts --set-quota`），命令入口
   * 没有这条命令，专用角色也改不了工作区行上的这两列。同一事务里：锁住工作区行、写两项覆盖值（null 表示取部署级默认值）、写一条审计
   * （动作 `set_quota`，执行者是部署身份 `deploy:<运行标识>`，详情带改前与改后）、版本行修订号与审计条数各加一，并以新修订号广播
   * `changed`（类别 `audit` 与 `workspace`），在线客户端随之重读工作区行，用量区与超过配额的出路不刷新即更新。调低配额使某一项越过 80% 时
   * 同一事务里给持有 manage 的有效成员写「用量接近上限」，广播随之带上通知类别与收件人。
   *
   * @returns 改前与改后的覆盖值
   */
  async setQuota(input: {
    readonly teamId: string;
    readonly appId: string;
    readonly quota: QuotaOverride;
    readonly runId: string;
  }): Promise<{ before: QuotaOverride; after: QuotaOverride }> {
    for (const value of [input.quota.versions, input.quota.storage])
      demand(value === null || (Number.isSafeInteger(value) && value > 0), 'invalid', '配额必须是正整数');
    return this.transaction(async client => {
      const scope = [input.teamId, input.appId];
      const found = await client.query<{ quota_versions: string | null; quota_storage: string | null }>(
        'SELECT quota_versions, quota_storage FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2 FOR UPDATE',
        scope
      );
      const row = found.rows[0];
      demand(row, 'not_found', '工作台不存在', { workspace: `${input.teamId}/${input.appId}` });
      const count = (value: string | null) => (value === null ? null : Number(value));
      const before = { versions: count(row.quota_versions), storage: count(row.quota_storage) };
      const after = { versions: input.quota.versions, storage: input.quota.storage };
      await client.query(
        'UPDATE admin_private.workspaces SET quota_versions = $3, quota_storage = $4 WHERE team_id = $1 AND app_id = $2',
        [...scope, after.versions, after.storage]
      );
      const id = uuidv7();
      const now = Date.now();
      const event = {
        id,
        actorId: `deploy:${input.runId}`,
        action: setQuotaAction,
        operationId: `deploy-quota:${input.runId}`,
        at: now,
        details: { before, after }
      };
      await client.query(
        `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0))`,
        [...scope, id, event.actorId, event.action, event, now]
      );
      const noticed = await this.nearLimitAfterQuota(client, scope, before, after, now);
      const kinds = signalKinds.filter(
        kind => kind === 'audit' || kind === 'workspace' || (noticed.length > 0 && kind === 'notices')
      );
      await client.query(
        `WITH version AS (
           UPDATE public.admin_workspace_versions SET revision = revision + 1, audit_count = audit_count + 1
           WHERE team_id = $1 AND app_id = $2 RETURNING revision
         )
         SELECT admin_private.broadcast($1, $2, jsonb_build_object('revision', version.revision) || $3::jsonb)
         FROM version`,
        [...scope, JSON.stringify({ kinds, prIds: [], noticeUserIds: [...new Set(noticed)].sort() })]
      );
      return { before, after };
    });
  }
  /**
   * 把认证服务里已有的账号直接加为团队成员，不经邀请（`bootstrap.ts --add-member`）：以迁移所有者的连接调用
   * `admin_private.add_member()`（规则、审计与广播都在那里）。执行者是部署身份 `deploy:<运行标识>`。
   *
   * @returns 加进来或重新启用时为 true；已经是同一个角色的成员时为 false，什么都不写
   * @throws CollaborationError 没有这个团队、没有这个账号或它的邮箱没有确认（`not_found`），已经是别的角色的成员（`exists`）
   */
  async addMember(input: {
    readonly teamId: string;
    readonly userId: string;
    readonly role: RoleId;
    readonly runId: string;
  }): Promise<boolean> {
    const { rows } = await this.pool
      .query<{ added: boolean }>('SELECT admin_private.add_member($1, $2, $3, $4) AS added', [
        input.teamId,
        input.userId,
        rolePresets[input.role],
        input.runId
      ])
      .catch((error: unknown) => {
        throw memberRefusal(error);
      });
    return rows[0].added;
  }
  /**
   * 执行一条 Admin 专属命令：命令只锁它涉及的行；遇到需要重来的并发情形时整体回滚并重试（最多 {@link attempts} 次）。
   * 连接池耗尽、连接中断、数据库超时以及重试用尽的并发冲突以 `unavailable` 抛出（可重试的明确错误），事务已整体回滚，
   * 客户端用同一个操作 ID 重发时按回执裁决，不会重复执行。
   */
  async operation(user: Identity, teamId: string, appId: string, command: AdminCommand) {
    return this.retried(() => this.transaction(client => this.execute(client, user, teamId, appId, command)));
  }
  /**
   * 整体重试一段工作（最多 {@link attempts} 次）：可重试的冲突（死锁、序列化失败、并发插入同一主键、平台的 `unavailable`、需要重来的
   * 并发情形）再做一次；用尽或不能重试的失败经 surfaced() 交出。
   */
  private async retried<T>(work: () => Promise<T>): Promise<T> {
    return retried(work, attempts, surfaced);
  }
  /** 部署登记数据模式的一次尝试（见 {@link registerSchema}）。 */
  private async registerSchemaOnce(input: {
    readonly teamId: string;
    readonly appId: string;
    readonly schema: Workspace['schema'];
    readonly releaseId: string;
    readonly dryRun: boolean;
  }): Promise<SchemaRegistration> {
    const deployer: Identity = { id: `deploy:${input.releaseId}`, email: '', verified: true, deploy: input.releaseId };
    const where = `${input.teamId}/${input.appId}`;
    const current = await this.pool.query<{ version: number; manifest: unknown }>(
      `SELECT s.version, s.manifest FROM rx_team.workbenches w
         JOIN admin_private.schema_meta s ON s.team_id = w.team_id AND s.app_id = w.app_id AND s.version = (w.schema ->> 'version')::int
        WHERE w.team_id = $1 AND w.app_id = $2`,
      [input.teamId, input.appId]
    );
    const row = current.rows[0];
    demand(row, 'not_found', '工作台不存在', { workspace: where });
    if (row.version === input.schema.schemaVersion) {
      demand(
        canonical(row.manifest) === canonical(input.schema),
        'idempotency',
        '工作台已登记这个编号的数据模式，内容与这份清单不同',
        { workspace: where, schemaVersion: row.version }
      );
      return { status: 'current', schemaVersion: row.version };
    }
    const command = {
      type: 'schema',
      schema: input.schema,
      expectedVersion: row.version,
      operationId: `deploy-schema:${input.releaseId}:${input.schema.schemaVersion}`
    } as Extract<Command, { type: 'schema' }>;
    try {
      await this.transaction(async client => {
        await deploySchema(
          { client, user: deployer, teamId: input.teamId, appId: input.appId, options: this.options },
          command
        );
        if (input.dryRun) throw new DryRunRollback();
      });
      return { status: 'upgraded', schemaVersion: input.schema.schemaVersion };
    } catch (error) {
      if (error instanceof DryRunRollback) return { status: 'upgradable', schemaVersion: input.schema.schemaVersion };
      if (error instanceof CollaborationError && error.code === 'checks')
        return {
          status: 'rejected',
          schemaVersion: row.version,
          checks: (error.details['checks'] ?? []) as SchemaRegistrationCheck[],
          total: Number(error.details['total'] ?? 0)
        };
      throw error;
    }
  }
  /**
   * 写下 Admin 的成员规则（{@link memberRules}）：平台按词表顺序规整之后存，与库里相同时不改团队行、返回 false。团队里没有一名有效成员
   * 持有六项权限时平台以 `state` 拒绝，规则从一开始就不成立，初始化整笔回滚。
   */
  private async setMemberRules(client: Queryable, teamId: string): Promise<void> {
    await client.query('SELECT rx_team.set_member_rules($1, $2, $3)', [
      teamId,
      memberRules.lastAdmin,
      JSON.stringify(memberRules.invitationSets)
    ]);
  }
  /**
   * 部署命令调低配额使某一项越过 80% 时同样写「用量接近上限」（ADMIN-US-248 AC#4，技术笔记「接近上限的通知」）：用量不变，按改前与改后
   * 生效的配额判定（没有覆盖值时取部署级默认值），由低于 80% 变为不低于 80% 的项给持有 manage 的有效成员各写一条；提高配额不发。
   *
   * @returns 收到通知的成员
   */
  private async nearLimitAfterQuota(
    client: Queryable,
    scope: string[],
    before: QuotaOverride,
    after: QuotaOverride,
    now: number
  ): Promise<string[]> {
    const settings = this.options.quota ?? defaultQuota;
    const { rows } = await client.query<{ mainline_versions: string; storage_bytes: string }>(
      'SELECT mainline_versions, storage_bytes FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      scope
    );
    const usage = { versions: Number(rows[0].mainline_versions), storage: Number(rows[0].storage_bytes) };
    const was = quotaLimits({ quota: before }, settings);
    const lowered = quotaLimits({ quota: after }, settings);
    const crossed = (['versions', 'storage'] as const).filter(
      item => usage[item] < was[item] * nearLimitRatio && usage[item] >= lowered[item] * nearLimitRatio
    );
    if (!crossed.length) return [];
    const inserted = await client.query<{ user_id: string }>(
      `INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details)
       SELECT $1, $2, gen_random_uuid()::text, m.user_id, NULL, NULL, NULL, false, $3, 'quota-near-limit',
         jsonb_build_object('item', item.name, 'used', item.used, 'quota', item.quota)
       FROM jsonb_to_recordset($4::jsonb) AS item(name text, used bigint, quota bigint)
       JOIN admin_private.memberships m ON m.team_id = $1 AND m.app_id = $2
       WHERE m.can_read AND 'manage' = ANY(m.permissions)
       RETURNING user_id`,
      [...scope, now, JSON.stringify(crossed.map(item => ({ name: item, used: usage[item], quota: lowered[item] })))]
    );
    return inserted.rows.map(row => row.user_id);
  }
  /**
   * 在调用方开好的事务里执行一条 Admin 专属命令（ADMIN-US-290 阶段 C，构建计划 §4.5）：加载器读平台的 `rx_team` 与 Admin 的附表并按平台的
   * 锁顺序取锁，写回只经平台的存储接口与命令写平台的行（分支引用、另存与接替的版本、接替时改指变更请求）。
   */
  private async execute(client: PoolClient, user: Identity, teamId: string, appId: string, command: AdminCommand) {
    const writer = new PgWorkspaceWriter(client, teamId, appId, {
      actorId: user.id,
      operationId: command.operationId,
      quota: this.options.quota ?? defaultQuota
    });
    const store: CommandStore = {
      commits: new PgCommitStore(client, teamId, appId, user.id),
      // 空的范围：工作台一条语句读好，取锁的读与其余各行照旧逐条去读
      loader: pgAdminAppStore(client).loader({ teamId, appId }, {}),
      save: (changes, effects, at) => writer.save(changes, effects, at)
    };
    return runCommand(store, user, command, { now: Date.now(), id: newId }, this.options);
  }
  /**
   * 新建工作区的全部初始行（{@link CollaborationRepository.initialize} 的第 3～5 步），同一个事务里落地，任一步失败整体回滚：平台的主干根、
   * 共享引用与工作台（经平台的存储与部署登记，绑在这个事务上），再写 Admin 的工作区行、数据模式描述、版本行（修订号 0、一条审计）与
   * 初始化审计事件。
   */
  private async create(client: PoolClient, state: Workspace, root: Commit): Promise<void> {
    const scope = [state.teamId, state.appId];
    const partition = { teamId: state.teamId, appId: state.appId };
    const deployId = bootstrapDeployId(state.teamId);
    const store = pgTeamStore(client);
    await store.insertCommits(partition, [parseCommitExchangeRecord(root)], deployId);
    await store.writeRef(partition, adminTrunk, root.commitId, null, deployId);
    await deployTeamSchema({
      database: pgTeamBoundDatabase(client, () => undefined),
      partition,
      deployId,
      schema: teamSchemaOf(state.schema),
      trunk: adminTrunk,
      defaultPolicy: { stages: state.policy.stages, keepApprovals: false, mergeMethod: 'squash' }
    });
    await client.query(
      `INSERT INTO admin_private.workspaces(team_id, app_id, name, bootstrap_key, initial_admin_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [...scope, state.name, state.bootstrapKey, state.initialAdminId]
    );
    await client.query(
      'INSERT INTO admin_private.schema_meta(team_id, app_id, version, manifest) VALUES ($1, $2, $3, $4)',
      [...scope, state.schemaVersion, JSON.stringify(state.schema)]
    );
    await client.query(
      'INSERT INTO public.admin_workspace_versions(team_id, app_id, revision, audit_count) VALUES ($1, $2, $3, $4)',
      [...scope, state.revision, state.audit.length]
    );
    for (const event of state.audit)
      await client.query(
        `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0))`,
        [...scope, event.id, event.actorId, event.action, event, event.at]
      );
  }
  /** 在一个事务里执行 `work`（{@link commandTransaction}），抛出的仍是原始错误，由 {@link surfaced} 归类。 */
  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    return commandTransaction(this.pool, work);
  }
}

/** 键按字典序排好的 JSON 文本：jsonb 读回来的对象不保留键的先后，比较清单内容时用它。 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item) ?
      Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : item
  );
}

/** 演练时整笔回滚用的哨兵：核对通过、什么都不写。 */
class DryRunRollback extends Error {}

/** 部署登记数据模式时一条不满足的记录（{@link CollaborationRepository.registerSchema}）。 */
export interface SchemaRegistrationCheck {
  readonly recordId: string;
  readonly field: string;
  readonly message: string;
}

/**
 * 部署登记数据模式的结果：`upgraded` 已升级（演练时为 `upgradable`，会升级但没写）、`current` 已是最新、`rejected` 不能升级（带前 100 条
 * 违规与总数）。`schemaVersion` 是登记之后（或保持不变时）工作台的编号。
 */
export type SchemaRegistration =
  | { readonly status: 'upgraded' | 'upgradable' | 'current'; readonly schemaVersion: number }
  | {
      readonly status: 'rejected';
      readonly schemaVersion: number;
      readonly checks: readonly SchemaRegistrationCheck[];
      readonly total: number;
    };
