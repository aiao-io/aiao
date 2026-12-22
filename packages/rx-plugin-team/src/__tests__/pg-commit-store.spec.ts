/**
 * PostgreSQL 存储的事务语义与行映射：用一个按语句关键字作答的桩连接。SQL 本身在一次性 Supabase 栈上跑
 * （`stack/commits.stack.spec.ts`），这里只钉住事务的开合、连接的归还、错误的换算与参数和行的对应。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamCommitStore } from '../server/commit-store.js';
import { type TeamSqlPool, type TeamSqlPoolClient, type TeamSqlResult } from '../server/pg-commit-store.js';
import { pgCommitDatabase } from '../server/pg-pull-store.js';
import { acme, alice, chainOf, rootCommit } from './commit-fixtures.js';

/** 一条记下的语句。 */
interface Sent {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** 桩连接池：每条语句按第一个命中的关键字作答，记下语句与归还方式。 */
class FakePool implements TeamSqlPool {
  readonly sent: Sent[] = [];
  readonly released: (Error | boolean | undefined)[] = [];
  readonly answers: [string, TeamSqlResult | Error][] = [];
  connectError: Error | null = null;

  /** 含 `keyword` 的语句返回 `result`（或抛出这个错误）。 */
  answer(keyword: string, result: TeamSqlResult | Error): this {
    this.answers.push([keyword, result]);
    return this;
  }

  async connect(): Promise<TeamSqlPoolClient> {
    if (this.connectError) throw this.connectError;
    return {
      query: async (text, values = []) => {
        this.sent.push({ text, values });
        const found = this.answers.find(([keyword]) => text.includes(keyword))?.[1] ?? { rows: [], rowCount: 0 };
        if (found instanceof Error) throw found;
        return found;
      },
      release: error => {
        this.released.push(error);
      }
    };
  }

  /** 含 `keyword` 的那些语句。 */
  statements(keyword: string): Sent[] {
    return this.sent.filter(statement => statement.text.includes(keyword));
  }
}

/** 带 SQLSTATE 的数据库错误（`pg` 的错误同形）。 */
const sqlError = (code: string) => Object.assign(new Error(`sqlstate ${code}`), { code });

/** 在一个事务里跑一件事，交出存储的结果。 */
const within = <T>(pool: TeamSqlPool, work: (store: TeamCommitStore) => Promise<T>) =>
  pgCommitDatabase(pool).transaction(work);

describe('pgCommitDatabase：事务与连接', () => {
  it('正常返回：BEGIN、限时、事务体、COMMIT，连接放回连接池', async () => {
    const pool = new FakePool().answer('commit_writer', { rows: [{ ok: true }], rowCount: 1 });
    expect(await within(pool, store => store.canWrite(acme, alice))).toBe(true);
    expect(pool.sent.map(statement => statement.text.split(/\s/)[0])).toEqual([
      'BEGIN',
      'SET',
      'SET',
      'SELECT',
      'COMMIT'
    ]);
    expect(pool.statements('statement_timeout')).toHaveLength(1);
    expect(pool.statements('lock_timeout')).toHaveLength(1);
    expect(pool.released).toEqual([undefined]);
  });

  it('事务体抛错：回滚、放回连接，错误原样抛出', async () => {
    const pool = new FakePool();
    const failure = new TeamCommitError('forbidden', 'no');
    await expect(within(pool, () => Promise.reject(failure))).rejects.toThrow(failure);
    expect(pool.statements('ROLLBACK')).toHaveLength(1);
    expect(pool.statements('COMMIT')).toHaveLength(0);
    expect(pool.released).toEqual([false]);
  });

  it('回滚也失败：连接已坏，销毁它不放回', async () => {
    const pool = new FakePool().answer('ROLLBACK', new Error('connection terminated'));
    await expect(within(pool, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(pool.released).toEqual([true]);
  });

  it.each([
    ...['40001', '40P01', '57014', '55P03', '25P03', '25P04'],
    ...['23505', '53300', '57P01', '57P02', '57P03', '57P05', '08006']
  ])('可重试的数据库错误 %s：换成 unavailable', async code => {
    const pool = new FakePool().answer('commit_writer', sqlError(code));
    const error: unknown = await within(pool, store => store.canWrite(acme, alice)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', details: { sqlstate: code } });
  });

  /** Supavisor 自己回的错误：FATAL、笼统的 XX000，码在消息开头的括号里。 */
  const poolerError = (message: string) => Object.assign(new Error(message), { code: 'XX000', severity: 'FATAL' });

  it.each([
    '(ECHECKOUTTIMEOUT) unable to check out connection from the pool after 5000ms in Transaction mode',
    '(ECHECKOUTRETRIES) failed to check out a connection after multiple retries',
    '(EMAXCONN) max client connections reached, limit: 200',
    '(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15',
    '(EDBHANDLEREXITED) DbHandler exited. Check logs for more information',
    '(ESUBSCRIBERETRIES) failed to subscribe to tenant after multiple retries. Terminating',
    '(EWORKERNOTFOUND) worker processes (manager/pool) not found for tenant "x"'
  ])('连接池自己的暂时性错误 %s：换成 unavailable', async message => {
    const pool = new FakePool().answer('BEGIN', poolerError(message));
    await expect(within(pool, store => store.canWrite(acme, alice))).rejects.toMatchObject({
      code: 'unavailable',
      details: { sqlstate: 'XX000' }
    });
  });

  it.each([
    'cache lookup failed for relation 12345',
    'trigger said (EMAXCONN) in passing',
    '(ESESSIONLEAK) SET is not allowed in transaction mode'
  ])('别的 XX000 %s：重试也不会好，原样抛出', async message => {
    const raw = poolerError(message);
    const pool = new FakePool().answer('commit_writer', raw);
    await expect(within(pool, store => store.canWrite(acme, alice))).rejects.toBe(raw);
  });

  it('US-334 唯一约束：平台的表（没带 schema 或 rx_team）可重试；应用的表上的原样抛出，交给扩展的 mapError', async () => {
    const unique = (schema?: string) =>
      Object.assign(new Error('duplicate key'), { code: '23505', ...(schema === undefined ? {} : { schema }) });
    for (const error of [unique(), unique('rx_team')]) {
      const pool = new FakePool().answer('commit_writer', error);
      await expect(within(pool, store => store.canWrite(acme, alice))).rejects.toMatchObject({
        code: 'unavailable',
        details: { sqlstate: '23505' }
      });
    }
    const app = unique('app');
    const pool = new FakePool().answer('commit_writer', app);
    await expect(within(pool, store => store.canWrite(acme, alice))).rejects.toBe(app);
  });

  it('其余数据库错误原样抛出（由入口按 500 上报）', async () => {
    const failure = sqlError('42P01');
    const pool = new FakePool().answer('commit_writer', failure);
    await expect(within(pool, store => store.canWrite(acme, alice))).rejects.toThrow(failure);
  });

  it('取不到连接：unavailable', async () => {
    const pool = new FakePool();
    pool.connectError = new Error('timeout exceeded when trying to connect');
    const error: unknown = await within(pool, store => store.canWrite(acme, alice)).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'unavailable' });
  });
});

/**
 * 会断开的连接池，断开时与 `pg` 的做法相同：正在执行的语句以这个错误失败，同一个错误另发 `error` 事件（没有监听者就抛出，Node 进程随之
 * 结束），此后的语句都以「is not queryable」失败。含 `keyword` 的语句执行时断开。
 */
class DroppingPool implements TeamSqlPool {
  #dropped = false;
  readonly listeners = new Set<(error: Error) => void>();
  readonly released: (Error | boolean | undefined)[] = [];

  constructor(
    readonly keyword: string,
    readonly lost: Error = new Error('Connection terminated unexpectedly')
  ) {}

  drop(): void {
    this.#dropped = true;
    if (this.listeners.size === 0) throw new Error(`Unhandled 'error' event: ${this.lost.message}`);
    for (const listener of this.listeners) listener(this.lost);
  }

  async connect(): Promise<TeamSqlPoolClient> {
    return {
      query: async text => {
        if (this.#dropped) throw new Error('Client has encountered a connection error and is not queryable');
        if (!text.includes(this.keyword)) return { rows: [], rowCount: 0 };
        this.drop();
        throw this.lost;
      },
      release: error => void this.released.push(error),
      on: (_event, listener) => this.listeners.add(listener),
      off: (_event, listener) => this.listeners.delete(listener)
    };
  }
}

describe('pgCommitDatabase：事务途中连接断开', () => {
  it.each(['BEGIN', 'commit_writer', 'COMMIT'])('执行 %s 时断开：unavailable，销毁这条连接', async keyword => {
    const pool = new DroppingPool(keyword);
    const error: unknown = await within(pool, store => store.canWrite(acme, alice)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'unavailable', details: { sqlstate: null } });
    expect(pool.released).toEqual([true]);
    expect(pool.listeners.size).toBe(0);
  });

  it('两条语句之间断开：下一条语句失败，同样是 unavailable', async () => {
    const pool = new DroppingPool('nothing');
    const work = within(pool, store => {
      pool.drop();
      return store.canWrite(acme, alice);
    });
    await expect(work).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('数据库在两条语句之间断开会话：缘由只在 error 事件里，详情照样带上它的 SQLSTATE', async () => {
    const pool = new DroppingPool('nothing', sqlError('25P03'));
    const work = within(pool, store => {
      pool.drop();
      return store.canWrite(acme, alice);
    });
    await expect(work).rejects.toMatchObject({ code: 'unavailable', details: { sqlstate: '25P03' } });
  });

  it('断开的同时事务体自己出了错：原错误照旧交出，不盖成 unavailable', async () => {
    const pool = new DroppingPool('nothing');
    const failure = new TypeError('Cannot read properties of undefined');
    const work = within(pool, () => {
      pool.drop();
      return Promise.reject(failure);
    });
    await expect(work).rejects.toBe(failure);
    expect(pool.released).toEqual([true]);
  });

  it('正常结束：不再听这条连接，放回连接池', async () => {
    const pool = new DroppingPool('nothing');
    await within(pool, store => store.canWrite(acme, alice));
    expect(pool.listeners.size).toBe(0);
    expect(pool.released).toEqual([undefined]);
  });
});

describe('pgCommitDatabase：存储的读写', () => {
  it('成员资格、回执、引用、已有提交与根：参数与行的对应', async () => {
    const pool = new FakePool()
      .answer('commit_writer', { rows: [{ ok: false }], rowCount: 1 })
      .answer('FROM rx_team.commit_operations', {
        rows: [
          { actor_id: alice, request_fingerprint: 'f', receipt: { ref: 'main', head: 'c1', revision: 2, created: 1 } }
        ],
        rowCount: 1
      })
      .answer('FROM rx_team.refs', { rows: [{ head: 'c1', revision: '2' }], rowCount: 1 })
      .answer('content_fingerprint FROM', { rows: [{ commit_id: 'c1', content_fingerprint: 'f1' }], rowCount: 1 })
      .answer('cardinality(parent_ids) = 0', { rows: [{ commit_id: 'root' }], rowCount: 1 });
    const notBefore = new Date('2026-12-01T00:00:00.000Z');
    const results = await within(pool, async store => ({
      canWrite: await store.canWrite(acme, alice),
      receipt: await store.readReceipt(acme, 'op-1', notBefore),
      ref: await store.lockRef(acme, 'main'),
      commits: await store.readCommits(acme, ['c1', 'c2']),
      root: await store.lockRoot(acme)
    }));
    expect(results).toEqual({
      canWrite: false,
      receipt: {
        actorId: alice,
        requestFingerprint: 'f',
        receipt: { ref: 'main', head: 'c1', revision: 2, created: 1 }
      },
      ref: { head: 'c1', revision: 2 },
      commits: [{ commitId: 'c1', contentFingerprint: 'f1' }],
      root: 'root'
    });
    expect(pool.statements('commit_writer')[0].values).toEqual(['acme', alice]);
    expect(pool.statements('FROM rx_team.commit_operations')[0].values).toEqual(['acme', 'notes', 'op-1', notBefore]);
    expect(pool.statements('pg_advisory_xact_lock').map(statement => statement.values)).toEqual([
      ['rx_team/ref/acme/notes/main'],
      ['rx_team/root/acme/notes']
    ]);
    expect(pool.statements('content_fingerprint FROM')[0].values).toEqual(['acme', 'notes', ['c1', 'c2']]);
  });

  it('没有回执、引用与根：都是 null', async () => {
    const pool = new FakePool();
    const results = await within(pool, async store => [
      await store.readReceipt(acme, 'op', new Date(0)),
      await store.lockRef(acme, 'main'),
      await store.lockRoot(acme)
    ]);
    expect(results).toEqual([null, null, null]);
  });

  it('写入提交：提交与单元各一条语句，父先于子，单元按批次里的位置编号', async () => {
    const pool = new FakePool();
    const commits = [rootCommit(), ...chainOf('root', alice, 2, 'c')];
    await within(pool, store => store.insertCommits(acme, commits, alice));
    const [inserted] = pool.statements('INSERT INTO rx_team.commits');
    expect(inserted.values.slice(0, 3)).toEqual(['acme', 'notes', alice]);
    expect(JSON.parse(String(inserted.values[3]))).toEqual(
      commits.map(commit => ({
        commit_id: commit.commitId,
        parent_ids: commit.parentIds,
        kind: commit.kind,
        message: commit.message,
        author_id: commit.authorId,
        created_at: commit.createdAt.toISOString(),
        content_fingerprint: commit.contentFingerprint
      }))
    );
    const [units] = pool.statements('INSERT INTO rx_team.commit_changes');
    expect(JSON.parse(String(units.values[2]))).toEqual(
      commits.slice(1).map(commit => ({
        commit_id: commit.commitId,
        sequence: 0,
        unit_id: commit.units[0].unitId,
        transaction_id: null,
        namespace: 'public',
        entity: 'Note',
        entity_id: commit.units[0].entityId,
        operation: 'insert',
        patch: commit.units[0].patch,
        inverse_patch: null,
        origin: 'local'
      }))
    );
  });

  it('没有新提交：不发语句；只有根：不写单元', async () => {
    const pool = new FakePool();
    await within(pool, async store => {
      await store.insertCommits(acme, [], alice);
      await store.insertCommits(acme, [rootCommit()], alice);
    });
    expect(pool.statements('INSERT INTO rx_team.commits')).toHaveLength(1);
    expect(pool.statements('INSERT INTO rx_team.commit_changes')).toHaveLength(0);
  });

  it('推进引用：新建为修订号 1；已有的按头与修订号比较交换，没换上就抛', async () => {
    const pool = new FakePool().answer('UPDATE rx_team.refs', { rows: [{ revision: '3' }], rowCount: 1 });
    const revisions = await within(pool, async store => [
      await store.writeRef(acme, 'main', 'c1', null, alice),
      await store.writeRef(acme, 'main', 'c2', { head: 'c1', revision: 2 }, alice)
    ]);
    expect(revisions).toEqual([1, 3]);
    expect(pool.statements('INSERT INTO rx_team.refs')[0].values).toEqual(['acme', 'notes', 'main', 'c1', alice]);
    expect(pool.statements('UPDATE rx_team.refs')[0].values).toEqual(['acme', 'notes', 'main', 'c2', alice, 'c1', 2]);
    const stale = new FakePool();
    await expect(
      within(stale, store => store.writeRef(acme, 'main', 'c2', { head: 'c1', revision: 2 }, alice))
    ).rejects.toThrow('moved');
  });

  it('回执：写入（过期的同 ID 被覆盖）与有界清理', async () => {
    const pool = new FakePool();
    const at = new Date('2026-12-18T00:00:00.000Z');
    const receipt = { ref: 'main', head: 'c1', revision: 1, created: 1 };
    await within(pool, async store => {
      await store.writeReceipt(acme, 'op-1', { actorId: alice, requestFingerprint: 'f', receipt }, at);
      await store.sweepReceipts(acme, at);
    });
    const [written] = pool.statements('INSERT INTO rx_team.commit_operations');
    expect(written.text).toContain('ON CONFLICT');
    expect(written.values).toEqual(['acme', 'notes', 'op-1', alice, 'f', JSON.stringify(receipt), at]);
    const [swept] = pool.statements('DELETE FROM rx_team.commit_operations');
    expect(swept.text).toContain('SKIP LOCKED');
    expect(swept.values).toEqual(['acme', 'notes', at, 100]);
  });

  it('US-343 上传之后的通知：经 rx_team.commit_event()（不锁团队行），参数是团队与引用名', async () => {
    const pool = new FakePool();
    await within(pool, store => store.announceRef('acme', 'tasks/x'));
    expect(pool.sent.slice(3, -1)).toEqual([
      { text: 'SELECT rx_team.commit_event($1, $2)', values: ['acme', 'tasks/x'] }
    ]);
  });
});
