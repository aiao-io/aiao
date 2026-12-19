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
const within = <T>(pool: FakePool, work: (store: TeamCommitStore) => Promise<T>) =>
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

  it.each(['40001', '40P01', '57014', '55P03', '23505', '53300', '57P01', '08006'])(
    '可重试的数据库错误 %s：换成 unavailable',
    async code => {
      const pool = new FakePool().answer('commit_writer', sqlError(code));
      const error: unknown = await within(pool, store => store.canWrite(acme, alice)).catch(
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(TeamCommitError);
      expect(error).toMatchObject({ code: 'unavailable', details: { sqlstate: code } });
    }
  );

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
