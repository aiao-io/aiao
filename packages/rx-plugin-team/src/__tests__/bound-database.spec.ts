/**
 * ADMIN-US-290 阶段 C 的平台后续 P2（US-334 的后续）：应用自己持有事务时，平台命令经绑在这条连接上的存储逐步执行——每一步一个
 * 保存点，失败的一步什么都不留（平台的行与应用的行都不留），外层事务照常可用、照常提交。
 *
 * - PostgreSQL：桩连接钉住语句（保存点、释放、回到保存点；不发 `BEGIN`、`SET LOCAL` 与 `COMMIT`），平台的可重试错误换成
 *   `unavailable`、其余错误原样，读模式拿只读的执行器（钩子在上面写入即 {@link TeamExtensionFault}）；真库上的语义见
 *   `stack/bound.stack.spec.ts`。
 * - 内存库：`boundTransaction` 同一组结论，领域引擎的命令（建 PR、生成候选）原样跑在它交出的存储上。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { teamExtensionError, TeamExtensionFault, type TeamServerExtension } from '../server/extension.js';
import {
  pgTeamTransaction,
  TeamReadOnlyViolation,
  type TeamSqlExecutor,
  type TeamSqlPool,
  type TeamSqlPoolClient,
  type TeamSqlResult
} from '../server/pg-commit-store.js';
import { pgTeamBoundDatabase } from '../server/pg-pull-store.js';
import { createTeamPull, generateTeamCandidate, setTeamPullState } from '../server/pull-engine.js';
import {
  parseTeamCandidateCommand,
  parseTeamPullCreateCommand,
  parseTeamPullStateCommand
} from '../server/pull-parse.js';
import type { TeamAppMode } from '../server/pull-store.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { alice, rootCommit, uploadBody } from './commit-fixtures.js';
import { deskMemory, deskRules, type DeskState, type DeskTx } from './extension-fixtures.js';
import { author, PriceDesk, prices, priceUnit } from './pull-fixtures.js';

interface Sent {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** 桩连接池：按第一个命中的关键字作答；命中 `failures` 里的关键字时抛那个错误（像驱动抛出的带 SQLSTATE 的错误）。 */
class FakePool implements TeamSqlPool {
  readonly sent: Sent[] = [];
  readonly answers: [string, TeamSqlResult][] = [];
  readonly failures: [string, Record<string, unknown>][] = [];
  readonly clients: TeamSqlPoolClient[] = [];

  answer(keyword: string, rows: Record<string, unknown>[]): this {
    this.answers.push([keyword, { rows, rowCount: rows.length }]);
    return this;
  }

  fail(keyword: string, error: Record<string, unknown>): this {
    this.failures.push([keyword, error]);
    return this;
  }

  async connect(): Promise<TeamSqlPoolClient> {
    const client: TeamSqlPoolClient = {
      query: async (text, values = []) => {
        this.sent.push({ text, values });
        const failure = this.failures.find(([keyword]) => text.includes(keyword))?.[1];
        if (failure !== undefined) throw Object.assign(new Error(`failed: ${text}`), failure);
        return this.answers.find(([keyword]) => text.includes(keyword))?.[1] ?? { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    this.clients.push(client);
    return client;
  }

  /** 发出的语句的第一行（去掉缩进）。 */
  lines(): string[] {
    return this.sent.map(statement => statement.text.trim().split('\n')[0]);
  }

  statements(keyword: string): Sent[] {
    return this.sent.filter(statement => statement.text.includes(keyword));
  }
}

/** 应用存储就是交过来的执行器与模式。 */
const appOf = (sql: TeamSqlExecutor, mode: TeamAppMode) => ({ sql, mode });

/** 接住一次失败，交出错误。 */
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => {
      throw new Error('应当失败');
    },
    (error: unknown) => error
  );
}

describe('P2 pgTeamBoundDatabase：PostgreSQL 上每一步一个保存点', () => {
  it('成功的一步释放保存点、失败的一步回到保存点再释放；不发 BEGIN、SET LOCAL 与 COMMIT，外层事务照常提交', async () => {
    const pool = new FakePool().answer('pull_lock', [{ ok: true }]);
    const seen = await pgTeamTransaction(pool, {}, async client => {
      const bound = pgTeamBoundDatabase(client, appOf);
      const locked = await bound.transaction(store => store.lockTeam('acme'));
      const failed = await failureOf(
        bound.transaction(async (_store, app) => {
          await app.write().sql.query('INSERT INTO app.notes VALUES (2)');
          throw new Error('第二步失败');
        })
      );
      await bound.transaction((_store, app) => app.write().sql.query('INSERT INTO app.notes VALUES (3)'));
      return { locked, failed };
    });
    expect(seen.locked).toBe(true);
    expect(seen.failed).toEqual(new Error('第二步失败'));
    expect(pool.lines()).toEqual([
      'BEGIN',
      'SET LOCAL statement_timeout = 10000',
      'SET LOCAL lock_timeout = 5000',
      'SAVEPOINT rx_team_step_1',
      'SELECT rx_team.pull_lock($1) AS ok',
      'RELEASE SAVEPOINT rx_team_step_1',
      'SAVEPOINT rx_team_step_2',
      'INSERT INTO app.notes VALUES (2)',
      'ROLLBACK TO SAVEPOINT rx_team_step_2',
      'RELEASE SAVEPOINT rx_team_step_2',
      'SAVEPOINT rx_team_step_3',
      'INSERT INTO app.notes VALUES (3)',
      'RELEASE SAVEPOINT rx_team_step_3',
      'COMMIT'
    ]);
  });

  it('平台的可重试错误换成 unavailable（带 SQLSTATE），应用表上的唯一约束与别的 SQL 错误原样；每次都先回到保存点', async () => {
    const pool = new FakePool()
      .fail('deadlocked', { code: '40P01' })
      .fail('app_dup', { code: '23505', schema: 'app' })
      .fail('broken', { code: '22012' });
    const errors = await pgTeamTransaction(pool, {}, async client => {
      const bound = pgTeamBoundDatabase(client, appOf);
      const run = (text: string) => failureOf(bound.transaction((_store, app) => app.write().sql.query(text)));
      return [await run('SELECT deadlocked'), await run('INSERT app_dup'), await run('SELECT broken')];
    });
    expect(errors[0]).toBeInstanceOf(TeamCommitError);
    expect(errors[0]).toMatchObject({ code: 'unavailable', details: { sqlstate: '40P01' } });
    expect(errors[1]).not.toBeInstanceOf(TeamCommitError);
    expect(errors[1]).toMatchObject({ code: '23505', schema: 'app' });
    expect(errors[2]).toMatchObject({ code: '22012' });
    expect(pool.statements('ROLLBACK TO SAVEPOINT').map(statement => statement.text)).toEqual([
      'ROLLBACK TO SAVEPOINT rx_team_step_1',
      'ROLLBACK TO SAVEPOINT rx_team_step_2',
      'ROLLBACK TO SAVEPOINT rx_team_step_3'
    ]);
    expect(pool.lines().at(-1)).toBe('COMMIT');
  });

  it('读模式拿到只读的执行器、写模式拿到这条连接；钩子在只读存储上写入即 TeamExtensionFault，语句不发给数据库', async () => {
    const pool = new FakePool().answer('commit_writer', [{ ok: true }]);
    const modes: TeamAppMode[] = [];
    const sneaky: TeamServerExtension<ReturnType<typeof appOf>> = {
      beforeUpload: async ({ app }) => {
        modes.push(app.mode);
        await app.sql.query('INSERT INTO app.notes VALUES (1)');
      }
    };
    const command = parseTeamCommitUpload(prices, uploadBody('main', null, [rootCommit()], 'op-bound'));
    const fault = await pgTeamTransaction(pool, {}, async client => {
      const bound = pgTeamBoundDatabase(client, (sql, mode) => {
        if (mode === 'write') expect(sql).toBe(client);
        else expect(sql).not.toBe(client);
        return appOf(sql, mode);
      });
      return failureOf(uploadTeamCommits(bound, alice, command, { extension: sneaky }));
    });
    expect(fault).toBeInstanceOf(TeamExtensionFault);
    expect((fault as TeamExtensionFault).hook).toBe('beforeUpload');
    expect((fault as TeamExtensionFault).cause).toBeInstanceOf(TeamReadOnlyViolation);
    expect(modes).toEqual(['read']);
    expect(pool.statements('INSERT INTO app.notes')).toHaveLength(0);
    expect(pool.lines().slice(-3)).toEqual([
      'ROLLBACK TO SAVEPOINT rx_team_step_1',
      'RELEASE SAVEPOINT rx_team_step_1',
      'COMMIT'
    ]);
  });
});

describe('ADMIN-US-290 P-E2：beforePullCommand 在 PostgreSQL 上只读', () => {
  it('在应用存储上写入即 TeamExtensionFault：语句不发给数据库，这一步回到保存点', async () => {
    const pool = new FakePool()
      .answer('pull_lock', [{ ok: true }])
      // 成员行与回执一条语句读完：第几列是第几次读的行
      .answer('pull_members', [{ r0: [{ user_id: author, permissions: ['read', 'edit'], generation: '1' }], r1: [] }]);
    const modes: TeamAppMode[] = [];
    const sneaky: TeamServerExtension<ReturnType<typeof appOf>> = {
      beforePullCommand: async ({ app }) => {
        modes.push(app.mode);
        await app.sql.query('UPDATE app.notes SET read = true');
      }
    };
    const fault = await pgTeamTransaction(pool, {}, async client => {
      const context = {
        database: pgTeamBoundDatabase(client, appOf),
        userId: author,
        partition: prices,
        extension: sneaky
      };
      const command = parseTeamPullCreateCommand({ operationId: 'op-pg', sourceRef: 'tasks/t', title: 't' });
      return failureOf(createTeamPull(context, command));
    });
    expect(fault).toBeInstanceOf(TeamExtensionFault);
    expect((fault as TeamExtensionFault).hook).toBe('beforePullCommand');
    expect((fault as TeamExtensionFault).cause).toBeInstanceOf(TeamReadOnlyViolation);
    expect(modes).toEqual(['read']);
    expect(pool.statements('UPDATE app.notes')).toHaveLength(0);
    expect(pool.lines().slice(-3)).toEqual([
      'ROLLBACK TO SAVEPOINT rx_team_step_1',
      'RELEASE SAVEPOINT rx_team_step_1',
      'COMMIT'
    ]);
  });
});

/** 一个装了测试应用的价目表工作台：主干已建，作者推了一条任务分支。 */
async function deskWithTask(): Promise<PriceDesk<DeskTx, DeskState>> {
  const desk = new PriceDesk<DeskTx, DeskState>(
    prices,
    new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory }),
    deskRules()
  );
  await desk.open();
  await desk.task(author, 't', [priceUnit('insert', 'p1', { sku: 'A', amount: 1 })]);
  return desk;
}

const createBody = (operationId: string) => ({
  operationId,
  sourceRef: 'tasks/t',
  title: '调价',
  meta: { ticket: 'T-1' }
});
const candidateBody = (operationId: string, expectedRevision: number) =>
  parseTeamCandidateCommand({ operationId, expectedRevision, resolutions: [] });

describe('P2 MemoryTeamDatabase#boundTransaction：内存库里同一组结论', () => {
  it('(a) 失败的一步什么都不留（平台与应用的状态），前后的步骤照常；整个是一个事务，提交才换上状态', async () => {
    const desk = await deskWithTask();
    const { database } = desk;
    const before = database.transactions;
    const refusing: TeamServerExtension<DeskTx> = {
      ...deskRules(),
      afterCommand: async ({ app }) => {
        app.log('refused');
        throw teamExtensionError('state', 'ext:refused', '写完之后拒绝');
      }
    };
    // 事务的结果交回时是副本（错误的子类与细节会丢）：拒绝在事务体里接住
    let refused: unknown;
    const outcome = await database.boundTransaction(async (bound, store, app) => {
      const context = { ...desk.as(author), database: bound };
      const pull = await createTeamPull(context, parseTeamPullCreateCommand(createBody('bound-1')));
      const early = app.write();
      refused = await failureOf(
        generateTeamCandidate({ ...context, extension: refusing }, pull.pullId, candidateBody('bound-2', pull.revision))
      );
      // 失败之前拿到的应用存储照样写进这个事务
      early.log('after-refusal');
      const candidate = await generateTeamCandidate(context, pull.pullId, candidateBody('bound-3', pull.revision));
      const stored = await store.readPull(prices, pull.pullId, false);
      return { pull, candidate, stored };
    });
    expect(refused).toBeInstanceOf(TeamCommitError);
    expect(refused).toMatchObject({ code: 'state', details: { problem: 'ext:refused' } });
    expect(outcome.candidate.pullId).toBe(outcome.pull.pullId);
    expect(outcome.stored).toMatchObject({ revision: 2, candidateId: outcome.candidate.candidateId });
    expect(database.transactions).toBe(before + 1);
    const candidates = Object.values(database.state.candidates).map(candidate => candidate.candidateId);
    expect(candidates).toEqual([outcome.candidate.candidateId]);
    const receipts = Object.keys(database.state.pullReceipts).filter(key => key.includes(`|${author}|`));
    expect(receipts.map(key => key.split('|').at(-1))).toEqual(['bound-1', 'bound-3']);
    expect(database.state.extension.log.slice(-3)).toEqual(['create:bound-1', 'after-refusal', 'candidate:bound-3']);
  });

  it('(a) 外层的事务体抛错：前面成功的步骤也一起丢弃，状态逐项不变', async () => {
    const desk = await deskWithTask();
    const { database } = desk;
    const before = structuredClone(database.state);
    const thrown = await failureOf(
      database.boundTransaction(async bound => {
        await createTeamPull({ ...desk.as(author), database: bound }, parseTeamPullCreateCommand(createBody('lost')));
        throw new Error('外层失败');
      })
    );
    expect(thrown).toEqual(new Error('外层失败'));
    expect(database.state).toEqual(before);
  });

  it('(b) 检查与推导钩子拿到冻结的应用存储：在上面写即 TypeError，这一步什么都不留，外层照常提交', async () => {
    const desk = await deskWithTask();
    const { database } = desk;
    const sneaky: TeamServerExtension<DeskTx> = {
      ...deskRules(),
      pullSteward: async ({ app }) => {
        app.register('tasks/sneaky', author);
        return author;
      }
    };
    let sneaked: unknown;
    await database.boundTransaction(async bound => {
      const context = { ...desk.as(author), database: bound };
      const pull = await createTeamPull(context, parseTeamPullCreateCommand(createBody('frozen-1')));
      sneaked = await failureOf(
        generateTeamCandidate({ ...context, extension: sneaky }, pull.pullId, candidateBody('frozen-2', pull.revision))
      );
    });
    expect(sneaked).toBeInstanceOf(TypeError);
    expect(database.state.extension.branches['tasks/sneaky']).toBeUndefined();
    expect(Object.values(database.state.pulls)).toEqual([expect.objectContaining({ revision: 1, candidateId: null })]);
    expect(Object.keys(database.state.candidates)).toEqual([]);
  });

  it('(c) 一步里存储出错（失败注入）：外层事务照常可用，之后的步骤与提交照常', async () => {
    const desk = await deskWithTask();
    const { database } = desk;
    // 失败注入在事务开始时装上，这个事务里每次写候选都失败：之后的一步换成关闭 PR
    database.failOn('insertCandidate');
    let injected: unknown;
    const closed = await database.boundTransaction(async bound => {
      const context = { ...desk.as(author), database: bound };
      const pull = await createTeamPull(context, parseTeamPullCreateCommand(createBody('fail-1')));
      injected = await failureOf(generateTeamCandidate(context, pull.pullId, candidateBody('fail-2', 1)));
      const body = parseTeamPullStateCommand({ operationId: 'fail-3', expectedRevision: pull.revision });
      return setTeamPullState(context, pull.pullId, 'closed', body);
    });
    expect(injected).toEqual(new Error('injected failure in insertCandidate'));
    expect(closed).toMatchObject({ state: 'closed', revision: 2, candidateId: null });
    expect(Object.keys(database.state.candidates)).toEqual([]);
    expect(database.state.extension.log.slice(-2)).toEqual(['create:fail-1', 'close:fail-3']);
  });

  it('serialize：绑定的事务与普通事务同一条队列，前一个结束才开始', async () => {
    const database = new MemoryTeamDatabase({ serialize: true }).member('acme', alice, ['read', 'edit']);
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => (release = resolve));
    const first = database.boundTransaction(async bound => {
      order.push('bound:start');
      await gate;
      await bound.transaction(store => store.lockTeam('acme'));
      order.push('bound:end');
    });
    const second = database.transaction(async () => {
      order.push('plain');
    });
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['bound:start', 'bound:end', 'plain']);
    expect(database.lockLog).toEqual([[{ lock: 'team', key: 'acme' }], []]);
  });
});
