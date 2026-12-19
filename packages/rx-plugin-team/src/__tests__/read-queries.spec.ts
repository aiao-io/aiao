/**
 * US-342 AC#1～#6 的领域引擎用例：按操作 ID 查回执、分页筛选的 PR 列表、审核收件箱、候选的结果增量与旧候选、给 manage 成员的审计页。
 * 服务端是真的引擎，存储在内存里（`MemoryTeamDatabase`）；每条命令的时刻往前走一秒（PR 的更新时间因此各不相同）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { teamCommitReceiptRetentionMs, type TeamCommitPartition } from '../commit-protocol.js';
import type { TeamMergePolicy, TeamPull } from '../pull-protocol.js';
import type {
  TeamAuditQuery,
  TeamCandidateChangeQuery,
  TeamPullListItem,
  TeamPullPageQuery
} from '../read-protocol.js';
import type { TeamServerExtension } from '../server/extension.js';
import type { TeamPullContext } from '../server/pull-engine.js';
import {
  pageTeamAudit,
  pageTeamPulls,
  readTeamCandidate,
  readTeamCommitReceipt,
  readTeamPullReceipt,
  readTeamReviewInbox
} from '../server/read-engine.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  now,
  PriceDesk,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

/** 第七名成员：持有 edit 与 review（能建自己的 PR，也能审别人的）。 */
const carol = 'aaaaaaaa-0000-4000-8000-000000000008';

/** 每条命令的时刻往前走一秒的价目表工作台；`latest` 是最后一次交出的时刻。 */
class ReadDesk<X = void, S = undefined> extends PriceDesk<X, S> {
  latest = now;

  constructor(
    partition?: TeamCommitPartition,
    database?: MemoryTeamDatabase<X, S>,
    extension?: TeamServerExtension<X>
  ) {
    super(partition, database, extension);
    this.database.member(this.partition.teamId, carol, ['read', 'edit', 'review']);
  }

  override as(userId: string): TeamPullContext<X> {
    this.latest += 1000;
    return { ...super.as(userId), now: this.latest };
  }
}

const insert = (id: string, sku: string, amount: number) => priceUnit('insert', id, { id, sku, amount });

afterEach(() => {
  vi.useRealTimers();
});

describe('US-342 按操作 ID 查回执', () => {
  /** 合并者以操作 ID op-x 合并了一个 PR，作者以 op-z 上传了一条任务分支；op-y 的上传在落库之前断网（服务端从没见过它）。 */
  async function landed() {
    const desk = await new ReadDesk().open();
    await desk.task(author, 'a', [insert('p1', 'A', 1)]);
    const pull = await desk.create(author, 'tasks/a');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const merged = await desk.merge(merger, pull.pullId, { operationId: 'op-x' });
    const mergedAt = desk.latest;
    const upload = uploadBody(
      'tasks/b',
      null,
      [taskCommit('b-1', desk.trunk(), author, [insert('p2', 'B', 2)])],
      'op-z'
    );
    const uploaded = await desk.uploadBody(author, upload);
    return { desk, merged, mergedAt, uploaded };
  }

  it('AC#1 按 X 查回执与合并时逐字段相同；按 Y 查返回「没有」；两次查询之后存储逐字节不变（没有执行任何东西）', async () => {
    const { desk, merged, uploaded } = await landed();
    const before = JSON.stringify(desk.database.state);
    expect(await readTeamPullReceipt(desk.as(merger), 'op-x')).toEqual(merged);
    expect(await readTeamPullReceipt(desk.as(merger), 'op-y')).toBeNull();
    expect(await readTeamCommitReceipt(desk.as(merger), 'op-y')).toBeNull();
    expect(await readTeamCommitReceipt(desk.as(author), 'op-z')).toEqual(uploaded);
    expect(JSON.stringify(desk.database.state)).toBe(before);
  });

  it('AC#2 别的成员按甲的操作 ID 查得到「没有」；甲失去 read 之后被拒（forbidden）；回执过了保留期返回「没有」', async () => {
    const { desk, merged, mergedAt } = await landed();
    expect(await readTeamPullReceipt(desk.as(reviewer), 'op-x')).toBeNull();
    expect(await readTeamCommitReceipt(desk.as(merger), 'op-z')).toBeNull();
    const kept = { ...desk.as(merger), now: mergedAt + teamCommitReceiptRetentionMs };
    expect(await readTeamPullReceipt(kept, 'op-x')).toEqual(merged);
    const expired = { ...desk.as(merger), now: mergedAt + teamCommitReceiptRetentionMs + 1 };
    expect(await readTeamPullReceipt(expired, 'op-x')).toBeNull();
    const uploadExpired = { ...desk.as(author), now: desk.latest + teamCommitReceiptRetentionMs + 1 };
    expect(await readTeamCommitReceipt(uploadExpired, 'op-z')).toBeNull();
    desk.database.member('acme', merger, ['edit', 'review', 'merge']);
    await expect(readTeamPullReceipt(desk.as(merger), 'op-x')).rejects.toMatchObject({
      code: 'forbidden'
    });
    desk.database.member('acme', author, []);
    await expect(readTeamCommitReceipt(desk.as(author), 'op-z')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('操作 ID 不合规即 invalid（field: operationId），不碰存储', async () => {
    const { desk } = await landed();
    const transactions = desk.database.transactions;
    await expect(readTeamPullReceipt(desk.as(merger), 'op x')).rejects.toMatchObject({
      code: 'invalid',
      details: { problem: 'invalid_request', field: 'operationId' }
    });
    await expect(readTeamCommitReceipt(desk.as(merger), '')).rejects.toMatchObject({ code: 'invalid' });
    expect(desk.database.transactions).toBe(transactions);
  });
});

describe('US-342 分页筛选的 PR 列表', () => {
  /** 两个合并了的 PR，再加 250 个：一半是作者建的，另一半轮流由合并者、管理员与丙建；每四个关掉一个，之后给一些打开着的生成候选。 */
  async function crowded() {
    const desk = await new ReadDesk().open();
    await desk.land(author, 'm1', [insert('m1', 'M1', 1)]);
    await desk.land(merger, 'm2', [insert('m2', 'M2', 2)]);
    const others = [merger, admin, carol];
    const pulls: TeamPull[] = [];
    for (let index = 0; index < 250; index++) {
      const who = index % 2 === 0 ? author : others[index % 3];
      await desk.task(who, `t${index}`, [insert(`p${index}`, `S${index}`, index)]);
      pulls.push(await desk.create(who, `tasks/t${index}`));
    }
    for (const pull of pulls.filter((_, index) => index % 4 === 1))
      await desk.setState(pull.authorId, pull.pullId, 'closed');
    for (const pull of pulls.filter((_, index) => index % 7 === 0 && index % 4 !== 1).slice(0, 12))
      await desk.candidate(pull.authorId, pull.pullId);
    return desk;
  }

  /** 内存库里符合筛选的 PR，按列表的顺序：更新时间新的在前，同一时刻按标识（字节序）倒序。 */
  const expectedOf = (desk: ReadDesk, keep: (pull: TeamPull) => boolean) =>
    Object.values(desk.database.state.pulls)
      .filter(keep)
      .sort((a, b) => (a.updatedAt === b.updatedAt ? compare(b.pullId, a.pullId) : compare(b.updatedAt, a.updatedAt)))
      .map(pull => pull.pullId);
  const compare = (a: string, b: string) =>
    a < b ? -1
    : a > b ? 1
    : 0;

  it('AC#3 按「打开、作者甲」每页 50 条翻到底：只含符合条件的、顺序稳定、不重不漏；翻页中途新建的 PR 不打乱已翻过与没翻过的页', async () => {
    const desk = await crowded();
    const expected = expectedOf(desk, pull => pull.state === 'open' && pull.authorId === author);
    expect(expected.length).toBeGreaterThan(50);
    const seen: string[] = [];
    let page = await pageTeamPulls(desk.as(reviewer), { state: 'open', authorId: author, limit: 50 });
    seen.push(...page.items.map(item => item.pull.pullId));
    await desk.task(author, 'late', [insert('late', 'LATE', 1)]);
    const late = await desk.create(author, 'tasks/late');
    while (page.nextCursor !== null) {
      page = await pageTeamPulls(desk.as(reviewer), {
        state: 'open',
        authorId: author,
        limit: 50,
        cursor: page.nextCursor
      });
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map(item => item.pull.pullId));
    }
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(seen.length);
    const first = await pageTeamPulls(desk.as(reviewer), { state: 'open', authorId: author, limit: 50 });
    expect(first.items[0].pull.pullId).toBe(late.pullId);
    expect(first.items.every(item => item.pull.state === 'open' && item.pull.authorId === author)).toBe(true);
  });

  it('每条带调用者的入口，与读 PR 的 viewer.can 逐项相同；按来源引用与状态筛；不给筛选即全部 PR', async () => {
    const desk = await crowded();
    const page = await pageTeamPulls(desk.as(merger), { limit: 100 });
    expect(page.items).toHaveLength(100);
    for (const item of page.items.slice(0, 20)) {
      const view = await desk.view(merger, item.pull.pullId);
      expect(item).toEqual({ pull: view.pull, can: view.viewer.can });
    }
    const all: string[] = [];
    for (let cursor: string | null | undefined; cursor !== null;) {
      const next = await pageTeamPulls(desk.as(merger), cursor === undefined ? {} : { cursor });
      all.push(...next.items.map(item => item.pull.pullId));
      cursor = next.nextCursor;
    }
    expect(all).toEqual(expectedOf(desk, () => true));
    const bySource = await pageTeamPulls(desk.as(reader), { sourceRef: 'tasks/t3' });
    expect(bySource.items.map(item => item.pull.sourceRef)).toEqual(['tasks/t3']);
    expect(bySource.nextCursor).toBeNull();
    const closed = await pageTeamPulls(desk.as(reader), { state: 'closed', limit: 100 });
    expect(closed.items.map(item => item.pull.pullId)).toEqual(expectedOf(desk, pull => pull.state === 'closed'));
  });

  it('非成员与失去 read 的成员被拒；不合规的查询（limit、状态、游标、来源引用）是 invalid 并指明字段', async () => {
    const desk = await new ReadDesk().open();
    expect(await pageTeamPulls(desk.as(reader), {})).toEqual({ items: [], nextCursor: null });
    desk.database.member('acme', reader, ['edit']);
    await expect(pageTeamPulls(desk.as(reader), {})).rejects.toMatchObject({ code: 'forbidden' });
    const cases: [Record<string, unknown>, string][] = [
      [{ limit: 0 }, 'limit'],
      [{ limit: 101 }, 'limit'],
      [{ limit: 1.5 }, 'limit'],
      [{ state: 'draft' }, 'state'],
      [{ cursor: 'nope' }, 'cursor'],
      [{ sourceRef: '/bad' }, 'sourceRef'],
      [{ authorId: '' }, 'authorId']
    ];
    for (const [query, field] of cases)
      await expect(pageTeamPulls(desk.as(admin), query as TeamPullPageQuery)).rejects.toMatchObject({
        code: 'invalid',
        details: { problem: 'invalid_request', field }
      });
  });
});

describe('US-342 审核收件箱', () => {
  /** 业务（审核者）与法务（丙）两个阶段，法务等业务。 */
  const staged: TeamMergePolicy = {
    stages: [
      { id: 'business', name: '业务', minimum: 1, reviewers: [reviewer], after: [] },
      { id: 'legal', name: '法务', minimum: 1, reviewers: [carol], after: ['business'] }
    ],
    keepApprovals: false
  };

  /**
   * 丙持有 review：能批准的（业务已批）、已批准的（业务与丙都批了）、被回避的（丙自己建的）、在等前置的（业务没批）打开 PR 各一个，
   * 另有一个关闭的与一个没候选的。
   */
  async function inboxScenario<X = void, S = undefined>(desk: ReadDesk<X, S>) {
    await desk.open(staged);
    const raise = async (who: string, name: string, title = name) => {
      await desk.task(who, name, [insert(name, name.toUpperCase(), 1)]);
      const pull = await desk.create(who, `tasks/${name}`, { title });
      await desk.candidate(who, pull.pullId);
      return pull.pullId;
    };
    const ready = await raise(author, 'ready');
    await desk.approve(reviewer, ready);
    const approved = await raise(author, 'approved');
    await desk.approve(reviewer, approved);
    await desk.approve(carol, approved);
    const own = await raise(carol, 'own');
    await desk.approve(reviewer, own);
    const waiting = await raise(author, 'waiting');
    const closed = await raise(author, 'closed');
    await desk.approve(reviewer, closed);
    await desk.setState(author, closed, 'closed');
    await desk.task(author, 'bare', [insert('bare', 'BARE', 1)]);
    const bare = (await desk.create(author, 'tasks/bare')).pullId;
    return { ready, approved, own, waiting, closed, bare };
  }

  it('AC#4 只有「能批准、尚未批准」的那个；与逐个读 PR 的 can.approve 一致；整个收件箱一个事务', async () => {
    const desk = new ReadDesk();
    const ids = await inboxScenario(desk);
    const transactions = desk.database.transactions;
    const inbox = await readTeamReviewInbox(desk.as(carol));
    expect(desk.database.transactions).toBe(transactions + 1);
    expect(inbox.map(item => item.pull.pullId)).toEqual([ids.ready]);
    const views: Record<string, Awaited<ReturnType<typeof desk.view>>> = {};
    for (const [name, pullId] of Object.entries(ids)) views[name] = await desk.view(carol, pullId);
    expect(inbox[0]).toEqual({ pull: views['ready'].pull, can: views['ready'].viewer.can });
    expect(Object.fromEntries(Object.entries(views).map(([name, view]) => [name, view.viewer.can.approve]))).toEqual({
      ready: true,
      approved: true,
      own: false,
      waiting: false,
      closed: false,
      bare: false
    });
    // 已批准的那个 can.approve 仍为真（US-322 允许重复批准），但丙的批准已经计入法务阶段，所以不在收件箱里
    expect(views['approved'].stages.find(stage => stage.id === 'legal')?.approverIds).toEqual([carol]);
  });

  it('批准过旧候选、候选重新生成之后，又回到收件箱；失去 review 之后收件箱为空；非成员被拒', async () => {
    const desk = new ReadDesk();
    const ids = await inboxScenario(desk);
    await desk.candidate(author, ids.approved);
    await desk.approve(reviewer, ids.approved);
    const inbox = await readTeamReviewInbox(desk.as(carol));
    expect(inbox.map(item => item.pull.pullId).sort()).toEqual([ids.ready, ids.approved].sort());
    expect(await readTeamReviewInbox(desk.as(reviewer))).toEqual([
      expect.objectContaining({ pull: expect.objectContaining({ pullId: ids.waiting }) })
    ]);
    desk.database.member('acme', carol, ['read', 'edit']);
    expect(await readTeamReviewInbox(desk.as(carol))).toEqual([]);
    desk.database.member('acme', carol, []);
    await expect(readTeamReviewInbox(desk.as(carol))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('装了扩展时回避名单与掌舵人一并计入：扩展回避丙的那个 PR 不在他的收件箱里，入口与读 PR 相同', async () => {
    const extension: TeamServerExtension<void> = {
      excludedReviewers: async (_context, pull) => (pull.title === 'shunned' ? [carol] : [])
    };
    const desk = new ReadDesk<void>(undefined, undefined, extension);
    const ids = await inboxScenario(desk);
    await desk.task(author, 'shunned', [insert('shunned', 'SHUNNED', 1)]);
    const shunned = await desk.create(author, 'tasks/shunned', { title: 'shunned' });
    await desk.candidate(author, shunned.pullId);
    await desk.approve(reviewer, shunned.pullId);
    const inbox: TeamPullListItem[] = await readTeamReviewInbox(desk.as(carol));
    expect(inbox.map(item => item.pull.pullId)).toEqual([ids.ready]);
    expect((await desk.view(carol, shunned.pullId)).viewer.can.approve).toBe(false);
  });
});

describe('US-342 候选的结果增量与旧候选', () => {
  /**
   * 主干上有 p1（A，1）与 p2（B，2）；任务分支把 p1 改成 10、p2 改成 20、新增 p3；之后主干另把 p1 改成 5，候选在 p1.amount 上冲突，
   * 作者选来源。
   */
  async function conflicted() {
    const desk = await new ReadDesk().open();
    await desk.land(author, 'seed', [insert('p1', 'A', 1), insert('p2', 'B', 2)]);
    const base = desk.trunk();
    const task = [
      taskCommit('work-1', base, author, [
        priceUnit('update', 'p1', { amount: 10 }, { amount: 1 }),
        priceUnit('update', 'p2', { amount: 20 }, { amount: 2 }),
        insert('p3', 'C', 3)
      ])
    ];
    await desk.upload(author, 'tasks/work', null, task);
    await desk.land(merger, 'rival', [priceUnit('update', 'p1', { amount: 5 }, { amount: 1 })]);
    const pull = await desk.create(author, 'tasks/work');
    const choice = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'source' as const };
    const first = await desk.candidate(author, pull.pullId, [choice]);
    return { desk, pull, first, choice };
  }

  const changesOf = (p1: number) => [
    {
      namespace: 'public',
      entity: 'Price',
      entityId: 'p1',
      operation: 'update',
      before: { id: 'p1', sku: 'A', amount: p1 },
      after: { id: 'p1', sku: 'A', amount: 10 }
    },
    {
      namespace: 'public',
      entity: 'Price',
      entityId: 'p2',
      operation: 'update',
      before: { id: 'p2', sku: 'B', amount: 2 },
      after: { id: 'p2', sku: 'B', amount: 20 }
    },
    {
      namespace: 'public',
      entity: 'Price',
      entityId: 'p3',
      operation: 'insert',
      before: null,
      after: { id: 'p3', sku: 'C', amount: 3 }
    }
  ];

  it('AC#5 当前候选给出 3 条记录的位置与字段新旧值；主干前进、重新生成之后旧候选按标识仍可读，内容与生成时相同', async () => {
    const { desk, pull, first, choice } = await conflicted();
    const current = await readTeamCandidate(desk.as(reader), pull.pullId, first.candidateId);
    expect(current).toEqual({ candidate: first, changes: changesOf(5), total: 3, nextCursor: null });
    await desk.land(merger, 'later', [insert('p9', 'Z', 9)]);
    const second = await desk.candidate(author, pull.pullId, [choice]);
    expect(second.target).not.toBe(first.target);
    expect(await readTeamCandidate(desk.as(reader), pull.pullId, first.candidateId)).toEqual(current);
    const regenerated = await readTeamCandidate(desk.as(reader), pull.pullId, second.candidateId);
    expect(regenerated.changes).toEqual(changesOf(5));
    await desk.approve(reviewer, pull.pullId);
    await desk.merge(merger, pull.pullId);
    expect(await readTeamCandidate(desk.as(reader), pull.pullId, first.candidateId)).toEqual(current);
    expect(await readTeamCandidate(desk.as(reader), pull.pullId, second.candidateId)).toEqual(regenerated);
  });

  it('按页取改动：游标接着上一页，总数不变；读候选不写存储', async () => {
    const { desk, pull, first } = await conflicted();
    const before = JSON.stringify(desk.database.state);
    const one = await readTeamCandidate(desk.as(reader), pull.pullId, first.candidateId, { limit: 2 });
    expect(one).toMatchObject({ total: 3, changes: changesOf(5).slice(0, 2) });
    expect(one.nextCursor).not.toBeNull();
    const two = await readTeamCandidate(desk.as(reader), pull.pullId, first.candidateId, {
      limit: 2,
      cursor: one.nextCursor ?? ''
    });
    expect(two).toMatchObject({ total: 3, changes: changesOf(5).slice(2), nextCursor: null });
    expect(JSON.stringify(desk.database.state)).toBe(before);
  });

  it('别的 PR 的候选、不存在的候选与 PR 都是 not_found；不合规的标识、游标与 limit 是 invalid；非成员被拒', async () => {
    const { desk, pull, first } = await conflicted();
    await desk.task(author, 'other', [insert('o1', 'O', 1)]);
    const other = await desk.create(author, 'tasks/other');
    await expect(readTeamCandidate(desk.as(reader), other.pullId, first.candidateId)).rejects.toMatchObject({
      code: 'not_found'
    });
    await expect(readTeamCandidate(desk.as(reader), pull.pullId, 'missing')).rejects.toMatchObject({
      code: 'not_found'
    });
    await expect(readTeamCandidate(desk.as(reader), 'missing', first.candidateId)).rejects.toMatchObject({
      code: 'not_found'
    });
    const invalid: [string, Record<string, unknown>, string][] = [
      ['bad id', {}, 'candidateId'],
      [first.candidateId, { limit: 1001 }, 'limit'],
      [first.candidateId, { cursor: '-1' }, 'cursor']
    ];
    for (const [candidateId, query, field] of invalid)
      await expect(
        readTeamCandidate(desk.as(reader), pull.pullId, candidateId, query as TeamCandidateChangeQuery)
      ).rejects.toMatchObject({
        code: 'invalid',
        details: { field }
      });
    await expect(readTeamCandidate(desk.as('outsider'), pull.pullId, first.candidateId)).rejects.toMatchObject({
      code: 'forbidden'
    });
  });
});

describe('US-342 给 manage 成员的审计', () => {
  /** 四类审计各有：schema（登记）、policy（改规则）、merge（合并）、dismiss（撤销要求修改），每一步相隔一分钟。 */
  async function audited() {
    vi.useFakeTimers({ toFake: ['Date'] });
    const times: string[] = [];
    const at = (minute: number) => {
      const time = new Date(Date.UTC(2026, 11, 18, 12, minute)).toISOString();
      vi.setSystemTime(new Date(time));
      times.push(time);
    };
    const desk = new ReadDesk();
    at(0);
    await desk.register(admin, priceSchema);
    at(1);
    await desk.policy(admin, { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false });
    await desk.upload(author, 'main', null, [rootCommit('root')]);
    at(2);
    const merged = await desk.land(author, 'a', [insert('p1', 'A', 1)]);
    await desk.task(author, 'b', [insert('p2', 'B', 2)]);
    const pull = await desk.create(author, 'tasks/b');
    await desk.candidate(author, pull.pullId);
    await desk.requestChanges(finance, pull.pullId);
    at(3);
    await desk.dismiss(admin, pull.pullId, finance);
    return { desk, times, merged, pull };
  }

  it('AC#6 manage 成员按类别与时间范围分页读到符合条件的审计；只读成员与只有 review 的成员被拒', async () => {
    const { desk, times, merged, pull } = await audited();
    const all = await pageTeamAudit(desk.as(admin), {});
    expect(all.entries.map(entry => [entry.kind, entry.createdAt])).toEqual([
      ['dismiss', times[3]],
      ['merge', times[2]],
      ['policy', times[1]],
      ['schema', times[0]]
    ]);
    expect(all.entries[1]).toMatchObject({
      kind: 'merge',
      pullId: merged.pullId,
      candidateId: merged.candidateId,
      commitId: merged.mergeCommitId,
      actorId: merger
    });
    expect(all.entries[0]).toMatchObject({ kind: 'dismiss', pullId: pull.pullId, actorId: admin });
    const kinds = await pageTeamAudit(desk.as(admin), { kinds: ['merge', 'dismiss'] });
    expect(kinds.entries.map(entry => entry.kind)).toEqual(['dismiss', 'merge']);
    const window = await pageTeamAudit(desk.as(admin), { from: times[1], to: times[3] });
    expect(window.entries.map(entry => entry.kind)).toEqual(['merge', 'policy']);
    const byPull = await pageTeamAudit(desk.as(admin), { pullId: pull.pullId });
    expect(byPull.entries.map(entry => entry.kind)).toEqual(['dismiss']);
    await expect(pageTeamAudit(desk.as(reader), {})).rejects.toMatchObject({
      code: 'forbidden',
      details: { problem: 'needs_manage' }
    });
    await expect(pageTeamAudit(desk.as(reviewer), { kinds: ['merge'] })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('按页翻：游标接着上一页，翻页中途新记下的审计不打乱后面的页；不合规的查询是 invalid 并指明字段', async () => {
    const { desk } = await audited();
    const first = await pageTeamAudit(desk.as(admin), { limit: 3 });
    expect(first.entries.map(entry => entry.kind)).toEqual(['dismiss', 'merge', 'policy']);
    await desk.policy(admin, { stages: [], keepApprovals: false });
    const second = await pageTeamAudit(desk.as(admin), { limit: 3, cursor: first.nextCursor ?? '' });
    expect(second).toMatchObject({ entries: [expect.objectContaining({ kind: 'schema' })], nextCursor: null });
    const cases: [Record<string, unknown>, string][] = [
      [{ kinds: [] }, 'kinds'],
      [{ kinds: ['merge', 'merge'] }, 'kinds'],
      [{ kinds: ['upload'] }, 'kinds'],
      [{ from: 'yesterday' }, 'from'],
      [{ from: '2026-12-18T12:03:00.000Z', to: '2026-12-18T12:01:00.000Z' }, 'to'],
      [{ pullId: 'bad id' }, 'pullId'],
      [{ cursor: '0' }, 'cursor'],
      [{ limit: 101 }, 'limit']
    ];
    for (const [query, field] of cases)
      await expect(pageTeamAudit(desk.as(admin), query as TeamAuditQuery)).rejects.toMatchObject({
        code: 'invalid',
        details: { problem: 'invalid_request', field }
      });
  });
});
