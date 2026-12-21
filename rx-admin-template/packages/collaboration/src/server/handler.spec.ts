import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Identity } from '../model.js';
import { maxChanges } from '../records.js';
import { diffAssets } from '../schema.testing.js';
import { unavailable } from './availability.js';
import { bodyLimit, commandHandler, errorResponse, type HandlerOptions, type RepositoryApi } from './handler.js';
import type { HealthReport } from './health.js';
import type { Identities } from './identity.js';

/**
 * fetch 风格的命令处理函数（Node 入口与 Edge Function 共用）：直接用 Request / Response 驱动，不经 node:http，
 * Deno 里跑的就是这一个函数。Node 入口的转换与请求时限见 `http.spec.ts`。
 */
const user: Identity = { id: 'user', email: 'user@example.test', verified: true };
const identities: Identities = {
  verify: vi.fn(async (token: string) => {
    if (token !== 'valid') throw new CollaborationError('unauthenticated', '会话已失效，请重新登录');
    return user;
  })
};
const setup = (
  operation: RepositoryApi['operation'],
  options: Pick<HandlerOptions, 'basePath' | 'onError' | 'health'> = {}
) =>
  commandHandler({
    repository: { operation: vi.fn(operation) },
    identities,
    origins: ['https://product.example'],
    publicConfig: {
      supabaseUrl: 'https://project.supabase.test',
      supabaseKey: 'public-key',
      quota: { versions: 100_000, storage: 1_000_000_000, share: 100, historyHint: 10_000 }
    },
    // 入口访问 Supabase 的地址可以与下发给浏览器的不同（自托管时经内部网络）
    catalog: { supabaseUrl: 'http://kong.internal:8000', supabaseKey: 'public-key' },
    ...options
  });
const command = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { authorization: 'Bearer valid', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
const task = { type: 'task', operationId: 'op', id: 'task', name: 'Task', expectedHead: 'root' };

describe('fetch 风格的命令处理函数', () => {
  it('Edge Function 收到的路径带函数名：去掉它之后与 Node 入口同一套路由，开发代理的 /collaboration-api 前缀也可有可无', async () => {
    const operation = vi.fn(async () => ({ head: 'h' }));
    const handle = setup(operation, { basePath: '/admin-collaboration' });
    for (const path of [
      '/admin-collaboration/workspaces/team/assets/commands',
      '/admin-collaboration/collaboration-api/workspaces/team/assets/commands',
      '/workspaces/team/assets/commands'
    ]) {
      const response = await handle(command(`http://edge.test${path}`, task));
      expect(response.status, path).toBe(200);
      expect(await response.json(), path).toEqual({ head: 'h' });
    }
    expect(operation).toHaveBeenCalledTimes(3);
    const config = await handle(new Request('http://edge.test/admin-collaboration/config'));
    expect(await config.json()).toEqual({
      supabaseUrl: 'https://project.supabase.test',
      supabaseKey: 'public-key',
      quota: { versions: 100_000, storage: 1_000_000_000, share: 100, historyHint: 10_000 }
    });
    // 只按整段匹配前缀：形似前缀的路径不会被截断成另一个接口
    const lookalike = await handle(
      command('http://edge.test/admin-collaborationx/workspaces/team/assets/commands', task)
    );
    expect(await lookalike.json()).toMatchObject({ error: 'not_found' });
  });
  it('暂时不可用时回 503、Retry-After 与稳定的错误码；跨源调用时暴露 Retry-After 供浏览器读取', async () => {
    const handle = setup(async () => {
      throw unavailable('pool');
    });
    const response = await handle(
      command('http://edge.test/workspaces/team/assets/commands', task, { origin: 'https://product.example' })
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(response.headers.get('access-control-allow-origin')).toBe('https://product.example');
    expect(response.headers.get('access-control-expose-headers')).toBe('Retry-After, Server-Timing');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: { reason: 'pool', retryAfter: 1 }
    });
    const timeout = errorResponse(unavailable('timeout'));
    expect([timeout.status, timeout.headers.get('retry-after')]).toEqual([503, '2']);
    // 没有给出等待时间的不可用（例如 JWKS 取失败）按 1 秒
    const plain = errorResponse(new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试'));
    expect(plain.headers.get('retry-after')).toBe('1');
  });
  it('GET /health 不要求令牌：全部可用回 200，任一组件不可用回 503，响应体就是健康报告（ADMIN-US-217 AC#7）', async () => {
    const report = (status: HealthReport['status']): HealthReport => ({
      status,
      entry: 'edge',
      release: 'r-1',
      checks: {
        database: { status, latencyMs: 3 },
        auth: { status: 'ok', latencyMs: 2 }
      }
    });
    let current = report('ok');
    const health = vi.fn(async () => current);
    const handle = setup(async () => ({}), { basePath: '/admin-collaboration', health });
    const healthy = await handle(new Request('http://edge.test/admin-collaboration/health'));
    expect(healthy.status).toBe(200);
    expect(healthy.headers.get('cache-control')).toBe('no-store');
    expect(await healthy.json()).toEqual(report('ok'));
    current = report('unavailable');
    // 静态站点把 /collaboration-api/* 改写到函数时，路径带着这个前缀
    const degraded = await handle(new Request('http://edge.test/admin-collaboration/collaboration-api/health'));
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toEqual(report('unavailable'));
    expect(health).toHaveBeenCalledTimes(2);
    // 没有装配健康检查的处理函数不认这个路径
    const bare = await setup(async () => ({}))(new Request('http://edge.test/health'));
    expect(await bare.json()).toMatchObject({ error: 'unauthenticated' });
  });
  it('内部错误一律 500、不透露细节，只交给记录钩子写运维日志；业务错误不进日志', async () => {
    const onError = vi.fn();
    const failure = new Error('relation "admin_private.secret" does not exist');
    const handle = setup(
      async (_user, _team, app) => {
        if (app === 'broken') throw failure;
        throw new CollaborationError('forbidden', '当前用户没有操作权限');
      },
      { onError }
    );
    const broken = await handle(command('http://edge.test/workspaces/team/broken/commands', task));
    expect(broken.status).toBe(500);
    expect(await broken.json()).toEqual({
      error: 'internal',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    });
    // 记录钩子拿到错误与请求的方法、路径（不含查询串、请求头与请求体），由上报器脱敏后写运维日志
    expect(onError).toHaveBeenCalledWith(failure, { method: 'POST', path: '/workspaces/team/broken/commands' });
    const denied = await handle(command('http://edge.test/workspaces/team/assets/commands', task));
    expect(denied.status).toBe(403);
    expect(onError).toHaveBeenCalledTimes(1);
  });
  it('每个响应都带 Server-Timing（命令入口自己的处理耗时，不含网关、冷启动与网络），监控与预算核对据此区分服务端耗时（ADMIN-US-217 AC#6）', async () => {
    const handle = setup(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
      return { head: 'h' };
    });
    const timed = (response: Response) =>
      Number(/^app;dur=(\d+(?:\.\d)?)$/.exec(response.headers.get('server-timing') ?? '')?.[1] ?? Number.NaN);
    const ok = await handle(command('http://edge.test/workspaces/team/assets/commands', task));
    expect(timed(ok)).toBeGreaterThanOrEqual(15);
    const denied = await handle(
      command('http://edge.test/workspaces/team/assets/commands', task, { authorization: '' })
    );
    expect(denied.status).toBe(401);
    expect(timed(denied)).toBeGreaterThanOrEqual(0);
    const config = await handle(new Request('http://edge.test/config'));
    expect(timed(config)).toBeGreaterThanOrEqual(0);
  });
  it('上限装得下一个改动一万条资产记录的提交（交换格式约 2.3 MiB）', async () => {
    const operation = vi.fn(async () => ({ head: 'big' }));
    const handle = setup(operation);
    const records = Object.fromEntries(
      Array.from({ length: maxChanges }, (_, index) => [
        `asset-${index}`,
        { entity: 'Asset' as const, fields: { name: `Laptop ${index}`, purchasePrice: index, categoryId: 'category' } }
      ])
    );
    const big = taskCommit({
      id: 'big',
      parent: 'root',
      authorId: user.id,
      message: 'Big',
      changes: diffAssets({}, records)
    });
    // 命令入口只收 Admin 专属命令（阶段 E2）：带整批版本的是另存分叉；上传改经平台的命令入口，不在这里
    const body = JSON.stringify({
      type: 'fork',
      id: 'fork',
      name: 'Fork',
      operationId: 'op',
      taskId: 'task',
      expectedHead: 'root',
      commits: [big]
    });
    expect(body.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(body.length).toBeLessThan(bodyLimit);
    const uploaded = await handle(command('http://edge.test/workspaces/team/assets/commands', body));
    expect([uploaded.status, await uploaded.json()]).toEqual([200, { head: 'big' }]);
    expect(operation).toHaveBeenCalledWith(
      user,
      'team',
      'assets',
      expect.objectContaining({
        type: 'fork',
        commits: [expect.objectContaining({ commitId: 'big' })]
      })
    );
    // 上限以内的大请求体被完整读完、交给命令校验：超长的名称由输入校验以 invalid 拒绝，而不是在体积这一关报 limit
    const bulky = JSON.stringify({ ...task, name: 'x'.repeat(3 * 1024 * 1024) });
    const rejected = await handle(command('http://edge.test/workspaces/team/assets/commands', bulky));
    expect([rejected.status, await rejected.json()]).toEqual([
      409,
      { error: 'invalid', message: '请求字段不合法', details: {} }
    ]);
    expect(operation).toHaveBeenCalledTimes(1);
  }, 30_000);
  it('请求体超过 4 MiB 时停止读取并拒绝；声明的长度超限时不读请求体', async () => {
    const operation = vi.fn(async () => ({}));
    const handle = setup(operation);
    const large = JSON.stringify({ ...task, name: 'x'.repeat(bodyLimit) });
    const streamed = await handle(command('http://edge.test/workspaces/team/assets/commands', large));
    expect(streamed.status).toBe(409);
    expect(await streamed.json()).toMatchObject({ error: 'limit', message: '请求不能超过 4 MiB' });
    const declared = await handle(
      command('http://edge.test/workspaces/team/assets/commands', '{}', { 'content-length': String(bodyLimit + 1) })
    );
    expect(await declared.json()).toMatchObject({ error: 'limit' });
    const malformed = await handle(command('http://edge.test/workspaces/team/assets/commands', '{"type":'));
    expect(await malformed.json()).toMatchObject({ error: 'invalid', message: 'JSON 格式错误' });
    expect(operation).not.toHaveBeenCalled();
  });
  it('成员与邀请动作不经命令入口（ADMIN-US-290 阶段 M）：六种都以 409 invalid 拒绝，令牌不取摘要、不进仓储，也不向认证服务确认', async () => {
    const operation = vi.fn(async () => ({}));
    const handle = setup(operation);
    const verify = vi.mocked(identities.verify);
    verify.mockClear();
    const send = (body: Record<string, unknown>) =>
      handle(command('http://edge.test/workspaces/team/assets/commands', { operationId: 'op', ...body }));
    for (const body of [
      { type: 'accept_invite', id: 'invite', tokenHash: '邀请-token' },
      { type: 'decline_invite', id: 'invite', tokenHash: 'plain-token' },
      {
        type: 'invite',
        id: 'invite',
        email: 'a@example.test',
        permissions: ['read'],
        tokenHash: 'plain-token',
        expiresAt: 1,
        expectedVersion: 0
      },
      { type: 'revoke_invite', id: 'invite', expectedVersion: 1 },
      { type: 'member', userId: 'user', permissions: ['read'], active: true, expectedGeneration: 1 },
      { type: 'leave' }
    ]) {
      const response = await send(body);
      expect(response.status, body.type).toBe(409);
      expect(await response.json(), body.type).toMatchObject({ error: 'invalid', message: '操作不受支持' });
    }
    expect(operation).not.toHaveBeenCalled();
    // 身份只有本地验签一步：每个请求验一次，没有第二步
    expect(verify).toHaveBeenCalledTimes(6);
    expect(Object.keys(identities)).toEqual(['verify']);
  });
  it('预检与来源校验：白名单外的来源一律 403，预检回 204 与允许的方法和头', async () => {
    const handle = setup(async () => ({}));
    const preflight = await handle(
      new Request('http://edge.test/admin-collaboration/workspaces/team/assets/commands', {
        method: 'OPTIONS',
        headers: { origin: 'https://product.example' }
      })
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
    const foreign = await handle(
      command('http://edge.test/workspaces/team/assets/commands', task, { origin: 'https://evil.example' })
    );
    expect(foreign.status).toBe(403);
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
  });
});

// ADMIN-US-290 阶段 E2：同一个入口也承载平台的命令入口。去掉入口前缀之后第一段是 `teams` 的请求整个交给平台入口，
// 别的请求不受影响；平台入口自己做来源校验、预检、验签与错误响应，这里只负责分流与统一的 Server-Timing
describe('平台命令入口的分流（ADMIN-US-290 阶段 E2）', () => {
  const platformResponse = () =>
    new Response(JSON.stringify({ from: 'platform' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Expose-Headers': 'Retry-After' }
    });
  const withTeam = (options: Pick<HandlerOptions, 'basePath'> = {}) => {
    const operation = vi.fn(async () => ({ from: 'admin' }));
    const team = vi.fn<(request: Request) => Promise<Response>>(async () => platformResponse());
    const handle = commandHandler({
      repository: { operation },
      identities,
      origins: ['https://product.example'],
      publicConfig: {
        supabaseUrl: 'https://project.supabase.test',
        supabaseKey: 'public-key',
        quota: { versions: 100_000, storage: 1_000_000_000, share: 100, historyHint: 10_000 }
      },
      team,
      ...options
    });
    return { handle, operation, team };
  };
  it('第一段是 teams 的请求（含 Edge 的函数名前缀与开发代理前缀）交给平台入口，Admin 的路由一次也不碰', async () => {
    const { handle, operation, team } = withTeam({ basePath: '/admin-collaboration' });
    for (const path of [
      '/admin-collaboration/teams/t/apps/a/workbench',
      '/teams/t/apps/a/workbench',
      '/admin-collaboration/collaboration-api/teams/t/apps/a/workbench'
    ]) {
      const response = await handle(new Request(`http://edge.test${path}`, { headers: { authorization: 'Bearer x' } }));
      expect(await response.json(), path).toEqual({ from: 'platform' });
    }
    expect(team).toHaveBeenCalledTimes(3);
    expect(operation).not.toHaveBeenCalled();
    // 平台入口只认入口前缀：带着开发代理前缀的请求去掉它再交给平台入口，其余原样
    const paths = team.mock.calls.map(([request]) => new URL(request.url).pathname);
    expect(paths).toEqual([
      '/admin-collaboration/teams/t/apps/a/workbench',
      '/teams/t/apps/a/workbench',
      '/admin-collaboration/teams/t/apps/a/workbench'
    ]);
  });
  it('改写路径时请求的方法、头与请求体原样带过去', async () => {
    const { handle, team } = withTeam();
    await handle(
      command('http://node.test/collaboration-api/teams/t/apps/a/commits?x=1', { operationId: 'op' }, { 'x-test': '1' })
    );
    const [forwarded] = team.mock.calls[0];
    expect(new URL(forwarded.url).pathname + new URL(forwarded.url).search).toBe('/teams/t/apps/a/commits?x=1');
    expect(forwarded.method).toBe('POST');
    expect(forwarded.headers.get('x-test')).toBe('1');
    expect(forwarded.headers.get('authorization')).toBe('Bearer valid');
    expect(await forwarded.json()).toEqual({ operationId: 'op' });
  });
  it('workspaces/... 与别的路径照旧走 Admin 的路由；只按整段匹配 teams，形似的路径不会被截走', async () => {
    const { handle, operation, team } = withTeam();
    const admin = await handle(command('http://node.test/workspaces/team/assets/commands', task));
    expect(await admin.json()).toEqual({ from: 'admin' });
    expect(operation).toHaveBeenCalledTimes(1);
    for (const path of ['/teamsx/t/apps/a/workbench', '/workspaces/teams/assets/commands/teams', '/config']) {
      await handle(new Request(`http://node.test${path}`, { headers: { authorization: 'Bearer valid' } }));
    }
    expect(team).not.toHaveBeenCalled();
    // 路径里残缺的百分号编码交给平台入口按客户端错误处理，分流本身不抛错
    await handle(new Request('http://node.test/teams/%E0%A4%A/apps/a/workbench'));
    expect(team).toHaveBeenCalledTimes(1);
  });
  it('没装配平台入口时 teams/... 与别的未知路径一样以 not_found 拒绝', async () => {
    const handle = setup(async () => ({}));
    const response = await handle(
      new Request('http://node.test/teams/t/apps/a/workbench', { headers: { authorization: 'Bearer valid' } })
    );
    const unknown = await handle(
      new Request('http://node.test/nowhere/t/apps/a/workbench', { headers: { authorization: 'Bearer valid' } })
    );
    expect(await response.json()).toMatchObject({ error: 'not_found' });
    expect(response.status).toBe(unknown.status);
  });
  it('平台入口的响应同样带 Server-Timing，跨源时额外暴露它（Admin 自己的响应暴露 Retry-After 与 Server-Timing）', async () => {
    const { handle } = withTeam();
    const response = await handle(
      new Request('http://node.test/teams/t/apps/a/workbench', { headers: { origin: 'https://product.example' } })
    );
    expect(response.headers.get('server-timing')).toMatch(/^app;dur=\d+(?:\.\d)?$/);
    expect(response.headers.get('access-control-expose-headers')).toBe('Retry-After, Server-Timing');
    // 不带来源（服务端调用）的响应没有跨源头，不凭空加一个
    const direct = await handle(new Request('http://node.test/teams/t/apps/a/workbench'));
    expect(direct.headers.get('server-timing')).not.toBeNull();
    const bare = commandHandler({
      repository: { operation: vi.fn() },
      identities,
      origins: [],
      publicConfig: { supabaseUrl: '', supabaseKey: '', quota: { versions: 1, storage: 1, share: 1, historyHint: 1 } },
      team: async () => new Response('{}')
    });
    expect(
      (await bare(new Request('http://node.test/teams/t/apps/a/workbench'))).headers.get(
        'access-control-expose-headers'
      )
    ).toBeNull();
  });
});

// US-248：公开目录的版本清单与按版本共享的快照。访客不登录，命令入口以公开密钥经 PostgREST 读（与访客自己读到的完全相同），
// 清单让共享缓存（CDN）存 30 秒、浏览器每次重新验证；快照地址带着远端身份、版本与每页行数，版本对得上时按版本缓存（浏览器长期、
// 共享缓存 1 小时），版本已前进时不缓存。两个地址都按来源分开缓存（Vary: Origin）
describe('公开目录的版本清单与共享快照（US-248）', () => {
  const backendId = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';
  const page = {
    namespace: 'public',
    entity: 'PublishedCatalogItem',
    bucket: 'public',
    kind: 'snapshot',
    point: 42,
    rows: [{ id: 'p1', name: '台灯', rx_bucket: 'public' }],
    hasMore: false
  };
  const snapshotUrl = (query = `backend=${backendId}&version=42&limit=1000`) =>
    `http://edge.test/catalog/snapshot?${query}`;

  /** 上游按这个状态码答（出错） */
  class Upstream {
    constructor(readonly status: number) {}
  }

  /** 以公开密钥经 PostgREST 读的桩：记下每次调用的地址、函数、请求头与请求体；答案可以是上游的状态码或抛错（连不上） */
  function stubPostgrest(answers: Record<string, unknown>) {
    const calls: { origin: string; name: string; apikey: string | null; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const name = url.pathname.replace('/rest/v1/rpc/', '');
        const headers = new Headers(init?.headers);
        calls.push({
          origin: url.origin,
          name,
          apikey: headers.get('apikey'),
          body: JSON.parse(String(init?.body ?? '{}'))
        });
        const answer = answers[name];
        if (answer instanceof Error) throw answer;
        if (answer instanceof Upstream) return new Response('{}', { status: answer.status });
        if (answer === undefined) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
      })
    );
    return calls;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('GET /catalog/manifest 不要求令牌：远端身份与公开目录的日志水位，共享缓存存 30 秒、浏览器每次重新验证', async () => {
    const calls = stubPostgrest({ rx_backend_id: backendId, rx_bucket_snapshot_point: 42 });
    const response = await setup(async () => ({}))(new Request('http://edge.test/catalog/manifest'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ backendId, versions: { 'public:PublishedCatalogItem': 42 } });
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=30');
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(calls.map(call => [call.origin, call.name, call.apikey])).toEqual([
      ['http://kong.internal:8000', 'rx_backend_id', 'public-key'],
      ['http://kong.internal:8000', 'rx_bucket_snapshot_point', 'public-key']
    ]);
    expect(calls[1].body).toEqual({
      p_namespace: 'public',
      p_entity: 'PublishedCatalogItem',
      p_bucket: 'public',
      p_branch_ids: ['main']
    });
  });

  it('GET /catalog/snapshot?backend=&version=&limit=：带着请求里的远端身份批读快照首页（一次请求）；版本相同时按版本缓存', async () => {
    const calls = stubPostgrest({
      rx_sync_exchange: { backendId, subject: null, buckets: ['public'], pages: [page] }
    });
    const response = await setup(async () => ({}))(new Request(snapshotUrl()));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ backendId, version: 42, page });
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, s-maxage=3600, immutable');
    expect(response.headers.get('Vary')).toBe('Origin');
    expect(calls.map(call => call.name)).toEqual(['rx_sync_exchange']);
    expect(calls[0].body).toEqual({
      p_backend_id: backendId,
      p_requests: [{ namespace: 'public', entity: 'PublishedCatalogItem', bucket: 'public', cursor: null }],
      p_limit: 1000
    });
  });

  it('快照的每页行数照请求：批读按它读', async () => {
    const calls = stubPostgrest({
      rx_sync_exchange: { backendId, subject: null, buckets: ['public'], pages: [page] }
    });
    await setup(async () => ({}))(new Request(snapshotUrl(`backend=${backendId}&version=42&limit=200`)));

    expect(calls[0].body).toMatchObject({ p_limit: 200 });
  });

  it('请求的版本之后又发布过：交回现在的快照与它的版本，不缓存', async () => {
    stubPostgrest({
      rx_sync_exchange: { backendId, subject: null, buckets: ['public'], pages: [{ ...page, point: 50 }] }
    });
    const response = await setup(async () => ({}))(new Request(snapshotUrl()));

    expect(await response.json()).toMatchObject({ version: 50 });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('请求里的远端身份不是现在的（清单来自重建之前）：回 409，不读快照、不缓存', async () => {
    stubPostgrest({ rx_sync_exchange: { backendId: '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002' } });
    const response = await setup(async () => ({}))(new Request(snapshotUrl()));

    expect(response.status).toBe(409);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([
    { title: '版本是科学计数法', query: `backend=${backendId}&version=1e3&limit=1000` },
    { title: '版本是十六进制', query: `backend=${backendId}&version=0x10&limit=1000` },
    { title: '版本带空格', query: `backend=${backendId}&version=%205&limit=1000` },
    { title: '版本前导零', query: `backend=${backendId}&version=042&limit=1000` },
    { title: '缺版本', query: `backend=${backendId}&limit=1000` },
    { title: '每页行数为 0', query: `backend=${backendId}&version=42&limit=0` },
    { title: '每页行数超过 1000', query: `backend=${backendId}&version=42&limit=1001` },
    { title: '远端身份不是 UUID', query: 'backend=abc&version=42&limit=1000' },
    { title: '多带了参数', query: `backend=${backendId}&version=42&limit=1000&x=1` }
  ])('快照地址不合规（$title）：回 409，不发请求、不缓存', async ({ query }) => {
    const calls = stubPostgrest({});
    const response = await setup(async () => ({}))(new Request(snapshotUrl(query)));

    expect(response.status).toBe(409);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(calls).toEqual([]);
  });

  it.each([
    { title: '上游 503', answer: new Upstream(503) },
    { title: '上游 429', answer: new Upstream(429) },
    { title: '连不上上游', answer: new TypeError('fetch failed') }
  ])('$title：回 503 与 Retry-After，不缓存，不上报', async ({ answer }) => {
    stubPostgrest({ rx_backend_id: answer, rx_bucket_snapshot_point: 42 });
    const onError = vi.fn();
    const response = await setup(async () => ({}), { onError })(new Request('http://edge.test/catalog/manifest'));

    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('1');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(onError).not.toHaveBeenCalled();
  });

  it('上游答 401 或 404（公开密钥不对、函数没部署）：按内部错误回 500 并上报，不让访客反复重试掩盖配置问题', async () => {
    for (const status of [401, 404]) {
      stubPostgrest({ rx_backend_id: new Upstream(status), rx_bucket_snapshot_point: 42 });
      const onError = vi.fn();
      const response = await setup(async () => ({}), { onError })(new Request('http://edge.test/catalog/manifest'));

      expect(response.status).toBe(500);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(onError).toHaveBeenCalledOnce();
      vi.unstubAllGlobals();
    }
  });

  it('批读答的不是快照：回 503，不缓存', async () => {
    stubPostgrest({
      rx_sync_exchange: { backendId, subject: null, buckets: ['public'], pages: [{ ...page, kind: 'changes' }] }
    });
    const response = await setup(async () => ({}))(new Request(snapshotUrl()));

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('没装配公开目录：没有这两个接口，照常要求令牌', async () => {
    const calls = stubPostgrest({ rx_backend_id: backendId, rx_bucket_snapshot_point: 42 });
    const handler = commandHandler({
      repository: { operation: vi.fn(async () => ({})) },
      identities,
      origins: ['https://product.example'],
      publicConfig: {
        supabaseUrl: 'https://project.supabase.test',
        supabaseKey: 'public-key',
        quota: { versions: 100_000, storage: 1_000_000_000, share: 100, historyHint: 10_000 }
      }
    });

    for (const url of ['http://edge.test/catalog/manifest', snapshotUrl()]) {
      expect((await handler(new Request(url))).status).toBe(401);
    }
    expect(calls).toEqual([]);
  });
});
