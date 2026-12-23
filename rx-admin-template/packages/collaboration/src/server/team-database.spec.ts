/**
 * Admin 持有的平台事务（ADMIN-US-290 阶段 E2，构建计划 X2）：连接池按脚本应答，核对开事务的那条语句、保存点、提交与回滚的先后、
 * 可重试冲突的整体重试、用尽之后交给平台的错误，以及坏了的连接被销毁。最后一组拿平台引擎真的命令核对它的事务体可以从头再执行。
 */
import {
  parseTeamCommitUpload,
  parseTeamPolicyCommand,
  setTeamMergePolicy,
  TeamCommitError,
  TeamExtensionFault,
  uploadTeamCommits,
  type TeamPullDatabase,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import { teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../model.js';
import { RetryCommand } from './scope.js';
import type { AdminAppStore, TxScratch } from './team-app-store.js';
import { adminTeamDatabase } from './team-database.js';
import { priceUnit } from './team-server.testing.js';

/** 一条借出的连接：发过的语句与参数，与归还时交给连接池的错误（未归还为 null，正常归还为 'pooled'）。 */
class Connection extends EventEmitter {
  readonly statements: string[] = [];
  readonly parameters: unknown[] = [];
  released: Error | 'pooled' | null = null;
  constructor(
    readonly index: number,
    private readonly answer: Answer
  ) {
    super();
  }
  async query(sql: string, values?: readonly unknown[]) {
    this.statements.push(sql);
    this.parameters.push(values);
    return { rows: this.answer(sql, this) ?? [], rowCount: 1 };
  }
  release(error?: Error) {
    this.released = error ?? 'pooled';
  }
}
type Answer = (sql: string, connection: Connection) => Record<string, unknown>[] | undefined;

/** 按脚本应答的连接池：`answer` 对每条语句给出行或抛错；`connection.index` 是第几次尝试（从 1 起）。 */
function fakePool(answer: Answer = () => undefined) {
  const connections: Connection[] = [];
  const pool = {
    connect: async () => {
      const connection = new Connection(connections.length + 1, answer);
      connections.push(connection);
      return connection;
    }
  } as unknown as Pool;
  return { pool, connections };
}
/** pg 的 DatabaseError：带严重级别与 SQLSTATE。 */
const pgError = (code: string, fields: Record<string, unknown> = {}) =>
  Object.assign(new Error(`database error ${code}`), { code, severity: 'ERROR', ...fields });
const catalogClash = () => pgError('23505', { schema: 'admin_private', table: 'catalog_item_ids' });
const partition = { teamId: 'team', appId: 'app' };
const isTrunkRead = (sql: string) => sql.startsWith('SELECT trunk');
/** 事务体：读一次主干名。 */
const readTrunk = (database: TeamPullDatabase<AdminAppStore>) =>
  database.transaction(store => store.readTrunk(partition));
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (error: unknown) => error
  );
const begin =
  'BEGIN; SET LOCAL statement_timeout = 30000; SET LOCAL lock_timeout = 10000; ' +
  'SET LOCAL idle_in_transaction_session_timeout = 15000';

describe('Admin 持有的平台事务（ADMIN-US-290 E2，X2）', () => {
  it('一条语句开事务并设 30 秒 / 10 秒 / 15 秒的时限，平台的一步在保存点里，提交后连接放回连接池', async () => {
    const { pool, connections } = fakePool(sql => (isTrunkRead(sql) ? [{ trunk: 'shared' }] : undefined));
    expect(await readTrunk(adminTeamDatabase(pool))).toBe('shared');
    expect(connections).toHaveLength(1);
    const [connection] = connections;
    expect(connection.statements).toEqual([
      begin,
      'SAVEPOINT rx_team_step_1',
      expect.stringMatching(/^SELECT trunk/),
      'RELEASE SAVEPOINT rx_team_step_1',
      'COMMIT'
    ]);
    expect(connection.released).toBe('pooled');
    expect(connection.listenerCount('error')).toBe(0);
  });

  it('时限与尝试次数可以由部署入口给出', async () => {
    const { pool, connections } = fakePool(sql => {
      if (isTrunkRead(sql)) throw pgError('40P01');
      return undefined;
    });
    const database = adminTeamDatabase(pool, {
      limits: { statementTimeoutMs: 3, lockTimeoutMs: 2, idleTimeoutMs: 1 },
      attempts: 2
    });
    await failureOf(readTrunk(database));
    expect(connections.map(connection => connection.statements[0])).toEqual(
      Array.from(
        { length: 2 },
        () =>
          'BEGIN; SET LOCAL statement_timeout = 3; SET LOCAL lock_timeout = 2; ' +
          'SET LOCAL idle_in_transaction_session_timeout = 1'
      )
    );
  });

  it('钩子拿到的 Admin 存储与平台的存储在同一条连接上：读模式拒写，写模式照写', async () => {
    const { pool, connections } = fakePool();
    await adminTeamDatabase(pool).transaction(async (_store, app) => {
      expect(await app.read().reviewMeta(partition, 'p')).toEqual({});
      await expect(app.read().addVersionAuthor(partition, 't', 'u')).rejects.toThrow('只读的应用存储');
      await app.write().addVersionAuthor(partition, 't', 'u');
    });
    expect(connections).toHaveLength(1);
    expect(connections[0].statements.filter(sql => sql.includes('admin_private.'))).toHaveLength(2);
  });

  it.each([
    ['序列化失败', () => pgError('40001')],
    ['死锁', () => pgError('40P01')],
    ['平台的表上并发插入同一主键', () => pgError('23505', { schema: 'rx_team', table: 'commits' })],
    ['Admin 的表上并发插入同一主键', () => pgError('23505', { schema: 'admin_private', table: 'tasks' })],
    ['跨工作台的商品标识冲突', catalogClash]
  ])('%s：整笔回滚，换一条连接从头再执行，至多四次', async (_name, failure) => {
    const { pool, connections } = fakePool((sql, connection) => {
      if (!isTrunkRead(sql)) return undefined;
      if (connection.index < 4) throw failure();
      return [{ trunk: 'shared' }];
    });
    expect(await readTrunk(adminTeamDatabase(pool))).toBe('shared');
    expect(connections.map(connection => connection.statements.at(-1))).toEqual([
      'ROLLBACK',
      'ROLLBACK',
      'ROLLBACK',
      'COMMIT'
    ]);
    expect(connections.map(connection => connection.released)).toEqual(['pooled', 'pooled', 'pooled', 'pooled']);
  });

  it('提交时才报的冲突同样整体重试；用尽时换成平台的 unavailable，带 SQLSTATE', async () => {
    const once = fakePool((sql, connection) => {
      if (sql === 'COMMIT' && connection.index === 1) throw pgError('40001');
      return undefined;
    });
    await readTrunk(adminTeamDatabase(once.pool));
    expect(once.connections).toHaveLength(2);
    const always = fakePool(sql => {
      if (sql === 'COMMIT') throw pgError('40001');
      return undefined;
    });
    const error = await failureOf(readTrunk(adminTeamDatabase(always.pool)));
    expect(always.connections).toHaveLength(4);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: { reason: 'conflict', sqlstate: '40001' }
    });
  });

  it('重新执行不带上一次的任何东西：每次尝试是新的存储，只有提交的那一次的结果交回', async () => {
    const { pool } = fakePool((sql, connection) => {
      if (!isTrunkRead(sql)) return undefined;
      if (connection.index < 3) throw pgError('40P01');
      return [{ trunk: `trunk-${connection.index}` }];
    });
    const seen: unknown[] = [];
    const result = await adminTeamDatabase(pool).transaction(async (store, app) => {
      const writable = app.write();
      seen.push(store, writable);
      return { trunk: await store.readTrunk(partition) };
    });
    expect(result).toEqual({ trunk: 'trunk-3' });
    expect(new Set(seen).size).toBe(6);
  });

  it('一次尝试一份暂存：只读与可写的存储交回同一个（守卫读到的状态，收尾接着用）；重试另起一份，看不到上一次留下的', async () => {
    const { pool } = fakePool((sql, connection) => {
      if (!isTrunkRead(sql)) return undefined;
      if (connection.index < 2) throw pgError('40P01');
      return [{ trunk: 'shared' }];
    });
    const seen: TxScratch[] = [];
    await adminTeamDatabase(pool).transaction(async (store, app) => {
      const scratch = app.read().scratch();
      expect(scratch).toEqual({ before: null, rules: null });
      scratch.before = { teamId: 'team' } as Workspace;
      expect(app.write().scratch()).toBe(scratch);
      expect(app.read().scratch()).toBe(scratch);
      seen.push(scratch);
      await store.readTrunk(partition);
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).not.toBe(seen[0]);
  });

  it('平台一步里的死锁用尽四次：平台的 unavailable 补上原因（带 40P01）', async () => {
    const { pool, connections } = fakePool(sql => {
      if (isTrunkRead(sql)) throw pgError('40P01');
      return undefined;
    });
    const error = await failureOf(readTrunk(adminTeamDatabase(pool)));
    expect(connections).toHaveLength(4);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', message: '服务暂时不可用，请稍后按原请求重试' });
    expect((error as TeamCommitError).details).toEqual({ reason: 'conflict', sqlstate: '40P01' });
  });

  it.each([
    ['57014', 'timeout'],
    ['55P03', 'timeout'],
    ['25P03', 'timeout'],
    ['25P04', 'timeout'],
    ['53300', 'pool'],
    ['57P01', 'connection'],
    ['57P02', 'connection'],
    ['57P03', 'connection'],
    ['57P05', 'connection'],
    ['08006', 'connection'],
    ['40001', 'conflict'],
    ['23505', 'conflict']
  ])('平台一步里的 %s：详情与取连接、提交时的失败同一个形状，原因是 %s', async (sqlstate, reason) => {
    const { pool } = fakePool(sql => {
      if (isTrunkRead(sql)) throw pgError(sqlstate, { schema: 'rx_team' });
      return undefined;
    });
    const error = await failureOf(readTrunk(adminTeamDatabase(pool)));
    expect(error).toBeInstanceOf(TeamCommitError);
    expect((error as TeamCommitError).code).toBe('unavailable');
    expect((error as TeamCommitError).details).toEqual({ reason, sqlstate });
  });

  it.each([
    '(ECHECKOUTTIMEOUT) unable to check out connection from the pool after 5000ms in Transaction mode',
    '(EDBHANDLEREXITED) DbHandler exited. Check logs for more information'
  ])('平台一步里连接池自己的错误 %s：原因是 pool，不当成内部错误', async message => {
    const { pool } = fakePool(sql => {
      if (isTrunkRead(sql)) throw Object.assign(pgError('XX000'), { message });
      return undefined;
    });
    const error = await failureOf(readTrunk(adminTeamDatabase(pool)));
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', details: { reason: 'pool', sqlstate: 'XX000' } });
  });

  it('钩子发现要锁的行集合变了（RetryCommand）：同样整体重试，用尽时是平台的 unavailable（conflict）', async () => {
    const { pool, connections } = fakePool();
    const error = await failureOf(
      adminTeamDatabase(pool).transaction(() => Promise.reject(new RetryCommand('PRs of the task changed')))
    );
    expect(connections).toHaveLength(4);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', details: { reason: 'conflict', sqlstate: null } });
  });

  it('商品标识冲突用尽四次：invalid「商品的记录标识已被别的工作台占用」（id-taken）', async () => {
    const { pool, connections } = fakePool(sql => {
      if (isTrunkRead(sql)) throw catalogClash();
      return undefined;
    });
    const error = await failureOf(readTrunk(adminTeamDatabase(pool)));
    expect(connections).toHaveLength(4);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({
      code: 'invalid',
      message: '商品的记录标识已被别的工作台占用',
      details: { reason: 'id-taken', problem: 'ext:invalid' }
    });
  });

  it('重试时对方已提交、触发器报已被占用（ZA282）：不再重试，原样交给扩展的 mapError', async () => {
    const taken = pgError('ZA282', { detail: 'id-taken' });
    const { pool, connections } = fakePool((sql, connection) => {
      if (!isTrunkRead(sql)) return undefined;
      throw connection.index === 1 ? catalogClash() : taken;
    });
    expect(await failureOf(readTrunk(adminTeamDatabase(pool)))).toBe(taken);
    expect(connections).toHaveLength(2);
  });

  it('Admin 别的表上的唯一冲突用尽四次：不是并发，按原错误交出（入口回 500）', async () => {
    const clash = pgError('23505', { schema: 'admin_private', table: 'tasks' });
    const { pool, connections } = fakePool(sql => {
      if (isTrunkRead(sql)) throw clash;
      return undefined;
    });
    expect(await failureOf(readTrunk(adminTeamDatabase(pool)))).toBe(clash);
    expect(connections).toHaveLength(4);
  });

  it('不能重试的只试一次：平台的拒绝、扩展的编程错误与锁超时', async () => {
    const refusal = new TeamCommitError('state', '数据 PR 不是打开状态', { problem: 'not_open' });
    const fault = new TeamExtensionFault('afterCommand', '交回值不合规', { cause: null });
    for (const failure of [refusal, fault]) {
      const { pool, connections } = fakePool();
      expect(await failureOf(adminTeamDatabase(pool).transaction(() => Promise.reject(failure)))).toBe(failure);
      expect(connections.map(connection => connection.statements.at(-1))).toEqual(['ROLLBACK']);
    }
    const locked = fakePool(sql => {
      if (isTrunkRead(sql)) throw pgError('55P03');
      return undefined;
    });
    const timedOut = await failureOf(readTrunk(adminTeamDatabase(locked.pool)));
    expect(timedOut).toMatchObject({ code: 'unavailable' });
    expect((timedOut as TeamCommitError).details).toEqual({ reason: 'timeout', sqlstate: '55P03' });
    expect(locked.connections).toHaveLength(1);
  });

  it('取不到连接（连接池排队超时、数据库拒绝连接）：平台的 unavailable，不重试', async () => {
    const connectFailing = (error: Error) => {
      const connect = vi.fn(() => Promise.reject(error));
      return { pool: { connect } as unknown as Pool, connect };
    };
    const queued = connectFailing(new Error('timeout exceeded when trying to connect'));
    const error = await failureOf(readTrunk(adminTeamDatabase(queued.pool)));
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', details: { reason: 'pool', sqlstate: null } });
    expect(queued.connect).toHaveBeenCalledTimes(1);
    const refused = connectFailing(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }));
    expect(await failureOf(readTrunk(adminTeamDatabase(refused.pool)))).toMatchObject({
      code: 'unavailable',
      details: { reason: 'connection', sqlstate: 'ECONNREFUSED' }
    });
  });

  it('借出期间连接被对端断开：接住 error 事件并上报，连接销毁，命令按暂时不可用返回', async () => {
    const lost = new Error('Connection terminated unexpectedly');
    const { pool, connections } = fakePool((sql, connection) => {
      if (!isTrunkRead(sql)) return undefined;
      connection.emit('error', lost);
      throw lost;
    });
    const onClientError = vi.fn();
    expect(await failureOf(readTrunk(adminTeamDatabase(pool, { onClientError })))).toMatchObject({
      code: 'unavailable',
      details: { reason: 'connection' }
    });
    expect(onClientError.mock.calls).toEqual([[lost]]);
    expect(connections).toHaveLength(1);
    expect(connections[0].released).toBe(lost);
    expect(connections[0].listenerCount('error')).toBe(0);
  });

  it('回滚失败：连接销毁、不放回连接池，交出的仍是原来的错误', async () => {
    const refusal = new TeamCommitError('state', '数据 PR 不是打开状态', { problem: 'not_open' });
    const broken = new Error('cannot roll back');
    const { pool, connections } = fakePool(sql => {
      if (sql === 'ROLLBACK') throw broken;
      return undefined;
    });
    expect(await failureOf(adminTeamDatabase(pool).transaction(() => Promise.reject(refusal)))).toBe(refusal);
    expect(connections[0].released).toBe(broken);
  });
});

/**
 * 平台引擎读到的行（按语句的开头应答，写入没有行）：调用者与指定的审核人都是有效成员，主干是 `shared`，分支停在 `root`，没有回执。
 */
const engineRows: readonly (readonly [string, Record<string, unknown>])[] = [
  ['SELECT rx_team.commit_writer', { ok: true }],
  ['SELECT rx_team.pull_lock', { ok: true }],
  [
    'SELECT user_id, permissions, generation',
    { user_id: 'u-1', permissions: ['read', 'manage', 'review'], generation: 1 }
  ],
  ['SELECT head, revision, squashed_by', { head: 'root', revision: 4, squashed_by: null }],
  ['SELECT trunk FROM', { trunk: 'shared' }],
  [
    'SELECT trunk, schema',
    {
      trunk: 'shared',
      schema: { version: 1, entities: [] },
      policy: { stages: [], keepApprovals: false },
      policy_revision: 7
    }
  ],
  ['SELECT commit_id, content_fingerprint', { commit_id: 'root', content_fingerprint: 'f'.repeat(64) }],
  ['UPDATE rx_team.refs', { revision: 5 }]
];
const rowsOf = (sql: string) => engineRows.filter(([start]) => sql.startsWith(start)).map(([, row]) => row);
/** 同一拍里发出的几次读合成一条语句（一行，第 n 次读的行在 `r{n}` 列里）：逐条应答；单独的一条照原样。 */
const engineAnswer = (sql: string): Record<string, unknown>[] => {
  const together = [...sql.matchAll(/FROM \((SELECT[^]*?)\) q\) AS (r\d+)/g)];
  if (together.length === 0) return rowsOf(sql);
  return [Object.fromEntries(together.map(([, read, column]) => [column, rowsOf(read)]))];
};

/** 两种钩子都在的扩展：检查时读一次，写完之后写一行，把拿到的整个事件放进 `output`（随结果与回执比对）。 */
const recording: TeamServerExtension<AdminAppStore> = {
  beforeUpload: async ({ app, partition: at }) => void (await app.reviewMeta(at, 'p')),
  afterCommand: async ({ app, partition: at, userId }, event) => {
    await app.addVersionAuthor(at, 't', userId);
    return { output: { event: JSON.stringify(event) } };
  }
};
const now = Date.parse('2026-12-20T00:00:00.000Z');
type EngineRun = (database: TeamPullDatabase<AdminAppStore>) => Promise<unknown>;
/** 上传两个提交（请求每次重新解析：引擎改了它也只影响这一次执行）。 */
const uploadTwo: EngineRun = database => {
  const units = [priceUnit('insert', 'p1', { name: 'p1' })];
  const chain = ['c1', 'c2'].map((commitId, index) =>
    teamTestCommit({ commitId, parentId: index === 0 ? 'root' : 'c1', authorId: 'u-1', units })
  );
  const body = {
    operationId: 'op-1',
    ref: 'tasks/t',
    expectedHead: 'root',
    commits: chain.map(serializeCommitExchangeRecord)
  };
  return uploadTeamCommits(database, 'u-1', parseTeamCommitUpload(partition, body), { now, extension: recording });
};
/** 改合并规则：经 PR 命令共用的 `withReceipt()`。 */
const setPolicy: EngineRun = database => {
  const policy = { stages: [{ name: '复核', minimum: 1, reviewers: ['u-1'] }], keepApprovals: false };
  const command = parseTeamPolicyCommand({ operationId: 'op-2', expectedRevision: 7, policy });
  return setTeamMergePolicy({ database, extension: recording, userId: 'u-1', partition, now }, command);
};
/** 第一次执行在第 `failing` 条语句上死锁，第二次照常。 */
const deadlockOnceAt = (failing: number) =>
  fakePool((sql, connection) => {
    if (connection.index === 1 && connection.statements.length === failing) throw pgError('40P01');
    return engineAnswer(sql);
  });

describe('平台引擎的事务体可以从头再执行（ADMIN-US-290 E2，T16）', () => {
  it.each([
    [
      '上传（uploadTeamCommits）',
      uploadTwo,
      'INSERT INTO rx_team.commit_operations',
      { head: 'c2', revision: 5, created: 2 }
    ],
    ['带回执的 PR 命令（setTeamMergePolicy）', setPolicy, 'INSERT INTO rx_team.pull_operations', { policyRevision: 8 }]
  ])(
    '%s：在任何一条语句上死锁一次，第二次的语句、参数与结果都与没有出错时相同',
    async (_name, run, receipt, outcome) => {
      const smooth = fakePool(engineAnswer);
      const expected = await run(adminTeamDatabase(smooth.pool));
      const [{ statements, parameters }] = smooth.connections;
      expect(expected).toMatchObject({ ...outcome, extension: { event: expect.any(String) } });
      expect(statements.filter(sql => sql.startsWith(receipt))).toHaveLength(1);
      expect(statements.at(-1)).toBe('COMMIT');
      for (let failing = 1; failing <= statements.length; failing++) {
        const { pool, connections } = deadlockOnceAt(failing);
        expect(await run(adminTeamDatabase(pool))).toEqual(expected);
        expect(connections).toHaveLength(2);
        expect(connections[0].statements.at(-1)).toBe('ROLLBACK');
        expect(connections[1].statements).toEqual(statements);
        expect(connections[1].parameters).toEqual(parameters);
      }
    }
  );
});
