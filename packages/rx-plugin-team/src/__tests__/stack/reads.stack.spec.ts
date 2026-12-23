/**
 * US-342 AC#1～#6 的真栈用例（AC#8）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`，不装扩展的入口），两个入口跑同一组用例（`describe.each`），各用自己的分区。请求直接发 HTTP；
 * 「查询不执行任何东西」以迁移所有者在库里数行为准，回执的保留期、撤权与 250 个 PR 的夹具也在库里直接改。
 */
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCandidate, TeamMergePolicy, TeamPull, TeamPullView } from '../../pull-protocol.js';
import type { TeamAuditPage, TeamCandidateChangePage, TeamPullListItem, TeamPullPage } from '../../read-protocol.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import { accessToken, account, container, literal, member, runId, sql, team, url, type Account } from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

async function send(base: string, userId: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const headers = new Headers({ authorization: `Bearer ${accessToken(userId)}` });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

/** 一个分区上的请求：命令不给操作 ID 时自带一个新的。 */
function deskOf(base: string, partition: TeamCommitPartition) {
  const prefix = `/teams/${partition.teamId}/apps/${partition.appId}`;
  const op = () => `op-${partition.appId}-${randomUUID()}`;
  return {
    partition,
    get: (userId: string, path: string) => send(base, userId, 'GET', `${prefix}${path}`),
    post: (userId: string, path: string, body: object) =>
      send(base, userId, 'POST', `${prefix}${path}`, { operationId: op(), ...body }),
    upload: (userId: string, ref: string, commits: Parameters<typeof uploadBody>[2], operationId = op()) =>
      send(base, userId, 'POST', `${prefix}/commits`, uploadBody(ref, null, commits, operationId))
  };
}
type Desk = ReturnType<typeof deskOf>;

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;

/** 这个分区在平台各表里的行数（与回执、审计、PR、候选、审核、提交、引用与主干内容）。 */
const rowsOf = (partition: TeamCommitPartition) =>
  sql(
    `SELECT concat_ws('/', ${[
      'commits',
      'refs',
      'commit_operations',
      'records',
      'trunk_commits',
      'pulls',
      'candidates',
      'reviews',
      'audit',
      'pull_operations',
      'schema_versions'
    ]
      .map(table => `(SELECT count(*) FROM rx_team.${table} WHERE ${where(partition)})`)
      .join(', ')}, (SELECT revision FROM rx_team.teams WHERE team_id = ${literal(partition.teamId)}))`
  );

const teamId = `r-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let merger: Account;
let reader: Account;
let carol: Account;

beforeAll(async () => {
  [admin, author, reviewer, merger, reader, carol] = await Promise.all(
    ['r-admin', 'r-author', 'r-reviewer', 'r-merger', 'r-reader', 'r-carol'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
  await member(teamId, carol, ['read', 'edit', 'review']);
});

describe.skipIf(!url || !container).each(entries)('US-342 只读查询（命令入口：%s）', (entry, base) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `read-${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });

  /** 登记清单、（可选）改规则、建主干。 */
  async function opened(name: string, policy?: TeamMergePolicy): Promise<Desk> {
    const desk = deskOf(base, partitionOf(name));
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    if (policy)
      expect((await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy })).status).toBe(200);
    expect((await desk.upload(author.id, 'main', [rootCommit('root')])).status).toBe(200);
    return desk;
  }

  const trunkOf = (desk: Desk) => sql(`SELECT head FROM rx_team.refs WHERE ${where(desk.partition)} AND ref = 'main'`);

  /** 某人从主干头推一条任务分支、建 PR、生成候选（可带冲突选择）。 */
  async function raised(desk: Desk, who: Account, name: string, units: ReturnType<typeof priceUnit>[]) {
    const commit = taskCommit(`${name}-1`, await trunkOf(desk), who.id, units);
    expect((await desk.upload(who.id, `tasks/${name}`, [commit])).status).toBe(200);
    const pull = (await desk.post(who.id, '/pulls', { sourceRef: `tasks/${name}`, title: name })).body as TeamPull;
    const candidate = (
      await desk.post(who.id, `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
    ).body as TeamCandidate;
    return { pull, candidate };
  }

  const approve = (desk: Desk, who: Account, pullId: string, candidateId: string, expectedRevision = 0) =>
    desk.post(who.id, `/pulls/${pullId}/reviews`, { verdict: 'approve', candidateId, expectedRevision });
  const merge = (desk: Desk, pullId: string, candidate: TeamCandidate, operationId?: string) =>
    desk.post(merger.id, `/pulls/${pullId}/merge`, {
      ...(operationId === undefined ? {} : { operationId }),
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });

  /** 一条任务分支从上传到合并（默认规则：一名审核者批准）。 */
  async function land(desk: Desk, name: string, units: ReturnType<typeof priceUnit>[]) {
    const { pull, candidate } = await raised(desk, author, name, units);
    expect((await approve(desk, reviewer, pull.pullId, candidate.candidateId)).status).toBe(200);
    expect((await merge(desk, pull.pullId, candidate)).status).toBe(200);
  }

  const insert = (id: string, sku: string, amount: number) => priceUnit('insert', id, { id, sku, amount });

  /** 合并者以 op-x 合并一个 PR，作者以 op-z 推一条任务分支；op-y 的上传在落库之前断网（服务端从没见过它）。 */
  async function receipts(name: string) {
    const desk = await opened(name);
    const { pull, candidate } = await raised(desk, author, 'a', [insert('p1', 'A', 1)]);
    expect((await approve(desk, reviewer, pull.pullId, candidate.candidateId)).status).toBe(200);
    const merged = await merge(desk, pull.pullId, candidate, `op-x-${name}`);
    expect(merged.status).toBe(200);
    const commit = taskCommit('b-1', await trunkOf(desk), author.id, [insert('p2', 'B', 2)]);
    const uploaded = await desk.upload(author.id, 'tasks/b', [commit], `op-z-${name}`);
    expect(uploaded.status).toBe(200);
    return { desk, merged: merged.body, uploaded: uploaded.body };
  }

  it('AC#1 按 X 查回执与合并时逐字段相同；按 Y 查返回「没有」；两次查询之后各表行数与团队修订号不变', async () => {
    const { desk, merged, uploaded } = await receipts('ac1');
    const before = await rowsOf(desk.partition);
    expect(await desk.get(merger.id, '/receipts/pulls/op-x-ac1')).toEqual({ status: 200, body: merged });
    expect(await desk.get(merger.id, '/receipts/pulls/op-y-ac1')).toEqual({ status: 200, body: null });
    expect(await desk.get(merger.id, '/receipts/commits/op-y-ac1')).toEqual({ status: 200, body: null });
    expect(await desk.get(author.id, '/receipts/commits/op-z-ac1')).toEqual({ status: 200, body: uploaded });
    expect(await rowsOf(desk.partition)).toBe(before);
  });

  it('AC#2 别的成员按甲的操作 ID 查得到「没有」；回执过了保留期返回「没有」；甲失去 read 之后被拒（403）', async () => {
    const { desk, merged } = await receipts('ac2');
    expect(await desk.get(reviewer.id, '/receipts/pulls/op-x-ac2')).toEqual({ status: 200, body: null });
    expect(await desk.get(merger.id, '/receipts/commits/op-z-ac2')).toEqual({ status: 200, body: null });
    await sql(`UPDATE rx_team.pull_operations SET created_at = now() - interval '29 days 23 hours'
      WHERE ${where(desk.partition)} AND operation_id = 'op-x-ac2'`);
    expect(await desk.get(merger.id, '/receipts/pulls/op-x-ac2')).toEqual({ status: 200, body: merged });
    await sql(`UPDATE rx_team.pull_operations SET created_at = now() - interval '30 days 1 minute'
      WHERE ${where(desk.partition)} AND operation_id = 'op-x-ac2'`);
    await sql(`UPDATE rx_team.commit_operations SET created_at = now() - interval '30 days 1 minute'
      WHERE ${where(desk.partition)} AND operation_id = 'op-z-ac2'`);
    expect(await desk.get(merger.id, '/receipts/pulls/op-x-ac2')).toEqual({ status: 200, body: null });
    expect(await desk.get(author.id, '/receipts/commits/op-z-ac2')).toEqual({ status: 200, body: null });
    const revoke = (who: Account) =>
      sql(`UPDATE rx_team.members SET permissions = array_remove(permissions, 'read'), generation = generation + 1
        WHERE team_id = ${literal(teamId)} AND user_id = ${literal(who.id)}`);
    const restore = (who: Account) =>
      sql(`UPDATE rx_team.members SET permissions = array_append(permissions, 'read'), generation = generation + 1
        WHERE team_id = ${literal(teamId)} AND user_id = ${literal(who.id)}`);
    await revoke(merger);
    try {
      expect(await desk.get(merger.id, '/receipts/pulls/op-x-ac2')).toMatchObject({
        status: 403,
        body: { error: 'forbidden' }
      });
      expect((await desk.get(merger.id, '/receipts/commits/op-z-ac2')).status).toBe(403);
    } finally {
      await restore(merger);
    }
  });

  it('AC#3 250 个 PR 按「打开、作者甲」每页 50 条翻到底：只含符合条件的、顺序稳定、不重不漏；翻页中途新建的 PR 不打乱后面的页', async () => {
    const desk = await opened('ac3');
    const others = `ARRAY[${[merger, admin, carol].map(who => literal(who.id)).join(', ')}]`;
    // 夹具：250 个 PR 都在一小时之前，两两同一时刻（毫秒精度，与服务端写下的相同），作者与状态各不相同
    await sql(`INSERT INTO rx_team.pulls (team_id, app_id, pull_id, source_ref, title, author_id, state, revision,
        merge_commit_id, merged_by, created_at, updated_at)
      SELECT ${literal(desk.partition.teamId)}, ${literal(desk.partition.appId)}, 'seed-' || md5(i::text),
        'tasks/seed-' || i, 'seed ' || i,
        CASE WHEN i % 2 = 0 THEN ${literal(author.id)} ELSE (${others})[i % 3 + 1] END,
        CASE WHEN i % 10 = 9 THEN 'merged' WHEN i % 4 = 1 THEN 'closed' ELSE 'open' END, 1,
        CASE WHEN i % 10 = 9 THEN 'seed-merge-' || i END, CASE WHEN i % 10 = 9 THEN ${literal(merger.id)} END,
        t.at, t.at
      FROM generate_series(0, 249) AS i,
        LATERAL (SELECT date_trunc('milliseconds', now()) - interval '1 hour' - (i / 2) * interval '1 second' AS at) t`);
    const expected = (
      await sql(`SELECT string_agg(pull_id, ',' ORDER BY updated_at DESC, pull_id COLLATE "C" DESC) FROM rx_team.pulls
        WHERE ${where(desk.partition)} AND state = 'open' AND author_id = ${literal(author.id)}`)
    ).split(',');
    expect(expected.length).toBeGreaterThan(50);
    const query = `/pull-page?state=open&authorId=${author.id}&limit=50`;
    const seen: string[] = [];
    let page = (await desk.get(reviewer.id, query)).body as TeamPullPage;
    seen.push(...page.items.map(item => item.pull.pullId));
    const late = await raised(desk, author, 'late', [insert('late', 'LATE', 1)]);
    while (page.nextCursor !== null) {
      const next = await desk.get(reviewer.id, `${query}&cursor=${encodeURIComponent(page.nextCursor)}`);
      expect(next.status).toBe(200);
      page = next.body as TeamPullPage;
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map(item => item.pull.pullId));
    }
    expect(seen).toEqual(expected);
    const first = (await desk.get(reviewer.id, query)).body as TeamPullPage;
    expect(first.items[0].pull.pullId).toBe(late.pull.pullId);
    expect(first.items.every(item => item.pull.state === 'open' && item.pull.authorId === author.id)).toBe(true);
    const view = (await desk.get(reviewer.id, `/pulls/${late.pull.pullId}`)).body as TeamPullView;
    expect(first.items[0]).toEqual({ pull: view.pull, can: view.viewer.can });
  });

  it('AC#4 丙的收件箱只有「能批准、尚未批准」的那个；与逐个读 PR 的 can.approve 一致；整个收件箱一次请求', async () => {
    const desk = await opened('ac4', {
      stages: [
        { id: 'business', name: '业务', minimum: 1, reviewers: [reviewer.id], after: [] },
        { id: 'legal', name: '法务', minimum: 1, reviewers: [carol.id], after: ['business'] }
      ],
      keepApprovals: false
    });
    const ready = await raised(desk, author, 'ready', [insert('r1', 'R1', 1)]);
    expect((await approve(desk, reviewer, ready.pull.pullId, ready.candidate.candidateId)).status).toBe(200);
    const approved = await raised(desk, author, 'approved', [insert('a1', 'A1', 1)]);
    expect((await approve(desk, reviewer, approved.pull.pullId, approved.candidate.candidateId)).status).toBe(200);
    expect((await approve(desk, carol, approved.pull.pullId, approved.candidate.candidateId)).status).toBe(200);
    const own = await raised(desk, carol, 'own', [insert('o1', 'O1', 1)]);
    expect((await approve(desk, reviewer, own.pull.pullId, own.candidate.candidateId)).status).toBe(200);
    const waiting = await raised(desk, author, 'waiting', [insert('w1', 'W1', 1)]);
    const inbox = await desk.get(carol.id, '/inbox');
    expect(inbox.status).toBe(200);
    const items = inbox.body as TeamPullListItem[];
    expect(items.map(item => item.pull.pullId)).toEqual([ready.pull.pullId]);
    const views: TeamPullView[] = [];
    for (const { pull } of [ready, approved, own, waiting])
      views.push((await desk.get(carol.id, `/pulls/${pull.pullId}`)).body as TeamPullView);
    expect(items[0]).toEqual({ pull: views[0].pull, can: views[0].viewer.can });
    expect(views.map(view => view.viewer.can.approve)).toEqual([true, true, false, false]);
    expect(views[1].stages.find(stage => stage.id === 'legal')?.approverIds).toEqual([carol.id]);
    expect(((await desk.get(reviewer.id, '/inbox')).body as TeamPullListItem[]).map(item => item.pull.pullId)).toEqual([
      waiting.pull.pullId
    ]);
  });

  it('AC#5 当前候选给出 3 条记录的位置与字段新旧值；主干前进、重新生成、合并之后旧候选按标识仍可读，内容与生成时相同', async () => {
    const desk = await opened('ac5');
    await land(desk, 'seed', [insert('p1', 'A', 1), insert('p2', 'B', 2)]);
    const work = taskCommit('work-1', await trunkOf(desk), author.id, [
      priceUnit('update', 'p1', { amount: 10 }, { amount: 1 }),
      priceUnit('update', 'p2', { amount: 20 }, { amount: 2 }),
      insert('p3', 'C', 3)
    ]);
    expect((await desk.upload(author.id, 'tasks/work', [work])).status).toBe(200);
    await land(desk, 'rival', [priceUnit('update', 'p1', { amount: 5 }, { amount: 1 })]);
    const pull = (await desk.post(author.id, '/pulls', { sourceRef: 'tasks/work', title: 'work' })).body as TeamPull;
    const choice = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'source' };
    const first = (
      await desk.post(author.id, `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [choice] })
    ).body as TeamCandidate;
    const read = (candidateId: string) =>
      desk.get(reader.id, `/pulls/${pull.pullId}/candidates/${candidateId}`) as Promise<{
        status: number;
        body: TeamCandidateChangePage;
      }>;
    const current = await read(first.candidateId);
    expect(current.status).toBe(200);
    expect(current.body).toEqual({
      candidate: first,
      total: 3,
      nextCursor: null,
      changes: [
        {
          namespace: 'public',
          entity: 'Price',
          entityId: 'p1',
          operation: 'update',
          before: { id: 'p1', sku: 'A', amount: 5 },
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
      ]
    });
    await land(desk, 'later', [insert('p9', 'Z', 9)]);
    const second = (
      await desk.post(author.id, `/pulls/${pull.pullId}/candidates`, { expectedRevision: 2, resolutions: [choice] })
    ).body as TeamCandidate;
    expect(second.target).not.toBe(first.target);
    expect((await read(first.candidateId)).body).toEqual(current.body);
    expect((await approve(desk, reviewer, pull.pullId, second.candidateId)).status).toBe(200);
    expect((await merge(desk, pull.pullId, second)).status).toBe(200);
    expect((await read(first.candidateId)).body).toEqual(current.body);
    const regenerated = (await read(second.candidateId)).body;
    expect(regenerated.changes).toEqual(current.body.changes);
    const paged = (await desk.get(reader.id, `/pulls/${pull.pullId}/candidates/${first.candidateId}?limit=2`))
      .body as TeamCandidateChangePage;
    expect(paged).toMatchObject({ total: 3, nextCursor: '2', changes: current.body.changes.slice(0, 2) });
  });

  it('AC#6 manage 成员按类别与时间范围分页读到符合条件的审计；只读成员与只有 review 的成员被拒（403）', async () => {
    const desk = await opened('ac6', { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false });
    await land(desk, 'a', [insert('p1', 'A', 1)]);
    const { pull, candidate } = await raised(desk, author, 'b', [insert('p2', 'B', 2)]);
    const changes = {
      verdict: 'request_changes',
      reason: '金额不对',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    };
    expect((await desk.post(reviewer.id, `/pulls/${pull.pullId}/reviews`, changes)).status).toBe(200);
    const dismiss = { verdict: 'dismiss', reviewerId: reviewer.id, reason: '审核者已离开', expectedRevision: 1 };
    expect((await desk.post(admin.id, `/pulls/${pull.pullId}/reviews`, dismiss)).status).toBe(200);
    const all = (await desk.get(admin.id, '/audit')).body as TeamAuditPage;
    expect(all.entries.map(entry => entry.kind)).toEqual(['dismiss', 'merge', 'policy', 'schema']);
    expect(all.entries[0]).toMatchObject({ kind: 'dismiss', pullId: pull.pullId, actorId: admin.id });
    expect(all.entries[1]).toMatchObject({ kind: 'merge', actorId: merger.id });
    const kinds = (await desk.get(admin.id, '/audit?kind=merge&kind=dismiss')).body as TeamAuditPage;
    expect(kinds.entries.map(entry => entry.kind)).toEqual(['dismiss', 'merge']);
    const [dismissed, , policy] = all.entries;
    const window = (
      await desk.get(
        admin.id,
        `/audit?from=${encodeURIComponent(policy.createdAt)}&to=${encodeURIComponent(dismissed.createdAt)}`
      )
    ).body as TeamAuditPage;
    expect(window.entries.map(entry => entry.kind)).toEqual(['merge', 'policy']);
    const first = (await desk.get(admin.id, '/audit?limit=3')).body as TeamAuditPage;
    expect(first.entries.map(entry => entry.kind)).toEqual(['dismiss', 'merge', 'policy']);
    const rest = (await desk.get(admin.id, `/audit?limit=3&cursor=${first.nextCursor ?? ''}`)).body as TeamAuditPage;
    expect(rest).toMatchObject({ nextCursor: null, entries: [{ kind: 'schema' }] });
    expect(await desk.get(reader.id, '/audit')).toMatchObject({
      status: 403,
      body: { error: 'forbidden', details: { problem: 'needs_manage' } }
    });
    expect((await desk.get(reviewer.id, '/audit?kind=merge')).status).toBe(403);
  });
});
