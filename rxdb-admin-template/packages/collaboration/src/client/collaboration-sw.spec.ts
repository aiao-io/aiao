import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { spaceRoutes } from './space-directory.js';

/** Service Worker 是 public/ 下的纯脚本：在带假全局对象的沙箱里加载，直接驱动它注册的事件处理器。 */
const script = readFileSync(new URL('../../public/collaboration-sw.js', import.meta.url), 'utf8');
const origin = 'https://app.example';
type Handler = (event: unknown) => void;

function loadWorker() {
  const handlers = new Map<string, Handler>();
  const fetcher = vi.fn();
  const cache = { addAll: vi.fn().mockResolvedValue(undefined), put: vi.fn(), match: vi.fn() };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue([] as string[]),
    delete: vi.fn().mockResolvedValue(true)
  };
  const scope = {
    location: { origin },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() }
  };
  runInNewContext(script, { self: scope, caches, URL, fetch: fetcher });
  return { handlers, cache, caches, fetcher };
}

/**
 * 构造 fetch 事件；respondWith 收到的 Promise 通过 answer() 取得，没有调用则说明请求不由 Service Worker 处理。
 * waitUntil 登记的后台任务（如写缓存）通过 background() 取得。
 */
function request(url: string, { method = 'GET', mode = 'no-cors' } = {}) {
  let answer: Promise<Response> | undefined;
  const tasks: Promise<unknown>[] = [];
  const event = {
    request: { url, method, mode },
    respondWith: (response: Promise<Response>) => {
      answer = response;
    },
    waitUntil: (task: Promise<unknown>) => tasks.push(task)
  };
  return { event, answer: () => answer, background: () => Promise.allSettled(tasks) };
}

/** 构造发给 Service Worker 的 cache-shell 消息；返回需要等待的 waitUntil 任务与应答端口。 */
function cacheShell(source: unknown, urls: unknown = [`${origin}/assets/app.js`], messageOrigin = origin) {
  const port = { postMessage: vi.fn() };
  const tasks: Promise<unknown>[] = [];
  const event = {
    data: { type: 'cache-shell', urls },
    origin: messageOrigin,
    source,
    ports: [port],
    waitUntil: (task: Promise<unknown>) => tasks.push(task)
  };
  return { event, port, settled: () => Promise.all(tasks) };
}

describe('协作页面的离线 Service Worker', () => {
  it('同源窗口发来 cache-shell 时缓存页面外壳与静态资源，并应答成功', async () => {
    const { handlers, cache } = loadWorker();
    const urls = [
      `${origin}/assets/app.js`,
      `${origin}/assets/app.css`,
      `${origin}/assets/app.js?v=1`,
      `${origin}/collaboration-api/config`,
      'https://cdn.example/lib.js',
      42
    ];
    const { event, port, settled } = cacheShell({ url: `${origin}/s/team~app/workspace` }, urls);
    handlers.get('message')!(event);
    await settled();
    expect(cache.addAll).toHaveBeenCalledWith([`${origin}/`, `${origin}/assets/app.js`, `${origin}/assets/app.css`]);
    expect(port.postMessage).toHaveBeenCalledWith({ ok: true });
  });

  it.each([
    ['没有 source', null],
    ['没有 url 的 MessagePort', { postMessage: () => undefined }],
    ['没有 url 的 ServiceWorker', { scriptURL: `${origin}/collaboration-sw.js`, state: 'activated' }],
    ['url 不是字符串', { url: 42 }],
    ['url 无法解析', { url: '' }],
    ['跨源窗口', { url: 'https://evil.example/collaboration' }]
  ])('忽略来源不可信的消息而不是抛出未捕获异常：%s', async (_name, source) => {
    const { handlers, caches } = loadWorker();
    const { event, port, settled } = cacheShell(source);
    expect(() => handlers.get('message')!(event)).not.toThrow();
    await settled();
    expect(caches.open).not.toHaveBeenCalled();
    expect(port.postMessage).not.toHaveBeenCalled();
  });

  it('忽略类型不是 cache-shell 的消息', async () => {
    const { handlers, caches } = loadWorker();
    const { event, settled } = cacheShell({ url: `${origin}/collaboration` });
    event.data.type = 'something-else';
    handlers.get('message')!(event);
    await settled();
    expect(caches.open).not.toHaveBeenCalled();
  });

  it('缓存失败时向页面应答失败而不是静默超时', async () => {
    const { handlers, cache } = loadWorker();
    cache.addAll.mockRejectedValue(new Error('quota'));
    const { event, port, settled } = cacheShell({ url: `${origin}/collaboration` });
    handlers.get('message')!(event);
    await settled();
    expect(port.postMessage).toHaveBeenCalledWith({ ok: false });
  });

  it('urls 里有无法解析的字符串时应答失败，而不是抛出未捕获异常让页面等到超时', async () => {
    const { handlers, cache } = loadWorker();
    const { event, port, settled } = cacheShell({ url: `${origin}/collaboration` }, ['http://']);
    expect(() => handlers.get('message')!(event)).not.toThrow();
    await settled();
    expect(cache.addAll).not.toHaveBeenCalled();
    expect(port.postMessage).toHaveBeenCalledWith({ ok: false });
  });
});

describe('协作页面的离线 Service Worker：请求拦截', () => {
  const shell = `${origin}/`;
  const spacePage = `${origin}/pull/pr-1`;

  it.each([
    ['工作台的变更请求', spacePage],
    ['站点根', `${origin}/`],
    ['工作台的实体页', `${origin}/entities/assets/Asset`],
    ['概览', `${origin}/dashboard`],
    ['搜索', `${origin}/search`],
    ['本机数据开始页', `${origin}/local`],
    ['本机数据的实体页', `${origin}/local/entities/assets/Asset`],
    ['旧的空间列表页', `${origin}/s`],
    ['变更请求列表', `${origin}/pulls?state=closed`],
    ['旧的空间地址', `${origin}/s/team~app/pull/pr-1`],
    ['旧地址 /collaboration', `${origin}/collaboration`]
  ])('对%s的导航网络优先，成功就以固定的键刷新缓存的外壳文档（ADMIN-US-237）', async (_name, url) => {
    const { handlers, cache, fetcher } = loadWorker();
    fetcher.mockResolvedValue(new Response('<html>online</html>'));
    const { event, answer, background } = request(url, { mode: 'navigate' });
    handlers.get('fetch')!(event);
    expect(await (await answer())!.text()).toBe('<html>online</html>');
    await background();
    expect(cache.put).toHaveBeenCalledWith(shell, expect.any(Response));
  });

  it('工作台路由清单里的每一段（含页面尚未交付的段）都应答（ADMIN-US-237：清单增段时 Service Worker 跟上）', async () => {
    for (const segment of new Set(spaceRoutes.map(route => route.path.split('/')[0]))) {
      const { handlers, fetcher } = loadWorker();
      fetcher.mockResolvedValue(new Response('<html>online</html>'));
      const { event, answer } = request(`${origin}/${segment}`, { mode: 'navigate' });
      handlers.get('fetch')!(event);
      expect(answer(), segment).toBeDefined();
      expect(await (await answer())!.text(), segment).toBe('<html>online</html>');
    }
  });

  it('激活时清掉旧版的外壳缓存（v1～v3），按应用版本分的各代与别的缓存不动', async () => {
    const { handlers, caches } = loadWorker();
    caches.keys.mockResolvedValue([
      'admin-collaboration-shell-v1',
      'admin-collaboration-shell-v2',
      'admin-collaboration-shell-v3',
      'admin-collaboration-shell-v4:abc',
      'other-cache'
    ]);
    const tasks: Promise<unknown>[] = [];
    handlers.get('activate')!({ waitUntil: (task: Promise<unknown>) => tasks.push(task) });
    await Promise.all(tasks);
    expect(caches.delete.mock.calls).toEqual([
      ['admin-collaboration-shell-v1'],
      ['admin-collaboration-shell-v2'],
      ['admin-collaboration-shell-v3']
    ]);
  });

  it('按应用版本分代（ADMIN-US-239 AC#12）：交来版本时写进这一版的一代，预取完成后删去其余各代；版本不合格时写进最新的一代', async () => {
    const { handlers, caches, cache } = loadWorker();
    const old = 'admin-collaboration-shell-v4:old';
    caches.keys.mockResolvedValue([old, 'other-cache']);
    const fresh = cacheShell({ url: `${origin}/entities` });
    Object.assign(fresh.event.data, { version: 'build-2' });
    handlers.get('message')!(fresh.event);
    await fresh.settled();
    expect(caches.open).toHaveBeenCalledWith('admin-collaboration-shell-v4:build-2');
    expect(cache.addAll).toHaveBeenCalledTimes(1);
    expect(caches.delete.mock.calls).toEqual([[old]]);
    expect(fresh.port.postMessage).toHaveBeenCalledWith({ ok: true });
    // 缓存失败时不删上一代
    caches.delete.mockClear();
    cache.addAll.mockRejectedValueOnce(new Error('quota'));
    const failed = cacheShell({ url: `${origin}/entities` });
    Object.assign(failed.event.data, { version: 'build-3' });
    handlers.get('message')!(failed.event);
    await failed.settled();
    expect(caches.delete).not.toHaveBeenCalled();
    expect(failed.port.postMessage).toHaveBeenCalledWith({ ok: false });
    caches.open.mockClear();
    caches.keys.mockResolvedValue(['admin-collaboration-shell-v4:a', 'admin-collaboration-shell-v4:b']);
    const odd = cacheShell({ url: `${origin}/entities` });
    Object.assign(odd.event.data, { version: '../x' });
    handlers.get('message')!(odd.event);
    await odd.settled();
    expect(caches.open).toHaveBeenCalledWith('admin-collaboration-shell-v4:b');
  });

  it('按请求缓存的资源写进最新的一代；离线时从新到旧逐代查找', async () => {
    const { handlers, caches, cache, fetcher } = loadWorker();
    caches.keys.mockResolvedValue(['admin-collaboration-shell-v4:a', 'admin-collaboration-shell-v4:b']);
    fetcher.mockResolvedValueOnce(new Response('script'));
    const online = request(`${origin}/assets/app.js`);
    handlers.get('fetch')!(online.event);
    await online.answer();
    await online.background();
    expect(caches.open).toHaveBeenLastCalledWith('admin-collaboration-shell-v4:b');
    caches.open.mockClear();
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    cache.match.mockResolvedValueOnce(undefined).mockResolvedValueOnce(new Response('older'));
    const offline = request(`${origin}/assets/app.js`);
    handlers.get('fetch')!(offline.event);
    expect(await (await offline.answer())!.text()).toBe('older');
    expect(caches.open.mock.calls).toEqual([['admin-collaboration-shell-v4:b'], ['admin-collaboration-shell-v4:a']]);
  });

  it('离线时用缓存的页面外壳回应导航；没有缓存就原样抛出网络错误', async () => {
    const { handlers, cache, fetcher } = loadWorker();
    fetcher.mockRejectedValue(new TypeError('offline'));
    cache.match.mockResolvedValueOnce(new Response('<html>cached</html>'));
    const cached = request(spacePage, { mode: 'navigate' });
    handlers.get('fetch')!(cached.event);
    expect(await (await cached.answer())!.text()).toBe('<html>cached</html>');
    expect(cache.match).toHaveBeenCalledWith(shell);
    cache.match.mockResolvedValueOnce(undefined);
    const empty = request(spacePage, { mode: 'navigate' });
    handlers.get('fetch')!(empty.event);
    await expect(empty.answer()).rejects.toThrow('offline');
  });

  it('同源静态资源以请求本身为键缓存，离线时回放', async () => {
    const { handlers, cache, fetcher } = loadWorker();
    fetcher.mockResolvedValueOnce(new Response('script'));
    const online = request(`${origin}/assets/app.js`);
    handlers.get('fetch')!(online.event);
    await online.answer();
    await online.background();
    expect(cache.put).toHaveBeenCalledWith(online.event.request, expect.any(Response));
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    cache.match.mockResolvedValueOnce(new Response('cached script'));
    const offline = request(`${origin}/assets/app.js`);
    handlers.get('fetch')!(offline.event);
    expect(await (await offline.answer())!.text()).toBe('cached script');
  });

  it('非 2xx 响应不写入缓存，但原样返回给页面', async () => {
    const { handlers, cache, fetcher } = loadWorker();
    fetcher.mockResolvedValue(new Response('<html>boom</html>', { status: 500 }));
    const { event, answer } = request(shell, { mode: 'navigate' });
    handlers.get('fetch')!(event);
    const response = (await answer())!;
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('<html>boom</html>');
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('网络成功但写缓存失败（如配额超限）时仍返回网络响应，写缓存的失败留给后台任务', async () => {
    const { handlers, cache, fetcher } = loadWorker();
    fetcher.mockResolvedValue(new Response('<html>online</html>'));
    cache.put.mockRejectedValue(new DOMException('quota', 'QuotaExceededError'));
    const { event, answer, background } = request(shell, { mode: 'navigate' });
    handlers.get('fetch')!(event);
    expect(await (await answer())!.text()).toBe('<html>online</html>');
    expect(cache.match).not.toHaveBeenCalled();
    const [task] = await background();
    expect(task).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ name: 'QuotaExceededError' }) });
  });

  it('网络成功但打不开缓存时仍返回网络响应', async () => {
    const { handlers, caches, fetcher } = loadWorker();
    fetcher.mockResolvedValue(new Response('script'));
    caches.open.mockRejectedValue(new Error('storage disabled'));
    const { event, answer, background } = request(`${origin}/assets/app.js`);
    handlers.get('fetch')!(event);
    expect(await (await answer())!.text()).toBe('script');
    const [task] = await background();
    expect(task).toMatchObject({ status: 'rejected' });
  });

  it.each([
    ['登录页', `${origin}/login`, { mode: 'navigate' }],
    ['像本机数据前缀但不是的地址', `${origin}/locale`, { mode: 'navigate' }],
    ['其他地址', `${origin}/settings`, { mode: 'navigate' }],
    ['已下线的备份页', `${origin}/backup`, { mode: 'navigate' }],
    ['非 GET 请求', shell, { method: 'POST', mode: 'navigate' }],
    ['协作接口', `${origin}/collaboration-api/assets.js`, {}],
    ['带查询串的资源', `${origin}/assets/app.js?v=1`, {}],
    ['跨源资源', 'https://cdn.example/lib.js', {}],
    ['非静态资源类型', `${origin}/data.json`, {}]
  ])('不拦截：%s', (_name, url, init) => {
    const { handlers } = loadWorker();
    const { event, answer } = request(url, init);
    handlers.get('fetch')!(event);
    expect(answer()).toBeUndefined();
  });
});
