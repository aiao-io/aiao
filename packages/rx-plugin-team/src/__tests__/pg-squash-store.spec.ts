/**
 * US-336：压缩合并在 PostgreSQL 存储上的语句。用一个按语句关键字作答的桩连接钉住参数与行的对应：引用的终态（`squashed_by`）
 * 读成 `squashedBy`，压缩合并记下候选引用、把分支提交记作压进这个主干序号、把来源引用标为由这个 PR 合并。
 * SQL 本身在一次性 Supabase 栈上跑（`stack/squash.stack.spec.ts`）。
 */
import type { TeamSqlPool, TeamSqlPoolClient, TeamSqlResult } from '../server/pg-commit-store.js';
import { pgCommitDatabase } from '../server/pg-pull-store.js';
import type { TeamPullStore } from '../server/pull-store.js';

interface Sent {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** 桩连接池：每条语句按第一个命中的关键字作答。 */
class FakePool implements TeamSqlPool {
  readonly sent: Sent[] = [];
  readonly answers: [string, TeamSqlResult][] = [];

  answer(keyword: string, rows: Record<string, unknown>[]): this {
    this.answers.push([keyword, { rows, rowCount: rows.length }]);
    return this;
  }

  async connect(): Promise<TeamSqlPoolClient> {
    return {
      query: async (text, values = []) => {
        this.sent.push({ text, values });
        return this.answers.find(([keyword]) => text.includes(keyword))?.[1] ?? { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
  }

  statements(keyword: string): Sent[] {
    return this.sent.filter(statement => statement.text.includes(keyword));
  }
}

const prices = { teamId: 'acme', appId: 'prices' };
const within = <T>(pool: FakePool, work: (store: TeamPullStore) => Promise<T>) =>
  pgCommitDatabase(pool).transaction(work);

describe('引用的状态：压缩合并过的来源带合并它的 PR', () => {
  it('squashed_by 有值时读成 squashedBy；为 NULL 时不带这一项；加锁读与不加锁读是同一条语句', async () => {
    const pool = new FakePool().answer('squashed_by FROM rx_team.refs', [
      { head: 't-3', revision: '4', squashed_by: 'pull-1' }
    ]);
    const [locked, read] = await within(pool, async store => [
      await store.lockRef(prices, 'tasks/t'),
      await store.readRefState(prices, 'tasks/t')
    ]);
    expect(locked).toEqual({ head: 't-3', revision: 4, squashedBy: 'pull-1' });
    expect(read).toEqual(locked);
    expect(pool.statements('squashed_by FROM rx_team.refs').map(statement => statement.values)).toEqual([
      ['acme', 'prices', 'tasks/t'],
      ['acme', 'prices', 'tasks/t']
    ]);
    expect(pool.statements('pg_advisory_xact_lock')).toHaveLength(1);
    const open = new FakePool().answer('FROM rx_team.refs', [{ head: 'c1', revision: 2, squashed_by: null }]);
    expect(await within(open, store => store.readRefState(prices, 'tasks/x'))).toEqual({ head: 'c1', revision: 2 });
  });
});

describe('recordMerge：两种形状', () => {
  it('压缩合并：主干行带候选引用，分支提交记作压进这个序号（squashed），来源引用标为由这个 PR 合并', async () => {
    const pool = new FakePool();
    await within(pool, store =>
      store.recordMerge(prices, 'm1', ['t-1', 't-2'], { candidateId: 'c-1', pullId: 'pull-1', sourceRef: 'tasks/t' })
    );
    const inserts = pool.statements('INSERT INTO rx_team.trunk_commits');
    expect(inserts.map(statement => statement.values)).toEqual([
      ['acme', 'prices', 'm1', 'c-1'],
      ['acme', 'prices', ['t-1', 't-2'], 'm1', true]
    ]);
    expect(inserts[1].text).toMatch(/merge_seq, squashed/);
    expect(pool.statements('UPDATE rx_team.refs SET squashed_by')[0].values).toEqual([
      'acme',
      'prices',
      'tasks/t',
      'pull-1'
    ]);
  });

  it('双父合并：主干行不带候选引用，侧枝记下把它带进来的序号、不标 squashed，不碰引用', async () => {
    const pool = new FakePool();
    await within(pool, store => store.recordMerge(prices, 'm2', ['u-1']));
    expect(pool.statements('INSERT INTO rx_team.trunk_commits').map(statement => statement.values)).toEqual([
      ['acme', 'prices', 'm2', null],
      ['acme', 'prices', ['u-1'], 'm2', false]
    ]);
    expect(pool.statements('rx_team.refs')).toEqual([]);
  });
});
