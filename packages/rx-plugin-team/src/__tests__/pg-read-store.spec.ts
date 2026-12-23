/**
 * US-342 的只读查询在 PostgreSQL 存储上的读法：用一个按语句关键字作答的桩连接钉住参数的顺序、筛选不给时传 `null`、行的映射与
 * 「走到共同起点」的判定。SQL 本身在一次性 Supabase 栈上跑（`stack/reads.stack.spec.ts`）。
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

const pullRow = {
  pull_id: 'p1',
  source_ref: 'tasks/a',
  title: 'a',
  author_id: 'u1',
  state: 'open',
  revision: '2',
  candidate_id: null,
  merge_commit_id: null,
  merged_by: null,
  created_at: new Date('2026-12-18T10:00:00.000Z'),
  updated_at: new Date('2026-12-18T11:00:00.000Z'),
  auto_merge_by: null,
  auto_merge_generation: null,
  auto_merge_source: null,
  auto_merge_at: null
};

describe('pgCommitDatabase：只读查询的读法（US-342）', () => {
  it('PR 列表：筛选与游标按位置传参，不给的传 null；按 (updated_at, pull_id 字节序) 倒序的键集翻页', async () => {
    const pool = new FakePool().answer('FROM rx_team.pulls', [pullRow]);
    const pulls = await within(pool, async store => {
      await store.pagePulls(prices, {}, null, 51);
      return store.pagePulls(
        prices,
        { state: 'open', authorId: 'u1', sourceRef: 'tasks/a' },
        { updatedAt: '2026-12-18T12:00:00.000Z', pullId: 'p9' },
        3
      );
    });
    expect(pulls).toEqual([
      {
        pullId: 'p1',
        sourceRef: 'tasks/a',
        title: 'a',
        authorId: 'u1',
        state: 'open',
        revision: 2,
        candidateId: null,
        mergeCommitId: null,
        mergedBy: null,
        autoMerge: null,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T11:00:00.000Z'
      }
    ]);
    const [first, second] = pool.statements('FROM rx_team.pulls');
    expect(first.values).toEqual(['acme', 'prices', null, null, null, null, null, 51]);
    expect(second.values).toEqual(['acme', 'prices', 'open', 'u1', 'tasks/a', '2026-12-18T12:00:00.000Z', 'p9', 3]);
    expect(first.text).toContain('(updated_at, pull_id COLLATE "C") < ($6::timestamptz, $7::text COLLATE "C")');
    expect(first.text).toContain('ORDER BY updated_at DESC, pull_id COLLATE "C" DESC');
  });

  it('审计页：类别、PR、时间与序号按位置传参，行映射成审计记录（时刻是 ISO 8601）', async () => {
    const pool = new FakePool().answer('FROM rx_team.audit', [
      {
        seq: '7',
        kind: 'merge',
        pull_id: 'p1',
        candidate_id: 'c1',
        commit_id: 'm1',
        actor_id: 'u2',
        details: { base: 'root' },
        created_at: new Date('2026-12-18T12:00:00.000Z')
      }
    ]);
    const entries = await within(pool, async store => {
      await store.pageAudit(prices, {}, null, 101);
      return store.pageAudit(
        prices,
        { kinds: ['merge', 'dismiss'], pullId: 'p1', from: '2026-12-01T00:00:00.000Z', to: '2026-12-31T00:00:00.000Z' },
        9,
        2
      );
    });
    expect(entries).toEqual([
      {
        seq: 7,
        kind: 'merge',
        pullId: 'p1',
        candidateId: 'c1',
        commitId: 'm1',
        actorId: 'u2',
        details: { base: 'root' },
        createdAt: '2026-12-18T12:00:00.000Z'
      }
    ]);
    const [first, second] = pool.statements('FROM rx_team.audit');
    expect(first.values).toEqual(['acme', 'prices', null, null, null, null, null, 101]);
    expect(second.values).toEqual([
      'acme',
      'prices',
      ['merge', 'dismiss'],
      'p1',
      '2026-12-01T00:00:00.000Z',
      '2026-12-31T00:00:00.000Z',
      9,
      2
    ]);
    expect(first.text).toContain('ORDER BY seq DESC');
  });

  it('走到共同起点：交回起点的主干序号（分区的根为 0）与之后的提交（父先于子）；走不到或起点不在第一父链上为 null', async () => {
    const chain = (rows: Record<string, unknown>[]) =>
      new FakePool().answer('AS parents', rows).answer('c.content_fingerprint', [
        {
          commit_id: 't-1',
          parent_ids: ['m1'],
          kind: 'normal',
          message: 't-1',
          author_id: 'u1',
          created_at: new Date('2026-12-18T10:00:00.000Z'),
          content_fingerprint: 'f1',
          units: []
        },
        {
          commit_id: 't-2',
          parent_ids: ['t-1'],
          kind: 'normal',
          message: 't-2',
          author_id: 'u2',
          created_at: new Date('2026-12-18T10:00:00.000Z'),
          content_fingerprint: 'f2',
          units: []
        }
      ]);
    const merged = chain([
      { commit_id: 't-2', parents: 1, mainline_seq: null },
      { commit_id: 't-1', parents: 1, mainline_seq: null },
      { commit_id: 'm1', parents: 2, mainline_seq: '4' }
    ]);
    expect(await within(merged, store => store.readChainTo(prices, 't-2', 'm1', 10_000))).toEqual({
      seq: 4,
      commits: [
        { commitId: 't-1', parentIds: ['m1'], authorId: 'u1', units: [] },
        { commitId: 't-2', parentIds: ['t-1'], authorId: 'u2', units: [] }
      ]
    });
    expect(merged.statements('AS parents')[0].values).toEqual(['acme', 'prices', 't-2', 'm1', 10_000]);
    expect(merged.statements('c.content_fingerprint')[0].values).toEqual(['acme', 'prices', ['t-1', 't-2']]);
    const root = chain([
      { commit_id: 't-1', parents: 1, mainline_seq: null },
      { commit_id: 'root', parents: 0, mainline_seq: null }
    ]);
    expect((await within(root, store => store.readChainTo(prices, 't-1', 'root', 5)))?.seq).toBe(0);
    const short = chain([{ commit_id: 't-2', parents: 1, mainline_seq: null }]);
    expect(await within(short, store => store.readChainTo(prices, 't-2', 'm1', 1))).toBeNull();
    const side = chain([
      { commit_id: 't-2', parents: 1, mainline_seq: null },
      { commit_id: 's1', parents: 1, mainline_seq: null }
    ]);
    expect(await within(side, store => store.readChainTo(prices, 't-2', 's1', 5))).toBeNull();
  });

  it('登记过的 schema 版本：按分区与版本读，没有为 null', async () => {
    const schema = { version: 2, entities: [] };
    const pool = new FakePool().answer('FROM rx_team.schema_versions', [{ schema }]);
    expect(await within(pool, store => store.readSchemaVersion(prices, 2))).toEqual(schema);
    expect(pool.statements('FROM rx_team.schema_versions')[0].values).toEqual(['acme', 'prices', 2]);
    expect(await within(new FakePool(), store => store.readSchemaVersion(prices, 3))).toBeNull();
  });
});
