/**
 * @fileoverview 常设扩展在真正的 PostgreSQL 上并发执行的驾驶（ADMIN-US-290 阶段 E2，构建计划 §3.6、§6.2，T23）：
 * - {@link RaceBench}：一个工作台上的两个命令入口——平台的命令入口（挂着常设扩展与 `adminTeamDatabase()`，请求由共用的翻译层翻出来）与
 *   Admin 的命令入口；
 * - {@link withPause}：让一条命令停在它自己的事务中途，手里的锁都还在。它停没停、谁等在它的哪一行上，都查 `pg_locks`，不靠等一段时间；
 * - {@link tracedPool}：记下每次尝试依次发出的语句。
 */
import type { TeamPullView, TeamWithExtension, TeamWorkbench } from '@aiao/rx-plugin-team';
import {
  TeamCommitError,
  teamCommitHandler,
  type TeamCommitErrorBody,
  type TeamCommitPartition,
  type TeamCommitRequestHandler
} from '@aiao/rx-plugin-team/server';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Identity } from '../model.js';
import type { AdminCommand, TeamCommand } from '../team-commands/families.js';
import { teamRequestOf, type TeamCommandRequest, type TeamRequestFacts } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import { defaultQuota } from './quota.js';
import { CollaborationRepository } from './repository.js';
import { adminTeamDatabase } from './team-database.js';
import { adminTeamExtension } from './team-extension.js';

// ———————————————————————————————————————— 发出的语句 ————————————————————————————————————————

/** 一个连接池，连同每次借出的连接依次发出的语句：Admin 的事务每次尝试借一条连接，一组就是一次尝试。 */
export interface TracedPool {
  readonly pool: Pool;
  readonly attempts: readonly (readonly string[])[];
}

/** 语句的文本：`query()` 的第一个参数是文本或带 `text` 的对象。 */
const textOf = (query: unknown) => (typeof query === 'string' ? query : (query as { readonly text: string }).text);

/**
 * 包一层连接池，记下每条借出的连接依次发出的语句；语句原样发出。
 *
 * @param pool - 真正的连接池
 * @returns 见 {@link TracedPool}
 */
export function tracedPool(pool: Pool): TracedPool {
  const attempts: string[][] = [];
  const connect = async () => {
    const client = await pool.connect();
    const statements: string[] = [];
    attempts.push(statements);
    return new Proxy(client, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (name === 'query') statements.push(textOf(args[0]));
          return Reflect.apply(value, target, args) as unknown;
        };
      }
    });
  };
  return { pool: { connect } as unknown as Pool, attempts };
}

// ———————————————————————————————————————— 两个命令入口 ————————————————————————————————————————

type WithoutOperation<C> = C extends unknown ? Omit<C, 'operationId'> : never;
/** 走平台的一条命令，幂等键由驾驶补上。 */
export type PlatformEntryCommand = WithoutOperation<TeamCommand>;
/** 走 Admin 命令入口的一条命令，幂等键由驾驶补上。 */
export type AdminEntryCommand = WithoutOperation<AdminCommand>;

type Caller = Pick<Identity, 'id'>;

/** 请求体里的操作 ID；读接口没有请求体。 */
const operationIdOf = (body?: object) => (body as { readonly operationId?: string } | undefined)?.operationId;

/** 一个已初始化的工作台上的两个命令入口，共用一个连接池（协作专用角色），发出的语句都记下来。 */
export class RaceBench {
  readonly #handler: TeamCommitRequestHandler;
  readonly #repository: CollaborationRepository;
  /** 平台入口的 500 背后的原错误，按请求的路径与操作 ID 记下：回应里没有细节，用例失败时要看得到是什么错 */
  readonly #faults = new Map<string, unknown>();
  readonly partition: TeamCommitPartition;
  /** 两个入口的每次尝试依次发出的语句，按借到连接的先后；平台的读接口也在其中 */
  readonly attempts: TracedPool['attempts'];

  constructor(pool: Pool, partition: TeamCommitPartition) {
    const traced = tracedPool(pool);
    this.partition = partition;
    this.attempts = traced.attempts;
    this.#repository = new CollaborationRepository(traced.pool);
    // 装配同命令入口的运行时；令牌就是用户标识，验签不在这里核对
    this.#handler = teamCommitHandler({
      database: adminTeamDatabase(traced.pool),
      extension: adminTeamExtension({ quota: defaultQuota }),
      verifier: { verify: async token => ({ sub: token }) },
      origins: [],
      deployOnlySchema: true,
      regenerateOnPush: true,
      onlyActiveReviewersBlock: true,
      onError: (error, { path, operationId }) => void this.#faults.set(`${path} ${operationId}`, error)
    });
  }

  /**
   * 照客户端的写法先读平台的状态，再把一条命令翻成请求（不发）。推送只登记新分支，送审只新建变更请求。
   *
   * @returns 平台请求，交给 {@link send}
   */
  async prepare(caller: Caller, order: PlatformEntryCommand): Promise<TeamCommandRequest> {
    const command = { ...order, operationId: randomUUID() } as TeamCommand;
    const facts: TeamRequestFacts = {
      refHead: null,
      draft: null,
      ...('prId' in command ? { view: await this.view(caller, command.prId) } : {}),
      ...(command.type === 'policy' ? { workbench: await this.#call<TeamWorkbench>(caller, 'workbench') } : {})
    };
    return teamRequestOf(command, facts);
  }

  /**
   * 发一条翻好的请求。
   *
   * @returns Admin 的结果
   * @throws TeamCommitError 平台入口的拒绝，带错误码、说明与详情；`internal` 的 `cause` 是原错误
   */
  async send(caller: Caller, { path, body }: TeamCommandRequest): Promise<Record<string, unknown>> {
    const { admin } = body['meta'] as { readonly admin: { readonly type: TeamCommand['type'] } };
    return adminResultOf(admin.type, await this.#call<TeamWithExtension<object>>(caller, path, body));
  }

  /** 经平台的命令入口执行一条命令：先翻译、再发。 */
  async platform(caller: Caller, order: PlatformEntryCommand): Promise<Record<string, unknown>> {
    return this.send(caller, await this.prepare(caller, order));
  }

  /** 经 Admin 的命令入口执行一条命令。 */
  async admin(caller: Identity, order: AdminEntryCommand): Promise<Record<string, unknown>> {
    const command = { ...order, operationId: randomUUID() } as AdminCommand;
    const { teamId, appId } = this.partition;
    return (await this.#repository.operation(caller, teamId, appId, command)) as Record<string, unknown>;
  }

  /** 平台此刻交出的变更请求与它的当前合并预览。 */
  async view(caller: Caller, pullId: string): Promise<TeamPullView> {
    return this.#call(caller, `pulls/${pullId}`);
  }

  async #call<T>(caller: Caller, path: string, body?: object): Promise<T> {
    const { teamId, appId } = this.partition;
    const pathname = `/teams/${teamId}/apps/${appId}/${path}`;
    const response = await this.#handler(
      new Request(`https://admin.team.test${pathname}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${caller.id}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    );
    const answer: unknown = await response.json();
    if (response.ok) return answer as T;
    const { error, message, details } = answer as TeamCommitErrorBody;
    const refusal = new TeamCommitError(error as TeamCommitError['code'], message, details);
    if (error === 'internal') refusal.cause = this.#faults.get(`${pathname} ${operationIdOf(body)}`);
    throw refusal;
  }
}

// ———————————————————————————————————————— 停在事务中途 ————————————————————————————————————————

/** 停在哪里：触发器挂在哪张表的哪种写入上，什么条件下停。 */
export interface PausePoint {
  /** 如 `BEFORE INSERT ON public.admin_audit` */
  readonly at: string;
  /** 触发器的 `WHEN` 条件，如 `NEW.action = 'merge'` */
  readonly when: string;
}

/** 一个停顿点（{@link withPause}）。 */
export interface Pause {
  /**
   * 等到这条命令停在停顿点上：`pg_locks` 里有一个后端在等停顿点的锁。命令没停就结束了即失败。
   *
   * @returns 停住的后端
   */
  readonly parked: (command: Promise<unknown>) => Promise<number>;
  /**
   * 等到这条命令真的等在停住的后端手里的锁上。命令没等就结束了即失败。
   *
   * @returns 等的是什么：哪张表的一行（`模式.表`），或锁的种类（引用的锁是 `advisory`，等唯一索引上的另一个事务是 `transactionid`）
   */
  readonly waiting: (command: Promise<unknown>, holder: number) => Promise<string>;
  /** 放行停住的命令，此后不再停 */
  readonly release: () => Promise<void>;
}

/** 一条命令此刻的结局；还没有结局为 `pending`。 */
const outcomeOf = (command: Promise<unknown>): Promise<'pending' | 'settled'> =>
  Promise.race([
    command.then(
      () => 'settled' as const,
      () => 'settled' as const
    ),
    new Promise<'pending'>(resolve => setTimeout(resolve, 10, 'pending'))
  ]);

/** 反复查到有结果为止；这条命令先结束了就失败，附上它自己的错误。 */
async function observed<T>(probe: () => Promise<T | null>, command: Promise<unknown>, expected: string): Promise<T> {
  // 命令可能在用例等它之前就失败：失败由用例的断言或下面报出，不算没人接的拒绝
  command.catch(() => undefined);
  for (;;) {
    const found = await probe();
    if (found !== null) return found;
    if ((await outcomeOf(command)) === 'pending') continue;
    const result = await command.then(
      value => JSON.stringify(value),
      (error: unknown) => String(error)
    );
    throw new Error(`the command finished before it ${expected}: ${result}`);
  }
}

/** 等在停顿点的锁上的后端。 */
const parkedAt = `SELECT l.pid FROM pg_locks l JOIN pg_database d ON d.oid = l.database
  WHERE d.datname = current_database() AND l.locktype = 'advisory' AND NOT l.granted
    AND l.classid = 0 AND l.objid = $1 AND l.objsubid = 1`;

/** 等在 `$1` 手里的锁上的后端在等什么；等别人改过的一行时，等的是那个事务，手里另有那张表的 tuple 锁。 */
const waitingFor = `WITH locks AS MATERIALIZED (SELECT pid, locktype, relation, granted FROM pg_locks)
  SELECT coalesce(
      (SELECT n.nspname || '.' || c.relname FROM locks t JOIN pg_class c ON c.oid = t.relation
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE t.pid = w.pid AND t.locktype = 'tuple' LIMIT 1),
      w.locktype) AS "on"
  FROM locks w WHERE NOT w.granted AND $1 = ANY (pg_blocking_pids(w.pid))`;

/**
 * 装一个停顿点，做一段工作，再拆掉：条件成立的写入停在触发器里，等 {@link Pause.release} 才接着执行，它的事务此前取到的锁都还在手里。
 * 停住的命令受命令事务的时限约束（一条语句 30 秒、等锁 10 秒），工作要在时限之内放行。
 *
 * @param pool - 迁移所有者的连接池：装触发器、持有停顿点的锁、查 `pg_locks`
 * @param point - 停在哪里
 * @param work - 在停顿点装着的时候做的事
 * @returns `work` 的结果
 */
export async function withPause<T>(pool: Pool, point: PausePoint, work: (pause: Pause) => Promise<T>): Promise<T> {
  const key = Math.floor(Math.random() * 2 ** 31);
  const name = `pause_${key}`;
  const holder: PoolClient = await pool.connect();
  let held = false;
  const release = async () => {
    if (!held) return;
    held = false;
    await holder.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
  };
  const first = async <R extends object>(sql: string, value: number): Promise<R | null> =>
    ((await holder.query(sql, [value])).rows.at(0) as R | undefined) ?? null;
  try {
    await holder.query('SELECT pg_advisory_lock($1::bigint)', [key]);
    held = true;
    await holder.query(`CREATE FUNCTION admin_private.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(${key}::bigint); RETURN NEW; END $$`);
    await holder.query(
      `CREATE TRIGGER ${name} ${point.at} FOR EACH ROW WHEN (${point.when}) EXECUTE FUNCTION admin_private.${name}()`
    );
    return await work({
      parked: async command =>
        (await observed(() => first<{ pid: number }>(parkedAt, key), command, 'stopped at the pause')).pid,
      waiting: async (command, pid) =>
        (await observed(() => first<{ on: string }>(waitingFor, pid), command, 'waited for the paused one')).on,
      release
    });
  } finally {
    await release();
    // 触发器随函数一起删；停过的命令这时已放行，等它的事务结束才删得掉
    await holder.query(`DROP FUNCTION IF EXISTS admin_private.${name}() CASCADE`);
    holder.release();
  }
}
