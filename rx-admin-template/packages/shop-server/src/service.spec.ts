import type { ErrorReport } from '@aiao/error-reporting';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edgeEntry, nodeEntry, shopService, type ShopEntry } from './service.js';
import { backendId, environment, exchange, healthy, page, postgrest, silent, Upstream } from './upstream.testing.js';

afterEach(() => {
  vi.restoreAllMocks();
});

/** 公开目录的两个接口（US-248），Node 与 Edge 两个入口各跑一遍：只有路径前缀不同。 */
const entries: [string, ShopEntry][] = [
  ['Node', nodeEntry],
  ['Edge', edgeEntry]
];

/** 按一个入口装配服务，返回发请求的函数、发给 PostgREST 的调用与上报的错误。 */
function setup(entry: ShopEntry, answers: Record<string, unknown> = healthy) {
  const { calls, fetch } = postgrest(answers);
  const report = vi.fn<() => Promise<void>>(async () => undefined);
  const handler = shopService(environment, entry, { fetch, reporter: { report } });
  const send = (path: string, init?: RequestInit) =>
    handler(new Request(`http://shop.test${entry.basePath}${path}`, init));
  return { calls, report, send };
}
/** 每次调用都以公开 key 读，并带着中止信号。 */
const publicCall = {
  origin: 'http://kong.internal:8000',
  method: 'POST',
  headers: {
    apikey: 'sb_publishable_test',
    authorization: 'Bearer sb_publishable_test',
    'content-type': 'application/json'
  },
  abortable: true
};
const snapshotPath = (query = `backend=${backendId}&version=42&limit=1000`) => `/catalog/snapshot?${query}`;
const origin = 'https://shop.example';
/** 来源在白名单里时，答复另带的跨源许可。 */
const crossOrigin = {
  'access-control-allow-origin': origin,
  'access-control-expose-headers': 'Retry-After, Server-Timing',
  vary: 'Origin'
};
/** 一个答复的全部响应头，多一个少一个都算不对：每个答复都带的，加上这一种另带的或改写的。耗时每次不同，只核对形状。 */
const headersWith = (own: Record<string, string>): Record<string, unknown> => ({
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
  'server-timing': expect.stringMatching(/^app;dur=\d+\.\d$/),
  'x-content-type-options': 'nosniff',
  ...own
});
/** 一个答复里看得见的全部：状态、响应头与内容。 */
const answerOf = async (response: Response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers),
  body: response.status === 204 ? await response.text() : ((await response.json()) as unknown)
});
const manifestHeaders = { 'cache-control': 'public, max-age=0, s-maxage=30', vary: 'Origin' };
const manifestBody = { backendId, versions: { 'public:PublishedCatalogItem': 42 } };
const snapshotHeaders = { 'cache-control': 'public, max-age=31536000, s-maxage=3600, immutable', vary: 'Origin' };
/** 出错时的内容。 */
const unavailable = { error: 'unavailable', message: '公开目录暂时读不到，请稍后重试', details: { retryAfter: 1 } };
const internal = { error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} };
const wrongSnapshot = { error: 'invalid', message: '快照的版本不对', details: {} };

describe.each(entries)('公开目录的版本清单与共享快照（US-248），%s 入口', (_name, entry) => {
  it('GET /catalog/manifest 不要求令牌：远端身份与公开目录的日志水位，共享缓存存 30 秒、浏览器每次重新验证', async () => {
    const { calls, send } = setup(entry);
    const response = await send('/catalog/manifest');

    expect(await answerOf(response)).toEqual({
      status: 200,
      headers: headersWith(manifestHeaders),
      body: manifestBody
    });
    const catalog = { p_namespace: 'public', p_entity: 'PublishedCatalogItem', p_bucket: 'public' };
    expect(calls).toEqual([
      { ...publicCall, name: 'rx_backend_id', body: {} },
      { ...publicCall, name: 'rx_bucket_snapshot_point', body: { ...catalog, p_branch_ids: ['main'] } }
    ]);
  });

  it('清单的地址带着多余的参数：照样答清单', async () => {
    const { send } = setup(entry);
    expect(await answerOf(await send('/catalog/manifest?x=1'))).toEqual({
      status: 200,
      headers: headersWith(manifestHeaders),
      body: manifestBody
    });
  });

  it('GET /catalog/snapshot：带着请求里的远端身份批读快照首页（一次请求）；版本相同时按版本缓存', async () => {
    const { calls, send } = setup(entry);
    const response = await send(snapshotPath());

    expect(await answerOf(response)).toEqual({
      status: 200,
      headers: headersWith(snapshotHeaders),
      body: { backendId, version: 42, page }
    });
    const body = {
      p_backend_id: backendId,
      p_requests: [{ namespace: 'public', entity: 'PublishedCatalogItem', bucket: 'public', cursor: null }],
      p_limit: 1000
    };
    expect(calls).toEqual([{ ...publicCall, name: 'rx_sync_exchange', body }]);
  });

  it('快照的每页行数照请求：批读按它读', async () => {
    const { calls, send } = setup(entry);
    await send(snapshotPath(`backend=${backendId}&version=42&limit=200`));
    expect(calls[0].body).toMatchObject({ p_limit: 200 });
  });

  it('请求的版本之后又发布过：交回现在的快照与它的版本，不缓存', async () => {
    const current = { ...page, point: 50 };
    const { send } = setup(entry, { rx_sync_exchange: exchange(current) });
    expect(await answerOf(await send(snapshotPath()))).toEqual({
      status: 200,
      headers: headersWith({ vary: 'Origin' }),
      body: { backendId, version: 50, page: current }
    });
  });

  it.each([
    {
      title: '请求里的远端身份不是现在的，清单来自重建之前',
      answer: { backendId: '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002' }
    },
    { title: '批读没有答出远端身份', answer: null }
  ])('$title：回 409，只批读这一次、不缓存', async ({ answer }) => {
    const { calls, send } = setup(entry, { rx_sync_exchange: answer });
    expect(await answerOf(await send(snapshotPath()))).toEqual({
      status: 409,
      headers: headersWith({ vary: 'Origin' }),
      body: { error: 'invalid', message: '快照的远端身份不对', details: {} }
    });
    expect(calls.map(call => call.name)).toEqual(['rx_sync_exchange']);
  });

  it.each([
    { title: '版本是科学计数法', query: `backend=${backendId}&version=1e3&limit=1000` },
    { title: '版本是十六进制', query: `backend=${backendId}&version=0x10&limit=1000` },
    { title: '版本带空格', query: `backend=${backendId}&version=%205&limit=1000` },
    { title: '版本前导零', query: `backend=${backendId}&version=042&limit=1000` },
    { title: '版本超出安全整数', query: `backend=${backendId}&version=9999999999999999&limit=1000` },
    { title: '一个参数都没带', query: '' },
    { title: '缺版本', query: `backend=${backendId}&limit=1000` },
    { title: '每页行数为 0', query: `backend=${backendId}&version=42&limit=0` },
    { title: '每页行数超过 1000', query: `backend=${backendId}&version=42&limit=1001` },
    { title: '远端身份不是 UUID', query: 'backend=abc&version=42&limit=1000' },
    { title: '远端身份是大写的', query: `backend=${backendId.toUpperCase()}&version=42&limit=1000` },
    { title: '多带了参数', query: `backend=${backendId}&version=42&limit=1000&x=1` },
    { title: '同一个参数带了两次', query: `backend=${backendId}&version=42&limit=1000&limit=1000` }
  ])('快照地址不合规（$title）：回 409，不发请求、不缓存', async ({ query }) => {
    const { calls, send } = setup(entry);
    expect(await answerOf(await send(snapshotPath(query)))).toEqual({
      status: 409,
      headers: headersWith({ vary: 'Origin' }),
      body: wrongSnapshot
    });
    expect(calls).toEqual([]);
  });

  it.each([
    { title: '上游 500', answers: { rx_backend_id: new Upstream(500) } },
    { title: '上游 503', answers: { rx_backend_id: new Upstream(503) } },
    { title: '上游 429', answers: { rx_backend_id: new Upstream(429) } },
    { title: '只有读水位的那次答 429', answers: { rx_bucket_snapshot_point: new Upstream(429) } },
    { title: '连不上上游', answers: { rx_backend_id: new TypeError('fetch failed') } }
  ])('$title：回 503 与 Retry-After，不缓存，不上报', async ({ answers }) => {
    const { report, send } = setup(entry, { ...healthy, ...answers });
    expect(await answerOf(await send('/catalog/manifest'))).toEqual({
      status: 503,
      headers: headersWith({ 'retry-after': '1', vary: 'Origin' }),
      body: unavailable
    });
    expect(report).not.toHaveBeenCalled();
  });

  it('上游一直不答：等 10 秒就中止，回 503 与 Retry-After，不陪着挂起', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const limits = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(1));
    const { report, send } = setup(entry, { rx_backend_id: silent, rx_bucket_snapshot_point: silent });
    const response = await send('/catalog/manifest');
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('1');
    expect(limits.mock.calls).toEqual([[10_000], [10_000]]);
    expect(report).not.toHaveBeenCalled();
  });

  it.each([
    { title: '清单，上游答 401', path: '/catalog/manifest', name: 'rx_backend_id', status: 401 },
    { title: '清单，上游答 404', path: '/catalog/manifest', name: 'rx_backend_id', status: 404 },
    { title: '快照，上游答 404', path: snapshotPath(), name: 'rx_sync_exchange', status: 404 }
  ])(
    '$title（公开密钥不对、函数没部署）：按内部错误回 500 并上报，不让访客反复重试掩盖配置问题',
    async ({ path, name, status }) => {
      const { report, send } = setup(entry, { ...healthy, [name]: new Upstream(status) });
      expect(await answerOf(await send(path))).toEqual({
        status: 500,
        headers: headersWith({ vary: 'Origin' }),
        body: internal
      });
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          entry: entry.name,
          release: 'r1',
          source: 'request',
          request: { method: 'GET', path: `${entry.basePath}${path.split('?')[0]}` },
          error: expect.objectContaining({
            name: 'Error',
            message: `Public catalog: PostgREST ${name} answered ${status}`
          }) as unknown
        })
      );
    }
  );

  it('内部错误等报告投递完再答复：函数实例可能在答复之后立刻停下，没投完的报告就丢了', async () => {
    const { report, send } = setup(entry, { ...healthy, rx_backend_id: new Upstream(401) });
    const delivery = Promise.withResolvers<void>();
    report.mockReturnValue(delivery.promise);
    const answered = vi.fn();
    const response = send('/catalog/manifest').finally(answered);
    await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
    await new Promise(resolve => setTimeout(resolve));
    expect(answered).not.toHaveBeenCalled();
    delivery.resolve();
    expect((await response).status).toBe(500);
  });

  it.each([
    { title: '清单的水位超出安全整数', path: '/catalog/manifest', answers: { rx_bucket_snapshot_point: 2 ** 53 } },
    { title: '清单的水位是小数', path: '/catalog/manifest', answers: { rx_bucket_snapshot_point: 42.5 } },
    { title: '清单没有水位', path: '/catalog/manifest', answers: { rx_bucket_snapshot_point: null } },
    { title: '清单的远端身份是空串', path: '/catalog/manifest', answers: { rx_backend_id: '' } },
    {
      title: '快照页是别的实体',
      path: snapshotPath(),
      answers: { rx_sync_exchange: exchange({ ...page, entity: 'X' }) }
    },
    {
      title: '快照页是别的命名空间',
      path: snapshotPath(),
      answers: { rx_sync_exchange: exchange({ ...page, namespace: 'x' }) }
    },
    {
      title: '快照页的水位不是数字',
      path: snapshotPath(),
      answers: { rx_sync_exchange: exchange({ ...page, point: '42' }) }
    },
    {
      title: '快照带着别的远端身份',
      path: snapshotPath(),
      answers: { rx_sync_exchange: { ...exchange(), backendId: '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0002' } }
    },
    {
      title: '快照不止一页',
      path: snapshotPath(),
      answers: { rx_sync_exchange: { ...exchange(), pages: [page, page] } }
    }
  ])('上游答的形状不对（$title）：回 503，不缓存', async ({ path, answers }) => {
    const { send } = setup(entry, { ...healthy, ...answers });
    expect(await answerOf(await send(path))).toEqual({
      status: 503,
      headers: headersWith({ 'retry-after': '1', vary: 'Origin' }),
      body: unavailable
    });
  });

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

  it('来源在白名单里才放行，并暴露 Retry-After 与 Server-Timing；出错的答复同样带跨源许可，浏览器才读得到状态与重试等待', async () => {
    const ask = async (path: string, from = healthy) =>
      answerOf(await setup(entry, from).send(path, { headers: { origin } }));

    expect(await ask('/catalog/manifest')).toEqual({
      status: 200,
      headers: headersWith({ ...crossOrigin, ...manifestHeaders }),
      body: manifestBody
    });
    expect(await ask(snapshotPath())).toEqual({
      status: 200,
      headers: headersWith({ ...crossOrigin, ...snapshotHeaders }),
      body: { backendId, version: 42, page }
    });
    expect(await ask('/catalog/manifest', { ...healthy, rx_backend_id: new Upstream(503) })).toEqual({
      status: 503,
      headers: headersWith({ ...crossOrigin, 'retry-after': '1' }),
      body: unavailable
    });
    expect(await ask('/catalog/manifest', { ...healthy, rx_backend_id: new Upstream(401) })).toEqual({
      status: 500,
      headers: headersWith(crossOrigin),
      body: internal
    });
    expect(await ask(snapshotPath(''))).toEqual({
      status: 409,
      headers: headersWith(crossOrigin),
      body: wrongSnapshot
    });
  });

  it('预检一律应答，不带来源的也应答，不看地址，也不读目录', async () => {
    const { calls, send } = setup(entry);
    const allowed = {
      'access-control-allow-headers': 'Authorization, Content-Type',
      'access-control-allow-methods': 'GET, POST, OPTIONS'
    };
    for (const path of ['/catalog/manifest', snapshotPath(), '/config']) {
      expect(await answerOf(await send(path, { method: 'OPTIONS', headers: { origin } })), path).toEqual({
        status: 204,
        headers: headersWith({ ...crossOrigin, ...allowed }),
        body: ''
      });
      expect(await answerOf(await send(path, { method: 'OPTIONS' })), path).toEqual({
        status: 204,
        headers: headersWith(allowed),
        body: ''
      });
    }
    expect(calls).toEqual([]);
  });

  it('来源不在白名单里：读取与预检都是 403，没有跨源许可，不读目录', async () => {
    const { calls, send } = setup(entry);
    for (const method of ['GET', 'OPTIONS']) {
      const response = await send('/catalog/manifest', { method, headers: { origin: 'https://evil.example' } });
      expect(await answerOf(response), method).toEqual({
        status: 403,
        headers: headersWith({}),
        body: { error: 'forbidden', message: '来源未获授权', details: {} }
      });
    }
    expect(calls).toEqual([]);
  });

  it.each([
    ['GET', '/'],
    ['GET', '/catalog'],
    ['GET', '/catalog/manifest/'],
    ['GET', '/catalog/%6Danifest'],
    ['GET', '/config'],
    ['GET', '/collaboration-api/catalog/manifest'],
    ['HEAD', '/catalog/manifest'],
    ['POST', '/catalog/manifest'],
    ['DELETE', '/catalog/manifest']
  ])('只有这两个接口，只认 GET，地址逐字匹配：%s %s 回 404，不读目录', async (method, path) => {
    const { calls, report, send } = setup(entry);
    expect(await answerOf(await send(path, { method }))).toEqual({
      status: 404,
      headers: headersWith({}),
      body: { error: 'not_found', message: '接口不存在', details: {} }
    });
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

  it('只读公开的变量：平台注入的 service role key 与数据库连接串从不读取，发给上游的是公开 key', async () => {
    const read = new Set<string>();
    const injected = {
      ...environment,
      SUPABASE_SERVICE_ROLE_KEY: jwt('service_role'),
      SUPABASE_DB_URL: 'postgres://postgres@db.internal:5432/postgres'
    };
    const watched = new Proxy(injected, {
      get(target, name, receiver) {
        if (typeof name === 'string') read.add(name);
        return Reflect.get(target, name, receiver) as unknown;
      }
    });
    const { calls, fetch } = postgrest(healthy);
    const handler = shopService(watched, edgeEntry, { fetch });
    await handler(new Request('http://shop.test/admin-shop/catalog/manifest'));
    await handler(new Request(`http://shop.test/admin-shop${snapshotPath()}`));

    expect([...read].sort()).toEqual([
      'ADMIN_ALLOWED_ORIGINS',
      'ADMIN_ERROR_REPORT_URL',
      'ADMIN_RELEASE',
      'SUPABASE_ANON_KEY',
      'SUPABASE_URL'
    ]);
    expect(calls.map(call => call.headers)).toEqual([publicCall.headers, publicCall.headers, publicCall.headers]);
  });

  it('没有注入上报器时按环境装配：内部错误写日志，给了收集器地址就再发它一份，写明入口与发布标识', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { calls, fetch } = postgrest({ ...healthy, rx_backend_id: new Upstream(401) });
    const collector = { ADMIN_ERROR_REPORT_URL: 'https://errors.example/ingest' };
    const reported = async (env: Record<string, string>) => {
      calls.length = 0;
      const response = await shopService(env, edgeEntry, { fetch })(
        new Request('http://shop.test/admin-shop/catalog/manifest')
      );
      expect(response.status).toBe(500);
      return calls.filter(call => call.origin === 'https://errors.example').map(call => call.body as ErrorReport);
    };

    expect(await reported(environment)).toEqual([]);
    expect(log).toHaveBeenCalled();
    expect(await reported({ ...environment, ...collector })).toEqual([
      expect.objectContaining({
        entry: 'shop-edge',
        release: 'r1',
        request: { method: 'GET', path: '/admin-shop/catalog/manifest' }
      })
    ]);
  });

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
