/**
 * US-339 AC#1～#8 的真栈用例（AC#10）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`），两个入口跑同一组用例（`describe.each`），各用自己的分区。请求走两个入口 `/push` 之下打开了
 * `regenerateOnPush` 的命令入口（`stack-extension.ts` 的 `previewExtension`：重算时记「有新版本」，按分支延续的要求修改算成合并
 * 阻塞），直接发 HTTP；PR 行、候选、审计与测试应用的通知以迁移所有者在库里读到的为准。AC#3 另做上传与合并同时进行的并发用例：
 * 两边都在 PR 行与引用上排队，结论一致、没有死锁（死锁会以 503 `unavailable` 浮出）。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamMergePolicy } from '../../pull-protocol.js';
import type { TeamChangeUnit } from '../../pull-records.js';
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

const record = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

/** 一个分区上的请求：命令不带操作 ID 时自带新的；上传可带 `meta`。 */
function deskOf(base: string, partition: TeamCommitPartition) {
  const prefix = `/teams/${partition.teamId}/apps/${partition.appId}`;
  const op = () => `op-${partition.appId}-${randomUUID()}`;
  return {
    partition,
    get: (userId: string, path: string) => send(base, userId, 'GET', `${prefix}${path}`),
    post: (userId: string, path: string, body: object) =>
      send(base, userId, 'POST', `${prefix}${path}`, { operationId: op(), ...body }),
    upload: (
      userId: string,
      ref: string,
      expectedHead: string | null,
      commits: readonly CommitExchangeRecord[],
      meta?: Record<string, unknown>
    ) =>
      send(base, userId, 'POST', `${prefix}/commits`, {
        ...uploadBody(ref, expectedHead, commits, op()),
        ...(meta === undefined ? {} : { meta })
      })
  };
}
type Desk = ReturnType<typeof deskOf>;

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
/** 库里一个 PR 行的几列（`|` 分隔）。 */
const pullRow = (partition: TeamCommitPartition, pullId: string, columns: string) =>
  sql(
    `SELECT concat_ws('|', ${columns}) FROM rx_team.pulls WHERE ${where(partition)} AND pull_id = ${literal(pullId)}`
  );
/** 库里一个 PR 的候选条数。 */
const candidatesOf = (partition: TeamCommitPartition, pullId: string) =>
  sql(`SELECT count(*) FROM rx_team.candidates WHERE ${where(partition)} AND pull_id = ${literal(pullId)}`);

const teamId = `pv-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let finance: Account;
let merger: Account;
let reader: Account;

beforeAll(async () => {
  [admin, author, reviewer, finance, merger, reader] = await Promise.all(
    ['pv-admin', 'pv-author', 'pv-reviewer', 'pv-finance', 'pv-merger', 'pv-reader'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, finance, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
});

describe.skipIf(!url || !container).each(entries)('US-339 预览生命周期（命令入口：%s）', (entry, base) => {
  const suffix = entry.startsWith('Node') ? 'node' : 'edge';
  const partitionOf = (name: string): TeamCommitPartition => ({ teamId, appId: `pv-${suffix}-${name}` });

  /** 登记清单、建主干（可选规则）。 */
  async function open(name: string, policy?: TeamMergePolicy): Promise<Desk> {
    const desk = deskOf(`${base}/push`, partitionOf(name));
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    if (policy)
      expect((await desk.post(admin.id, '/workbench/policy', { expectedRevision: 1, policy })).status).toBe(200);
    expect((await desk.upload(author.id, 'main', null, [rootCommit('root')])).status).toBe(200);
    return desk;
  }

  /** 从 `parent` 推一条任务分支（每组单元一个提交），交回来源头。 */
  async function push(desk: Desk, who: Account, name: string, parent: string, ...groups: TeamChangeUnit[][]) {
    let head = parent;
    const commits = groups.map((units, index) => {
      const commit = taskCommit(`${name}-${index + 1}`, head, who.id, units);
      head = commit.commitId;
      return commit;
    });
    const reply = await desk.upload(who.id, `tasks/${name}`, null, commits);
    expect(reply.status).toBe(200);
    return head;
  }
  const insert = (id: string, fields: Record<string, unknown> = {}) =>
    priceUnit('insert', id, { id, sku: id, amount: 1, ...fields });
  const pullIdOf = (reply: Reply) => String(record(reply.body['pull'] ?? reply.body)['pullId']);
  const submit = (desk: Desk, who: Account, name: string, head: string) =>
    desk.post(who.id, '/pulls/submit', { sourceRef: `tasks/${name}`, title: name, expectedSourceHead: head });
  const viewOf = async (desk: Desk, who: Account, pullId: string) => (await desk.get(who.id, `/pulls/${pullId}`)).body;
  const approve = async (desk: Desk, who: Account, pullId: string) => {
    const view = await viewOf(desk, who, pullId);
    return desk.post(who.id, `/pulls/${pullId}/reviews`, {
      verdict: 'approve',
      candidateId: record(view['pull'])['candidateId'],
      expectedRevision: record(view['viewer'])['reviewRevision']
    });
  };
  const merge = async (desk: Desk, who: Account, pullId: string) => {
    const candidate = record((await viewOf(desk, who, pullId))['candidate']);
    return desk.post(who.id, `/pulls/${pullId}/merge`, {
      candidateId: candidate['candidateId'],
      expectedSourceHead: candidate['source'],
      expectedTargetHead: candidate['target']
    });
  };
  const revisionOf = async (desk: Desk, pullId: string) =>
    Number(record((await viewOf(desk, admin, pullId))['pull'])['revision']);
  /** 作者送审一条分支，合并者批准并合并：交回新的主干头。 */
  async function land(desk: Desk, name: string, parent: string, units: TeamChangeUnit[]): Promise<string> {
    const head = await push(desk, author, name, parent, units);
    const raised = await submit(desk, author, name, head);
    const candidate = record(raised.body['candidate']);
    const merged = await desk.post(merger.id, `/pulls/${pullIdOf(raised)}/approve-merge`, {
      candidateId: candidate['candidateId'],
      expectedRevision: 0,
      expectedSourceHead: candidate['source'],
      expectedTargetHead: candidate['target']
    });
    expect(merged.status).toBe(200);
    return String(record(merged.body['merge'])['mergeCommitId']);
  }
  const refresh = (desk: Desk, who: Account, pullId: string, expectedRevision: number, resolutions: unknown[] = []) =>
    desk.post(who.id, `/pulls/${pullId}/candidates`, { expectedRevision, resolutions });

  it('AC#1 只有 review 的审核者刷新过期的候选：成功并绑定新的主干头；再刷新 409 state；带冲突选择 403', async () => {
    const desk = await open('ac1');
    const head = await push(desk, author, 'r', 'root', [insert('p1')]);
    const pullId = pullIdOf(await submit(desk, author, 'r', head));
    const trunk = await land(desk, 'o', 'root', [insert('p2')]);
    expect(await viewOf(desk, reviewer, pullId)).toMatchObject({
      current: false,
      viewer: { can: { refreshCandidate: true, generateCandidate: false } }
    });
    const refreshed = await refresh(desk, reviewer, pullId, 2);
    expect(refreshed).toMatchObject({ status: 200, body: { createdBy: reviewer.id, source: head, target: trunk } });
    expect(await refresh(desk, reviewer, pullId, 3)).toMatchObject({
      status: 409,
      body: { error: 'state', details: { problem: 'candidate_current' } }
    });
    await land(desk, 'o2', trunk, [insert('p3')]);
    const pick = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'source' };
    expect(await refresh(desk, reviewer, pullId, 3, [pick])).toMatchObject({
      status: 403,
      body: { error: 'forbidden', details: { problem: 'refresh_only' } }
    });
    expect(await candidatesOf(desk.partition, pullId)).toBe('2');
  });

  it('AC#2 两名审核者同时刷新：一人 200，另一人 409 conflict，候选只生成一次', async () => {
    const desk = await open('ac2');
    const head = await push(desk, author, 'r', 'root', [insert('p1')]);
    const pullId = pullIdOf(await submit(desk, author, 'r', head));
    await land(desk, 'o', 'root', [insert('p2')]);
    const replies = await Promise.all([refresh(desk, reviewer, pullId, 2), refresh(desk, finance, pullId, 2)]);
    expect(replies.map(reply => reply.status).sort()).toEqual([200, 409]);
    expect(replies.find(reply => reply.status === 409)?.body).toMatchObject({ error: 'conflict' });
    expect(await candidatesOf(desk.partition, pullId)).toBe('2');
    expect(await pullRow(desk.partition, pullId, 'revision')).toBe('3');
  });

  it('AC#3 审核中推送：同一个事务里重算候选、旧批准不再计数、自动合并关闭、扩展记下「有新版本」；扩展拒绝时都不发生', async () => {
    const desk = await open('ac3');
    const head = await push(desk, author, 't', 'root', [insert('p1')]);
    const pullId = pullIdOf(await submit(desk, author, 't', head));
    const first = String(await pullRow(desk.partition, pullId, 'candidate_id'));
    expect((await approve(desk, reviewer, pullId)).status).toBe(200);
    expect(
      (await desk.post(merger.id, `/pulls/${pullId}/auto-merge`, { enabled: true, expectedRevision: 2 })).status
    ).toBe(200);
    const next = taskCommit('t-2', head, author.id, [priceUnit('update', 'p1', { amount: 2 }, { amount: 1 })]);
    expect((await desk.upload(author.id, 'tasks/t', head, [next])).status).toBe(200);
    const [candidateId, revision, autoMergeBy] = (
      await pullRow(desk.partition, pullId, "candidate_id, revision, coalesce(auto_merge_by, '-')")
    ).split('|');
    expect(candidateId).not.toBe(first);
    expect([revision, autoMergeBy]).toEqual(['4', '-']);
    expect(
      await sql(`SELECT concat_ws('|', source, created_by, resolutions::text) FROM rx_team.candidates
        WHERE ${where(desk.partition)} AND candidate_id = ${literal(candidateId)}`)
    ).toBe(`t-2|${author.id}|[]`);
    const view = await viewOf(desk, admin, pullId);
    expect(view).toMatchObject({ current: true, blockers: ['approvals_missing'], stages: [{ approverIds: [] }] });
    expect(
      await sql(`SELECT concat_ws('|', n.command, a.detail) FROM rx_team_ext_test.notices n
        JOIN rx_team_ext_test.audit a ON a.team_id = n.team_id AND a.app_id = n.app_id AND a.operation_id = n.operation_id
        WHERE n.team_id = ${literal(teamId)} AND n.app_id = ${literal(desk.partition.appId)}
          AND n.pull_id = ${literal(pullId)}`)
    ).toBe(`new_version|${reviewer.id}`);

    const refused = taskCommit('t-3', 't-2', author.id, [priceUnit('update', 'p1', { amount: 3 }, { amount: 2 })]);
    expect(await desk.upload(author.id, 'tasks/t', 't-2', [refused], { fail: true })).toMatchObject({
      status: 409,
      body: { error: 'state', details: { problem: 'ext:push_refused' } }
    });
    expect(await pullRow(desk.partition, pullId, 'candidate_id, revision')).toBe(`${candidateId}|4`);
    expect(await sql(`SELECT head FROM rx_team.refs WHERE ${where(desk.partition)} AND ref = 'tasks/t'`)).toBe('t-2');
    expect(await candidatesOf(desk.partition, pullId)).toBe('2');
  });

  it('AC#3 上传与合并同时进行：结论一致、没有死锁（合并在先则 PR 已合并、不再重算；上传在先则合并 409 stale）', async () => {
    for (let round = 1; round <= 3; round++) {
      const desk = await open(`ac3c${round}`);
      const head = await push(desk, author, 't', 'root', [insert('p1')]);
      const pullId = pullIdOf(await submit(desk, author, 't', head));
      expect((await approve(desk, reviewer, pullId)).status).toBe(200);
      const first = String(await pullRow(desk.partition, pullId, 'candidate_id'));
      const next = taskCommit('t-2', head, author.id, [priceUnit('update', 'p1', { amount: 2 }, { amount: 1 })]);
      const [uploaded, merged] = await Promise.all([
        desk.upload(author.id, 'tasks/t', head, [next]),
        merge(desk, merger, pullId)
      ]);
      expect(uploaded.status).toBe(200);
      expect([200, 409]).toContain(merged.status);
      const [state, candidateId] = (await pullRow(desk.partition, pullId, 'state, candidate_id')).split('|');
      if (merged.status === 200) expect([state, candidateId]).toEqual(['merged', first]);
      else {
        expect(merged.body).toMatchObject({ error: 'stale' });
        expect(state).toBe('open');
        expect(
          await sql(`SELECT source FROM rx_team.candidates WHERE ${where(desk.partition)}
            AND candidate_id = ${literal(candidateId)}`)
        ).toBe('t-2');
      }
    }
  });

  it('AC#4 审核中推送的新版本与主干冲突：照样生成带冲突、没有选择的新候选', async () => {
    const desk = await open('ac4');
    const seeded = await land(desk, 'seed', 'root', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    const head = await push(desk, author, 'raise', seeded, [
      priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })
    ]);
    const pullId = pullIdOf(await submit(desk, author, 'raise', head));
    expect((await approve(desk, reviewer, pullId)).status).toBe(200);
    await land(desk, 'cut', seeded, [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const next = taskCommit('raise-2', head, author.id, [
      priceUnit('update', 'p1', { currency: 'USD' }, { currency: null })
    ]);
    expect((await desk.upload(author.id, 'tasks/raise', head, [next])).status).toBe(200);
    const view = await viewOf(desk, reviewer, pullId);
    expect(view).toMatchObject({
      current: true,
      blockers: ['conflicts', 'approvals_missing'],
      candidate: {
        source: 'raise-2',
        resolutions: [],
        conflicts: [
          { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount', base: 100, source: 120, target: 110 }
        ]
      }
    });
  });

  it('AC#5 关闭而未合并的 PR 上写理由撤销要求修改并写审计；不带理由 400；撤销之后同一分支上新 PR 的扩展阻塞消失', async () => {
    const desk = await open('ac5');
    const head = await push(desk, author, 't', 'root', [insert('p1')]);
    const first = pullIdOf(await submit(desk, author, 't', head));
    const requested = await desk.post(finance.id, `/pulls/${first}/reviews`, {
      verdict: 'request_changes',
      reason: '再核对',
      expectedRevision: 0
    });
    expect(requested.status).toBe(200);
    expect((await desk.post(author.id, `/pulls/${first}/close`, { expectedRevision: 2 })).status).toBe(200);
    const second = pullIdOf(await submit(desk, author, 't', head));
    expect((await approve(desk, reviewer, second)).status).toBe(200);
    expect(await viewOf(desk, merger, second)).toMatchObject({
      blockers: ['extension'],
      extensionBlockers: [{ reason: 'ext:branch_changes_requested', details: { reviewers: [finance.id] } }]
    });
    expect(
      await desk.post(admin.id, `/pulls/${first}/reviews`, {
        verdict: 'dismiss',
        reviewerId: finance.id,
        expectedRevision: 1
      })
    ).toMatchObject({ status: 400, body: { error: 'invalid', details: { field: 'reason' } } });
    const dismissed = await desk.post(admin.id, `/pulls/${first}/reviews`, {
      verdict: 'dismiss',
      reviewerId: finance.id,
      reason: '已当面核对',
      expectedRevision: 1
    });
    expect(dismissed.status).toBe(200);
    expect(
      await sql(`SELECT concat_ws('|', actor_id, details ->> 'reviewerId') FROM rx_team.audit
        WHERE ${where(desk.partition)} AND kind = 'dismiss' AND pull_id = ${literal(first)}`)
    ).toBe(`${admin.id}|${finance.id}`);
    expect(await viewOf(desk, merger, second)).toMatchObject({ blockers: [], extensionBlockers: [] });
    expect((await merge(desk, merger, second)).status).toBe(200);
  });

  it('AC#6 描述与草稿：草稿上批准与合并 409 state；改描述修订号加一；转为待审核之后批准照常', async () => {
    const desk = await open('ac6');
    await push(desk, author, 't', 'root', [insert('p1')]);
    const created = await desk.post(author.id, '/pulls', {
      sourceRef: 'tasks/t',
      title: 't',
      description: '把 p1 上架',
      draft: true
    });
    expect(created).toMatchObject({ status: 200, body: { draft: true, description: '把 p1 上架', revision: 1 } });
    const pullId = pullIdOf(created);
    expect((await refresh(desk, author, pullId, 1)).status).toBe(200);
    const draft = { status: 409, body: { error: 'state', details: { problem: 'draft' } } };
    expect(await approve(desk, reviewer, pullId)).toMatchObject(draft);
    expect(await merge(desk, merger, pullId)).toMatchObject(draft);
    const edited = await desk.post(author.id, `/pulls/${pullId}/edit`, {
      description: '价格 1 元',
      expectedRevision: 2
    });
    expect(edited).toMatchObject({ status: 200, body: { description: '价格 1 元', revision: 3 } });
    expect(await pullRow(desk.partition, pullId, 'description, draft::text')).toBe('价格 1 元|true');
    expect((await desk.post(author.id, `/pulls/${pullId}/draft`, { draft: false, expectedRevision: 3 })).status).toBe(
      200
    );
    expect(await pullRow(desk.partition, pullId, 'draft::text, revision')).toBe('false|4');
    expect((await approve(desk, reviewer, pullId)).status).toBe(200);
  });

  it('AC#7 改指来源：PR 标识与审核历史保留、候选与批准过期、审计记下新旧来源；别的 PR 改指同一条 409 state', async () => {
    const desk = await open('ac7');
    const head = await push(desk, author, 't', 'root', [insert('p1')]);
    const pullId = pullIdOf(await submit(desk, author, 't', head));
    expect((await approve(desk, reviewer, pullId)).status).toBe(200);
    const successor = await push(desk, author, 't2', 'root', [insert('p1'), insert('p9')]);
    const moved = await desk.post(author.id, `/pulls/${pullId}/retarget`, {
      sourceRef: 'tasks/t2',
      expectedRevision: 2
    });
    expect(moved).toMatchObject({
      status: 200,
      body: { pullId, sourceRef: 'tasks/t2', candidateId: null, revision: 3 }
    });
    expect(await pullRow(desk.partition, pullId, "source_ref, coalesce(candidate_id, '-')")).toBe('tasks/t2|-');
    expect(
      await sql(`SELECT count(*) FROM rx_team.reviews WHERE ${where(desk.partition)}
      AND pull_id = ${literal(pullId)}`)
    ).toBe('1');
    expect(
      await sql(`SELECT concat_ws('|', actor_id, details ->> 'from', details ->> 'to', details ->> 'head')
        FROM rx_team.audit WHERE ${where(desk.partition)} AND kind = 'retarget'`)
    ).toBe(`${author.id}|tasks/t|tasks/t2|${successor}`);
    expect(await viewOf(desk, admin, pullId)).toMatchObject({ blockers: ['no_candidate', 'approvals_missing'] });
    await push(desk, merger, 'm', 'root', [insert('m1')]);
    const other = pullIdOf(await desk.post(merger.id, '/pulls', { sourceRef: 'tasks/m', title: 'm' }));
    expect(
      await desk.post(merger.id, `/pulls/${other}/retarget`, { sourceRef: 'tasks/t2', expectedRevision: 1 })
    ).toMatchObject({ status: 409, body: { error: 'state', details: { problem: 'pull_exists', pullId } } });
    expect(
      await desk.post(reader.id, `/pulls/${pullId}/retarget`, { sourceRef: 'tasks/m', expectedRevision: 3 })
    ).toMatchObject({ status: 403, body: { details: { problem: 'needs_retarget' } } });
    expect(await revisionOf(desk, pullId)).toBe(3);
  });

  it('AC#8 候选改动 10,001 条记录 413 limit（写明条数与上限）；候选结果没有改动时合并 409 empty，PR 仍可关闭', async () => {
    const desk = await open('ac8');
    const bulk = Array.from({ length: 10_001 }, (_, index) => insert(`b${index}`));
    await push(desk, author, 'big', 'root', bulk);
    const big = pullIdOf(await desk.post(author.id, '/pulls', { sourceRef: 'tasks/big', title: 'big' }));
    expect(await refresh(desk, author, big, 1)).toMatchObject({
      status: 413,
      body: { error: 'limit', details: { problem: 'too_many_records', count: 10_001, limit: 10_000 } }
    });
    expect(await candidatesOf(desk.partition, big)).toBe('0');

    const noop = await push(
      desk,
      author,
      'noop',
      'root',
      [priceUnit('insert', 'n1', { id: 'n1', sku: 'N', amount: 1 })],
      [priceUnit('delete', 'n1', null, { id: 'n1', sku: 'N', amount: 1 })]
    );
    const raised = await submit(desk, author, 'noop', noop);
    expect(raised.body['candidate']).toMatchObject({ summary: { inserted: 0, updated: 0, deleted: 0 } });
    const pullId = pullIdOf(raised);
    expect(await viewOf(desk, merger, pullId)).toMatchObject({ blockers: ['empty', 'approvals_missing'] });
    expect(await merge(desk, merger, pullId)).toMatchObject({
      status: 409,
      body: { error: 'empty', details: { problem: 'empty_result' } }
    });
    expect((await desk.post(author.id, `/pulls/${pullId}/close`, { expectedRevision: 2 })).status).toBe(200);
  });
});
