/**
 * 数据 PR 在 PostgreSQL 上的存储（US-322）：用一个按语句关键字作答的桩连接钉住行与参数的对应、锁的写法与来源链的判定。
 * SQL 本身在一次性 Supabase 栈上跑（`stack/pulls.stack.spec.ts`）。
 */
import type { TeamPull } from '../pull-protocol.js';
import {
  pgTeamTransaction,
  TeamReadOnlyViolation,
  type TeamSqlExecutor,
  type TeamSqlPool,
  type TeamSqlPoolClient,
  type TeamSqlResult
} from '../server/pg-commit-store.js';
import { pgCommitDatabase, pgTeamBoundDatabase, pgTeamDatabase, pgTeamStore } from '../server/pg-pull-store.js';
import { computeTeamCandidate } from '../server/pull-candidate.js';
import { transitionTeamPull } from '../server/pull-engine.js';
import { parseTeamPullTransitionCommand } from '../server/pull-parse.js';
import type { TeamAppMode, TeamPullStore } from '../server/pull-store.js';
import { teamPullStatus } from '../server/pull-view.js';
import { priceSchema } from './pull-fixtures.js';

interface Sent {
  readonly text: string;
  readonly values: readonly unknown[];
}

/** 桩连接池：每条语句按第一个命中的关键字作答。 */
class FakePool implements TeamSqlPool {
  readonly sent: Sent[] = [];
  readonly answers: [string, TeamSqlResult][] = [];
  readonly clients: TeamSqlPoolClient[] = [];

  answer(keyword: string, rows: Record<string, unknown>[]): this {
    this.answers.push([keyword, { rows, rowCount: rows.length }]);
    return this;
  }

  async connect(): Promise<TeamSqlPoolClient> {
    const client: TeamSqlPoolClient = {
      query: async (text, values = []) => {
        this.sent.push({ text, values });
        return this.answers.find(([keyword]) => text.includes(keyword))?.[1] ?? { rows: [], rowCount: 0 };
      },
      release: () => undefined
    };
    this.clients.push(client);
    return client;
  }

  statements(keyword: string): Sent[] {
    return this.sent.filter(statement => statement.text.includes(keyword));
  }
}

const prices = { teamId: 'acme', appId: 'prices' };
/** 一个打开着的 PR。 */
const pullShape: TeamPull = {
  pullId: 'p',
  sourceRef: 'tasks/t',
  title: 't',
  authorId: 'u1',
  state: 'open',
  revision: 2,
  candidateId: null,
  mergeCommitId: null,
  mergedBy: null,
  autoMerge: null,
  createdAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z'
};
const within = <T>(pool: FakePool, work: (store: TeamPullStore) => Promise<T>) =>
  pgCommitDatabase(pool).transaction(work);
/** 来源链上的一行；没到终点的提交带作者与变更单元（这里都没有单元），终点的单元不读。 */
const chainRow = (commitId: string, parents: string[], onTrunk: boolean, seq: number | null) => ({
  commit_id: commitId,
  author_id: 'u',
  units: onTrunk || parents.length === 0 ? null : [],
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
    const mainline = new FakePool().answer('WITH RECURSIVE chain', [
      chainRow('t-2', ['t-1'], false, null),
      chainRow('t-1', ['m1'], false, null),
      chainRow('m1', ['root', 'x'], true, 4)
    ]);
    const found = await within(mainline, store => store.readTaskChain(prices, 't-2', 10));
    expect(found).toMatchObject({
      kind: 'mainline',
      base: 'm1',
      seq: 4,
      commits: [{ commitId: 't-1' }, { commitId: 't-2' }]
    });
    // 链与链上提交的变更单元一条语句读完：两者因此出自同一个快照
    expect(mainline.sent.slice(3, -1)).toHaveLength(1);
    expect(found).toMatchObject({
      commits: [
        { parentIds: ['m1'], authorId: 'u', units: [] },
        { parentIds: ['t-1'], authorId: 'u', units: [] }
      ]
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

  it('主干在共同起点之后的合并：序号与变更单元一条语句读完，按序号排', async () => {
    const pool = new FakePool().answer('mainline_seq >', [
      { commit_id: 'm2', mainline_seq: '2', units: [] },
      { commit_id: 'm3', mainline_seq: '3', units: [{ unitId: 'x' }] }
    ]);
    expect(await within(pool, store => store.readMainlineAfter(prices, 1))).toEqual([
      { commitId: 'm2', seq: 2, units: [] },
      { commitId: 'm3', seq: 3, units: [{ unitId: 'x' }] }
    ]);
    expect(pool.sent.slice(3, -1)).toHaveLength(1);
    expect(pool.sent[3].text).toContain('ORDER BY t.mainline_seq');
    expect(pool.sent[3].values).toEqual(['acme', 'prices', 1]);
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

  it('US-340 按类型查同值：布尔把 0 / 1 与 false / true 一起查，日期另按前后一天的日期前缀查，再按规范化的取值筛', async () => {
    const entity = { namespace: 'public', entity: 'Price' };
    const row = (entityId: string, fields: Record<string, unknown>) => ({
      namespace: 'public',
      entity: 'Price',
      entity_id: entityId,
      fields
    });
    const flags = new FakePool().answer('fields @> ANY', [row('p1', { featured: 1 }), row('p2', { featured: false })]);
    const featured = await within(flags, store => store.findRecords(prices, entity, 'featured', [true], 'boolean'));
    expect(featured.map(record => record.entityId)).toEqual(['p1']);
    const [flagged] = flags.statements('fields @> ANY');
    expect(flagged.text).not.toContain('left(');
    expect(flagged.values).toEqual(['acme', 'prices', 'public', 'Price', ['{"featured":true}', '{"featured":1}']]);

    const dates = new FakePool().answer('fields @> ANY', [
      row('p3', { launch: '2026-12-18T08:00:00+08:00' }),
      row('p4', { launch: '2026-12-18T08:00:00' }),
      row('p5', { launch: '2026-12-19' })
    ]);
    const launch = await within(dates, store => store.findRecords(prices, entity, 'launch', ['2026-12-18'], 'date'));
    expect(launch.map(record => record.entityId)).toEqual(['p3']);
    const [dated] = dates.statements('fields @> ANY');
    expect(dated.text).toContain('left(fields ->> $6::text, 10) = ANY ($7::text[])');
    expect(dated.values).toEqual([
      'acme',
      'prices',
      'public',
      'Price',
      ['{"launch":"2026-12-18"}'],
      'launch',
      ['2026-12-17', '2026-12-18', '2026-12-19']
    ]);
    const plain = new FakePool();
    await within(plain, store => store.findRecords(prices, entity, 'sku', ['A'], 'string'));
    expect(plain.statements('fields @> ANY')[0].values).toEqual(['acme', 'prices', 'public', 'Price', ['{"sku":"A"}']]);
  });

  it('要找的取值多到走不成索引时按相等查：每行只查一次哈希表，不再拿整组取值逐个做包含（ADMIN-US-262 的 Edge 预算）', async () => {
    const entity = { namespace: 'public', entity: 'Price' };
    const skus = Array.from({ length: 33 }, (_, index) => `S-${index}`);
    const stored = (entityId: string, sku: unknown) => ({ ...entity, entity_id: entityId, fields: { sku } });
    const many = new FakePool().answer('fields -> $6::text = ANY', [stored('p1', 'S-3'), stored('p2', 'S-4')]);
    const found = await within(many, store => store.findRecords(prices, entity, 'sku', skus));
    expect(found.map(record => record.entityId)).toEqual(['p1', 'p2']);
    expect(many.statements('fields @>')).toEqual([]);
    const [asked] = many.statements('FROM rx_team.records');
    expect(asked.values).toEqual(['acme', 'prices', 'public', 'Price', skus.map(sku => JSON.stringify(sku)), 'sku']);

    // 日期另按前缀取候选，也只查哈希表；取回来的照样按规范化的取值筛
    const days = Array.from({ length: 33 }, (_, index) => new Date(Date.UTC(2026, 0, index + 1)).toISOString());
    const dates = new FakePool().answer('left(fields ->> $6::text, 10) = ANY ($7::text[])', [
      { ...entity, entity_id: 'p3', fields: { launch: '2026-01-01T08:00:00+08:00' } },
      { ...entity, entity_id: 'p4', fields: { launch: '2026-01-01T08:00:00' } }
    ]);
    const launched = await within(dates, store => store.findRecords(prices, entity, 'launch', days, 'date'));
    expect(launched.map(record => record.entityId)).toEqual(['p3']);
    expect(dates.statements('fields @>')).toEqual([]);

    // 三十二个以内照旧按包含走 `records_fields` 索引：只改了几条的分支不扫整个实体；重复的取值只算一个
    const few = new FakePool();
    await within(few, store => store.findRecords(prices, entity, 'sku', [...skus.slice(0, 32), ...skus.slice(0, 32)]));
    expect(few.statements('fields @> ANY')[0].values[4]).toHaveLength(32);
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
    // US-334：PR 行用 FOR NO KEY UPDATE——PR 命令之间照样互斥，又不挡应用的表经外键对 PR 行取的 KEY SHARE
    expect(pool.statements('FROM rx_team.pulls')[0].text).toMatch(/FOR NO KEY UPDATE$/);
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

describe('平台的一步里锁住的 PR 行只读一次', () => {
  const row = (fields: Record<string, unknown> = {}) => ({
    pull_id: 'p',
    source_ref: 'tasks/t',
    title: 't',
    author_id: 'u1',
    state: 'open',
    revision: '2',
    candidate_id: null,
    merge_commit_id: null,
    merged_by: null,
    created_at: '2026-12-18T00:00:00.000Z',
    updated_at: '2026-12-18T00:00:00.000Z',
    ...fields
  });
  const locks = (pool: FakePool) => pool.statements('FROM rx_team.pulls');
  /** 锁住读一次；这里的 PR 都在。 */
  const locked = async (store: TeamPullStore, pullId = 'p') => {
    const pull = await store.readPull(prices, pullId, true);
    if (pull === null) throw new Error(`pull ${pullId} is missing`);
    return pull;
  };

  it('再读用第一次锁住的那一行，每次交出新的一份；没锁过的照常发语句，不存在的不记', async () => {
    const pool = new FakePool().answer('FROM rx_team.pulls', [row()]);
    await within(pool, async store => {
      await store.readPull(prices, 'p', false);
      const first = await locked(store);
      Object.assign(first, { title: '改了这一份' });
      expect(await locked(store)).toMatchObject({ title: 't', revision: 2 });
    });
    expect(locks(pool).map(({ text }) => text.endsWith('FOR NO KEY UPDATE'))).toEqual([false, true]);
    const empty = new FakePool();
    await within(empty, async store => {
      expect(await store.readPull(prices, 'p', true)).toBeNull();
      expect(await store.readPull(prices, 'p', true)).toBeNull();
    });
    expect(locks(empty)).toHaveLength(2);
  });

  it('自己新建与改过的行由写入的那条语句交回：之后锁住读到的就是写下的样子', async () => {
    const pool = new FakePool()
      .answer('INSERT INTO rx_team.pulls', [row({ revision: '1' })])
      .answer('UPDATE rx_team.pulls', [row({ revision: '2', candidate_id: 'c-1' })]);
    await within(pool, async store => {
      const pull = await locked(store).catch(() => null);
      expect(pull).toBeNull();
      const created = { ...pullShape, revision: 1 };
      await store.insertPull(prices, created);
      expect(await locked(store)).toMatchObject({ revision: 1, candidateId: null });
      await store.updatePull(prices, { ...created, revision: 2, candidateId: 'c-1' });
      expect(await locked(store)).toMatchObject({ revision: 2, candidateId: 'c-1' });
    });
    expect(locks(pool)).toHaveLength(1);
    for (const keyword of ['INSERT INTO rx_team.pulls', 'UPDATE rx_team.pulls'])
      expect(pool.statements(keyword)[0].text).toMatch(/RETURNING pull_id/);
  });

  it('不跨事务、不跨步，嵌套的一步执行过之后重读；应用自己拿的 pgTeamStore 每次都发语句', async () => {
    const pool = new FakePool().answer('FROM rx_team.pulls', [row()]);
    const database = pgCommitDatabase(pool);
    await database.transaction(store => locked(store));
    await database.transaction(store => locked(store));
    expect(locks(pool)).toHaveLength(2);
    const held = new FakePool().answer('FROM rx_team.pulls', [row()]);
    await pgTeamTransaction(held, {}, async client => {
      const bound = pgTeamBoundDatabase(client, () => undefined);
      await bound.transaction(store => locked(store));
      await bound.transaction(store => locked(store));
      expect(locks(held)).toHaveLength(2);
      await bound.transaction(async store => {
        await locked(store);
        await bound.transaction(inner => locked(inner));
        await locked(store);
      });
      expect(locks(held)).toHaveLength(5);
      const own = pgTeamStore(client);
      await locked(own);
      await locked(own);
      expect(locks(held)).toHaveLength(7);
    });
  });
});

describe('同一拍里发出的几次只读查询', () => {
  /** 平台的一步里除去开头三条与收尾一条之外发出的语句。 */
  const reads = (pool: FakePool) => pool.sent.slice(3, -1);
  const created = '2026-12-18T00:00:00.123456+00:00';
  const candidateRow = {
    ...{ candidate_id: 'c-1', pull_id: 'p', base: 'root', source: 't-1', target: 'root', resolutions: [] },
    ...{ conflicts: [], summary: { inserted: 1, updated: 0, deleted: 0 }, digest: 'd', findings: [] },
    ...{ schema_version: 1, policy_revision: 1, approval_base: 'c-1', source_authors: ['u1'], created_by: 'u1' },
    created_at: created
  };
  const reviewRow = {
    ...{ seq: 7, reviewer_id: 'r', verdict: 'approve', candidate_id: 'c-1', generation: 1 },
    ...{ dismissed_reviewer_id: null, reason: '', created_at: created }
  };

  it('几个引用头合成一条语句，各得其所，没有的是 null；单独的一次照旧', async () => {
    const pool = new FakePool()
      .answer('AS r1', [{ r0: [{ head: 't-1' }], r1: [{ head: 'root' }], r2: [] }])
      .answer('SELECT head FROM rx_team.refs', [{ head: 'root' }]);
    const read = await within(pool, async store => [
      await Promise.all(['tasks/t', 'main', 'gone'].map(ref => store.readHead(prices, ref))),
      await store.readHead(prices, 'main')
    ]);
    expect(read).toEqual([['t-1', 'root', null], 'root']);
    const [together, alone, ...rest] = reads(pool);
    expect(rest).toEqual([]);
    expect(together.values).toEqual(['acme', 'prices', 'tasks/t', 'acme', 'prices', 'main', 'acme', 'prices', 'gone']);
    // 各条语句的参数接着编号
    expect(together.text.match(/ref = \$\d+/g)).toEqual(['ref = $3', 'ref = $6', 'ref = $9']);
    expect(alone).toEqual({
      text: 'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      values: ['acme', 'prices', 'main']
    });
  });

  it('不同的查询也合成一条，交回的与单独查的相同：时刻由 JSON 里的文本还原', async () => {
    const pullRow = {
      ...{ pull_id: 'p', source_ref: 'tasks/t', title: 't', author_id: 'u1', state: 'open', revision: 2 },
      ...{ candidate_id: null, merge_commit_id: null, merged_by: null, created_at: created, updated_at: created },
      ...{ auto_merge_by: null, auto_merge_generation: null, auto_merge_source: null, auto_merge_at: null },
      ...{ description: '', draft: false }
    };
    const single = new FakePool()
      .answer('rx_team.candidates', [{ ...candidateRow, created_at: new Date(created) }])
      .answer('rx_team.reviews', [{ ...reviewRow, seq: '7', created_at: new Date(created) }])
      .answer('rx_team.pulls', [{ ...pullRow, created_at: new Date(created), updated_at: new Date(created) }]);
    const together = new FakePool().answer('AS r3', [{ r0: [candidateRow], r1: [reviewRow], r2: [pullRow], r3: [] }]);
    const wanted = [
      (store: TeamPullStore) => store.readCandidates(prices, ['gone', 'c-1']),
      (store: TeamPullStore) => store.readReviews(prices, 'p'),
      (store: TeamPullStore) => store.openPullOf(prices, 'tasks/t'),
      (store: TeamPullStore) => store.readPull(prices, 'taken', false)
    ];
    const one = await within(single, async store => {
      const found: unknown[] = [];
      for (const read of wanted.slice(0, 3)) found.push(await read(store));
      return found;
    });
    const all = await within(together, store => Promise.all(wanted.map(read => read(store))));
    expect(all).toEqual([...one, null]);
    expect(one[1]).toEqual([expect.objectContaining({ seq: 7, createdAt: '2026-12-18T00:00:00.123Z' })]);
    expect([reads(single).length, reads(together).length]).toEqual([3, 1]);
  });

  it('按字段取值查的几次各按自己的字段与取值类型筛；没有取值的不发', async () => {
    const row = (entity: string, id: string, fields: object) => ({
      namespace: 'public',
      entity,
      entity_id: id,
      fields
    });
    const pool = new FakePool().answer('AS r2', [
      {
        r0: [row('Price', 'p-1', { sku: 'A' })],
        r1: [row('Price', 'p-2', { launch: '2026-12-18T00:00:00Z' }), row('Price', 'p-3', { launch: '2026-12-19' })],
        r2: [row('Order', 'o-1', { price: 'p-1' })]
      }
    ]);
    const [price, order] = ['Price', 'Order'].map(entity => ({ namespace: 'public', entity }));
    const found = await within(pool, store =>
      Promise.all([
        store.findRecords(prices, price, 'sku', ['A'], 'string'),
        store.findRecords(prices, price, 'launch', ['2026-12-18'], 'date'),
        store.findRecords(prices, order, 'price', ['p-1', 'p-9']),
        store.findRecords(prices, order, 'price', [])
      ])
    );
    expect(found.map(records => records.map(record => record.entityId))).toEqual([['p-1'], ['p-2'], ['o-1'], []]);
    const [sent, ...rest] = reads(pool);
    expect(rest).toEqual([]);
    expect(sent.values.slice(0, 5)).toEqual(['acme', 'prices', 'public', 'Price', ['{"sku":"A"}']]);
    expect(sent.values.slice(-5)).toEqual([
      'acme',
      'prices',
      'public',
      'Order',
      ['{"price":"p-1"}', '{"price":"p-9"}']
    ]);
  });

  it('失败时每一次都得到那个错误；取锁的读不与别的合', async () => {
    const failure = new Error('broken');
    const store = pgTeamStore({ query: () => Promise.reject(failure) });
    const settled = await Promise.allSettled(['a', 'b'].map(ref => store.readHead(prices, ref)));
    expect(settled).toEqual(Array.from({ length: 2 }, () => ({ status: 'rejected', reason: failure })));
    const pool = new FakePool();
    await within(pool, held => Promise.all([held.readPull(prices, 'p', true), held.readHead(prices, 'main')]));
    expect(reads(pool).map(({ text }) => text.endsWith('FOR NO KEY UPDATE'))).toEqual([true, false]);
  });

  it('推导 PR 的状态：候选、两个头与审核记录一条语句读完，成员行随后才锁', async () => {
    const pool = new FakePool().answer('AS r3', [
      { r0: [candidateRow], r1: [{ head: 't-1' }], r2: [{ head: 'root' }], r3: [reviewRow] }
    ]);
    const policy = { stages: [], keepApprovals: false };
    const workbench = { trunk: 'main', schema: priceSchema, policy, policyRevision: 1 };
    const status = await within(pool, store =>
      teamPullStatus(store, { partition: prices }, workbench, { ...pullShape, candidateId: 'c-1' })
    );
    expect([status.candidate?.candidateId, status.current, status.reviews.length]).toEqual(['c-1', true, 1]);
    expect(reads(pool).map(({ text }) => text.includes('rx_team.pull_members'))).toEqual([false, true]);
  });

  it('同时发出的几次各看自己的取值多不多：多到走不成索引的那一次按相等查，别的照旧按包含查', async () => {
    const skus = Array.from({ length: 33 }, (_, index) => `S-${index}`);
    const pool = new FakePool().answer('AS r1', [
      {
        r0: [{ namespace: 'public', entity: 'Price', entity_id: 'p-1', fields: { sku: 'S-3' } }],
        r1: [{ namespace: 'public', entity: 'Order', entity_id: 'o-1', fields: { price: 'p-1' } }]
      }
    ]);
    const [price, order] = ['Price', 'Order'].map(entity => ({ namespace: 'public', entity }));
    const found = await within(pool, store =>
      Promise.all([
        store.findRecords(prices, price, 'sku', skus, 'string'),
        store.findRecords(prices, order, 'price', ['p-1'])
      ])
    );
    expect(found.map(records => records.map(record => record.entityId))).toEqual([['p-1'], ['o-1']]);
    const [sent] = reads(pool);
    const [many, few] = sent.text.split('AS r0');
    expect(many).toContain('fields -> $6::text = ANY ($5::jsonb[])');
    expect(few).toContain('fields @> ANY ($11::jsonb[])');
    expect(sent.values.slice(2, 6)).toEqual(['public', 'Price', skus.map(sku => JSON.stringify(sku)), 'sku']);
    expect(sent.values.slice(6)).toEqual(['acme', 'prices', 'public', 'Order', ['{"price":"p-1"}']]);
  });

  it('算候选：共同起点之后的合并与来源改到的记录一条语句读完；只有主干改到的记录随后另读', async () => {
    const unit = (operation: 'insert' | 'update', entityId: string, patch: object, inversePatch: object | null) => ({
      ...{ unitId: `u-${entityId}`, transactionId: null, namespace: 'public', entity: 'Price', entityId },
      ...{ operation, patch, inversePatch, origin: 'local' }
    });
    const stored = (id: string, amount: number) => ({
      ...{ namespace: 'public', entity: 'Price', entity_id: id },
      fields: { id, sku: id, amount }
    });
    const chain = [
      { ...chainRow('t-1', ['root'], false, null), units: [unit('update', 'p1', { amount: 2 }, { amount: 1 })] },
      chainRow('root', [], false, null)
    ];
    const merge = (id: string) => ({
      ...{ commit_id: 'm-1', mainline_seq: 1 },
      units: [unit('update', id, { amount: 5 }, { amount: 4 })]
    });
    const statementsFor = async (merges: object[], target: string) => {
      const pool = new FakePool()
        .answer('AS r1', [{ r0: merges, r1: [stored('p1', 1)] }])
        .answer('WITH RECURSIVE chain', chain)
        .answer('unnest', [stored('p2', 5)]);
      const policy = { stages: [], keepApprovals: false };
      const workbench = { trunk: 'main', schema: priceSchema, policy, policyRevision: 1 };
      const heads = { source: 't-1', target };
      const { delta, targetContent } = await within(pool, store =>
        computeTeamCandidate(store, prices, workbench, heads, [])
      );
      expect(delta.updates.map(({ after }) => after.fields)).toEqual([{ id: 'p1', sku: 'p1', amount: 2 }]);
      const sent = reads(pool).filter(({ text }) => !text.includes('fields @>'));
      return [sent.map(({ values }) => values.at(-1)), [...targetContent.values()].map(({ entityId }) => entityId)];
    };
    expect(await statementsFor([], 'root')).toEqual([[10_000, ['p1']], ['p1']]);
    expect(await statementsFor([merge('p2')], 'm-1')).toEqual([
      [10_000, ['p1'], ['p2']],
      ['p1', 'p2']
    ]);
  });
});

describe('US-334 应用存储：pgTeamDatabase、pgTeamStore 与只读执行器', () => {
  it('写模式拿到事务的同一条连接；读模式的执行器只放行 SELECT / WITH，写入与加锁不发给数据库', async () => {
    const pool = new FakePool().answer('SELECT 1', [{ one: 1 }]);
    const seen: { mode: TeamAppMode; sql: TeamSqlExecutor }[] = [];
    const database = pgTeamDatabase(pool, {}, (sql, mode) => {
      seen.push({ sql, mode });
      return { sql, mode };
    });
    const rejected = await database.transaction(async (store, app) => {
      expect(await store.lockTeam('acme')).toBe(false);
      const write = app.write();
      await write.sql.query('INSERT INTO app.notes VALUES ($1)', ['n']);
      const read = app.read();
      expect((await read.sql.query('SELECT 1')).rows).toEqual([{ one: 1 }]);
      await read.sql.query("WITH x AS (SELECT 'insert into' AS a) SELECT * FROM x -- update");
      const statements = [
        'INSERT INTO app.notes VALUES (1)',
        'UPDATE app.notes SET a = 1',
        'SELECT * FROM app.notes FOR SHARE',
        'SELECT * FROM app.notes FOR NO KEY UPDATE',
        'SELECT pg_advisory_xact_lock(1)',
        'SELECT pg_try_advisory_xact_lock(1)',
        "SELECT pg_notify('x', 'y')",
        "SELECT nextval('app.seq')",
        "SELECT set_config('x', 'y', true)",
        'DELETE FROM app.notes',
        'LOCK TABLE app.notes'
      ];
      return Promise.all(
        statements.map(text =>
          read.sql.query(text).then(
            () => text,
            (error: unknown) => error
          )
        )
      );
    });
    expect(rejected.every(error => error instanceof TeamReadOnlyViolation)).toBe(true);
    expect(seen.map(entry => entry.mode)).toEqual(['write', 'read']);
    expect(seen[0].sql).toBe(pool.clients[0]);
    expect(seen[1].sql).not.toBe(pool.clients[0]);
    expect(pool.statements('INSERT INTO app.notes')).toHaveLength(1);
    expect(pool.statements('FOR SHARE')).toHaveLength(0);
    expect(pool.statements('pg_advisory_xact_lock(1)')).toHaveLength(0);
    expect(pool.statements('pg_try_advisory_xact_lock(1)')).toHaveLength(0);
    expect(pool.statements('pg_notify')).toHaveLength(0);
    expect(pool.statements('WITH x AS')).toHaveLength(1);
  });

  it('pgTeamStore 在应用自己的事务里按平台的写法读写；pgCommitDatabase 不调应用存储、语句不变', async () => {
    const pool = new FakePool().answer('pull_lock', [{ ok: true }]);
    const locked = await pgTeamTransaction(pool, {}, client => pgTeamStore(client).lockTeam('acme'));
    expect(locked).toBe(true);
    expect(pool.sent.map(statement => statement.text.split(/\s/)[0])).toEqual([
      'BEGIN',
      'SET',
      'SET',
      'SELECT',
      'COMMIT'
    ]);
    const plain = new FakePool();
    const apps = await pgCommitDatabase(plain).transaction(async (_store, app) => [app.read(), app.write()]);
    expect(apps).toEqual([undefined, undefined]);
    expect(plain.sent.map(statement => statement.text.split(/\s/)[0])).toEqual(['BEGIN', 'SET', 'SET', 'COMMIT']);
  });
});

/** 发给数据库的写语句（含团队频道通知的定义者函数），交出它的动作与表名。 */
const writeOf = (text: string) =>
  /^\s*(?:(INSERT INTO|UPDATE|DELETE FROM) rx_team\.(\w+)|SELECT rx_team\.(pull_event))/
    .exec(text)
    ?.slice(1)
    .join(' ')
    .trim();

/**
 * 记得住 PR 行的桩连接池：`UPDATE rx_team.pulls` 之后读到的是改过的行，像一个事务里那样；第 `breakAt` 条写语句抛错，像注入的
 * 触发器那样。来源 `tasks/t` 在 `t-1`，主干在它的父提交 `root`。
 */
class PullPool extends FakePool {
  readonly #breakAt: number | null;
  readonly #row: Record<string, unknown>;
  readonly writes: string[] = [];

  constructor(row: Record<string, unknown>, breakAt: number | null = null) {
    super();
    this.#breakAt = breakAt;
    this.#row = {
      pull_id: 'p',
      source_ref: 'tasks/t',
      title: 't',
      author_id: 'u1',
      state: 'open',
      revision: 2,
      candidate_id: null,
      merge_commit_id: null,
      merged_by: null,
      created_at: '2026-12-18T00:00:00.000Z',
      updated_at: '2026-12-18T00:00:00.000Z',
      ...row
    };
    const policy = { stages: [], keepApprovals: false };
    this.answer('pull_lock', [{ ok: true }])
      .answer('pull_members', [{ user_id: 'u1', permissions: ['read', 'edit'], generation: 1 }])
      .answer('rx_team.workbenches', [{ trunk: 'main', schema: priceSchema, policy, policy_revision: 1 }])
      .answer('WITH RECURSIVE chain', [chainRow('t-1', ['root'], false, null), chainRow('root', [], false, null)]);
  }

  override async connect(): Promise<TeamSqlPoolClient> {
    const client = await super.connect();
    return {
      ...client,
      query: async (text, values = []) => this.#query(await client.query(text, values), text, values)
    };
  }

  #query(answered: TeamSqlResult, text: string, values: readonly unknown[]): TeamSqlResult {
    const write = writeOf(text);
    if (write !== undefined && this.writes.push(write) === this.#breakAt)
      throw new Error(`injected failure in ${write}`);
    if (write === 'UPDATE pulls') this.#update(values);
    const parts = [...text.matchAll(/FROM \((SELECT[^]*?)\) q\) AS (r\d+)/g)];
    if (parts.length > 0) {
      const known = (sql: string) => this.answers.find(([keyword]) => sql.includes(keyword))?.[1];
      const columns = parts.map(([, sql, name]) => [
        name,
        this.#query(known(sql) ?? { rows: [], rowCount: 0 }, sql, values).rows
      ]);
      return { rows: [Object.fromEntries(columns)], rowCount: 1 };
    }
    if (text.includes('SELECT head FROM rx_team.refs')) {
      const ref = values[Number(/ref = \$(\d+)/.exec(text)?.[1]) - 1];
      return { rows: [{ head: ref === 'main' ? 'root' : 't-1' }], rowCount: 1 };
    }
    if (!text.includes('FROM rx_team.pulls')) return answered;
    const hit = !text.includes("state = 'open'") || this.#row['state'] === 'open';
    return { rows: hit ? [{ ...this.#row }] : [], rowCount: hit ? 1 : 0 };
  }

  #update(values: readonly unknown[]): void {
    const [state, revision, candidateId] = values.slice(3);
    const [title, description, draft] = values.slice(14);
    Object.assign(this.#row, { state, revision, candidate_id: candidateId, title, description, draft });
  }
}

describe('ADMIN-US-290 P-E5：一步转到目标状态在 PostgreSQL 上是一个事务', () => {
  const transition = (pool: PullPool, fields: object) =>
    transitionTeamPull(
      {
        database: pgCommitDatabase(pool),
        userId: 'u1',
        partition: prices,
        now: Date.parse('2026-12-18T12:00:00.000Z')
      },
      'p',
      parseTeamPullTransitionCommand({ operationId: 'op-1', expectedRevision: 2, ...fields })
    );
  const boundaries = (pool: PullPool) =>
    pool.sent.map(({ text }) => text).filter(text => ['BEGIN', 'COMMIT', 'ROLLBACK'].includes(text));
  const closedDraft = { state: 'closed', draft: true };
  const receipt = ['DELETE FROM pull_operations', 'INSERT INTO pull_operations'];
  const writes = [
    'UPDATE pulls',
    'UPDATE pulls',
    'UPDATE pulls',
    'INSERT INTO candidates',
    'UPDATE pulls',
    'pull_event',
    ...receipt
  ];

  it('重开、改标题、转待审核、生成候选：语句依次在一个事务里，通知一次、回执一条', async () => {
    const pool = new PullPool(closedDraft);
    const { pull, candidate } = await transition(pool, { to: 'review', title: '改', expectedSourceHead: 't-1' });
    expect(pull).toMatchObject({ title: '改', state: 'open', revision: 6, candidateId: candidate?.candidateId });
    expect(pool.writes).toEqual(writes);
    expect(boundaries(pool)).toEqual(['BEGIN', 'COMMIT']);
  });

  it.each(writes.map((write, index) => [index + 1, write] as const))(
    '第 %d 条写语句（%s）失败：回滚、不提交，之后不再写',
    async (breakAt, write) => {
      const pool = new PullPool(closedDraft, breakAt);
      await expect(transition(pool, { to: 'review', title: '改' })).rejects.toThrow(`injected failure in ${write}`);
      expect(pool.writes).toEqual(writes.slice(0, breakAt));
      expect(boundaries(pool)).toEqual(['BEGIN', 'ROLLBACK']);
    }
  );

  it('先单独锁团队行，成员行与回执随后一条语句读：回执只在团队行之下写，等成员行时不会变', async () => {
    const pool = new PullPool(closedDraft);
    await transition(pool, { to: 'closed' });
    const mentioned = ['pull_lock', 'pull_members', 'pull_operations', 'rx_team.pulls'];
    const opening = pool.sent.slice(3, 6).map(({ text }) => mentioned.filter(name => text.includes(name)));
    expect(opening).toEqual([['pull_lock'], ['pull_members', 'pull_operations'], ['rx_team.pulls']]);
  });

  it('同状态：只写回执，PR 行、候选与团队行（通知的修订号）都不动', async () => {
    const pool = new PullPool(closedDraft);
    const { pull, candidate } = await transition(pool, { to: 'closed' });
    expect([pull.revision, candidate]).toEqual([2, null]);
    expect(pool.writes).toEqual(receipt);
    expect(boundaries(pool)).toEqual(['BEGIN', 'COMMIT']);
  });
});
