/**
 * 命令入口上的数据 PR 接口（US-322）：同一组用例在 Node（vitest）与打包后的 Supabase Edge Runtime（Deno）里各跑一遍
 * （`test-runtimes` 目标），因此只用 WebCrypto 与标准库，匹配器只用 `scripts/runtimes/vitest-shim.mjs` 实现了的那些。
 */
import { createSupabaseJwtVerifier } from '@aiao/supabase-jwt';
import { describe, expect, it } from 'vitest';
import type { TeamCandidate, TeamPull, TeamPullView, TeamWorkbench } from '../pull-protocol.js';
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
  /** 以某个用户发请求，交出状态与响应体。 */
  const call = async (userId: string, method: string, path: string, body?: object) => {
    const headers = new Headers({ authorization: `Bearer ${await hs256Token(secret, userId)}` });
    if (body) headers.set('content-type', 'application/json');
    const payload = body ? JSON.stringify({ operationId: `op-${++operations}`, ...body }) : undefined;
    const response = await handler(new Request(`${base}${path}`, { method, headers, body: payload }));
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { database, call };
}

describe('teamCommitHandler：数据 PR 的接口', () => {
  it('登记工作台、建主干、上传任务、建 PR、生成候选、批准、合并，一路经命令入口', async () => {
    const { call, database } = setup();
    const registered = await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
    expect(registered.status).toBe(200);
    expect((registered.body as unknown as TeamWorkbench).protection).toBe('review');
    const root = uploadBody('main', null, [rootCommit('root')], 'op-root');
    expect((await call(author, 'POST', '/commits', root)).status).toBe(200);
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    expect((await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [task], 'op-task'))).status).toBe(200);

    const created = await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: '新价目' });
    const pull = created.body as unknown as TeamPull;
    expect(created.status).toBe(200);
    expect(pull).toMatchObject({ sourceRef: 'tasks/t', state: 'open', revision: 1, authorId: author });
    const generated = await call(author, 'POST', `/pulls/${pull.pullId}/candidates`, {
      expectedRevision: 1,
      resolutions: []
    });
    const candidate = generated.body as unknown as TeamCandidate;
    expect(candidate).toMatchObject({ source: 't-1', target: 'root', base: 'root', conflicts: [], findings: [] });

    const approved = await call(reviewer, 'POST', `/pulls/${pull.pullId}/reviews`, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    expect(approved.status).toBe(200);
    const view = (await call(merger, 'GET', `/pulls/${pull.pullId}`)).body as unknown as TeamPullView;
    expect(view.blockers).toEqual([]);
    expect(view.viewer.can.merge).toBe(true);

    const merged = await call(merger, 'POST', `/pulls/${pull.pullId}/merge`, {
      candidateId: candidate.candidateId,
      expectedSourceHead: 't-1',
      expectedTargetHead: 'root'
    });
    expect(merged.status).toBe(200);
    expect(merged.body).toMatchObject({ pullId: pull.pullId, trunk: 'main', revision: 2 });
    expect(database.ref({ teamId: 'acme', appId: 'prices' }, 'main')?.head).toBe(merged.body['mergeCommitId']);
    const list = await call(reader, 'GET', '/pulls');
    expect((list.body as unknown as TeamPull[]).map(item => item.state)).toEqual(['merged']);
    expect((await call(reader, 'GET', '/workbench')).body).toMatchObject({ trunk: 'main', policyRevision: 1 });
  });

  it('推进主干被拒（403 protected_ref）；阻塞与过期各有自己的错误码与状态', async () => {
    const { call } = setup();
    await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
    await call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
    const direct = taskCommit('d-1', 'root', merger, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pushed = await call(merger, 'POST', '/commits', uploadBody('main', 'root', [direct], 'op-direct'));
    expect(pushed.status).toBe(403);
    expect(pushed.body).toMatchObject({ error: 'forbidden', details: { problem: 'protected_ref', ref: 'main' } });

    await call(merger, 'POST', '/commits', uploadBody('tasks/t', null, [direct], 'op-task'));
    const pull = (await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't' }))
      .body as unknown as TeamPull;
    const candidate = (
      await call(author, 'POST', `/pulls/${pull.pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
    ).body as unknown as TeamCandidate;
    const blocked = await call(merger, 'POST', `/pulls/${pull.pullId}/merge`, {
      candidateId: candidate.candidateId,
      expectedSourceHead: 'd-1',
      expectedTargetHead: 'root'
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: 'blocked', details: { reasons: ['approvals_missing'] } });
    const stale = await call(reviewer, 'POST', `/pulls/${pull.pullId}/reviews`, {
      verdict: 'approve',
      candidateId: 'not-current',
      expectedRevision: 0
    });
    expect(stale.status).toBe(409);
    expect(stale.body['error']).toBe('stale');
    const own = await call(merger, 'POST', `/pulls/${pull.pullId}/reviews`, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ error: 'forbidden', details: { problem: 'self_review' } });
  });

  it.each([
    ['GET', '/pulls/x/merge', undefined],
    ['POST', '/pulls/x', {}],
    ['POST', '/workbench', {}],
    ['GET', '/workbench/schema', undefined],
    ['POST', '/pulls/x/unknown', {}],
    ['POST', '/pulls/bad%20id/merge', {}],
    ['POST', '/pulls/x/merge/extra', {}]
  ])('%s %s：404 not_found', async (method, path, body) => {
    const { call } = setup();
    const response = await call(admin, method, path, body);
    expect(response.status).toBe(404);
    expect(response.body['error']).toBe('not_found');
  });

  it('请求体多了字段或类型不对：400 invalid，指明字段', async () => {
    const { call } = setup();
    const response = await call(admin, 'POST', '/workbench/policy', {
      expectedRevision: 1,
      policy: { stages: [], keepApprovals: true },
      extra: 1
    });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'invalid', details: { field: 'extra' } });
  });

  it('US-337 审批阶段：前置引用排在后面的阶段、人数 101、指定审核人没有 review 都回 400；合格的规则读出带标识与前置', async () => {
    const { call } = setup();
    expect((await call(admin, 'POST', '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    const stage = { id: 'a', name: 'A', minimum: 1, reviewers: [], after: [] };
    const later = await call(admin, 'POST', '/workbench/policy', {
      expectedRevision: 1,
      policy: {
        stages: [
          { ...stage, after: ['b'] },
          { ...stage, id: 'b', name: 'B' }
        ],
        keepApprovals: false
      }
    });
    expect(later.status).toBe(400);
    expect(later.body).toMatchObject({ error: 'invalid', details: { field: 'policy.stages[0].after[0]', stage: 'a' } });
    const hundredOne = await call(admin, 'POST', '/workbench/policy', {
      expectedRevision: 1,
      policy: { stages: [{ ...stage, minimum: 101 }], keepApprovals: false }
    });
    expect(hundredOne.body).toMatchObject({ error: 'invalid', details: { field: 'policy.stages[0].minimum' } });
    const unqualified = await call(admin, 'POST', '/workbench/policy', {
      expectedRevision: 1,
      policy: { stages: [{ ...stage, reviewers: [author] }], keepApprovals: false }
    });
    expect(unqualified.status).toBe(400);
    expect(unqualified.body).toMatchObject({
      error: 'invalid',
      details: { problem: 'invalid_reviewers', reviewers: [{ userId: author, problem: 'needs_review' }] }
    });
    const parallel = [
      { ...stage, reviewers: [reviewer] },
      { ...stage, id: 'b', name: 'B', minimum: 100 },
      { ...stage, id: 'c', name: 'C', after: ['a', 'b'] }
    ];
    const accepted = await call(admin, 'POST', '/workbench/policy', {
      expectedRevision: 1,
      policy: { stages: parallel, keepApprovals: false }
    });
    expect(accepted.status).toBe(200);
    const read = (await call(reader, 'GET', '/workbench')).body as unknown as TeamWorkbench;
    expect(read.policy.stages).toEqual(parallel);
    expect(read.policyRevision).toBe(2);
  });

  it('ADMIN-US-290 P1：建 PR 带客户端选定的标识（至多 128 位）经路径可读；用过的标识回 409 pull_id_taken；一键合并带它回 400', async () => {
    const { call } = setup();
    await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
    await call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
    for (const name of ['a', 'b']) {
      const task = taskCommit(`${name}-1`, 'root', author, [
        priceUnit('insert', name, { id: name, sku: name, amount: 1 })
      ]);
      await call(author, 'POST', '/commits', uploadBody(`tasks/${name}`, null, [task], `op-${name}`));
    }
    const pullId = 'p'.repeat(128);
    const created = await call(author, 'POST', '/pulls', { sourceRef: 'tasks/a', title: 'a', pullId });
    expect(created.status).toBe(200);
    expect(created.body['pullId']).toBe(pullId);
    expect((await call(reader, 'GET', `/pulls/${pullId}`)).status).toBe(200);
    expect((await call(reader, 'GET', `/pulls/${'p'.repeat(129)}`)).status).toBe(404);
    const taken = await call(author, 'POST', '/pulls', { sourceRef: 'tasks/b', title: 'b', pullId });
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ error: 'state', details: { problem: 'pull_id_taken', pullId } });
    const quick = await call(merger, 'POST', '/pulls/merge-branch', {
      sourceRef: 'tasks/b',
      title: 'b',
      expectedSourceHead: 'b-1',
      pullId: 'quick-b'
    });
    expect(quick.status).toBe(400);
    expect(quick.body).toMatchObject({ error: 'invalid', details: { problem: 'invalid_request', field: 'pullId' } });
  });

  it('ADMIN-US-290 P-E5：POST pulls/:pullId/transition 一步转到目标状态；请求不合法 400、来源头对不上 409、不能掌舵 403、没有这个 PR 404', async () => {
    const { call } = setup();
    await call(admin, 'POST', '/workbench/schema', { schema: priceSchema });
    await call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [task], 'op-task'));
    await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't', draft: true, pullId: 'p' });
    const path = '/pulls/p/transition';
    const invalid = await call(author, 'POST', path, { expectedRevision: 1, to: 'open' });
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({ error: 'invalid', details: { problem: 'invalid_request', field: 'to' } });
    const stale = await call(author, 'POST', path, { expectedRevision: 1, to: 'review', expectedSourceHead: 'old' });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: 'stale', details: { problem: 'source_moved', source: 't-1' } });
    expect((await call(reader, 'POST', path, { expectedRevision: 1, to: 'closed' })).status).toBe(403);
    expect((await call(author, 'POST', '/pulls/q/transition', { expectedRevision: 1, to: 'closed' })).status).toBe(404);
    expect((await call(author, 'GET', path)).status).toBe(404);

    const request = {
      operationId: 'op-review',
      expectedRevision: 1,
      to: 'review',
      title: '新价目',
      expectedSourceHead: 't-1'
    };
    const sent = await call(author, 'POST', path, request);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({
      pull: { title: '新价目', state: 'open', revision: 4 },
      candidate: { source: 't-1' }
    });
    expect((await call(author, 'POST', path, request)).body).toEqual(sent.body);
    const same = await call(author, 'POST', path, { expectedRevision: 4, to: 'review' });
    expect(same.body).toEqual({ pull: sent.body['pull'], candidate: null });
    const closed = await call(merger, 'POST', path, { expectedRevision: 4, to: 'closed' });
    expect(closed.body).toMatchObject({ pull: { state: 'closed', revision: 5 }, candidate: null });
  });

  it('不是团队成员：403；没有工作台时读 PR 报 404', async () => {
    const { call } = setup();
    const stranger = await call('bbbbbbbb-0000-4000-8000-000000000009', 'GET', '/pulls');
    expect(stranger.status).toBe(403);
    expect((await call(reader, 'GET', '/pulls/nope')).status).toBe(404);
    expect((await call(reader, 'GET', '/workbench')).body).toBeNull();
  });
});

describe('US-340 AC#4 命令入口关掉成员会话登记（deployOnlySchema）', () => {
  /** 打开「关掉成员会话登记」的命令入口；其余装配与 `setup()` 相同。 */
  function deployOnly() {
    const database = new MemoryTeamDatabase();
    for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
    const handler = teamCommitHandler({
      database,
      verifier: createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret }, issuer: undefined } }),
      origins: [],
      basePath: '/rx-team',
      deployOnlySchema: true
    });
    /** 以某个用户发请求（`userId` 为 `null` 时不带令牌），交出状态与响应体。 */
    const call = async (userId: string | null, method: string, path: string, body?: object) => {
      const headers = new Headers();
      if (userId !== null) headers.set('authorization', `Bearer ${await hs256Token(secret, userId)}`);
      if (body) headers.set('content-type', 'application/json');
      const payload = body ? JSON.stringify({ operationId: `op-${String(userId)}`, ...body }) : undefined;
      const response = await handler(new Request(`${base}${path}`, { method, headers, body: payload }));
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    return { database, call };
  }

  it('管理员与只读成员发部署清单都回 403 forbidden（schema_deploy_only），工作台与审计不变；先验签、其余接口照常', async () => {
    const { call, database } = deployOnly();
    for (const userId of [admin, reader]) {
      const rejected = await call(userId, 'POST', '/workbench/schema', { schema: priceSchema });
      expect(rejected.status).toBe(403);
      expect(rejected.body).toMatchObject({ error: 'forbidden', details: { problem: 'schema_deploy_only' } });
    }
    expect((await call(null, 'POST', '/workbench/schema', { schema: priceSchema })).status).toBe(401);
    expect((await call(reader, 'GET', '/workbench')).body).toBeNull();
    expect(database.audit({ teamId: 'acme', appId: 'prices' })).toEqual([]);
  });
});
