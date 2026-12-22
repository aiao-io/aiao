/**
 * 命令入口的处理函数（fetch 风格，Edge Function 与 Node 两个入口共用）。同一组用例在 Node（vitest）与打包后的
 * Supabase Edge Runtime（Deno）里各跑一遍（`test-runtimes` 目标），因此只用 WebCrypto 与标准库，不用 `vi`、`node:*` 与 Buffer，
 * 匹配器只用 `scripts/runtimes/vitest-shim.mjs` 实现了的那些。
 */
import { createSupabaseJwtVerifier, SupabaseJwtError } from '@aiao/supabase-jwt';
import { describe, expect, it } from 'vitest';
import { teamCommitBodyLimit } from '../commit-protocol.js';
import {
  teamCommitHandler,
  teamCommitHandlerFromEnv,
  type TeamCommitHandlerOptions
} from '../server/commit-handler.js';
import { alice, carol, chainOf, rootCommit, uploadBody } from './commit-fixtures.js';
import { hs256Token } from './hs256.js';
import { MemoryCommitDatabase } from './memory-commit-database.js';

const secret = 'handler-secret-with-at-least-32-characters!';
const origin = 'https://app.example.test';
const url = 'https://commands.example.test/teams/acme/apps/notes/commits';

/** 一个处理函数，连同它的内存库与记下的内部错误。 */
function setup(overrides: Partial<TeamCommitHandlerOptions> = {}) {
  const database = new MemoryCommitDatabase().allow('acme', alice);
  const errors: { error: unknown; request: { method: string; path: string; operationId?: string } }[] = [];
  const handler = teamCommitHandler({
    database,
    verifier: createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret }, issuer: undefined } }),
    origins: [origin],
    onError: (error, request) => {
      errors.push({ error, request });
    },
    ...overrides
  });
  return { database, errors, handler };
}

/** 以某个用户上传。 */
async function post(
  handler: (request: Request) => Promise<Response>,
  body: unknown,
  options: { userId?: string; headers?: Record<string, string>; target?: string } = {}
): Promise<Response> {
  const headers = new Headers({ 'content-type': 'application/json', ...options.headers });
  if (options.userId) headers.set('authorization', `Bearer ${await hs256Token(secret, options.userId)}`);
  return handler(
    new Request(options.target ?? url, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body)
    })
  );
}

const firstUpload = () => uploadBody('tasks/x', null, [rootCommit(), ...chainOf('root', alice, 2, 'c')], 'op-first');

describe('teamCommitHandler：POST /teams/:teamId/apps/:appId/commits', () => {
  it('上传成功：200 与回执，响应不缓存', async () => {
    const { handler, database } = setup();
    const response = await post(handler, firstUpload(), { userId: alice });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ref: 'tasks/x', head: 'c2', revision: 1, created: 3 });
    expect(database.commitIds({ teamId: 'acme', appId: 'notes' })).toEqual(['root', 'c1', 'c2']);
  });

  it('同一操作 ID 重发：同一份回执', async () => {
    const { handler } = setup();
    const first = await (await post(handler, firstUpload(), { userId: alice })).json();
    expect(await (await post(handler, firstUpload(), { userId: alice })).json()).toEqual(first);
  });

  it('US-343 AC#1 上传成功之后团队频道收到 changed（refs，带引用名，不带修订号）；重发与被拒的上传不发', async () => {
    const { handler, database } = setup();
    await post(handler, firstUpload(), { userId: alice });
    await post(handler, firstUpload(), { userId: alice });
    const diverged = await post(handler, uploadBody('tasks/x', 'c1', chainOf('c1', alice, 1, 'a')), { userId: alice });
    expect(diverged.status).toBe(409);
    expect((await post(handler, firstUpload(), { userId: carol })).status).toBe(403);
    expect(database.state.events).toEqual([{ teamId: 'acme', revision: null, kinds: ['refs'], ids: ['tasks/x'] }]);
  });

  it('没有令牌或令牌无效：401，不碰存储', async () => {
    const { handler, database } = setup();
    const missing = await post(handler, firstUpload());
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ error: 'unauthenticated' });
    const forged = await post(handler, firstUpload(), { headers: { authorization: 'Bearer not.a.token' } });
    expect(forged.status).toBe(401);
    expect(database.transactions).toBe(0);
  });

  it('不是带 edit 的成员：403', async () => {
    const { handler } = setup();
    const response = await post(handler, firstUpload(), { userId: carol });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'forbidden' });
  });

  it('预期头不符：409 diverged，带回当前头', async () => {
    const { handler } = setup();
    await post(handler, firstUpload(), { userId: alice });
    const response = await post(handler, uploadBody('tasks/x', 'c1', chainOf('c1', alice, 1, 'a')), { userId: alice });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'diverged',
      message: '分支已被推进，请另存为新分支',
      details: { head: 'c2' }
    });
  });

  it('请求不对：不是 JSON、不是 JSON 请求、字段不合法都是 400', async () => {
    const { handler } = setup();
    const broken = await post(handler, '{', { userId: alice });
    expect(broken.status).toBe(400);
    expect(await broken.json()).toMatchObject({ error: 'invalid', details: { problem: 'invalid_json' } });
    const text = await post(handler, firstUpload(), { userId: alice, headers: { 'content-type': 'text/plain' } });
    expect(await text.json()).toMatchObject({ error: 'invalid', details: { problem: 'content_type' } });
    const field = await post(handler, { ...firstUpload(), ref: '' }, { userId: alice });
    expect(await field.json()).toMatchObject({
      error: 'invalid',
      details: { problem: 'invalid_request', field: 'ref' }
    });
  });

  it('请求体超过上限：413，不读完也不碰存储', async () => {
    const { handler, database } = setup({ bodyLimit: 64 });
    const response = await post(handler, firstUpload(), { userId: alice });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: 'limit', details: { problem: 'body_limit', limit: 64 } });
    const declared = await post(handler, firstUpload(), {
      userId: alice,
      headers: { 'content-length': String(teamCommitBodyLimit + 1) }
    });
    expect(declared.status).toBe(413);
    expect(database.transactions).toBe(0);
  });

  it('接口不存在：404', async () => {
    const { handler } = setup();
    const other = await post(handler, firstUpload(), {
      userId: alice,
      target: 'https://commands.example.test/teams/acme'
    });
    expect(other.status).toBe(404);
    const get = await handler(new Request(url, { headers: { authorization: 'Bearer x' } }));
    expect(get.status).toBe(404);
    expect(await get.json()).toMatchObject({ error: 'not_found' });
  });

  it('残缺的百分号编码：400', async () => {
    const { handler } = setup();
    const response = await post(handler, firstUpload(), {
      userId: alice,
      target: 'https://commands.example.test/teams/%E0%A4%A/apps/notes/commits'
    });
    expect(response.status).toBe(400);
  });

  it('Edge Function 的函数名前缀：去掉之后再路由', async () => {
    const { handler } = setup({ basePath: '/rx-team-commits' });
    const response = await post(handler, firstUpload(), {
      userId: alice,
      target: 'https://project.supabase.co/rx-team-commits/teams/acme/apps/notes/commits'
    });
    expect(response.status).toBe(200);
  });

  it('跨源：白名单里的来源带回 CORS 头，预检 204；不在白名单里 403', async () => {
    const { handler } = setup();
    const allowed = await post(handler, firstUpload(), { userId: alice, headers: { origin } });
    expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
    expect(allowed.headers.get('vary')).toBe('Origin');
    const preflight = await handler(new Request(url, { method: 'OPTIONS', headers: { origin } }));
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
    const stranger = await post(handler, firstUpload(), { userId: alice, headers: { origin: 'https://evil.test' } });
    expect(stranger.status).toBe(403);
  });

  it('验签暂不可用：503 带 Retry-After，客户端按原请求重试', async () => {
    const { handler } = setup({
      verifier: {
        verify: () => Promise.reject(new SupabaseJwtError('unavailable'))
      }
    });
    const response = await post(handler, firstUpload(), { headers: { authorization: 'Bearer x' } });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(await response.json()).toMatchObject({ error: 'unavailable' });
  });

  it('意外错误：500 internal，不透露细节，交给错误上报钩子', async () => {
    const failing = new Error('connection string postgres://secret@db');
    const { handler, errors } = setup({
      database: { transaction: () => Promise.reject(failing) }
    });
    const response = await post(handler, firstUpload(), { userId: alice });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'internal',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
    expect(errors).toEqual([
      {
        error: failing,
        request: { method: 'POST', path: '/teams/acme/apps/notes/commits', operationId: 'op-first' }
      }
    ]);
  });

  it('意外错误发生在读请求体之前：钩子只拿到方法与路径', async () => {
    const path = '/teams/acme/apps/notes/commits';
    const early = setup({ verifier: { verify: () => Promise.reject(new Error('verifier broke')) } });
    await post(early.handler, firstUpload(), { headers: { authorization: 'Bearer x' } });
    expect(early.errors.map(({ request }) => Object.entries(request))).toEqual([
      [
        ['method', 'POST'],
        ['path', path]
      ]
    ]);
  });

  it('操作 ID 不合规：回 400，走不到意外错误，不进报告', async () => {
    const { handler, errors } = setup({ database: { transaction: () => Promise.reject(new Error('boom')) } });
    const refused = await post(handler, { ...firstUpload(), operationId: 'a b' }, { userId: alice });
    expect(refused.status).toBe(400);
    expect(errors).toEqual([]);
  });
});

describe('teamCommitHandlerFromEnv：两个入口按部署环境装配同一个处理函数', () => {
  const env = { RX_TEAM_JWT_SECRET: secret, RX_TEAM_ALLOWED_ORIGINS: `${origin}, https://admin.example.test` };

  it('HS256 共享密钥与来源白名单：能验签、能上传', async () => {
    const database = new MemoryCommitDatabase().allow('acme', alice);
    const handler = teamCommitHandlerFromEnv(env, { database, entry: 'node' });
    const response = await post(handler, firstUpload(), {
      userId: alice,
      headers: { origin: 'https://admin.example.test' }
    });
    expect(response.status).toBe(200);
  });

  it('缺少来源白名单或签名密钥：启动即失败，错误里只有变量名', () => {
    const database = new MemoryCommitDatabase();
    expect(() => teamCommitHandlerFromEnv({ RX_TEAM_JWT_SECRET: secret }, { database, entry: 'edge' })).toThrow(
      /RX_TEAM_ALLOWED_ORIGINS/
    );
    expect(() => teamCommitHandlerFromEnv({ RX_TEAM_ALLOWED_ORIGINS: origin }, { database, entry: 'edge' })).toThrow(
      SupabaseJwtError
    );
  });

  it('内部错误经错误上报器脱敏上报（入口名与请求路径）', async () => {
    const reports: unknown[] = [];
    const handler = teamCommitHandlerFromEnv(
      { ...env, RX_TEAM_RELEASE: 'r1' },
      {
        database: { transaction: () => Promise.reject(new Error('boom')) },
        entry: 'edge',
        basePath: '/rx-team-commits',
        reporter: {
          report: async report => {
            reports.push(report);
          }
        }
      }
    );
    const response = await post(handler, firstUpload(), {
      userId: alice,
      target: 'https://project.supabase.co/rx-team-commits/teams/acme/apps/notes/commits'
    });
    expect(response.status).toBe(500);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      entry: 'edge',
      release: 'r1',
      source: 'request',
      request: {
        method: 'POST',
        path: '/rx-team-commits/teams/acme/apps/notes/commits',
        operationId: 'op-first'
      },
      error: { message: 'boom' }
    });
  });

  it('500 之后只凭报告就查得出原因：SQLSTATE、消息与操作 ID 都在，记录内容与邮箱不在；客户端什么细节都看不到', async () => {
    const reports: { request: unknown; error: { code: unknown; message: unknown; detail: unknown } }[] = [];
    const failure = Object.assign(new Error('could not extend file "base/5/1": No space left on device'), {
      code: '53100',
      severity: 'ERROR',
      detail: 'Key (email)=(invitee@example.com) already exists',
      parameters: ['secret title'],
      query: "INSERT INTO rx_team.commits VALUES ('secret title')"
    });
    const handler = teamCommitHandlerFromEnv(env, {
      database: { transaction: () => Promise.reject(failure) },
      entry: 'node',
      reporter: { report: async report => void reports.push(report) }
    });
    const response = await post(handler, firstUpload(), { userId: alice });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'internal',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
    expect(reports).toHaveLength(1);
    expect(reports[0].request).toEqual({
      method: 'POST',
      path: '/teams/acme/apps/notes/commits',
      operationId: 'op-first'
    });
    expect(reports[0].error).toMatchObject({
      code: '53100',
      message: 'could not extend file "base/5/1": No space left on device',
      detail: 'Key (email)=([email]) already exists'
    });
    const written = JSON.stringify(reports);
    expect(written.includes('secret title')).toBe(false);
    expect(written.includes('invitee@example.com')).toBe(false);
  });
});
