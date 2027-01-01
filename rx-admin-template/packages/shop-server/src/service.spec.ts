import { describe, expect, it, vi } from 'vitest';
import { edgeEntry, nodeEntry, shopService, type ShopEntry } from './service.js';
import { backendId, environment, exchange, healthy, page, postgrest, Upstream } from './upstream.testing.js';

/** 公开目录的两个接口（US-248），Node 与 Edge 两个入口各跑一遍：只有路径前缀不同。 */
const entries: [string, ShopEntry][] = [
  ['Node', nodeEntry],
  ['Edge', edgeEntry]
];

/** 按一个入口装配服务，返回发请求的函数、发给 PostgREST 的调用与上报的错误。 */
function setup(entry: ShopEntry, answers: Record<string, unknown> = healthy) {
  const { calls, fetch } = postgrest(answers);
  const report = vi.fn(async () => undefined);
  const handler = shopService(environment, entry, { fetch, reporter: { report } });
  const send = (path: string, init?: RequestInit) =>
    handler(new Request(`http://shop.test${entry.basePath}${path}`, init));
  return { calls, report, send };
}
const snapshotPath = (query = `backend=${backendId}&version=42&limit=1000`) => `/catalog/snapshot?${query}`;

describe.each(entries)('公开目录的版本清单与共享快照（US-248），%s 入口', (_name, entry) => {
  it('GET /catalog/manifest 不要求令牌：远端身份与公开目录的日志水位，共享缓存存 30 秒、浏览器每次重新验证', async () => {
    const { calls, send } = setup(entry);
    const response = await send('/catalog/manifest');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ backendId, versions: { 'public:PublishedCatalogItem': 42 } });
    expect(Object.fromEntries(response.headers)).toEqual({
      'cache-control': 'public, max-age=0, s-maxage=30',
      'content-type': 'application/json; charset=utf-8',
      'server-timing': expect.stringMatching(/^app;dur=\d+\.\d$/),
      vary: 'Origin',
      'x-content-type-options': 'nosniff'
    });
    expect(calls.map(call => [call.origin, call.name, call.apikey])).toEqual([
      ['http://kong.internal:8000', 'rx_backend_id', 'sb_publishable_test'],
      ['http://kong.internal:8000', 'rx_bucket_snapshot_point', 'sb_publishable_test']
    ]);
    expect(calls[1].body).toEqual({
      p_namespace: 'public',
      p_entity: 'PublishedCatalogItem',
      p_bucket: 'public',
      p_branch_ids: ['main']
    });
  });

  it('GET /catalog/snapshot：带着请求里的远端身份批读快照首页（一次请求）；版本相同时按版本缓存', async () => {
    const { calls, send } = setup(entry);
    const response = await send(snapshotPath());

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
    const { calls, send } = setup(entry);
    await send(snapshotPath(`backend=${backendId}&version=42&limit=200`));
    expect(calls[0].body).toMatchObject({ p_limit: 200 });
  });

  it('请求的版本之后又发布过：交回现在的快照与它的版本，不缓存', async () => {
    const { send } = setup(entry, { rx_sync_exchange: exchange({ ...page, point: 50 }) });
    const response = await send(snapshotPath());
    expect(await response.json()).toMatchObject({ version: 50 });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('请求里的远端身份不是现在的（清单来自重建之前）：回 409，不读快照、不缓存', async () => {
    const { send } = setup(entry, { rx_sync_exchange: { backendId: '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002' } });
    const response = await send(snapshotPath());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'invalid', message: '快照的远端身份不对', details: {} });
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
    const { calls, send } = setup(entry);
    const response = await send(snapshotPath(query));
    expect(response.status).toBe(409);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(calls).toEqual([]);
  });

  it.each([
    { title: '上游 503', answer: new Upstream(503) },
    { title: '上游 429', answer: new Upstream(429) },
    { title: '连不上上游', answer: new TypeError('fetch failed') }
  ])('$title：回 503 与 Retry-After，不缓存，不上报', async ({ answer }) => {
    const { report, send } = setup(entry, { ...healthy, rx_backend_id: answer });
    const response = await send('/catalog/manifest');
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('1');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(report).not.toHaveBeenCalled();
  });

  it.each([401, 404])(
    '上游答 %i（公开密钥不对、函数没部署）：按内部错误回 500 并上报，不让访客反复重试掩盖配置问题',
    async status => {
      const { report, send } = setup(entry, { ...healthy, rx_backend_id: new Upstream(status) });
      const response = await send('/catalog/manifest');
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: 'internal',
        message: '服务暂时不可用，请稍后按原请求重试',
        details: {}
      });
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          entry: entry.name,
          release: 'r1',
          source: 'request',
          request: { method: 'GET', path: `${entry.basePath}/catalog/manifest` }
        })
      );
    }
  );

  it('批读答的不是快照、清单的水位不是整数：回 503，不缓存', async () => {
    const { send } = setup(entry, {
      ...healthy,
      rx_bucket_snapshot_point: '42',
      rx_sync_exchange: exchange({ ...page, kind: 'changes' })
    });
    for (const path of [snapshotPath(), '/catalog/manifest']) {
      const response = await send(path);
      expect(response.status, path).toBe(503);
      expect(response.headers.get('Cache-Control'), path).toBe('no-store');
    }
  });

  it('来源在白名单里才放行，并暴露 Retry-After 与 Server-Timing；预检照常应答；别的来源 403，不读目录', async () => {
    const { calls, send } = setup(entry);
    const allowed = await send('/catalog/manifest', { headers: { origin: 'https://shop.example' } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('https://shop.example');
    expect(allowed.headers.get('Access-Control-Expose-Headers')).toBe('Retry-After, Server-Timing');
    expect(allowed.headers.get('Vary')).toBe('Origin');

    const preflight = await send(snapshotPath(), { method: 'OPTIONS', headers: { origin: 'https://shop.example' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Authorization, Content-Type');
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');

    calls.length = 0;
    const foreign = await send('/catalog/manifest', { headers: { origin: 'https://evil.example' } });
    expect(foreign.status).toBe(403);
    expect(foreign.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(calls).toEqual([]);
  });

  it.each([
    ['GET', '/'],
    ['GET', '/catalog'],
    ['GET', '/catalog/manifest/'],
    ['GET', '/config'],
    ['GET', '/collaboration-api/catalog/manifest'],
    ['POST', '/catalog/manifest']
  ])('只有这两个接口：%s %s 回 404，不读目录', async (method, path) => {
    const { calls, report, send } = setup(entry);
    const response = await send(path, { method });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found', message: '接口不存在', details: {} });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(calls).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });
});

describe('按环境装配', () => {
  it.each(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'ADMIN_ALLOWED_ORIGINS'])('缺少 %s：不启动，报错写明变量名', name => {
    expect(() => shopService({ ...environment, [name]: '' }, nodeEntry)).toThrow(`缺少环境变量 ${name}`);
  });

  const jwt = (role: string) =>
    `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.x`;

  it('密钥必须是公开的：publishable key 与 anon 的 JWT 可以，service_role 与别的取值不启动，报错里没有密钥', () => {
    for (const key of ['sb_publishable_x', jwt('anon')])
      expect(() => shopService({ ...environment, SUPABASE_ANON_KEY: key }, nodeEntry)).not.toThrow();
    for (const key of [jwt('service_role'), 'sb_secret_x', 'not-a-key']) {
      const start = () => shopService({ ...environment, SUPABASE_ANON_KEY: key }, nodeEntry);
      expect(start).toThrow('SUPABASE_ANON_KEY 必须是公开 anon 或 publishable key');
      expect(start).not.toThrow(key);
    }
  });
});
