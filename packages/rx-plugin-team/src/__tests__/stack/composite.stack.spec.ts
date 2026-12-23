/**
 * US-338 AC#1～#9 的真栈用例（AC#11）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`），两个入口跑同一组用例（`describe.each`），各用自己的分区。请求直接发 HTTP，行数、主干头与 PR 行的自动合并
 * 列以迁移所有者在库里读到的为准。AC#7 的「检查发现」是扩展的合并阻塞：走两个入口 `/ext` 之下装了测试应用的命令入口
 * （`stack-extension.ts`，未解决的必需线程阻塞合并），分区以 `ext-` 开头。P-E5（Admin ADMIN-US-290 E2 的平台后续）的一步转到目标状态也走
 * `/ext`：扩展每条命令记一行审计，每一步写入的失败由临时挂在表上的触发器注入。
 */
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamMergePolicy } from '../../pull-protocol.js';
import type { TeamChangeUnit } from '../../pull-records.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  literal,
  member,
  runId,
  sql,
  team,
  url,
  type Account
} from './stack-env.js';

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

const record = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

/** 一个分区上的请求：命令不带操作 ID 时自带新的。 */
function deskOf(base: string, partition: TeamCommitPartition) {
  const prefix = `/teams/${partition.teamId}/apps/${partition.appId}`;
  const op = () => `op-${partition.appId}-${randomUUID()}`;
  return {
    partition,
    get: (userId: string, path: string) => send(base, userId, 'GET', `${prefix}${path}`),
    post: (userId: string, path: string, body: object) =>
      send(base, userId, 'POST', `${prefix}${path}`, { operationId: op(), ...body }),
    upload: (userId: string, ref: string, expectedHead: string | null, commits: Parameters<typeof uploadBody>[2]) =>
      send(base, userId, 'POST', `${prefix}/commits`, uploadBody(ref, expectedHead, commits, op()))
  };
}
type Desk = ReturnType<typeof deskOf>;

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
/** 分区里各表的行数：PR、候选、审核、审计与 PR 命令的回执。 */
const counts = (partition: TeamCommitPartition) =>
  sql(`SELECT concat_ws(',',
    (SELECT count(*) FROM rx_team.pulls WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.candidates WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.reviews WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.audit WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.pull_operations WHERE ${where(partition)}))`);
/** 库里的主干头。 */
const trunkOf = (partition: TeamCommitPartition) =>
  sql(`SELECT head FROM rx_team.refs WHERE ${where(partition)} AND ref = 'main'`);
/** 一个 PR 的整行。 */
const pullRow = (partition: TeamCommitPartition, pullId: string) =>
  sql(`SELECT row_to_json(p) FROM rx_team.pulls p WHERE ${where(partition)} AND pull_id = ${literal(pullId)}`);
/** 团队行的修订号：每次团队频道通知加一。 */
const teamRevision = () => sql(`SELECT revision FROM rx_team.teams WHERE team_id = ${literal(teamId)}`).then(Number);
/** 测试应用在分区里的审计：命令与条数。 */
const appAudit = (partition: TeamCommitPartition, command: string) =>
  sql(`SELECT count(*) FROM rx_team_ext_test.audit WHERE ${where(partition)} AND command = ${literal(command)}`).then(
    Number
  );
/** 某个调用者在分区里记下的回执条数。 */
const receiptsOf = (partition: TeamCommitPartition, who: Account) =>
  sql(`SELECT count(*) FROM rx_team.pull_operations WHERE ${where(partition)} AND actor_id = ${literal(who.id)}`);

const teamId = `c-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let finance: Account;
let merger: Account;
let enabler: Account;
let reader: Account;

beforeAll(async () => {
  [admin, author, reviewer, finance, merger, enabler, reader] = await Promise.all(
    ['c-admin', 'c-author', 'c-reviewer', 'c-finance', 'c-merger', 'c-enabler', 'c-reader'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, finance, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, enabler, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
});

/** 以管理员经成员命令改一名成员的权限（代次加一）。 */
async function setPermissions(who: Account, permissions: string[]): Promise<void> {
  const generation = Number(
    await sql(
      `SELECT generation FROM rx_team.members WHERE team_id = ${literal(teamId)} AND user_id = ${literal(who.id)}`
    )
  );
  const { error } = await clientOf(admin.id).rpc('rx_team_set_permissions', {
    p_team_id: teamId,
    p_user_id: who.id,
    p_permissions: permissions,
    p_expected_generation: generation
  });
  expect(error).toBeNull();
}

describe.skipIf(!url || !container).each(entries)('US-338 组合命令（命令入口：%s）', (entry, base) => {
  const suffix = entry.startsWith('Node') ? 'node' : 'edge';
  const partitionOf = (name: string): TeamCommitPartition => ({ teamId, appId: `cmp-${suffix}-${name}` });
  const direct: TeamMergePolicy = { stages: [], keepApprovals: false };
  const twoStages = (): TeamMergePolicy => ({
    stages: [
      { name: 'business', minimum: 1, reviewers: [reviewer.id, admin.id] },
      { name: 'finance', minimum: 1, reviewers: [finance.id] }
    ],
    keepApprovals: false
  });

  /** 登记清单、建主干（可选规则）。 */
  async function opened(desk: Desk, policy?: TeamMergePolicy): Promise<Desk> {
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    if (policy)
      expect((await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy })).status).toBe(200);
    expect((await desk.upload(author.id, 'main', null, [rootCommit('root')])).status).toBe(200);
    return desk;
  }
  const open = (name: string, policy?: TeamMergePolicy) => opened(deskOf(base, partitionOf(name)), policy);

  /** 从 `parent` 推一条任务分支（一个提交），交回来源头。 */
  async function push(desk: Desk, who: Account, name: string, parent: string, units: TeamChangeUnit[]) {
    const commit = taskCommit(`${name}-1`, parent, who.id, units);
    expect((await desk.upload(who.id, `tasks/${name}`, null, [commit])).status).toBe(200);
    return commit.commitId;
  }
  const insert = (id: string, fields: Record<string, unknown>) => priceUnit('insert', id, { id, ...fields });
  const submit = (desk: Desk, who: Account, name: string, head: string, extra: object = {}) =>
    desk.post(who.id, '/pulls/submit', { sourceRef: `tasks/${name}`, title: name, expectedSourceHead: head, ...extra });
  const mergeBranch = (desk: Desk, who: Account, name: string, head: string, extra: object = {}) =>
    desk.post(who.id, '/pulls/merge-branch', {
      sourceRef: `tasks/${name}`,
      title: name,
      expectedSourceHead: head,
      ...extra
    });
  /** 以某人批准并合并当前候选（审核修订号取读到的）。 */
  async function approveAndMerge(desk: Desk, who: Account, pullId: string, extra: object = {}) {
    const view = (await desk.get(who.id, `/pulls/${pullId}`)).body;
    const candidate = record(view['candidate']);
    return desk.post(who.id, `/pulls/${pullId}/approve-merge`, {
      candidateId: candidate['candidateId'],
      expectedRevision: record(view['viewer'])['reviewRevision'],
      expectedSourceHead: candidate['source'],
      expectedTargetHead: candidate['target'],
      ...extra
    });
  }
  const approve = async (desk: Desk, who: Account, pullId: string, candidateId?: unknown) => {
    const view = (await desk.get(who.id, `/pulls/${pullId}`)).body;
    return desk.post(who.id, `/pulls/${pullId}/reviews`, {
      verdict: 'approve',
      candidateId: candidateId ?? record(view['pull'])['candidateId'],
      expectedRevision: record(view['viewer'])['reviewRevision']
    });
  };
  const toggle = async (desk: Desk, who: Account, pullId: string, enabled: boolean, extra: object = {}) => {
    const view = (await desk.get(who.id, `/pulls/${pullId}`)).body;
    return desk.post(who.id, `/pulls/${pullId}/auto-merge`, {
      enabled,
      expectedRevision: record(view['pull'])['revision'],
      ...extra
    });
  };
  const pullOf = async (desk: Desk, pullId: string) => record((await desk.get(admin.id, `/pulls/${pullId}`)).body);
  /** 作者送审一条分支，合并者批准并合并：交回新的主干头。 */
  async function land(desk: Desk, name: string, parent: string, units: TeamChangeUnit[]): Promise<string> {
    const head = await push(desk, author, name, parent, units);
    const pull = record((await submit(desk, author, name, head)).body['pull']);
    const merged = await approveAndMerge(desk, merger, String(pull['pullId']));
    expect(merged.status).toBe(200);
    return String(record(merged.body['merge'])['mergeCommitId']);
  }

  it('AC#1 一步送审：带当前来源头一个事务里建 PR 并生成带冲突的候选、回执一条；带旧的来源头 stale，什么都没写', async () => {
    const desk = await open('ac1');
    const seeded = await land(desk, 'seed', 'root', [insert('p1', { sku: 'A', amount: 100 })]);
    const head = await push(desk, author, 'raise', seeded, [
      priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })
    ]);
    await land(desk, 'cut', seeded, [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const receipts = Number(await receiptsOf(desk.partition, author));
    const submitted = await submit(desk, author, 'raise', head);
    expect(submitted.status).toBe(200);
    expect(submitted.body['pull']).toMatchObject({ state: 'open', revision: 2, autoMerge: null });
    expect(record(submitted.body['candidate'])['conflicts']).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount', base: 100, source: 120, target: 110 }
    ]);
    expect(Number(await receiptsOf(desk.partition, author))).toBe(receipts + 1);

    const first = await push(desk, author, 'other', seeded, [insert('p2', { sku: 'B', amount: 2 })]);
    const second = taskCommit('other-2', first, author.id, [priceUnit('update', 'p2', { amount: 3 }, { amount: 2 })]);
    expect((await desk.upload(author.id, 'tasks/other', first, [second])).status).toBe(200);
    const before = await counts(desk.partition);
    const stale = await submit(desk, author, 'other', first);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: 'stale', details: { problem: 'source_moved', source: 'other-2' } });
    expect(await counts(desk.partition)).toBe(before);
  });

  it('AC#2 一键合并：direct 档、持有 edit 与 merge，一个事务里建 PR、生成候选、合并；审计与回执各一条', async () => {
    const desk = await open('ac2', direct);
    const head = await push(desk, merger, 'quick', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const [pulls, candidates, reviews, audits, receipts] = (await counts(desk.partition)).split(',').map(Number);
    const landed = await mergeBranch(desk, merger, 'quick', head);
    expect(landed.status).toBe(200);
    const mergeCommitId = record(landed.body['merge'])['mergeCommitId'];
    expect(landed.body['pull']).toMatchObject({ state: 'merged', mergedBy: merger.id, mergeCommitId });
    expect(await trunkOf(desk.partition)).toBe(mergeCommitId);
    expect(await counts(desk.partition)).toBe([pulls + 1, candidates + 1, reviews, audits + 1, receipts + 1].join(','));
    expect(
      await sql(`SELECT kind || ' ' || actor_id || ' ' || (details ->> 'trigger') FROM rx_team.audit
        WHERE ${where(desk.partition)} ORDER BY seq DESC LIMIT 1`)
    ).toBe(`merge ${merger.id} merge_branch`);
  });

  it('AC#3 一键合并：有冲突、检查有发现整笔回滚并写明；需要审核的档位以 forbidden 拒绝', async () => {
    const desk = await open('ac3', direct);
    const seed = await push(desk, merger, 'seed', 'root', [insert('p1', { sku: 'A', amount: 100 })]);
    const seeded = String(record((await mergeBranch(desk, merger, 'seed', seed)).body['merge'])['mergeCommitId']);
    const raise = await push(desk, merger, 'raise', seeded, [
      priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })
    ]);
    const cut = await push(desk, admin, 'cut', seeded, [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    expect((await mergeBranch(desk, admin, 'cut', cut)).status).toBe(200);
    let before = await counts(desk.partition);
    const conflict = await mergeBranch(desk, merger, 'raise', raise);
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ error: 'blocked', details: { reasons: ['conflicts'], findings: [] } });
    expect(record(conflict.body['details'])['conflicts']).toHaveLength(1);
    expect(await counts(desk.partition)).toBe(before);
    const dup = await push(desk, merger, 'dup', await trunkOf(desk.partition), [insert('p2', { sku: 'A' })]);
    before = await counts(desk.partition);
    const findings = await mergeBranch(desk, merger, 'dup', dup);
    expect(findings.status).toBe(409);
    expect(findings.body).toMatchObject({ error: 'blocked', details: { reasons: ['checks_failed'], conflicts: [] } });
    expect(await counts(desk.partition)).toBe(before);
    const guarded = await open('ac3-review');
    const quick = await push(guarded, merger, 'quick', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    before = await counts(guarded.partition);
    const refused = await mergeBranch(guarded, merger, 'quick', quick);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: 'forbidden', details: { problem: 'review_required' } });
    expect(await counts(guarded.partition)).toBe(before);
  });

  it('AC#4 批准并合并：只差我的批准时一个事务；还有要求修改时 blocked（changes_requested），批准没记下', async () => {
    const desk = await open('ac4');
    const head = await push(desk, author, 'one', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const pullId = String(record((await submit(desk, author, 'one', head)).body['pull'])['pullId']);
    const merged = await approveAndMerge(desk, merger, pullId);
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ review: { reviewerId: merger.id, verdict: 'approve' }, merge: { pullId } });
    expect((await pullOf(desk, pullId))['pull']).toMatchObject({ state: 'merged', mergedBy: merger.id });
    expect(
      await sql(
        `SELECT details ->> 'trigger' FROM rx_team.audit WHERE ${where(desk.partition)} ORDER BY seq DESC LIMIT 1`
      )
    ).toBe('approve_merge');

    const next = await push(desk, author, 'two', 'root', [insert('p2', { sku: 'B', amount: 2 })]);
    const second = String(record((await submit(desk, author, 'two', next)).body['pull'])['pullId']);
    expect(
      (
        await desk.post(finance.id, `/pulls/${second}/reviews`, {
          verdict: 'request_changes',
          reason: 'x',
          expectedRevision: 0
        })
      ).status
    ).toBe(200);
    const before = await counts(desk.partition);
    const blocked = await approveAndMerge(desk, merger, second);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: 'blocked', details: { reasons: ['changes_requested'] } });
    expect(await counts(desk.partition)).toBe(before);
  });

  it('AC#5 自动合并：最后一名审核者批准时同一个审核事务里以开启者的身份合并，回执是审核者的、带合并的结果', async () => {
    const desk = await open('ac5', twoStages());
    const head = await push(desk, author, 't', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const pullId = String(record((await submit(desk, author, 't', head)).body['pull'])['pullId']);
    const enabled = await toggle(desk, merger, pullId, true);
    expect(enabled.status).toBe(200);
    expect(enabled.body).toMatchObject({
      revision: 3,
      autoMerge: { enabledBy: merger.id, generation: 1, sourceHead: head }
    });
    const first = await approve(desk, reviewer, pullId);
    expect(first.status).toBe(200);
    expect(first.body).not.toHaveProperty('autoMerged');
    const last = await approve(desk, finance, pullId);
    expect(last.status).toBe(200);
    expect(last.body).toMatchObject({ reviewerId: finance.id, autoMerged: { pullId, trunk: 'main' } });
    const mergeCommitId = String(record(last.body['autoMerged'])['mergeCommitId']);
    expect((await pullOf(desk, pullId))['pull']).toMatchObject({
      state: 'merged',
      mergedBy: merger.id,
      autoMerge: null
    });
    expect(
      await sql(
        `SELECT author_id FROM rx_team.commits WHERE ${where(desk.partition)} AND commit_id = ${literal(mergeCommitId)}`
      )
    ).toBe(merger.id);
    expect(
      await sql(`SELECT count(*) FROM rx_team.pull_operations WHERE ${where(desk.partition)}
        AND actor_id = ${literal(finance.id)} AND receipt -> 'autoMerged' ->> 'mergeCommitId' = ${literal(mergeCommitId)}`)
    ).toBe('1');
    expect(
      await sql(
        `SELECT auto_merge_by IS NULL FROM rx_team.pulls WHERE ${where(desk.partition)} AND pull_id = ${literal(pullId)}`
      )
    ).toBe('t');
  });

  it('AC#6 复核不过：开启者的权限改过一次（又改回）、来源在开启之后推进——批准照常记下、不合并、开启状态清掉', async () => {
    const desk = await open('ac6');
    const head = await push(desk, author, 'p', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const pullId = String(record((await submit(desk, author, 'p', head)).body['pull'])['pullId']);
    expect((await toggle(desk, enabler, pullId, true)).status).toBe(200);
    await setPermissions(enabler, ['read', 'review']);
    await setPermissions(enabler, ['read', 'edit', 'review', 'merge']);
    const lapsed = await approve(desk, reviewer, pullId);
    expect(lapsed.status).toBe(200);
    expect(lapsed.body).toMatchObject({ autoMergeLapsed: { enabledBy: enabler.id, reason: 'permission' } });
    expect((await pullOf(desk, pullId))['pull']).toMatchObject({ state: 'open', autoMerge: null });

    const other = await push(desk, author, 's', 'root', [insert('p2', { sku: 'B', amount: 2 })]);
    const second = String(record((await submit(desk, author, 's', other)).body['pull'])['pullId']);
    expect((await toggle(desk, merger, second, true)).status).toBe(200);
    const more = taskCommit('s-2', other, author.id, [priceUnit('update', 'p2', { amount: 3 }, { amount: 2 })]);
    expect((await desk.upload(author.id, 'tasks/s', other, [more])).status).toBe(200);
    const revision = record((await pullOf(desk, second))['pull'])['revision'];
    expect(
      (await desk.post(author.id, `/pulls/${second}/candidates`, { expectedRevision: revision, resolutions: [] }))
        .status
    ).toBe(200);
    const moved = await approve(desk, reviewer, second);
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ autoMergeLapsed: { enabledBy: merger.id, reason: 'source_updated' } });
    expect((await pullOf(desk, second))['pull']).toMatchObject({ state: 'open', autoMerge: null });
  });

  it('AC#7 还有一个检查发现（扩展的合并阻塞）：批准记下、不合并、开启状态保留；修好检查、重新生成候选也不触发合并', async () => {
    const desk = await opened(deskOf(`${base}/ext`, { teamId, appId: `ext-cmp-${suffix}-ac7` }));
    const head = await push(desk, author, 't', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const submitted = await submit(desk, author, 't', head, { meta: { ticket: 'T-7' } });
    expect(submitted.status).toBe(200);
    const pullId = String(record(submitted.body['pull'])['pullId']);
    await sql(`INSERT INTO rx_team_ext_test.threads (team_id, app_id, thread_id, pull_id)
      VALUES (${literal(teamId)}, ${literal(desk.partition.appId)}, 'check-1', ${literal(pullId)})`);
    expect((await toggle(desk, merger, pullId, true)).status).toBe(200);
    const trunk = await trunkOf(desk.partition);
    const approved = await approve(desk, reviewer, pullId);
    expect(approved.status).toBe(200);
    expect(approved.body).not.toHaveProperty('autoMerged');
    expect(approved.body).not.toHaveProperty('autoMergeLapsed');
    let view = await pullOf(desk, pullId);
    expect(view['blockers']).toEqual(['extension']);
    expect(view['pull']).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger.id } });
    await sql(`UPDATE rx_team_ext_test.threads SET resolved = true
      WHERE team_id = ${literal(teamId)} AND app_id = ${literal(desk.partition.appId)} AND thread_id = 'check-1'`);
    expect((await pullOf(desk, pullId))['blockers']).toEqual([]);
    const revision = record(view['pull'])['revision'];
    expect(
      (await desk.post(author.id, `/pulls/${pullId}/candidates`, { expectedRevision: revision, resolutions: [] }))
        .status
    ).toBe(200);
    view = await pullOf(desk, pullId);
    expect(view['pull']).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger.id } });
    expect(await trunkOf(desk.partition)).toBe(trunk);
  });

  it('AC#8 四个命令以同一个操作 ID 重发返回原回执、行数不变；同一个操作 ID 换请求报 idempotency', async () => {
    const desk = await open('ac8');
    const head = await push(desk, author, 's', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const replayed = async (call: (extra: object) => Promise<Reply>, changed: object) => {
      const operationId = `op-replay-${randomUUID()}`;
      const original = await call({ operationId });
      expect(original.status).toBe(200);
      const before = await counts(desk.partition);
      const again = await call({ operationId });
      expect(again).toEqual(original);
      expect(await counts(desk.partition)).toBe(before);
      const conflicting = await call({ operationId, ...changed });
      expect(conflicting.status).toBe(409);
      expect(conflicting.body['error']).toBe('idempotency');
      return original.body;
    };
    const submitted = await replayed(extra => submit(desk, author, 's', head, extra), { title: '换了' });
    const pullId = String(record(submitted['pull'])['pullId']);
    await replayed(
      extra => desk.post(merger.id, `/pulls/${pullId}/auto-merge`, { enabled: true, expectedRevision: 2, ...extra }),
      { enabled: false }
    );
    const candidate = record(submitted['candidate']);
    const next = await push(desk, author, 'm', 'root', [insert('p2', { sku: 'B', amount: 2 })]);
    const pulled = record((await submit(desk, author, 'm', next)).body);
    const target = record(pulled['candidate']);
    await replayed(
      extra =>
        desk.post(merger.id, `/pulls/${String(record(pulled['pull'])['pullId'])}/approve-merge`, {
          candidateId: target['candidateId'],
          expectedRevision: 0,
          expectedSourceHead: target['source'],
          expectedTargetHead: target['target'],
          ...extra
        }),
      { reason: '换了' }
    );
    expect(candidate['source']).toBe(head);
    const plain = await open('ac8-direct', direct);
    const quick = await push(plain, merger, 'q', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const replayDirect = async (extra: object) => mergeBranch(plain, merger, 'q', quick, extra);
    const operationId = `op-replay-${randomUUID()}`;
    const original = await replayDirect({ operationId });
    expect(original.status).toBe(200);
    const before = await counts(plain.partition);
    expect(await replayDirect({ operationId })).toEqual(original);
    expect(await counts(plain.partition)).toBe(before);
    expect((await replayDirect({ operationId, title: '换了' })).body['error']).toBe('idempotency');
  });

  it('AC#9 回避名单：PR 作者与来源提交的作者批准并合并、开启自动合并之后做最后一个批准，都 forbidden（self_review）', async () => {
    const desk = await open('ac9');
    const own = await push(desk, admin, 'own', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const ownPull = String(record((await submit(desk, admin, 'own', own)).body['pull'])['pullId']);
    const selfMerge = await approveAndMerge(desk, admin, ownPull);
    expect(selfMerge.status).toBe(403);
    expect(selfMerge.body).toMatchObject({ details: { problem: 'self_review' } });
    expect((await toggle(desk, merger, ownPull, true)).status).toBe(200);
    const selfApprove = await approve(desk, admin, ownPull);
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body).toMatchObject({ details: { problem: 'self_review' } });
    expect((await pullOf(desk, ownPull))['pull']).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger.id } });
    const borrowed = await push(desk, merger, 'm', 'root', [insert('p2', { sku: 'B', amount: 2 })]);
    const borrowedPull = String(record((await submit(desk, author, 'm', borrowed)).body['pull'])['pullId']);
    expect((await approveAndMerge(desk, merger, borrowedPull)).body).toMatchObject({
      details: { problem: 'self_review' }
    });
  });

  it('AC#9 C04 回归例：批准 C1 不能授权 C2——批准并合并按 C1 stale，C1 的批准不触发自动合并，C2 的最后批准才合并', async () => {
    const desk = await open('ac9-c04');
    const seeded = await land(desk, 'seed', 'root', [insert('p1', { sku: 'A', amount: 100 })]);
    await push(desk, author, 'raise', seeded, [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const pullId = String(
      record((await desk.post(author.id, '/pulls', { sourceRef: 'tasks/raise', title: 'raise' })).body)['pullId']
    );
    await land(desk, 'cut', seeded, [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const at = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount' };
    const c1 = record(
      (
        await desk.post(merger.id, `/pulls/${pullId}/candidates`, {
          expectedRevision: 1,
          resolutions: [{ ...at, choice: 'source' }]
        })
      ).body
    );
    expect((await approve(desk, reviewer, pullId)).status).toBe(200);
    const c2 = record(
      (
        await desk.post(merger.id, `/pulls/${pullId}/candidates`, {
          expectedRevision: 2,
          resolutions: [{ ...at, choice: 'custom', value: 999 }]
        })
      ).body
    );
    expect((await approveAndMerge(desk, admin, pullId, { candidateId: c1['candidateId'] })).body['error']).toBe(
      'stale'
    );
    expect((await approveAndMerge(desk, merger, pullId)).body).toMatchObject({ details: { problem: 'self_review' } });
    expect((await toggle(desk, admin, pullId, true)).status).toBe(200);
    expect((await approve(desk, reviewer, pullId, c1['candidateId'])).body['error']).toBe('stale');
    expect((await pullOf(desk, pullId))['blockers']).toEqual(['approvals_missing']);
    const last = await approve(desk, finance, pullId);
    expect(last.status).toBe(200);
    expect(last.body).toMatchObject({ autoMerged: { candidateId: c2['candidateId'] } });
    expect(
      await sql(`SELECT fields ->> 'amount' FROM rx_team.records WHERE ${where(desk.partition)} AND entity_id = 'p1'`)
    ).toBe('999');
  });

  it('ADMIN-US-290 P1 客户端选定的 PR 标识：建 PR 与一步送审都用它；用过的标识（含已关闭的 PR）409 pull_id_taken，一键合并带它 400', async () => {
    const desk = await open('pull-id', direct);
    const a = await push(desk, author, 'a', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const b = await push(desk, author, 'b', 'root', [insert('p2', { sku: 'B', amount: 1 })]);
    const pullId = `draft-${'x'.repeat(100)}`;
    const created = await desk.post(author.id, '/pulls', { sourceRef: 'tasks/a', title: 'a', pullId });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ pullId, sourceRef: 'tasks/a' });
    expect((await desk.post(author.id, `/pulls/${pullId}/close`, { expectedRevision: 1 })).status).toBe(200);
    const before = await counts(desk.partition);
    const taken = await submit(desk, author, 'b', b, { pullId });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ error: 'state', details: { problem: 'pull_id_taken', pullId } });
    expect(await counts(desk.partition)).toBe(before);
    const submitted = await submit(desk, author, 'b', b, { pullId: 'submit-b' });
    expect(submitted.status).toBe(200);
    expect(record(submitted.body['candidate'])['pullId']).toBe('submit-b');
    expect(
      await sql(
        `SELECT string_agg(pull_id || ':' || state, ',' ORDER BY seq) FROM rx_team.pulls WHERE ${where(desk.partition)}`
      )
    ).toBe(`${pullId}:closed,submit-b:open`);
    const quick = await mergeBranch(desk, merger, 'a', a, { pullId: 'quick-a' });
    expect(quick.status).toBe(400);
    expect(quick.body).toMatchObject({ error: 'invalid', details: { field: 'pullId' } });
  });

  /** 装了扩展的分区上，作者的一个草稿 PR 与它的来源头。 */
  async function drafted(name: string) {
    const desk = await opened(deskOf(`${base}/ext`, { teamId, appId: `ext-cmp-${suffix}-${name}` }));
    const head = await push(desk, author, 't', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    const pullId = 'pull-t';
    const request = { sourceRef: 'tasks/t', title: 't', draft: true, pullId, meta: { ticket: 'T-1' } };
    expect((await desk.post(author.id, '/pulls', request)).status).toBe(200);
    return { desk, head, pullId };
  }

  it('ADMIN-US-290 P-E5 一步转到目标状态：每一次一条回执、一行扩展审计、一次通知；同状态不动 PR 与团队行；来源头对不上什么都没写', async () => {
    const { desk, head, pullId } = await drafted('pe5');
    const { partition } = desk;
    /** 转一次，交回响应，以及 PR 修订号、团队行修订号、候选、回执与扩展审计各加了多少。 */
    const move = async (body: object) => {
      const read = async () => {
        const revision = Number(record(JSON.parse(await pullRow(partition, pullId)))['revision']);
        const [, candidates, , , receipts] = (await counts(partition)).split(',').map(Number);
        return [revision, await teamRevision(), candidates, receipts, await appAudit(partition, 'transition')];
      };
      const before = await read();
      const reply = await desk.post(author.id, `/pulls/${pullId}/transition`, { expectedRevision: before[0], ...body });
      const after = await read();
      return { reply, added: after.map((value, index) => value - before[index]) };
    };
    const stale = await move({ to: 'review', title: '改', expectedSourceHead: 'elsewhere' });
    expect(stale.reply.status).toBe(409);
    expect(stale.reply.body).toMatchObject({ error: 'stale', details: { problem: 'source_moved', source: head } });
    expect(stale.added).toEqual([0, 0, 0, 0, 0]);

    const sent = await move({ to: 'review', title: '改', description: '说明', expectedSourceHead: head });
    expect(sent.reply.status).toBe(200);
    expect(sent.reply.body).toMatchObject({
      pull: { title: '改', description: '说明', state: 'open' },
      candidate: { source: head, target: 'root' }
    });
    expect(record(sent.reply.body['pull'])).not.toHaveProperty('draft');
    expect(sent.added).toEqual([3, 1, 1, 1, 1]);

    const walk: [string, number, number, object][] = [
      ['review', 0, 0, { state: 'open' }],
      ['draft', 1, 0, { state: 'open', draft: true }],
      ['draft', 0, 0, { state: 'open', draft: true }],
      ['closed', 1, 0, { state: 'closed', draft: true }],
      ['closed', 0, 0, { state: 'closed', draft: true }],
      ['draft', 1, 0, { state: 'open', draft: true }],
      ['closed', 1, 0, { state: 'closed', draft: true }],
      ['review', 3, 1, { state: 'open' }],
      ['closed', 1, 0, { state: 'closed' }],
      ['review', 2, 1, { state: 'open' }]
    ];
    for (const [to, steps, candidates, pull] of walk) {
      const { reply, added } = await move({ to });
      expect(reply.status).toBe(200);
      expect(reply.body['pull']).toMatchObject(pull);
      expect(reply.body['candidate'] === null).toBe(candidates === 0);
      expect(added).toEqual([steps, steps === 0 ? 0 : 1, candidates, 1, 1]);
    }
  });

  it('ADMIN-US-290 P-E5 重开、改标题、转待审核、生成候选里任何一步写入失败：PR、候选、扩展的行、通知与回执都回滚，同一个操作 ID 重试即成', async () => {
    const { desk, pullId } = await drafted('pe5-break');
    const { partition } = desk;
    const close = { to: 'closed', expectedRevision: 1 };
    expect((await desk.post(author.id, `/pulls/${pullId}/transition`, close)).status).toBe(200);
    const scope = `NEW.team_id = ${literal(teamId)} AND NEW.app_id = ${literal(partition.appId)}`;
    const updated = (revision: number) => ['rx_team.pulls', 'UPDATE', `${scope} AND NEW.revision = ${revision}`];
    const breaks = [
      ...[3, 4, 5].map(updated),
      ['rx_team.candidates', 'INSERT', scope],
      updated(6),
      ['rx_team_ext_test.audit', 'INSERT', scope],
      ['rx_team.teams', 'UPDATE', `NEW.team_id = ${literal(teamId)}`],
      ['rx_team.pull_operations', 'INSERT', scope]
    ];
    const snapshot = async () => [
      await pullRow(partition, pullId),
      await counts(partition),
      await teamRevision(),
      await appAudit(partition, 'transition')
    ];
    const request = { operationId: `op-${randomUUID()}`, to: 'review', title: '改', expectedRevision: 2 };
    const before = await snapshot();
    for (const [table, event, when] of breaks) {
      await sql(`CREATE TRIGGER ext_test_fail_step BEFORE ${event} ON ${table}
        FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION rx_team_ext_test.fail_step()`);
      const failed = await desk
        .post(author.id, `/pulls/${pullId}/transition`, request)
        .finally(() => sql(`DROP TRIGGER ext_test_fail_step ON ${table}`));
      expect([table, when, failed.status]).toEqual([table, when, 500]);
      expect(failed.body['error']).toBe('internal');
      expect(await snapshot()).toEqual(before);
    }
    const sent = await desk.post(author.id, `/pulls/${pullId}/transition`, request);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ pull: { title: '改', state: 'open', revision: 6 }, candidate: { pullId } });
  });

  it('只读成员一步送审被拒（forbidden）', async () => {
    const desk = await open('reader');
    const head = await push(desk, author, 'r', 'root', [insert('p1', { sku: 'A', amount: 1 })]);
    expect((await submit(desk, reader, 'r', head)).status).toBe(403);
  });
});
