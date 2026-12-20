/**
 * US-337 AC#1～#5 的真栈用例（AC#10）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`，不装扩展的入口），两个入口跑同一组用例（`describe.each`），各用自己的分区。请求直接发 HTTP，
 * 规则版本以迁移所有者在库里读到的为准。
 */
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamApprovalStage, TeamMergePolicy } from '../../pull-protocol.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import { accessToken, account, container, literal, member, runId, sql, team, url, type Account } from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

async function send(base: string, userId: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const headers = new Headers({ authorization: `Bearer ${accessToken(userId)}` });
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** 一个分区上的请求：命令自带新的操作 ID。 */
function deskOf(base: string, partition: TeamCommitPartition) {
  const prefix = `/teams/${partition.teamId}/apps/${partition.appId}`;
  const op = () => `op-${partition.appId}-${randomUUID()}`;
  return {
    partition,
    get: (userId: string, path: string) => send(base, userId, 'GET', `${prefix}${path}`),
    post: (userId: string, path: string, body: object) =>
      send(base, userId, 'POST', `${prefix}${path}`, { operationId: op(), ...body }),
    upload: (userId: string, ref: string, commits: Parameters<typeof uploadBody>[2]) =>
      send(base, userId, 'POST', `${prefix}/commits`, uploadBody(ref, null, commits, op()))
  };
}
type Desk = ReturnType<typeof deskOf>;

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
/** 库里的规则版本。 */
const policyRevisionOf = (partition: TeamCommitPartition) =>
  sql(`SELECT policy_revision FROM rx_team.workbenches WHERE ${where(partition)}`);

const teamId = `s-${runId}`;
let admin: Account;
let author: Account;
let business: Account;
let finance: Account;
let legal: Account;
let merger: Account;
let reader: Account;
let retired: Account;
let outsider: Account;

beforeAll(async () => {
  [admin, author, business, finance, legal, merger, reader, retired, outsider] = await Promise.all(
    [
      's-admin',
      's-author',
      's-business',
      's-finance',
      's-legal',
      's-merger',
      's-reader',
      's-retired',
      's-outsider'
    ].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, business, ['read', 'review']);
  await member(teamId, finance, ['read', 'review']);
  await member(teamId, legal, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
  await member(teamId, retired, ['read', 'review']);
  await sql(
    `UPDATE rx_team.members SET active = false WHERE team_id = ${literal(teamId)} AND user_id = ${literal(retired.id)}`
  );
});

describe.skipIf(!url || !container).each(entries)('US-337 审批阶段带前置（命令入口：%s）', (entry, base) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `stage-${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });
  const stage = (id: string, name: string, reviewers: string[], after: string[]): TeamApprovalStage => ({
    id,
    name,
    minimum: 1,
    reviewers,
    after
  });
  const parallel = (): TeamApprovalStage[] => [
    stage('business', '业务', [business.id], []),
    stage('finance', '财务', [finance.id], [])
  ];
  const withLegal = (): TeamMergePolicy => ({
    stages: [...parallel(), stage('legal', '法务', [legal.id], ['business', 'finance'])],
    keepApprovals: false
  });

  /** 登记清单、建主干（可选规则）。 */
  async function opened(name: string, policy?: TeamMergePolicy): Promise<Desk> {
    const desk = deskOf(base, partitionOf(name));
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    if (policy)
      expect((await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy })).status).toBe(200);
    expect((await desk.upload(author.id, 'main', [rootCommit('root')])).status).toBe(200);
    return desk;
  }

  /** 作者开一个新增价格的 PR 并生成候选。 */
  async function raised(desk: Desk) {
    const commit = taskCommit('raise-1', 'root', author.id, [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })
    ]);
    expect((await desk.upload(author.id, 'tasks/raise', [commit])).status).toBe(200);
    const pullId = String(
      (await desk.post(author.id, '/pulls', { sourceRef: 'tasks/raise', title: 'raise' })).body['pullId']
    );
    const candidate = (
      await desk.post(author.id, `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
    ).body;
    return { pullId, candidate };
  }

  const approve = (desk: Desk, who: Account, pullId: string, candidateId: unknown) =>
    desk.post(who.id, `/pulls/${pullId}/reviews`, { verdict: 'approve', candidateId, expectedRevision: 0 });
  const merge = (desk: Desk, pullId: string, candidate: Record<string, unknown>) =>
    desk.post(merger.id, `/pulls/${pullId}/merge`, {
      candidateId: candidate['candidateId'],
      expectedSourceHead: candidate['source'],
      expectedTargetHead: candidate['target']
    });

  it('AC#1 业务与财务都没有前置：财务先批、业务后批，都被接受、各归入自己的阶段，两者凑齐之后可以合并', async () => {
    const desk = await opened('ac1', { stages: parallel(), keepApprovals: false });
    const { pullId, candidate } = await raised(desk);
    expect((await approve(desk, finance, pullId, candidate['candidateId'])).status).toBe(200);
    expect((await approve(desk, business, pullId, candidate['candidateId'])).status).toBe(200);
    const view = (await desk.get(merger.id, `/pulls/${pullId}`)).body;
    expect(view['stages']).toEqual([
      { id: 'business', name: '业务', minimum: 1, after: [], approverIds: [business.id], complete: true, waiting: [] },
      { id: 'finance', name: '财务', minimum: 1, after: [], approverIds: [finance.id], complete: true, waiting: [] }
    ]);
    expect(view['blockers']).toEqual([]);
    expect(await merge(desk, pullId, candidate)).toMatchObject({ status: 200, body: { pullId, trunk: 'main' } });
  });

  it('AC#2 法务等业务与财务：只有业务凑齐时法务批准回 409 blocked、写明在等财务；财务凑齐之后被接受', async () => {
    const desk = await opened('ac2', withLegal());
    const { pullId, candidate } = await raised(desk);
    expect((await approve(desk, business, pullId, candidate['candidateId'])).status).toBe(200);
    const early = await approve(desk, legal, pullId, candidate['candidateId']);
    expect(early).toMatchObject({
      status: 409,
      body: { error: 'blocked', details: { reasons: ['stage_waiting'], waiting: ['finance'] } }
    });
    expect(
      ((await desk.get(legal.id, `/pulls/${pullId}`)).body['stages'] as { waiting: string[] }[]).map(s => s.waiting)
    ).toEqual([[], [], ['finance']]);
    expect((await approve(desk, finance, pullId, candidate['candidateId'])).status).toBe(200);
    expect((await approve(desk, legal, pullId, candidate['candidateId'])).status).toBe(200);
    expect(await merge(desk, pullId, candidate)).toMatchObject({ status: 200, body: { pullId } });
  });

  it('AC#3 前置引用不存在的阶段、引用自身、引用排在后面的阶段、阶段标识重复：都回 400 invalid、写明出问题的阶段，规则版本不变', async () => {
    const desk = await opened('ac3');
    const cases: [TeamApprovalStage[], string, string][] = [
      [[stage('a', 'A', [], []), stage('b', 'B', [], ['ghost'])], 'policy.stages[1].after[0]', 'b'],
      [[stage('a', 'A', [], []), stage('b', 'B', [], ['b'])], 'policy.stages[1].after[0]', 'b'],
      [[stage('a', 'A', [], ['b']), stage('b', 'B', [], [])], 'policy.stages[0].after[0]', 'a'],
      [[stage('a', 'A', [], []), stage('a', 'B', [], [])], 'policy.stages[1].id', 'a']
    ];
    for (const [stages, field, stageId] of cases) {
      const refused = await desk.post(admin.id, '/workbench/policy', {
        expectedRevision: 1,
        policy: { stages, keepApprovals: false }
      });
      expect(refused).toMatchObject({
        status: 400,
        body: { error: 'invalid', details: { problem: 'invalid_request', field, stage: stageId } }
      });
    }
    expect(await policyRevisionOf(desk.partition)).toBe('1');
  });

  it('AC#4 所需人数 100 成功，101 回 400 invalid 且规则版本不变', async () => {
    const desk = await opened('ac4');
    const hundred = { stages: [{ ...stage('a', 'A', [], []), minimum: 100 }], keepApprovals: false };
    expect(await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy: hundred })).toMatchObject({
      status: 200,
      body: { policyRevision: 2, protection: 'staged' }
    });
    const tooMany = { stages: [{ ...stage('a', 'A', [], []), minimum: 101 }], keepApprovals: false };
    expect(await desk.post(admin.id, '/workbench/policy', { expectedRevision: 2, policy: tooMany })).toMatchObject({
      status: 400,
      body: { error: 'invalid', details: { field: 'policy.stages[0].minimum' } }
    });
    expect(await policyRevisionOf(desk.partition)).toBe('2');
  });

  it('ADMIN-US-290 P4（D-44）：带标识的阶段同名照收、旧形状同名回 400；10000 个字符的阶段名、标题与理由照收，10001 个字符的标题回 400', async () => {
    const desk = await opened('p4');
    const long = 'x'.repeat(10_000);
    const policy = async (expectedRevision: number, stages: unknown[]) =>
      desk.post(admin.id, '/workbench/policy', { expectedRevision, policy: { stages, keepApprovals: false } });
    const same = [stage('business', '审核', [business.id], []), stage('finance', '审核', [finance.id], ['business'])];
    expect(await policy(1, same)).toMatchObject({ status: 200, body: { policyRevision: 2 } });
    const legacy = [
      { name: '审核', minimum: 1, reviewers: [] },
      { name: '审核', minimum: 1, reviewers: [] }
    ];
    expect(await policy(2, legacy)).toMatchObject({
      status: 400,
      body: { error: 'invalid', details: { field: 'policy.stages' } }
    });
    expect(await policy(2, [stage('business', long, [business.id], [])])).toMatchObject({
      status: 200,
      body: { policyRevision: 3 }
    });
    expect(
      await sql(
        `SELECT length(policy -> 'stages' -> 0 ->> 'name') FROM rx_team.workbenches WHERE ${where(desk.partition)}`
      )
    ).toBe('10000');
    const commit = taskCommit('long-1', 'root', author.id, [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })
    ]);
    expect((await desk.upload(author.id, 'tasks/long', [commit])).status).toBe(200);
    const tooLong = await desk.post(author.id, '/pulls', { sourceRef: 'tasks/long', title: `${long}x` });
    expect(tooLong).toMatchObject({ status: 400, body: { error: 'invalid', details: { field: 'title' } } });
    const created = await desk.post(author.id, '/pulls', { sourceRef: 'tasks/long', title: long });
    expect(created.status).toBe(200);
    const pullId = String(created.body['pullId']);
    const changes = await desk.post(business.id, `/pulls/${pullId}/reviews`, {
      verdict: 'request_changes',
      reason: long,
      expectedRevision: 0
    });
    expect(changes.status).toBe(200);
    expect(
      await sql(`SELECT concat_ws('/', (SELECT length(title) FROM rx_team.pulls WHERE ${where(desk.partition)}),
        (SELECT length(reason) FROM rx_team.reviews WHERE ${where(desk.partition)}))`)
    ).toBe('10000/10000');
  });

  it('AC#5 指定审核人里有非成员、已停用的成员、没有 review 的成员：回 400 invalid、逐个列出；全是合格成员时成功', async () => {
    const desk = await opened('ac5');
    const policy = {
      stages: [
        stage('business', '业务', [business.id, outsider.id], []),
        stage('finance', '财务', [retired.id, finance.id, reader.id], [])
      ],
      keepApprovals: false
    };
    expect(await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy })).toMatchObject({
      status: 400,
      body: {
        error: 'invalid',
        details: {
          problem: 'invalid_reviewers',
          reviewers: [
            { userId: outsider.id, problem: 'not_member' },
            { userId: retired.id, problem: 'not_member' },
            { userId: reader.id, problem: 'needs_review' }
          ]
        }
      }
    });
    expect(await policyRevisionOf(desk.partition)).toBe('1');
    expect(await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy: withLegal() })).toMatchObject({
      status: 200,
      body: { policyRevision: 2 }
    });
    const read = (await desk.get(reader.id, '/workbench')).body;
    expect(read['policy']).toEqual(withLegal());
  });

  it('AC#7 本故事之前登记的旧形状规则（库里的阶段没有标识与 after）：读出带推导的标识与前置，财务照旧要等业务', async () => {
    const desk = await opened('ac7');
    const legacy = {
      stages: [
        { name: 'business', minimum: 1, reviewers: [business.id] },
        { name: 'finance', minimum: 1, reviewers: [finance.id] }
      ],
      keepApprovals: false
    };
    await sql(
      `UPDATE rx_team.workbenches SET policy = ${literal(JSON.stringify(legacy))}::jsonb WHERE ${where(desk.partition)}`
    );
    expect((await desk.get(reader.id, '/workbench')).body['policy']).toEqual({
      stages: [
        { id: 'business', name: 'business', minimum: 1, reviewers: [business.id], after: [] },
        { id: 'finance', name: 'finance', minimum: 1, reviewers: [finance.id], after: ['business'] }
      ],
      keepApprovals: false
    });
    const { pullId, candidate } = await raised(desk);
    expect(await approve(desk, finance, pullId, candidate['candidateId'])).toMatchObject({
      status: 409,
      body: { error: 'blocked', details: { reasons: ['stage_waiting'], waiting: ['business'] } }
    });
    expect((await approve(desk, business, pullId, candidate['candidateId'])).status).toBe(200);
    expect((await approve(desk, finance, pullId, candidate['candidateId'])).status).toBe(200);
    expect(await merge(desk, pullId, candidate)).toMatchObject({ status: 200, body: { pullId } });
  });
});
