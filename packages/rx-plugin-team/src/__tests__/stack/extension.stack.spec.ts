/**
 * US-334 AC#1～#11 的真栈用例：一次性 Supabase 栈上装了本包的参考 SQL 与测试应用（`fixtures/extension.sql`），命令入口以 Node 与
 * Edge Function 两种形态部署，`/ext` 之下装着同一个测试扩展（`stack-extension.ts`）。两个入口跑同一组用例（`describe.each`），
 * 各用自己的分区；请求直接发 HTTP，服务端写了什么以迁移所有者在库里数行为准。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  holdSession,
  holdWorkbenches,
  literal,
  member,
  outcomeOf,
  runId,
  settle,
  sql,
  team,
  until,
  url,
  waitingOn,
  type Account
} from './stack-env.js';

const entries: [string, string][] = [
  ['Node', `${process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''}/ext`],
  ['Edge Function', `${process.env['TEAM_STACK_COMMANDS_EDGE'] ?? ''}/ext`]
];

interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers: Headers;
}

async function send(base: string, userId: string | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const headers = new Headers();
  if (userId !== null) headers.set('authorization', `Bearer ${accessToken(userId)}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
    headers: response.headers
  };
}

/** 一个分区上的请求：命令自带新的操作 ID（也可以指定），上传带上请求体里的额外字段。 */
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
      extra: object = {}
    ) => send(base, userId, 'POST', `${prefix}/commits`, { ...uploadBody(ref, expectedHead, commits, op()), ...extra }),
    app: (action: string, body: object) => send(base, null, 'POST', `/app/${action}`, { ...partition, ...body })
  };
}
type Desk = ReturnType<typeof deskOf>;

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
const count = async (table: string, partition: TeamCommitPartition, extra = '') =>
  Number(await sql(`SELECT count(*) FROM ${table} WHERE ${where(partition)} ${extra}`));
const trunkHead = (partition: TeamCommitPartition) =>
  sql(`SELECT head FROM rx_team.refs WHERE ${where(partition)} AND ref = 'main'`);
const revisionOf = (teamId: string) => sql(`SELECT revision FROM rx_team.teams WHERE team_id = ${literal(teamId)}`);
const flag = (partition: TeamCommitPartition, name: string) =>
  sql(
    `INSERT INTO rx_team_ext_test.flags VALUES (${literal(partition.teamId)}, ${literal(partition.appId)}, ${literal(name)})`
  );
const unflag = (partition: TeamCommitPartition) => sql(`DELETE FROM rx_team_ext_test.flags WHERE ${where(partition)}`);
/** 把分支转给别人（应用的状态）：原所有者与之前的前任一起成为前任。 */
const transfer = (partition: TeamCommitPartition, ref: string, owner: string, pastOwners: readonly string[]) =>
  sql(`UPDATE rx_team_ext_test.branches SET owner = ${literal(owner)},
    past_owners = ARRAY[${pastOwners.map(literal).join(', ')}]::text[] WHERE ${where(partition)} AND ref = ${literal(ref)}`);
/** 服务端在这个分区里的行数：平台的提交、引用修订号、PR、候选、审核、审计、两种回执，与测试应用的通知、审计、分支。 */
const rowsOf = async (partition: TeamCommitPartition) =>
  sql(`SELECT concat_ws('/',
    (SELECT count(*) FROM rx_team.commits WHERE ${where(partition)}),
    (SELECT coalesce(sum(revision), 0) FROM rx_team.refs WHERE ${where(partition)}),
    (SELECT string_agg(state, ',' ORDER BY seq) FROM rx_team.pulls WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.candidates WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.reviews WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.audit WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.commit_operations WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team.pull_operations WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team_ext_test.notices WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team_ext_test.audit WHERE ${where(partition)}),
    (SELECT count(*) FROM rx_team_ext_test.branches WHERE ${where(partition)}))`);

const teamId = `x-${runId}`;
let admin: Account;
let author: Account;
let owner2: Account;
let reviewer: Account;
let merger: Account;
let carol: Account;

beforeAll(async () => {
  [admin, author, owner2, reviewer, merger, carol] = await Promise.all(
    ['x-admin', 'x-author', 'x-owner2', 'x-reviewer', 'x-merger', 'x-carol'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, owner2, ['read', 'edit', 'review']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, carol, ['read', 'review']);
});

const units = (id: string) => [priceUnit('insert', id, { id, sku: id, amount: 1 })];

describe.skipIf(!url || !container).each(entries)('US-334 事务内扩展点（命令入口：%s）', (entry, base) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `ext-${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });

  /** 登记清单、建主干；交出分区上的请求。 */
  async function opened(name: string): Promise<Desk> {
    const desk = deskOf(base, partitionOf(name));
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    expect((await desk.upload(author.id, 'main', null, [rootCommit('root')])).status).toBe(200);
    return desk;
  }

  /** 从主干头开一条任务分支并上传一个提交。 */
  async function task(desk: Desk, who: Account, name: string): Promise<CommitExchangeRecord> {
    const commit = taskCommit(`${name}-1`, await trunkHead(desk.partition), who.id, units(name));
    expect((await desk.upload(who.id, `tasks/${name}`, null, [commit])).status).toBe(200);
    return commit;
  }

  /** 建 PR（带登记号）、生成候选、审核者批准：交回 PR 与候选。 */
  async function approved(desk: Desk, who: Account, name: string) {
    const pull = (
      await desk.post(who.id, '/pulls', { sourceRef: `tasks/${name}`, title: name, meta: { ticket: name } })
    ).body;
    const pullId = String(pull['pullId']);
    const candidate = (await desk.post(who.id, `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] }))
      .body;
    const candidateId = String(candidate['candidateId']);
    expect(
      (
        await desk.post(reviewer.id, `/pulls/${pullId}/reviews`, {
          verdict: 'approve',
          candidateId,
          expectedRevision: 0
        })
      ).status
    ).toBe(200);
    return { pullId, candidateId, candidate };
  }

  const mergeBody = (candidate: Record<string, unknown>) => ({
    candidateId: candidate['candidateId'],
    expectedSourceHead: candidate['source'],
    expectedTargetHead: candidate['target']
  });

  it('AC#1 beforeUpload：非所有者带过期的预期头上传回 403（先于 diverged），什么都不写、afterCommand 不被调用；所有者照常', async () => {
    const desk = await opened('ac1');
    await task(desk, author, 'a');
    const before = await rowsOf(desk.partition);
    const stale = taskCommit('m-1', 'root', merger.id, units('m'));
    const refused = await desk.upload(merger.id, 'tasks/a', null, [stale]);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({
      error: 'forbidden',
      details: { problem: 'ext:not_branch_owner', ref: 'tasks/a', owner: author.id }
    });
    expect(await rowsOf(desk.partition)).toBe(before);
    const next = taskCommit('a-2', 'a-1', author.id, units('a2'));
    const accepted = await desk.upload(author.id, 'tasks/a', 'a-1', [next]);
    expect(accepted).toMatchObject({ status: 200, body: { head: 'a-2', extension: { owner: author.id, fresh: 1 } } });
  });

  it('AC#2 afterCommand：九种写命令各调一次、读得到本事务里平台刚写的行；写完抛错与平台写回执失败都整笔回滚', async () => {
    const desk = await opened('ac2');
    await task(desk, author, 't');
    const { pullId, candidate } = await approved(desk, author, 't');
    const merged = await desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate));
    expect(merged.status).toBe(200);
    await task(desk, author, 'u');
    const other = String(
      (await desk.post(author.id, '/pulls', { sourceRef: 'tasks/u', title: 'u', meta: { ticket: 'u' } })).body['pullId']
    );
    expect((await desk.post(author.id, `/pulls/${other}/close`, { expectedRevision: 1 })).status).toBe(200);
    expect((await desk.post(author.id, `/pulls/${other}/reopen`, { expectedRevision: 2 })).status).toBe(200);
    expect(
      (
        await desk.post(admin.id, '/workbench/policy', {
          expectedRevision: 1,
          policy: { stages: [], keepApprovals: false }
        })
      ).status
    ).toBe(200);
    expect((await desk.post(admin.id, '/workbench/schema', { schema: { ...priceSchema, version: 2 } })).status).toBe(
      200
    );
    const commands = await sql(
      `SELECT string_agg(command, ',' ORDER BY id) FROM rx_team_ext_test.audit WHERE ${where(desk.partition)}`
    );
    expect(commands.split(',')).toEqual([
      'schema',
      'upload',
      'upload',
      'create',
      'candidate',
      'review',
      'merge',
      'upload',
      'create',
      'close',
      'reopen',
      'policy',
      'schema'
    ]);
    // 合并的 afterCommand 在同一个事务里读到了平台刚推进的主干头；建 PR 的通知外键指向刚插入的 PR
    expect(
      await sql(`SELECT detail FROM rx_team_ext_test.audit WHERE ${where(desk.partition)} AND command = 'merge'`)
    ).toBe(String(merged.body['mergeCommitId']));
    expect(await count('rx_team_ext_test.notices', desk.partition, "AND command = 'create'")).toBe(2);

    await task(desk, author, 'w');
    const before = await rowsOf(desk.partition);
    const revision = await revisionOf(teamId);
    await flag(desk.partition, 'throw_after_create');
    const thrown = await desk.post(author.id, '/pulls', { sourceRef: 'tasks/w', title: 'w', meta: { ticket: 'w' } });
    expect(thrown).toMatchObject({ status: 409, body: { error: 'state', details: { problem: 'ext:create_refused' } } });
    await unflag(desk.partition);
    const failed = await send(base, author.id, 'POST', `/teams/${teamId}/apps/${desk.partition.appId}/pulls`, {
      operationId: `fail-receipt-${randomUUID()}`,
      sourceRef: 'tasks/w',
      title: 'w',
      meta: { ticket: 'w' }
    });
    expect(failed.status).toBe(500);
    expect(await rowsOf(desk.partition)).toBe(before);
    expect(await revisionOf(teamId)).toBe(revision);
  });

  it('AC#3 重发：每条命令不再调钩子、响应相同（含 extension）、应用的行数不变；换 meta 回 idempotency，换键序照常重放', async () => {
    const desk = await opened('ac3');
    const prefix = `/teams/${teamId}/apps/${desk.partition.appId}`;
    const commit = taskCommit('t-1', 'root', author.id, units('t'));
    const upload = {
      ...uploadBody('tasks/t', null, [commit], `op-up-${randomUUID()}`),
      meta: { a: 1, b: { c: 2, d: 3 } }
    };
    const create = { operationId: `op-pr-${randomUUID()}`, sourceRef: 'tasks/t', title: 't', meta: { ticket: 'T' } };
    const first = await send(base, author.id, 'POST', `${prefix}/commits`, upload);
    const pull = await send(base, author.id, 'POST', `${prefix}/pulls`, create);
    const pullId = String(pull.body['pullId']);
    const generate = { operationId: `op-c-${randomUUID()}`, expectedRevision: 1, resolutions: [] };
    const candidate = await send(base, author.id, 'POST', `${prefix}/pulls/${pullId}/candidates`, generate);
    const review = {
      operationId: `op-r-${randomUUID()}`,
      verdict: 'approve',
      candidateId: candidate.body['candidateId'],
      expectedRevision: 0
    };
    const approved = await send(base, reviewer.id, 'POST', `${prefix}/pulls/${pullId}/reviews`, review);
    const merge = { operationId: `op-m-${randomUUID()}`, ...mergeBody(candidate.body) };
    const merged = await send(base, merger.id, 'POST', `${prefix}/pulls/${pullId}/merge`, merge);
    expect([first, pull, candidate, approved, merged].map(reply => reply.status)).toEqual([200, 200, 200, 200, 200]);
    expect(pull.body).toMatchObject({ extension: { ticket: 'T' } });
    const before = await rowsOf(desk.partition);
    const reordered = { ...upload, meta: { b: { d: 3, c: 2 }, a: 1 } };
    expect((await send(base, author.id, 'POST', `${prefix}/commits`, reordered)).body).toEqual(first.body);
    expect((await send(base, author.id, 'POST', `${prefix}/pulls`, create)).body).toEqual(pull.body);
    expect((await send(base, author.id, 'POST', `${prefix}/pulls/${pullId}/candidates`, generate)).body).toEqual(
      candidate.body
    );
    expect((await send(base, reviewer.id, 'POST', `${prefix}/pulls/${pullId}/reviews`, review)).body).toEqual(
      approved.body
    );
    expect((await send(base, merger.id, 'POST', `${prefix}/pulls/${pullId}/merge`, merge)).body).toEqual(merged.body);
    expect(await rowsOf(desk.partition)).toBe(before);
    const changed = await send(base, author.id, 'POST', `${prefix}/commits`, { ...upload, meta: { a: 2 } });
    expect(changed).toMatchObject({ status: 409, body: { error: 'idempotency' } });
  });

  it('AC#4 beforeReplay：分支转给别人之后原所有者重发已成功的上传回 403，回执不变', async () => {
    const desk = await opened('ac4');
    const prefix = `/teams/${teamId}/apps/${desk.partition.appId}`;
    const body = uploadBody(
      'tasks/r',
      null,
      [taskCommit('r-1', 'root', author.id, units('r'))],
      `op-own-${randomUUID()}`
    );
    expect((await send(base, author.id, 'POST', `${prefix}/commits`, body)).status).toBe(200);
    await transfer(desk.partition, 'tasks/r', owner2.id, [author.id]);
    const receipt = `SELECT receipt::text FROM rx_team.commit_operations WHERE ${where(desk.partition)}
      AND operation_id = ${literal(body.operationId)}`;
    const stored = await sql(receipt);
    const replayed = await send(base, author.id, 'POST', `${prefix}/commits`, body);
    expect(replayed).toMatchObject({ status: 403, body: { details: { problem: 'ext:not_branch_owner' } } });
    expect(await sql(receipt)).toBe(stored);
  });

  it('AC#5 建 PR 的 meta：不带被扩展拒绝；带了原样交给钩子；超过 16 KiB 平台先拒、钩子不被调用', async () => {
    const desk = await opened('ac5');
    await task(desk, author, 't');
    const missing = await desk.post(author.id, '/pulls', { sourceRef: 'tasks/t', title: 't' });
    expect(missing).toMatchObject({ status: 400, body: { details: { problem: 'ext:ticket_required' } } });
    const before = await rowsOf(desk.partition);
    const big = await desk.post(author.id, '/pulls', {
      sourceRef: 'tasks/t',
      title: 't',
      meta: { ticket: 'x'.repeat(16_384) }
    });
    expect(big).toMatchObject({
      status: 400,
      body: { error: 'invalid', details: { problem: 'invalid_request', field: 'meta' } }
    });
    expect(await rowsOf(desk.partition)).toBe(before);
    const created = await desk.post(author.id, '/pulls', {
      sourceRef: 'tasks/t',
      title: 't',
      meta: { ticket: 'T-5', n: [1] }
    });
    expect(created).toMatchObject({ status: 200, body: { extension: { ticket: 'T-5' } } });
  });

  it('AC#6 合并阻塞：视图与合并都给出 extension；按平台锁顺序解决线程的应用命令与合并并发，两种先后都不死锁', async () => {
    const desk = await opened('ac6');
    await task(desk, author, 't');
    const { pullId, candidate } = await approved(desk, author, 't');
    const thread = (id: string) =>
      sql(
        `INSERT INTO rx_team_ext_test.threads VALUES (${literal(teamId)}, ${literal(desk.partition.appId)}, ${literal(id)}, ${literal(pullId)})`
      );
    await thread('th-1');
    const blockers = [{ reason: 'ext:required_threads', details: { count: 1 } }];
    const view = await desk.get(merger.id, `/pulls/${pullId}`);
    expect(view.body).toMatchObject({
      blockers: ['extension'],
      extensionBlockers: blockers,
      viewer: { can: { merge: false } }
    });
    const blocked = await desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate));
    expect(blocked).toMatchObject({
      status: 409,
      body: { error: 'blocked', details: { reasons: ['extension'], extension: blockers } }
    });

    // 先合并：合并持着团队行与 PR 行停在读工作台上，解决线程的命令在团队行上排队；合并先被拒，之后线程解决
    const release = await holdWorkbenches();
    const merging = settle(desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate)));
    await until(waitingOn('SELECT trunk, schema, policy, policy_revision FROM rx_team.workbenches%'));
    const resolving = settle(desk.app('resolve_thread', { userId: admin.id, pullId, threadId: 'th-1' }));
    try {
      await until(waitingOn('SELECT rx_team.pull_lock%'));
    } finally {
      await release();
    }
    const [first, second] = await Promise.all([merging, resolving]);
    expect(outcomeOf(first)).toBe('ok');
    expect(first).toMatchObject({
      value: { status: 409, body: { error: 'blocked', details: { reasons: ['extension'] } } }
    });
    expect(second).toMatchObject({ value: { status: 200, body: { ok: true, rows: 1 } } });

    // 先解决：会话挡住线程行，解决线程的命令持着团队行与 PR 行停在改线程上，合并在团队行上排队；解决之后合并成功
    await thread('th-2');
    const session = holdSession();
    session.send(
      `BEGIN;\nSELECT 1 FROM rx_team_ext_test.threads WHERE thread_id = 'th-2' AND ${where(desk.partition)} FOR UPDATE;`
    );
    await until(`EXISTS (SELECT 1 FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE c.relname = 'threads' AND l.mode = 'RowShareLock' AND l.granted)`);
    const resolvingFirst = settle(desk.app('resolve_thread', { userId: admin.id, pullId, threadId: 'th-2' }));
    await until(waitingOn('UPDATE rx_team_ext_test.threads%'));
    const mergingAfter = settle(desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate)));
    await until(waitingOn('SELECT rx_team.pull_lock%'));
    session.send('COMMIT;');
    expect((await session.finish()).code).toBe(0);
    const [resolved, landed] = await Promise.all([resolvingFirst, mergingAfter]);
    expect(resolved).toMatchObject({ value: { status: 200, body: { ok: true } } });
    expect(landed).toMatchObject({ value: { status: 200, body: { pullId } } });
  });

  it('ADMIN-US-290 P3 mergeMessage：合并提交的说明取钩子给的（Merge <标题>）', async () => {
    const desk = await opened('p3');
    await task(desk, author, 't');
    const { pullId, candidate } = await approved(desk, author, 't');
    const merged = await desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate));
    expect(merged.status).toBe(200);
    const commitId = literal(String(merged.body['mergeCommitId']));
    expect(
      await sql(`SELECT message FROM rx_team.commits WHERE ${where(desk.partition)} AND commit_id = ${commitId}`)
    ).toBe('Merge t');
  });

  it('ADMIN-US-290 P-E2 beforePullCommand：每条命令可带 meta；拒绝先于平台的检查，重放不再问，换 meta 回 idempotency；写入回 500', async () => {
    const desk = await opened('pe2');
    await task(desk, author, 't');
    const { pullId, candidate } = await approved(desk, author, 't');
    const path = `/pulls/${pullId}/merge`;
    const before = await rowsOf(desk.partition);
    // 候选与预期的头都是错的：平台会回 stale，扩展的拒绝在先
    const heads = { candidateId: 'none', expectedSourceHead: 'x', expectedTargetHead: 'y' };
    expect(await desk.post(merger.id, path, { ...heads, meta: { pullRevision: 1 } })).toMatchObject({
      status: 409,
      body: { error: 'conflict', details: { problem: 'ext:pull_revision', revision: 2 } }
    });
    expect(await desk.post(merger.id, path, { ...heads, meta: { pullRevision: 2 } })).toMatchObject({
      status: 409,
      body: { error: 'stale' }
    });
    await flag(desk.partition, 'command_write');
    const written = await desk.post(merger.id, path, mergeBody(candidate));
    await unflag(desk.partition);
    expect(written).toMatchObject({ status: 500, body: { error: 'internal' } });
    expect(await rowsOf(desk.partition)).toBe(before);
    const merge = { operationId: `op-pe2-${randomUUID()}`, ...mergeBody(candidate), meta: { pullRevision: 2, a: [1] } };
    const merged = await desk.post(merger.id, path, merge);
    expect(merged.status).toBe(200);
    const after = await rowsOf(desk.partition);
    // 合并之后 PR 的修订号已是 3：重放再问钩子就会被拒
    const replayed = await desk.post(merger.id, path, { ...merge, meta: { a: [1], pullRevision: 2 } });
    expect(replayed).toMatchObject({ status: 200, body: merged.body });
    expect(await desk.post(merger.id, path, { ...merge, meta: { pullRevision: 3, a: [1] } })).toMatchObject({
      status: 409,
      body: { error: 'idempotency' }
    });
    expect(await rowsOf(desk.partition)).toBe(after);
  });

  it('ADMIN-US-290 P-E3 readCandidateDelta：生成候选与合并的 afterCommand 读到的增量与事件带的逐项相同', async () => {
    const desk = await opened('pe3');
    await task(desk, author, 'a');
    const first = await approved(desk, author, 'a');
    expect((await desk.post(merger.id, `/pulls/${first.pullId}/merge`, mergeBody(first.candidate))).status).toBe(200);
    // 分支从 a 合并之后开：改一条、插一条；主干随后又插一条，候选的起点与主干头不同
    const edited = taskCommit('b-1', await trunkHead(desk.partition), author.id, [
      priceUnit('update', 'a', { amount: 5 }, { amount: 1 }),
      ...units('b')
    ]);
    expect((await desk.upload(author.id, 'tasks/b', null, [edited])).status).toBe(200);
    await task(desk, author, 'c');
    const ahead = await approved(desk, author, 'c');
    expect((await desk.post(merger.id, `/pulls/${ahead.pullId}/merge`, mergeBody(ahead.candidate))).status).toBe(200);
    await flag(desk.partition, 'candidate_delta');
    const second = await approved(desk, author, 'b');
    const merged = await desk.post(merger.id, `/pulls/${second.pullId}/merge`, mergeBody(second.candidate));
    await unflag(desk.partition);
    expect(merged.status).toBe(200);
    const audited = await sql(`SELECT string_agg(detail, ',' ORDER BY id) FROM rx_team_ext_test.audit
      WHERE ${where(desk.partition)} AND command = 'candidate_delta'`);
    expect(audited.split(',')).toEqual(['same:1/1/0', 'same:1/1/0']);
  });

  it('AC#7 回避名单含前任所有者、掌舵人是现任所有者：前任回 excluded_reviewer 且批准不再计入；现任能掌舵但不能批准；作者回 needs_steer', async () => {
    const desk = await opened('ac7');
    await task(desk, author, 's');
    const pull = (await desk.post(author.id, '/pulls', { sourceRef: 'tasks/s', title: 's', meta: { ticket: 's' } }))
      .body;
    const pullId = String(pull['pullId']);
    const first = (await desk.post(author.id, `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] }))
      .body;
    const firstId = String(first['candidateId']);
    expect(
      (
        await desk.post(admin.id, `/pulls/${pullId}/reviews`, {
          verdict: 'approve',
          candidateId: firstId,
          expectedRevision: 0
        })
      ).status
    ).toBe(200);
    expect(
      (
        await desk.post(reviewer.id, `/pulls/${pullId}/reviews`, {
          verdict: 'request_changes',
          reason: '改',
          expectedRevision: 0
        })
      ).status
    ).toBe(200);
    await transfer(desk.partition, 'tasks/s', owner2.id, [author.id, admin.id]);
    const excluded = { status: 403, body: { error: 'forbidden', details: { problem: 'excluded_reviewer' } } };
    expect(
      await desk.post(admin.id, `/pulls/${pullId}/reviews`, {
        verdict: 'approve',
        candidateId: firstId,
        expectedRevision: 1
      })
    ).toMatchObject(excluded);
    expect(
      await desk.post(admin.id, `/pulls/${pullId}/reviews`, {
        verdict: 'request_changes',
        reason: 'x',
        expectedRevision: 1
      })
    ).toMatchObject(excluded);
    expect(
      await desk.post(admin.id, `/pulls/${pullId}/reviews`, {
        verdict: 'dismiss',
        reviewerId: reviewer.id,
        reason: 'x',
        expectedRevision: 1
      })
    ).toMatchObject(excluded);
    const view = await desk.get(merger.id, `/pulls/${pullId}`);
    expect(view.body['stages']).toMatchObject([{ approverIds: [] }]);
    expect(await desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(first))).toMatchObject({
      status: 409,
      body: { details: { reasons: ['changes_requested', 'approvals_missing'] } }
    });
    expect((await desk.get(author.id, `/pulls/${pullId}`)).body).toMatchObject({
      viewer: { can: { generateCandidate: false, close: false } }
    });
    expect((await desk.get(owner2.id, `/pulls/${pullId}`)).body).toMatchObject({
      viewer: { can: { generateCandidate: true, close: true, approve: false, requestChanges: false } }
    });
    expect(
      await desk.post(author.id, `/pulls/${pullId}/candidates`, { expectedRevision: 2, resolutions: [] })
    ).toMatchObject({
      status: 403,
      body: { details: { problem: 'needs_steer' } }
    });
    const second = (await desk.post(owner2.id, `/pulls/${pullId}/candidates`, { expectedRevision: 2, resolutions: [] }))
      .body;
    expect(
      await desk.post(owner2.id, `/pulls/${pullId}/reviews`, {
        verdict: 'approve',
        candidateId: second['candidateId'],
        expectedRevision: 0
      })
    ).toMatchObject(excluded);
    expect((await desk.post(owner2.id, `/pulls/${pullId}/close`, { expectedRevision: 3 })).status).toBe(200);
    expect((await desk.post(owner2.id, `/pulls/${pullId}/reopen`, { expectedRevision: 4 })).status).toBe(200);
  });

  it('AC#8 mapError：ZA999 回 409 conflict 且主干不动；没登记的 SQLSTATE、没映射的应用 23505、保留的错误码回 500；映射的 23505 回 503；平台可重试的错误扩展改不了', async () => {
    const desk = await opened('ac8');
    await task(desk, author, 't');
    const { pullId, candidate } = await approved(desk, author, 't');
    const merge = () => desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate));
    const head = await trunkHead(desk.partition);
    const before = await rowsOf(desk.partition);
    const cases: [string, number, Record<string, unknown>][] = [
      ['za999', 409, { error: 'conflict', details: { problem: 'ext:catalog_conflict', detail: 'id-taken' } }],
      ['odd', 500, { error: 'internal', details: {} }],
      ['tag_dup', 500, { error: 'internal', details: {} }],
      ['reserved', 500, { error: 'internal', details: {} }],
      ['catalog_dup', 503, { error: 'unavailable', details: { sqlstate: '23505' } }],
      ['retry', 503, { error: 'unavailable', details: { sqlstate: '40001' } }]
    ];
    for (const [name, status, body] of cases) {
      await flag(desk.partition, name);
      const reply = await merge();
      await unflag(desk.partition);
      expect([name, reply.status, reply.body]).toMatchObject([name, status, body]);
      if (status === 503) expect(reply.headers.get('retry-after')).toBe('1');
      expect(await trunkHead(desk.partition)).toBe(head);
      expect(await rowsOf(desk.partition)).toBe(before);
    }
    expect((await merge()).status).toBe(200);
  });

  it('AC#9 检查与推导拿到只读的应用存储：在 PostgreSQL 上写入或加锁的语句回 500，什么都不写', async () => {
    const desk = await opened('ac9');
    await task(desk, author, 't');
    const pull = (await desk.post(author.id, '/pulls', { sourceRef: 'tasks/t', title: 't', meta: { ticket: 't' } }))
      .body;
    const before = await rowsOf(desk.partition);
    await flag(desk.partition, 'read_write');
    const written = await desk.upload(author.id, 'tasks/t', 't-1', [taskCommit('t-2', 't-1', author.id, units('t2'))]);
    await unflag(desk.partition);
    await flag(desk.partition, 'lock_read');
    const locked = await desk.get(reviewer.id, `/pulls/${String(pull['pullId'])}`);
    await unflag(desk.partition);
    expect([written.status, locked.status]).toEqual([500, 500]);
    expect(await count('rx_team_ext_test.audit', desk.partition, "AND command = 'sneak'")).toBe(0);
    expect(await rowsOf(desk.partition)).toBe(before);
  });

  it('AC#10 上传的 afterCommand 插入外键指向 PR 的行，与合并这个 PR 并发 20 轮：不出现 40P01 与锁超时，上传成功，合并成功或报 stale', async () => {
    const desk = await opened('ac10');
    for (let round = 0; round < 20; round++) {
      const name = `r${round}`;
      const head = await task(desk, author, name);
      const { pullId, candidate } = await approved(desk, author, name);
      const next = taskCommit(`${name}-2`, head.commitId, author.id, units(`${name}b`));
      const release = await holdWorkbenches();
      // 上传锁住来源引用、停在读主干名上；合并锁住团队行与 PR 行、停在读工作台上；放开之后上传的 afterCommand 给这个 PR 发通知
      const uploading = settle(desk.upload(author.id, `tasks/${name}`, head.commitId, [next]));
      await until(waitingOn('SELECT trunk FROM rx_team.workbenches%'));
      const merging = settle(desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate)));
      try {
        await until(waitingOn('SELECT trunk, schema, policy, policy_revision FROM rx_team.workbenches%'));
      } finally {
        await release();
      }
      const [uploaded, merged] = await Promise.all([uploading, merging]);
      expect([round, uploaded]).toMatchObject([round, { value: { status: 200, body: { head: next.commitId } } }]);
      const outcome = merged.status === 'fulfilled' ? merged.value : null;
      expect([round, outcome?.status === 200 || outcome?.body['error'] === 'stale']).toEqual([round, true]);
      expect(
        await count(
          'rx_team_ext_test.notices',
          desk.partition,
          `AND pull_id = ${literal(pullId)} AND command = 'upload'`
        )
      ).toBe(1);
    }
  });

  it('AC#11 应用命令按平台锁顺序归档分支，与上传、合并、改权限并发：没有死锁，各自排队完成', async () => {
    const desk = await opened('ac11');
    const head = await task(desk, author, 'a');
    const release = await holdWorkbenches();
    const uploading = settle(
      desk.upload(author.id, 'tasks/a', head.commitId, [taskCommit('a-2', head.commitId, author.id, units('a2'))])
    );
    await until(waitingOn('SELECT trunk FROM rx_team.workbenches%'));
    const archiving = settle(desk.app('archive', { userId: admin.id, ref: 'tasks/a' }));
    try {
      await until(waitingOn('SELECT pg_advisory_xact_lock%'));
    } finally {
      await release();
    }
    expect(
      (await Promise.all([uploading, archiving])).map(result =>
        result.status === 'fulfilled' ? result.value.status : 0
      )
    ).toEqual([200, 200]);

    await task(desk, author, 'b');
    const { pullId, candidate } = await approved(desk, author, 'b');
    const hold = await holdWorkbenches();
    const merging = settle(desk.post(merger.id, `/pulls/${pullId}/merge`, mergeBody(candidate)));
    await until(waitingOn('SELECT trunk, schema, policy, policy_revision FROM rx_team.workbenches%'));
    const archivingB = settle(desk.app('archive', { userId: admin.id, ref: 'tasks/b' }));
    try {
      await until(waitingOn('SELECT rx_team.pull_lock%'));
    } finally {
      await hold();
    }
    expect(
      (await Promise.all([merging, archivingB])).map(result =>
        result.status === 'fulfilled' ? result.value.status : 0
      )
    ).toEqual([200, 200]);

    const generation = Number(
      await sql(
        `SELECT generation FROM rx_team.members WHERE team_id = ${literal(teamId)} AND user_id = ${literal(carol.id)}`
      )
    );
    const results = await Promise.all([
      settle(desk.app('archive', { userId: admin.id, ref: 'tasks/a' })),
      settle(
        (async () => {
          const { error } = await clientOf(admin.id).rpc('rx_team_set_permissions', {
            p_team_id: teamId,
            p_user_id: carol.id,
            p_permissions: ['read', 'review', 'comment'],
            p_expected_generation: generation
          });
          return { status: error === null ? 200 : 500 };
        })()
      )
    ]);
    expect(results.map(outcomeOf)).toEqual(['ok', 'ok']);
    expect(results.map(result => (result.status === 'fulfilled' ? result.value.status : 0))).toEqual([200, 200]);
    expect(await count('rx_team_ext_test.branches', desk.partition, 'AND archived')).toBe(2);
  });
});
