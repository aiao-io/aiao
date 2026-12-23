/**
 * @fileoverview 提交交换在 PostgreSQL 上的存储（US-321）：表与函数见参考 SQL `sql/06-commits.sql`；数据 PR 的部分（US-322）
 * 与对外的 `pgCommitDatabase()` 在 `pg-pull-store.ts`。
 *
 * @remarks
 * 只按结构使用连接池（`pg` 的 `Pool` 原样可传），本包不依赖任何数据库驱动：Node 入口用 `pg`，Edge Function 里同样用
 * `npm:pg`（经 Supavisor 的 transaction 模式）。连接的数据库角色是 `rx_team_commands` 的成员，不是 postgres 或 service_role。
 *
 * 引用与分区的根各用一把事务级咨询锁：同一条引用上的两次上传排队（第二次看到的是第一次推进之后的头，以 `diverged` 拒绝），
 * 同一个分区里两个设备同时上传各自的根时只有一个成功。成员资格由 `rx_team.commit_writer()` 判定并锁住成员行；上传之后的
 * 团队频道通知经 `rx_team.commit_event()`（US-343，不锁团队行）。
 * 可重试的数据库错误（序列化失败、死锁、超时、锁等待超时、同时写同一个提交、连接问题）换成 `unavailable`，
 * 客户端用同一个操作 ID 重发；其余错误原样抛出，由入口按 500 上报。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError, type TeamCommitPartition, type TeamCommitReceipt } from '../commit-protocol.js';
import type {
  TeamCommitRefState,
  TeamCommitStore,
  TeamCommitStoredCommit,
  TeamCommitStoredReceipt
} from './commit-store.js';

/**
 * 一条语句的结果（`pg` 的 `QueryResult` 里用到的部分）。
 *
 * @public
 */
export interface TeamSqlResult {
  readonly rows: readonly Record<string, unknown>[];
  readonly rowCount: number | null;
}

/**
 * 从连接池取出的一条连接（`pg` 的 `PoolClient` 里用到的部分）。
 *
 * @public
 */
export interface TeamSqlPoolClient {
  query(text: string, values?: readonly unknown[]): Promise<TeamSqlResult>;
  /** 放回连接池；传 `true` 或错误时销毁这条连接 */
  release(error?: Error | boolean): void;
  /** 连接断开时 `pg` 发出的 `error` 事件；连接池只在连接空闲时听，借出期间由事务自己听（没有监听者会让 Node 进程结束） */
  on?(event: 'error', listener: (error: Error) => void): unknown;
  /** 不再听 {@link on} 登记的监听者 */
  off?(event: 'error', listener: (error: Error) => void): unknown;
}

/**
 * 执行语句的一条连接（只有 `query`）：应用的存储与 {@link pgTeamStore} 拿到的都是它（US-334）。
 *
 * @public
 */
export type TeamSqlExecutor = Pick<TeamSqlPoolClient, 'query'>;

/**
 * 连接池（`pg` 的 `Pool` 里用到的部分）。
 *
 * @public
 */
export interface TeamSqlPool {
  connect(): Promise<TeamSqlPoolClient>;
}

/**
 * {@link pgCommitDatabase} 的选项。
 *
 * @public
 */
export interface PgCommitDatabaseOptions {
  /** 每个事务里单条语句的时限（毫秒），默认 10000；超时按 `unavailable` 回给客户端 */
  readonly statementTimeoutMs?: number;
  /** 每个事务里等锁的时限（毫秒），默认 5000 */
  readonly lockTimeoutMs?: number;
}

/** 一次清理至多删多少条过期回执。 */
const sweepLimit = 100;

/**
 * 可重试的 SQLSTATE：序列化失败与死锁（`40001`、`40P01`），语句、等锁、事务空闲与事务总时限的超时（`57014`、`55P03`、`25P03`、
 * `25P04`），连接数耗尽（`53300`），数据库关闭、崩溃恢复与启动中（`57P01`～`57P03`），会话空闲超时（`57P05`）；以及整类的连接异常
 * （`08`）。它们都与请求的内容无关，事务已整个回滚。磁盘、内存、权限与表结构的错误不在其中：重试也不会好，要按 500 上报给运维。
 * 唯一约束（`23505`）与连接池自己的错误（`XX000`）另判：见 {@link isPlatformTransient}。
 */
const transientCodes = new Set([
  ...['40001', '40P01'],
  ...['57014', '55P03', '25P03', '25P04'],
  ...['53300', '57P01', '57P02', '57P03', '57P05']
]);

/**
 * Supavisor（Supabase 的连接池）自己回的暂时性错误：SQLSTATE 一律是笼统的 `XX000`，靠消息开头括号里的码认。依次是取连接排队超时、
 * 取连接时后端屡次退出、客户端连接数用尽、手里的后端退出、订阅租户屡次失败、租户的进程还没就绪。口令、租户与配置的错误不在其中。
 */
const poolerTransient =
  /^\((?:ECHECKOUTTIMEOUT|ECHECKOUTRETRIES|EMAXCONN(?:SESSION)?|EDBHANDLEREXITED|ESUBSCRIBERETRIES|EWORKERNOTFOUND)\)/;

export const sqlstateOf = (error: unknown): string | null => {
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return typeof code === 'string' ? code : null;
};

/**
 * 平台的可重试错误：上面的 SQLSTATE、连接池自己的暂时性错误，以及平台的表上的唯一约束（两个上传同时写同一个提交，重试时它已存在）。
 * 唯一约束出在别的 schema（应用的表，US-334）时不算：它交给扩展的 `mapError`，不会变成无止境重试的 `unavailable`；
 * 驱动没带 `schema` 时按平台的算（与之前相同）。
 */
export function isPlatformTransient(error: unknown): boolean {
  const code = sqlstateOf(error);
  if (code === null) return false;
  if (code === '23505') {
    const schema: unknown = Reflect.get(error as object, 'schema');
    return typeof schema !== 'string' || schema === 'rx_team';
  }
  if (code === 'XX000') return error instanceof Error && poolerTransient.test(error.message);
  return transientCodes.has(code) || code.startsWith('08');
}

/** 换成 `unavailable`（带 SQLSTATE，不带消息）。 */
export const unavailableOf = (sqlstate: string | null) =>
  new TeamCommitError('unavailable', '服务暂时不可用，请稍后按原请求重试', { sqlstate });

/** 平台的可重试错误换成 `unavailable`；其余原样。 */
export function translated(error: unknown): unknown {
  return isPlatformTransient(error) ? unavailableOf(sqlstateOf(error)) : error;
}

/**
 * 只读的应用存储上执行了写入或加锁的语句（US-334）：调钩子的地方把它换成扩展的编程错误。
 */
export class TeamReadOnlyViolation extends Error {
  /**
   * @param statement - 被拒的语句
   */
  constructor(statement: string) {
    super(`只读的应用存储不能执行写入或加锁的语句：${statement.slice(0, 200)}`);
    this.name = 'TeamReadOnlyViolation';
  }
}

/** 字符串、带引号的标识符、美元引号与注释：判语句之前先去掉，里面的字不算。 */
const quotedOrComment = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\$([A-Za-z_]*)\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\//g;
/** 只读语句以 SELECT 或 WITH 开头。 */
const readStart = /^\s*(?:SELECT|WITH)\b/i;
/** 写入、加锁与改会话状态的关键字和函数。 */
const writeOrLock =
  /\b(?:INSERT|UPDATE|DELETE|MERGE|TRUNCATE|COPY|LOCK|CALL|DO)\b|\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|KEY\s+SHARE|SHARE)\b|\bpg_(?:try_)?advisory\w*|\bpg_notify\s*\(|\b(?:nextval|setval|set_config)\s*\(/i;

/**
 * 只读的执行器（US-334）：只放行以 SELECT / WITH 开头、不含写入与加锁的语句，其余抛 {@link TeamReadOnlyViolation}、不发给数据库。
 *
 * @remarks
 * 按词法判断：SELECT 里调用的 VOLATILE 函数照样能写，应用的读路径不要用它们（内存库的冻结副本与读 PR 之后状态不变的用例兜着）。
 *
 * @param client - 事务的连接
 * @returns 只读的执行器
 */
export function readOnlySql(client: TeamSqlExecutor): TeamSqlExecutor {
  return {
    query: (text, values) => {
      const bare = text.replace(quotedOrComment, ' ');
      if (!readStart.test(bare) || writeOrLock.test(bare)) return Promise.reject(new TeamReadOnlyViolation(text));
      return client.query(text, values);
    }
  };
}

/** 事务级咨询锁的键：同一个键的事务排队。 */
export const lockKey = (kind: 'ref' | 'root', partition: TeamCommitPartition, ref?: string) =>
  ['rx_team', kind, partition.teamId, partition.appId, ...(ref === undefined ? [] : [ref])].join('/');

/** 一条连接上的提交交换存储：每个方法一两条语句。数据 PR 的部分在 `pg-pull-store.ts` 的子类里。 */
export class PgCommitStore implements TeamCommitStore {
  protected readonly client: TeamSqlExecutor;

  constructor(client: TeamSqlExecutor) {
    this.client = client;
  }

  async readTrunk(partition: TeamCommitPartition): Promise<string | null> {
    const { rows } = await this.client.query(
      'SELECT trunk FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2',
      [partition.teamId, partition.appId]
    );
    const [row] = rows;
    return row ? String(row['trunk']) : null;
  }

  async canWrite(partition: TeamCommitPartition, userId: string): Promise<boolean> {
    const { rows } = await this.client.query('SELECT rx_team.commit_writer($1, $2) AS ok', [partition.teamId, userId]);
    return rows[0]?.['ok'] === true;
  }

  async readReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    notBefore: Date
  ): Promise<TeamCommitStoredReceipt | null> {
    const { rows } = await this.client.query(
      `SELECT actor_id, request_fingerprint, receipt FROM rx_team.commit_operations
       WHERE team_id = $1 AND app_id = $2 AND operation_id = $3 AND created_at >= $4`,
      [partition.teamId, partition.appId, operationId, notBefore]
    );
    const [row] = rows;
    if (!row) return null;
    return {
      actorId: String(row['actor_id']),
      requestFingerprint: String(row['request_fingerprint']),
      receipt: row['receipt'] as TeamCommitReceipt
    };
  }

  async lockRef(partition: TeamCommitPartition, ref: string): Promise<TeamCommitRefState | null> {
    await this.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey('ref', partition, ref)]);
    return this.readRefState(partition, ref);
  }

  /** 读引用的状态（不加锁），连同把它压缩合并进主干的 PR（US-336，没有时不带这一项）；不存在为 `null`。 */
  async readRefState(partition: TeamCommitPartition, ref: string): Promise<TeamCommitRefState | null> {
    const { rows } = await this.client.query(
      'SELECT head, revision, squashed_by FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [partition.teamId, partition.appId, ref]
    );
    const [row] = rows;
    if (!row) return null;
    const state = { head: String(row['head']), revision: Number(row['revision']) };
    const squashedBy = row['squashed_by'];
    return typeof squashedBy === 'string' ? { ...state, squashedBy } : state;
  }

  async readCommits(partition: TeamCommitPartition, commitIds: readonly string[]): Promise<TeamCommitStoredCommit[]> {
    const { rows } = await this.client.query(
      'SELECT commit_id, content_fingerprint FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND commit_id = ANY ($3::text[])',
      [partition.teamId, partition.appId, [...commitIds]]
    );
    return rows.map(row => ({
      commitId: String(row['commit_id']),
      contentFingerprint: String(row['content_fingerprint'])
    }));
  }

  async lockRoot(partition: TeamCommitPartition): Promise<string | null> {
    await this.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey('root', partition)]);
    const { rows } = await this.client.query(
      'SELECT commit_id FROM rx_team.commits WHERE team_id = $1 AND app_id = $2 AND cardinality(parent_ids) = 0',
      [partition.teamId, partition.appId]
    );
    const [row] = rows;
    return row ? String(row['commit_id']) : null;
  }

  async insertCommits(
    partition: TeamCommitPartition,
    commits: readonly CommitExchangeRecord[],
    uploadedBy: string
  ): Promise<void> {
    if (commits.length === 0) return;
    const rows = commits.map(commit => ({
      commit_id: commit.commitId,
      parent_ids: commit.parentIds,
      kind: commit.kind,
      message: commit.message,
      author_id: commit.authorId,
      created_at: commit.createdAt.toISOString(),
      content_fingerprint: commit.contentFingerprint
    }));
    await this.client.query(
      `INSERT INTO rx_team.commits (team_id, app_id, commit_id, parent_ids, kind, message, author_id, created_at,
         content_fingerprint, uploaded_by)
       SELECT $1, $2, x.commit_id, x.parent_ids, x.kind, x.message, x.author_id, x.created_at, x.content_fingerprint, $3
       FROM ROWS FROM (jsonb_to_recordset($4::jsonb) AS (commit_id text, parent_ids text[], kind text, message text,
         author_id text, created_at timestamptz, content_fingerprint text))
         WITH ORDINALITY AS x(commit_id, parent_ids, kind, message, author_id, created_at, content_fingerprint, position)
       ORDER BY x.position`,
      [partition.teamId, partition.appId, uploadedBy, JSON.stringify(rows)]
    );
    const units = commits.flatMap(commit =>
      commit.units.map((unit, sequence) => ({
        commit_id: commit.commitId,
        sequence,
        unit_id: unit.unitId,
        transaction_id: unit.transactionId,
        namespace: unit.namespace,
        entity: unit.entity,
        entity_id: unit.entityId,
        operation: unit.operation,
        patch: unit.patch,
        inverse_patch: unit.inversePatch,
        origin: unit.origin
      }))
    );
    if (units.length === 0) return;
    await this.client.query(
      `INSERT INTO rx_team.commit_changes (team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace, entity,
         entity_id, operation, patch, inverse_patch, origin)
       SELECT $1, $2, x.commit_id, x.sequence, x.unit_id, x.transaction_id, x.namespace, x.entity, x.entity_id, x.operation,
         x.patch, x.inverse_patch, x.origin
       FROM jsonb_to_recordset($3::jsonb) AS x(commit_id text, sequence integer, unit_id text, transaction_id text,
         namespace text, entity text, entity_id text, operation text, patch jsonb, inverse_patch jsonb, origin text)`,
      [partition.teamId, partition.appId, JSON.stringify(units)]
    );
  }

  async writeRef(
    partition: TeamCommitPartition,
    ref: string,
    head: string,
    previous: TeamCommitRefState | null,
    userId: string
  ): Promise<number> {
    if (previous === null) {
      await this.client.query(
        'INSERT INTO rx_team.refs (team_id, app_id, ref, head, revision, updated_by) VALUES ($1, $2, $3, $4, 1, $5)',
        [partition.teamId, partition.appId, ref, head, userId]
      );
      return 1;
    }
    const { rows } = await this.client.query(
      `UPDATE rx_team.refs SET head = $4, revision = revision + 1, updated_by = $5, updated_at = now()
       WHERE team_id = $1 AND app_id = $2 AND ref = $3 AND head = $6 AND revision = $7
       RETURNING revision`,
      [partition.teamId, partition.appId, ref, head, userId, previous.head, previous.revision]
    );
    const [row] = rows;
    if (!row) throw new Error(`Ref ${ref} moved while it was locked`);
    return Number(row['revision']);
  }

  async writeReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamCommitStoredReceipt,
    at: Date
  ): Promise<void> {
    await this.client.query(
      `INSERT INTO rx_team.commit_operations (team_id, app_id, operation_id, actor_id, request_fingerprint, receipt, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (team_id, app_id, operation_id) DO UPDATE SET actor_id = EXCLUDED.actor_id,
         request_fingerprint = EXCLUDED.request_fingerprint, receipt = EXCLUDED.receipt, created_at = EXCLUDED.created_at`,
      [
        partition.teamId,
        partition.appId,
        operationId,
        receipt.actorId,
        receipt.requestFingerprint,
        JSON.stringify(receipt.receipt),
        at
      ]
    );
  }

  /**
   * 待删的 ID 先收进数组（InitPlan 只求值一次）：写成 `DELETE ... USING (子查询)` 时规划器可能重扫带锁的子查询，
   * 清理就不再有界。并发的上传用 SKIP LOCKED 各删各的，不为同一批过期行互等。
   */
  async sweepReceipts(partition: TeamCommitPartition, before: Date): Promise<void> {
    await this.client.query(
      `DELETE FROM rx_team.commit_operations
       WHERE team_id = $1 AND app_id = $2 AND operation_id = ANY (ARRAY(
         SELECT operation_id FROM rx_team.commit_operations
         WHERE team_id = $1 AND app_id = $2 AND created_at < $3 ORDER BY created_at LIMIT $4 FOR UPDATE SKIP LOCKED))`,
      [partition.teamId, partition.appId, before, sweepLimit]
    );
  }

  async announceRef(teamId: string, ref: string): Promise<void> {
    await this.client.query('SELECT rx_team.commit_event($1, $2)', [teamId, ref]);
  }
}

/**
 * 事务途中连接断开的错误：断开时 `pg` 让正在执行的语句以 `error` 事件的那个错误失败，此后的语句以「is not queryable」失败，都没有
 * SQLSTATE。断开的同时事务体自己出的错不算，照旧原样交出。
 */
const isConnectionLost = (error: unknown, lost: ReadonlySet<unknown>) =>
  lost.has(error) || (lost.size > 0 && error instanceof Error && error.message.endsWith('is not queryable'));

/** 断开的缘由：数据库在两条语句之间断开会话（空闲超时、管理员断开）时，SQLSTATE 只在 `error` 事件里；都没有时为 `null`。 */
const lostState = (error: unknown, lost: ReadonlySet<unknown>) =>
  [error, ...lost].map(sqlstateOf).find(code => code !== null) ?? null;

/**
 * 在一条连接上开一个事务：`BEGIN`、设语句与等锁的时限、执行、`COMMIT`，失败即 `ROLLBACK`；平台的可重试错误与途中断开的连接换成
 * `unavailable`。断在 `COMMIT` 上时不知道提交了没有：平台的命令有回执，按原操作 ID 重发不会执行两次；应用自己的命令要自己按操作 ID
 * 去重。
 * 应用自己的命令（US-334）用它与 {@link pgTeamStore} 在同一套锁顺序下读写平台的表：团队行 → 成员行 → PR 行 → 引用 → 应用的行。
 *
 * @param pool - 连接池
 * @param options - 时限
 * @param work - 事务体，拿到这条连接
 * @returns 事务体的结果
 *
 * @example
 * ```ts
 * await pgTeamTransaction(pool, {}, async client => {
 *   const store = pgTeamStore(client);
 *   await store.lockTeam(teamId);
 *   await client.query('UPDATE app.threads SET resolved = true WHERE id = $1', [threadId]);
 * });
 * ```
 *
 * @public
 */
export async function pgTeamTransaction<T>(
  pool: TeamSqlPool,
  options: PgCommitDatabaseOptions,
  work: (client: TeamSqlPoolClient) => Promise<T>
): Promise<T> {
  const statementTimeout = options.statementTimeoutMs ?? 10_000;
  const lockTimeout = options.lockTimeoutMs ?? 5_000;
  const client = await pool.connect().catch((error: unknown) => {
    throw unavailableOf(sqlstateOf(error));
  });
  const lost = new Set<unknown>();
  const onLost = (error: Error) => void lost.add(error);
  client.on?.('error', onLost);
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = ${Math.trunc(statementTimeout)}`);
    await client.query(`SET LOCAL lock_timeout = ${Math.trunc(lockTimeout)}`);
    const result = await work(client);
    await client.query('COMMIT');
    client.off?.('error', onLost);
    client.release();
    return result;
  } catch (error) {
    // 回滚失败说明这条连接已经坏了：销毁它，不放回连接池
    const rolledBack = await client.query('ROLLBACK').then(
      () => true,
      () => false
    );
    client.off?.('error', onLost);
    client.release(!rolledBack);
    throw isConnectionLost(error, lost) ? unavailableOf(lostState(error, lost)) : translated(error);
  }
}
