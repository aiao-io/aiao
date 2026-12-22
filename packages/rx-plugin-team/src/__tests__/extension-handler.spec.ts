/**
 * US-334 命令入口上的扩展点（AC#1、#5、#6、#8、#12、#14）：经 `memoryTeamServer({ extension })` 与 `teamCommitHandler` 走 HTTP——
 * `meta` 交到钩子、结果带 `extension`、扩展的拒绝与阻塞的状态码与响应体、`mapError` 的映射与 `onError`。同一组用例在 Node
 * （vitest）与打包后的 Supabase Edge Runtime（Deno）里各跑一遍（`test-runtimes`），因此只用 WebCrypto 与标准库，匹配器只用
 * `scripts/runtimes/vitest-shim.mjs` 实现了的那些。
 */
import { errorReport } from '@aiao/error-reporting';
import { createSupabaseJwtVerifier } from '@aiao/supabase-jwt';
import { describe, expect, it } from 'vitest';
import { TeamCommitError } from '../commit-protocol.js';
import { teamCommitHandler } from '../server/commit-handler.js';
import { teamExtensionError, TeamExtensionFault, type TeamServerExtension } from '../server/extension.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { deskMemory, deskRules, type DeskState, type DeskTx } from './extension-fixtures.js';
import { hs256Token } from './hs256.js';
import { admin, author, matrix, merger, priceSchema, priceUnit, reviewer, taskCommit } from './pull-fixtures.js';

const base = '/teams/acme/apps/prices';

/** 装了测试应用规则的内存命令入口；交出按用户发请求的函数。 */
function server(extension: TeamServerExtension<DeskTx> = deskRules()) {
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
  const entry = memoryTeamServer({ database, extension });
  let operations = 0;
  const call = async (userId: string, method: string, path: string, body?: object) => {
    const headers = new Headers({ authorization: `Bearer ${entry.tokenOf(userId)}` });
    if (body) headers.set('content-type', 'application/json');
    const payload = body ? JSON.stringify({ operationId: `op-${++operations}`, ...body }) : undefined;
    const response = await entry.fetch(`${entry.url}${base}${path}`, { method, headers, body: payload });
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
      headers: response.headers
    };
  };
  return { database, entry, call };
}

/** 登记清单、建主干（经命令入口）。 */
async function opened(extension?: TeamServerExtension<DeskTx>) {
  const fixture = server(extension);
  expect((await fixture.call(admin, 'POST', '/workbench/schema', { schema: priceSchema })).status).toBe(200);
  expect((await fixture.call(author, 'POST', '/commits', uploadBody('main', null, [rootCommit('root')]))).status).toBe(
    200
  );
  return fixture;
}

const p1 = () => [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })];

describe('memoryTeamServer({ extension })：钩子经同一个命令入口', () => {
  it('上传：meta 交到钩子、结果带 extension；非所有者回 403 与扩展的细节', async () => {
    const { call, database } = await opened();
    const body = {
      ...uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]),
      meta: { register: 'r-1' }
    };
    const uploaded = await call(author, 'POST', '/commits', body);
    expect(uploaded.status).toBe(200);
    expect(uploaded.body).toMatchObject({ head: 't-1', extension: { owner: author, fresh: 1 } });
    expect(database.state.extension.branches['tasks/t']).toEqual({ owner: author, pastOwners: [] });
    const refused = await call(
      merger,
      'POST',
      '/commits',
      uploadBody('tasks/t', null, [taskCommit('m-1', 'root', merger, p1())])
    );
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      error: 'forbidden',
      message: '只有分支的所有者能推送',
      details: { ref: 'tasks/t', owner: author, problem: 'ext:not_branch_owner' }
    });
  });

  it('建 PR：不带登记号回 400（ext:ticket_required），带了回 200 与 extension；超限的 meta 平台先拒', async () => {
    const { call } = await opened();
    await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]));
    const missing = await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't' });
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ error: 'invalid', details: { problem: 'ext:ticket_required' } });
    const big = await call(author, 'POST', '/pulls', {
      sourceRef: 'tasks/t',
      title: 't',
      meta: { pad: 'x'.repeat(20_000) }
    });
    expect(big.status).toBe(400);
    expect(big.body).toMatchObject({ error: 'invalid', details: { problem: 'invalid_request', field: 'meta' } });
    const created = await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't', meta: { ticket: 'T-1' } });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ sourceRef: 'tasks/t', extension: { ticket: 'T-1' } });
  });

  it('合并阻塞：读 PR 列出 extensionBlockers，合并回 409 blocked 与 details.extension', async () => {
    const { call, database } = await opened();
    await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]));
    const pull = (await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't', meta: { ticket: 'T' } }))
      .body;
    const pullId = String(pull['pullId']);
    const candidate = (
      await call(author, 'POST', `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
    ).body;
    const candidateId = String(candidate['candidateId']);
    await call(reviewer, 'POST', `/pulls/${pullId}/reviews`, { verdict: 'approve', candidateId, expectedRevision: 0 });
    database.state.extension.threads[pullId] = 1;
    const view = await call(merger, 'GET', `/pulls/${pullId}`);
    expect(view.body).toMatchObject({
      blockers: ['extension'],
      extensionBlockers: [{ reason: 'ext:required_threads', details: { count: 1 } }]
    });
    const merged = await call(merger, 'POST', `/pulls/${pullId}/merge`, {
      candidateId,
      expectedSourceHead: candidate['source'],
      expectedTargetHead: candidate['target']
    });
    expect(merged.status).toBe(409);
    expect(merged.body).toMatchObject({
      error: 'blocked',
      details: { reasons: ['extension'], extension: [{ reason: 'ext:required_threads', details: { count: 1 } }] }
    });
  });

  it('ADMIN-US-290 P3 mergeMessage：合并提交的说明取钩子给的；交回空白说明回 500，什么都不写', async () => {
    const merging = async (mergeMessage: (title: string) => string) => {
      const { call, database } = await opened({ ...deskRules(), mergeMessage: pull => mergeMessage(pull.title) });
      await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]));
      const pull = (
        await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: '调价', meta: { ticket: 'T' } })
      ).body;
      const pullId = String(pull['pullId']);
      const candidate = (
        await call(author, 'POST', `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] })
      ).body;
      const candidateId = String(candidate['candidateId']);
      await call(reviewer, 'POST', `/pulls/${pullId}/reviews`, {
        verdict: 'approve',
        candidateId,
        expectedRevision: 0
      });
      const before = JSON.stringify(database.state);
      const merged = await call(merger, 'POST', `/pulls/${pullId}/merge`, {
        candidateId,
        expectedSourceHead: candidate['source'],
        expectedTargetHead: candidate['target']
      });
      return { database, merged, before };
    };
    const good = await merging(title => `Merge ${title}`);
    expect(good.merged.status).toBe(200);
    const commitId = String(good.merged.body['mergeCommitId']);
    expect(good.database.commit({ teamId: 'acme', appId: 'prices' }, commitId)?.record.message).toBe('Merge 调价');
    const blank = await merging(() => ' ');
    expect(blank.merged.status).toBe(500);
    expect(blank.merged.body).toMatchObject({ error: 'internal' });
    expect(JSON.stringify(blank.database.state)).toBe(blank.before);
  });

  it('upload() 带 meta 并交回 extension；被拒时抛 TeamCommitError', async () => {
    const { entry } = await opened();
    const partition = { teamId: 'acme', appId: 'prices' };
    const receipt = await entry.upload(author, partition, {
      ref: 'tasks/u',
      expectedHead: null,
      commits: [taskCommit('u-1', 'root', author, p1())],
      meta: { register: 'u' }
    });
    expect(receipt).toMatchObject({ head: 'u-1', extension: { owner: author } });
    const refused = await entry
      .upload(merger, partition, {
        ref: 'tasks/u',
        expectedHead: 'u-1',
        commits: [taskCommit('x-1', 'u-1', merger, p1())]
      })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TeamCommitError);
  });
});

describe('ADMIN-US-290 P-E2 beforePullCommand：经同一个命令入口', () => {
  it('每条命令的 meta 交到钩子；拒绝回扩展的状态码与细节，先于平台自己的检查；什么都不写', async () => {
    const seen: unknown[] = [];
    const { call, database } = await opened({
      beforePullCommand: async (_context, { name, input, pull }) => {
        const { revision } = (input['meta'] ?? {}) as { revision?: number };
        seen.push([name, revision ?? null, pull?.revision ?? null]);
        if (revision !== undefined && revision !== pull?.revision)
          throw teamExtensionError('conflict', 'ext:admin_revision', '页面已经过期', {
            revision: pull?.revision ?? null
          });
      }
    });
    await call(author, 'POST', '/commits', uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]));
    const pull = (await call(author, 'POST', '/pulls', { sourceRef: 'tasks/t', title: 't' })).body;
    const path = `/pulls/${String(pull['pullId'])}`;
    const before = JSON.stringify(database.state);
    const refused = await call(merger, 'POST', `${path}/merge`, {
      candidateId: 'none',
      expectedSourceHead: 'x',
      expectedTargetHead: 'y',
      meta: { revision: 7 }
    });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({
      error: 'conflict',
      message: '页面已经过期',
      details: { revision: 1, problem: 'ext:admin_revision' }
    });
    expect(JSON.stringify(database.state)).toBe(before);
    const closed = await call(author, 'POST', `${path}/close`, { expectedRevision: 1, meta: { revision: 1 } });
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ state: 'closed', revision: 2 });
    expect(seen).toEqual([
      ['schema', null, null],
      ['create', null, null],
      ['merge', 7, 1],
      ['close', 1, 1]
    ]);
  });
});

const secret = 'handler-secret-with-at-least-32-characters!';

/** 建 PR 之后按标题抛不同的错误：应用的 SQLSTATE、应用表上的唯一约束、没登记的 SQLSTATE、平台保留的错误码。 */
const failing: TeamServerExtension<DeskTx> = {
  afterCommand: async (_context, event) => {
    if (event.command !== 'create') return undefined;
    const title = event.input.title;
    if (title === 'za999') throw Object.assign(new Error('catalog'), { code: 'ZA999', detail: 'id-taken' });
    if (title === 'unique') throw Object.assign(new Error('duplicate key'), { code: '23505', schema: 'app' });
    if (title === 'unknown') throw Object.assign(new Error('odd'), { code: 'ZA998' });
    if (title === 'reserved') throw new TeamCommitError('internal', 'x', { problem: 'ext:x' });
    return undefined;
  },
  mapError: error => {
    const code: unknown = Reflect.get(error as object, 'code');
    if (code === 'ZA999') return teamExtensionError('conflict', 'ext:catalog_conflict', '目录里已有这个编号');
    return code === '23505' ? 'transient' : null;
  }
};

/** 装了扩展（默认 `failing`）的 teamCommitHandler，记下 onError 收到的错误。 */
async function reporting(extension: TeamServerExtension<DeskTx> = failing) {
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
  const errors: unknown[] = [];
  const handler = teamCommitHandler({
    database,
    extension,
    verifier: createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret }, issuer: undefined } }),
    origins: [],
    onError: error => {
      errors.push(error);
    }
  });
  let operations = 0;
  const call = async (userId: string, path: string, body: object) => {
    const headers = new Headers({
      authorization: `Bearer ${await hs256Token(secret, userId)}`,
      'content-type': 'application/json'
    });
    const response = await handler(
      new Request(`https://commands.example.test${base}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ operationId: `op-${++operations}`, ...body })
      })
    );
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
      headers: response.headers
    };
  };
  await call(admin, '/workbench/schema', { schema: priceSchema });
  await call(author, '/commits', uploadBody('main', null, [rootCommit('root')]));
  await call(author, '/commits', uploadBody('tasks/t', null, [taskCommit('t-1', 'root', author, p1())]));
  return { call, errors, database };
}

describe('teamCommitHandler：mapError 与 onError', () => {
  it('mapError 给的 4xx：回 409 conflict，onError 不被调用；什么都没写下', async () => {
    const { call, errors, database } = await reporting();
    const before = JSON.stringify(database.state);
    const mapped = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'za999' });
    expect(mapped.status).toBe(409);
    expect(mapped.body).toEqual({
      error: 'conflict',
      message: '目录里已有这个编号',
      details: { problem: 'ext:catalog_conflict' }
    });
    expect(errors).toHaveLength(0);
    expect(JSON.stringify(database.state)).toBe(before);
  });

  it('应用表上的唯一约束映射成 transient：503 带 Retry-After；没映射的 SQLSTATE：500，onError 收到原错误', async () => {
    const { call, errors } = await reporting();
    const transient = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'unique' });
    expect(transient.status).toBe(503);
    expect(transient.headers.get('retry-after')).toBe('1');
    expect(transient.body).toMatchObject({ error: 'unavailable', details: { sqlstate: '23505' } });
    expect(errors).toHaveLength(0);
    const unknown = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'unknown' });
    expect(unknown.status).toBe(500);
    expect(unknown.body).toEqual({ error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'ZA998' });
  });

  it('钩子抛平台保留的错误码：500，onError 收到 TeamExtensionFault（cause 是原错误）', async () => {
    const { call, errors } = await reporting();
    const reserved = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'reserved' });
    expect(reserved.status).toBe(500);
    expect(errors[0]).toBeInstanceOf(TeamExtensionFault);
    expect((errors[0] as TeamExtensionFault).hook).toBe('afterCommand');
    expect((errors[0] as TeamExtensionFault).cause).toBeInstanceOf(TeamCommitError);
  });

  it('扩展的编程错误包着数据库错误：错误报告里仍有原错误的 SQLSTATE 与消息，回应里没有', async () => {
    const { call, errors } = await reporting({ ...failing, mapError: () => 'transient' });
    const failed = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'za999' });
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} });
    const { error } = errorReport(errors[0], { entry: 'node', release: null, source: 'request' });
    expect(error.name).toBe('TeamExtensionFault');
    expect(error.cause).toEqual({ name: 'Error', message: 'catalog', code: 'ZA999', detail: 'id-taken' });
  });

  it('ADMIN-US-290 P-E2 beforePullCommand：抛的应用错误经 mapError；在只读的应用存储上写入回 500，什么都不写', async () => {
    const { call, errors, database } = await reporting({
      ...failing,
      beforePullCommand: async ({ app }, { name, input }) => {
        if (name !== 'create') return;
        if (input['title'] === 'write') app.register('tasks/sneaky', author);
        throw Object.assign(new Error('catalog'), { code: 'ZA999' });
      }
    });
    const before = JSON.stringify(database.state);
    const mapped = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'mapped' });
    expect(mapped.status).toBe(409);
    expect(mapped.body).toMatchObject({ error: 'conflict', details: { problem: 'ext:catalog_conflict' } });
    expect(errors).toHaveLength(0);
    const written = await call(author, '/pulls', { sourceRef: 'tasks/t', title: 'write' });
    expect(written.status).toBe(500);
    expect(written.body).toMatchObject({ error: 'internal', details: {} });
    // 内存库的只读存储是冻结的副本（写入即 TypeError）；PostgreSQL 上是 TeamExtensionFault，见 bound-database.spec.ts
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
    expect(JSON.stringify(database.state)).toBe(before);
  });

  it('不装扩展：带 meta 的上传与建 PR 回 400（field: meta），平台什么都不做', async () => {
    const database = new MemoryTeamDatabase();
    for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
    const entry = memoryTeamServer({ database });
    const send = async (path: string, body: object) => {
      const headers = { authorization: `Bearer ${entry.tokenOf(author)}`, 'content-type': 'application/json' };
      const response = await entry.fetch(`${entry.url}${base}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const upload = await send('/commits', { ...uploadBody('main', null, [rootCommit('root')]), meta: { a: 1 } });
    const create = await send('/pulls', { operationId: 'op-p', sourceRef: 'tasks/t', title: 't', meta: { a: 1 } });
    for (const response of [upload, create]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: 'invalid', details: { problem: 'invalid_request', field: 'meta' } });
    }
    expect(database.transactions).toBe(0);
  });
});
