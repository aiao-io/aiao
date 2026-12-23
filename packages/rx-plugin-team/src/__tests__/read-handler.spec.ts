/**
 * 命令入口上的只读查询接口（US-342）：同一组用例在 Node（vitest）与打包后的 Supabase Edge Runtime（Deno）里各跑一遍
 * （`test-runtimes` 目标），因此只用 WebCrypto 与标准库，匹配器只用 `scripts/runtimes/vitest-shim.mjs` 实现了的那些。
 */
import { createSupabaseJwtVerifier } from '@aiao/supabase-jwt';
import { describe, expect, it } from 'vitest';
import type { TeamCandidate, TeamPull } from '../pull-protocol.js';
import type { TeamAuditPage, TeamCandidateChangePage, TeamPullListItem, TeamPullPage } from '../read-protocol.js';
import { teamCommitHandler } from '../server/commit-handler.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { hs256Token } from './hs256.js';
import {
  admin,
  author,
  matrix,
  merger,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

const secret = 'handler-secret-with-at-least-32-characters!';
const base = 'https://commands.example.test/rx-team/teams/acme/apps/prices';

function setup() {
  const database = new MemoryTeamDatabase();
  for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
  const handler = teamCommitHandler({
    database,
    verifier: createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret }, issuer: undefined } }),
    origins: [],
    basePath: '/rx-team'
  });
  let operations = 0;
  /** 以某个用户发请求，交出状态与响应体；命令不给操作 ID 时自动编一个。 */
  const call = async (userId: string, method: string, path: string, body?: object) => {
    const headers = new Headers({ authorization: `Bearer ${await hs256Token(secret, userId)}` });
    if (body) headers.set('content-type', 'application/json');
    const payload = body ? JSON.stringify({ operationId: `op-${++operations}`, ...body }) : undefined;
    const response = await handler(new Request(`${base}${path}`, { method, headers, body: payload }));
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return { database, call };
}

/** 登记工作台、建主干、作者推一条任务分支、建 PR 并生成候选、审核者批准、合并者以 op-merge 合并。 */
async function merged() {
  const context = setup();
  const { call } = context;
  await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
  await call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
  const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  const uploaded = await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [task], 'op-task'));
  const pull = (await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: '新价目' })).body as TeamPull;
  const candidate = (
    await call(author, 'POST', `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
  ).body as TeamCandidate;
  await call(reviewer, 'POST', `/pulls/${pull.pullId}/reviews`, {
    verdict: 'approve',
    candidateId: candidate.candidateId,
    expectedRevision: 0
  });
  const receipt = await call(merger, 'POST', `/pulls/${pull.pullId}/merge`, {
    operationId: 'op-merge',
    candidateId: candidate.candidateId,
    expectedSourceHead: 't-1',
    expectedTargetHead: 'root'
  });
  return { ...context, pull, candidate, receipt: receipt.body, uploaded: uploaded.body };
}

describe('teamCommitHandler：只读查询的接口（US-342）', () => {
  it('GET receipts/pulls/:op 与 receipts/commits/:op：自己的回执原样交回，别人的与没落库的是 null', async () => {
    const { call, receipt, uploaded } = await merged();
    expect(await call(merger, 'GET', '/receipts/pulls/op-merge')).toEqual({ status: 200, body: receipt });
    expect(await call(reviewer, 'GET', '/receipts/pulls/op-merge')).toEqual({ status: 200, body: null });
    expect(await call(merger, 'GET', '/receipts/pulls/op-never')).toEqual({ status: 200, body: null });
    expect(await call(author, 'GET', '/receipts/commits/op-task')).toEqual({ status: 200, body: uploaded });
    expect(await call(merger, 'GET', '/receipts/commits/op-task')).toEqual({ status: 200, body: null });
    expect(await call(merger, 'GET', '/receipts/commits/op%20x')).toMatchObject({
      status: 400,
      body: { error: 'invalid', details: { field: 'operationId' } }
    });
    expect((await call('aaaaaaaa-0000-4000-8000-000000000099', 'GET', '/receipts/pulls/op-merge')).status).toBe(403);
    expect((await call(merger, 'GET', '/receipts/other/op-merge')).status).toBe(404);
    expect((await call(merger, 'GET', '/receipts/pulls/op-merge/extra')).status).toBe(404);
  });

  it('GET pull-page：按查询串筛与翻页，每条带入口；未知参数与重复参数是 400；旧的 GET pulls 照旧交回数组', async () => {
    const { call, pull } = await merged();
    const page = await call(reader, 'GET', '/pull-page?state=merged&authorId=' + author + '&limit=10');
    expect(page.status).toBe(200);
    const body = page.body as TeamPullPage;
    expect(body.nextCursor).toBeNull();
    expect(body.items.map(item => [item.pull.pullId, item.can.reopen])).toEqual([[pull.pullId, false]]);
    expect(((await call(reader, 'GET', '/pull-page?state=open')).body as TeamPullPage).items).toEqual([]);
    expect(await call(reader, 'GET', '/pull-page?page=2')).toMatchObject({
      status: 400,
      body: { error: 'invalid', details: { problem: 'invalid_request', field: 'page' } }
    });
    expect(await call(reader, 'GET', '/pull-page?state=open&state=closed')).toMatchObject({
      status: 400,
      body: { details: { field: 'state' } }
    });
    expect(await call(reader, 'GET', '/pull-page?limit=abc')).toMatchObject({
      status: 400,
      body: { details: { field: 'limit' } }
    });
    expect(await call(reader, 'GET', '/pull-page?cursor=x')).toMatchObject({
      status: 400,
      body: { details: { field: 'cursor' } }
    });
    const list = await call(reader, 'GET', '/pulls');
    expect((list.body as TeamPull[]).map(item => item.pullId)).toEqual([pull.pullId]);
  });

  it('GET inbox：一次交回调用者能批准、尚未批准的 PR；带参数是 400', async () => {
    const { call } = setup();
    await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
    await call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [task], 'op-task'));
    const pull = (await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't' })).body as TeamPull;
    await call(author, 'POST', `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [] });
    const inbox = await call(reviewer, 'GET', '/inbox');
    expect(inbox.status).toBe(200);
    expect((inbox.body as TeamPullListItem[]).map(item => [item.pull.pullId, item.can.approve])).toEqual([
      [pull.pullId, true]
    ]);
    expect(await call(author, 'GET', '/inbox')).toEqual({ status: 200, body: [] });
    expect(await call(reviewer, 'GET', '/inbox?all=1')).toMatchObject({
      status: 400,
      body: { details: { field: 'all' } }
    });
  });

  it('GET pulls/:pullId/candidates/:candidateId：候选与结果增量，按页取；别的路径与写方法是 404', async () => {
    const { call, pull, candidate } = await merged();
    const read = await call(reader, 'GET', `/pulls/${pull.pullId}/candidates/${candidate.candidateId}?limit=1`);
    expect(read.status).toBe(200);
    const page = read.body as TeamCandidateChangePage;
    expect(page.candidate).toEqual(candidate);
    expect(page.total).toBe(1);
    expect(page.nextCursor).toBeNull();
    expect(page.changes).toEqual([
      {
        namespace: 'public',
        entity: 'Price',
        entityId: 'p1',
        operation: 'insert',
        before: null,
        after: { id: 'p1', sku: 'A', amount: 1 }
      }
    ]);
    expect((await call(reader, 'GET', `/pulls/${pull.pullId}/candidates/missing`)).status).toBe(404);
    expect(
      (await call(reader, 'GET', `/pulls/${pull.pullId}/candidates/${candidate.candidateId}?offset=1`)).status
    ).toBe(400);
    expect((await call(reader, 'POST', `/pulls/${pull.pullId}/candidates/${candidate.candidateId}`, {})).status).toBe(
      404
    );
    expect((await call(reader, 'POST', '/inbox', {})).status).toBe(404);
    expect((await call(reader, 'POST', '/pull-page', {})).status).toBe(404);
  });

  it('GET audit：manage 成员按 kind（可重复）、pullId 与时间读；只读成员是 403；未知参数是 400', async () => {
    const { call, pull } = await merged();
    const all = await call(admin, 'GET', '/audit');
    expect(all.status).toBe(200);
    expect((all.body as TeamAuditPage).entries.map(entry => entry.kind)).toEqual(['merge', 'schema']);
    const picked = await call(admin, 'GET', `/audit?kind=merge&kind=policy&pullId=${pull.pullId}&limit=5`);
    expect((picked.body as TeamAuditPage).entries.map(entry => [entry.kind, entry.pullId])).toEqual([
      ['merge', pull.pullId]
    ]);
    const empty = await call(admin, 'GET', '/audit?from=2000-01-01T00:00:00Z&to=2000-01-02T00:00:00Z');
    expect(empty.body).toEqual({ entries: [], nextCursor: null });
    expect(await call(reader, 'GET', '/audit')).toMatchObject({
      status: 403,
      body: { error: 'forbidden', details: { problem: 'needs_manage' } }
    });
    expect(await call(admin, 'GET', '/audit?kind=upload')).toMatchObject({
      status: 400,
      body: { details: { field: 'kinds' } }
    });
    expect(await call(admin, 'GET', '/audit?since=1')).toMatchObject({
      status: 400,
      body: { details: { field: 'since' } }
    });
  });
});
