/**
 * 数据 PR 在 PostgreSQL 上的存储（US-322）：用一个按语句关键字作答的桩连接钉住行与参数的对应、锁的写法与来源链的判定。
 * SQL 本身在一次性 Supabase 栈上跑（`stack/pulls.stack.spec.ts`）。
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
const chainRow = (commitId: string, parents: string[], onTrunk: boolean, seq: number | null) => ({
  commit_id: commitId,
  parent_ids: parents,
  on_trunk: onTrunk,
  mainline_seq: seq
});

describe('pgCommitDatabase：数据 PR 的读写', () => {
  it('锁团队行与成员行经定义者函数；成员按行映射', async () => {
    const pool = new FakePool()
      .answer('pull_lock', [{ ok: true }])
      .answer('pull_members', [{ user_id: 'u1', permissions: ['read', 'review'], generation: '3' }]);
    const members = await within(pool, async store => {
      expect(await store.lockTeam('acme')).toBe(true);
      return store.members('acme', ['u1', 'u2']);
    });
    expect(members).toEqual([{ userId: 'u1', permissions: ['read', 'review'], generation: 3 }]);
    expect(pool.statements('pull_members')[0].values).toEqual(['acme', ['u1', 'u2']]);
    expect(await within(new FakePool(), store => store.members('acme', []))).toEqual([]);
  });

  it('来源链：碰到第一父链上的合并提交、分区的根、侧枝，或走不到', async () => {
    const mainline = new FakePool()
      .answer('WITH RECURSIVE chain', [
        chainRow('t-2', ['t-1'], false, null),
        chainRow('t-1', ['m1'], false, null),
        chainRow('m1', ['root', 'x'], true, 4)
      ])
      .answer('c.content_fingerprint', [
        {
          commit_id: 't-1',
          parent_ids: ['m1'],
          kind: 'normal',
          message: 'a',
          author_id: 'u',
          created_at: '2026-12-18T00:00:00.000Z',
          content_fingerprint: 'f',
          units: []
        },
        {
          commit_id: 't-2',
          parent_ids: ['t-1'],
          kind: 'normal',
          message: 'b',
          author_id: 'u',
          created_at: '2026-12-18T00:00:00.000Z',
          content_fingerprint: 'f',
          units: []
        }
      ]);
    const found = await within(mainline, store => store.readTaskChain(prices, 't-2', 10));
    expect(found).toMatchObject({
      kind: 'mainline',
      base: 'm1',
      seq: 4,
      commits: [{ commitId: 't-1' }, { commitId: 't-2' }]
    });
    const root = new FakePool().answer('WITH RECURSIVE chain', [
      chainRow('t-1', ['root'], false, null),
      chainRow('root', [], false, null)
    ]);
    expect(await within(root, store => store.readTaskChain(prices, 't-1', 10))).toMatchObject({ base: 'root', seq: 0 });
    const merged = new FakePool().answer('WITH RECURSIVE chain', [
      chainRow('t-2', ['t-1'], false, null),
      chainRow('t-1', ['m'], true, null)
    ]);
    expect(await within(merged, store => store.readTaskChain(prices, 't-2', 10))).toEqual({
      kind: 'merged',
      commitId: 't-1'
    });
    const long = new FakePool().answer('WITH RECURSIVE chain', [chainRow('t-2', ['t-1'], false, null)]);
    expect(await within(long, store => store.readTaskChain(prices, 't-2', 0))).toEqual({ kind: 'too_long' });
  });

  it('同字段同值的记录：包含查询之后按规范化的 JSON 再筛一遍', async () => {
    const pool = new FakePool().answer('fields @> ANY', [
      { namespace: 'public', entity: 'Price', entity_id: 'p1', fields: { tags: ['a'] } },
      { namespace: 'public', entity: 'Price', entity_id: 'p2', fields: { tags: ['a', 'b'] } }
    ]);
    const found = await within(pool, store =>
      store.findRecords(prices, { namespace: 'public', entity: 'Price' }, 'tags', [['a']])
    );
    expect(found.map(record => record.entityId)).toEqual(['p1']);
    expect(pool.statements('fields @> ANY')[0].values).toEqual([
      'acme',
      'prices',
      'public',
      'Price',
      ['{"tags":["a"]}']
    ]);
  });

  it('改主干内容、记合并、读 PR（锁行）与发通知的语句', async () => {
    const pool = new FakePool().answer('FROM rx_team.pulls', [
      {
        pull_id: 'p',
        source_ref: 'tasks/t',
        title: 't',
        author_id: 'u',
        state: 'open',
        revision: '2',
        candidate_id: null,
        merge_commit_id: null,
        merged_by: null,
        created_at: new Date('2026-12-18T00:00:00.000Z'),
        updated_at: '2026-12-18T00:00:01.000Z'
      }
    ]);
    const pull = await within(pool, async store => {
      await store.writeRecords(
        prices,
        [{ namespace: 'public', entity: 'Price', entityId: 'p1', fields: { a: 1 } }],
        [{ namespace: 'public', entity: 'Price', entityId: 'p2' }]
      );
      await store.writeRecords(prices, [], []);
      await store.recordMerge(prices, 'm1', ['t-1']);
      await store.recordMerge(prices, 'm2', []);
      await store.announce('acme', ['refs', 'pulls'], ['main', 'p']);
      return store.readPull(prices, 'p', true);
    });
    expect(pull).toMatchObject({ pullId: 'p', revision: 2, createdAt: '2026-12-18T00:00:00.000Z' });
    expect(pool.statements('INSERT INTO rx_team.records')).toHaveLength(1);
    expect(pool.statements('DELETE FROM rx_team.records')[0].values).toEqual([
      'acme',
      'prices',
      ['public'],
      ['Price'],
      ['p2']
    ]);
    expect(pool.statements('INSERT INTO rx_team.trunk_commits')).toHaveLength(3);
    expect(pool.statements('pull_event')[0].values).toEqual(['acme', ['refs', 'pulls'], ['main', 'p']]);
    expect(pool.statements('FROM rx_team.pulls')[0].text).toContain('FOR UPDATE');
  });

  it('PR 命令的回执按调用者区分：读、写与冲突目标都带上调用者，清理按行删、不按操作 ID 删', async () => {
    const at = new Date('2026-12-18T00:00:00.000Z');
    const expired = new Date('2026-11-18T00:00:00.000Z');
    const pool = new FakePool().answer('SELECT actor_id, request_fingerprint, receipt', [
      { actor_id: 'u1', request_fingerprint: 'f', receipt: { pullId: 'p' } }
    ]);
    const read = await within(pool, async store => {
      await store.writePullReceipt(
        prices,
        'op-1',
        { actorId: 'u1', requestFingerprint: 'f', receipt: {} },
        at,
        expired
      );
      return store.readPullReceipt(prices, 'u1', 'op-1', expired);
    });
    expect(read).toEqual({ actorId: 'u1', requestFingerprint: 'f', receipt: { pullId: 'p' } });
    const [lookup] = pool.statements('SELECT actor_id, request_fingerprint, receipt');
    expect(lookup.text).toMatch(/actor_id = \$3 AND operation_id = \$4/);
    expect(lookup.values).toEqual(['acme', 'prices', 'u1', 'op-1', expired]);
    const [inserted] = pool.statements('INSERT INTO rx_team.pull_operations');
    expect(inserted.text).toContain('ON CONFLICT (team_id, app_id, actor_id, operation_id)');
    expect(inserted.values.slice(0, 4)).toEqual(['acme', 'prices', 'op-1', 'u1']);
    const [swept] = pool.statements('DELETE FROM rx_team.pull_operations');
    expect(swept.text).toContain('ctid = ANY (ARRAY(');
    expect(swept.text).not.toContain('operation_id = ANY');
  });
});
