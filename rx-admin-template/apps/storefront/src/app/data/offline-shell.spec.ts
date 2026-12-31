import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareStorefrontShell, shellRegistration, storefrontVersion } from './offline-shell';

/** 两个外壳都是纯脚本：在带假全局对象的沙箱里加载，直接驱动它们注册的事件处理器。 */
const storefrontScript = readFileSync(join(import.meta.dirname, '../../../public/storefront-sw.js'), 'utf8');
/** 用户端自己不依赖协作包，从产品根的依赖里找它。 */
const collaboration = dirname(
  createRequire(join(import.meta.dirname, '../../../../../package.json')).resolve('@aiao/rx-collaboration/package.json')
);
/** 管理端的外壳（协作包），用来核对它不接管用户端的地址（ADMIN-US-283 AC#13）。 */
const adminScript = readFileSync(join(collaboration, 'public/collaboration-sw.js'), 'utf8');
const origin = 'https://shop.example';
type Handler = (event: unknown) => void;

function loadWorker(script: string, scope: string, registered = 'storefront-sw.js') {
  const handlers = new Map<string, Handler>();
  // 默认网络正常：应答一个空页面（只核对是否由外壳处理，不关心内容）
  const fetcher = vi.fn(async () => new Response(''));
  const cache = { addAll: vi.fn().mockResolvedValue(undefined), put: vi.fn(), match: vi.fn() };
  const caches = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue([] as string[]),
    delete: vi.fn().mockResolvedValue(true)
  };
  const self = {
    location: { origin, href: `${origin}${scope}${registered}` },
    registration: { scope: `${origin}${scope}` },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() }
  };
  runInNewContext(script, { self, caches, URL, fetch: fetcher });
  return { handlers, cache, caches, fetcher };
}

/** 构造 fetch 事件；没有调用 respondWith 说明请求不由这个外壳处理。 */
function request(url: string, mode = 'navigate') {
  let answered = false;
  const event = {
    request: { url, method: 'GET', mode },
    respondWith: (response: Promise<Response>) => {
      answered = true;
      void response.catch(() => undefined);
    },
    waitUntil: (task: Promise<unknown>) => void task.catch(() => undefined)
  };
  return { event, answered: () => answered };
}

const handles = (worker: ReturnType<typeof loadWorker>, url: string, mode = 'navigate') => {
  const fetch = request(url, mode);
  worker.handlers.get('fetch')!(fetch.event);
  return fetch.answered();
};

describe('页面准备离线外壳', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('离线回访或浏览器没有 Service Worker 时不再注册', async () => {
    const register = vi.fn();
    vi.stubGlobal('navigator', { onLine: false, serviceWorker: { register } });
    expect(await prepareStorefrontShell()).toBe(false);
    expect(register).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { onLine: true });
    expect(await prepareStorefrontShell()).toBe(false);
  });

  it('把启动加载的模块和 WASM 交给激活后的外壳，等预缓存完成', async () => {
    const urls = [`${origin}/@vite/client`, `${origin}/main.js`, `${origin}/sqlite-wasm/wa-sqlite-async.wasm`];
    const worker = Object.assign(new EventTarget(), {
      state: 'installing',
      postMessage: vi.fn((_message: unknown, ports: MessagePort[]) => ports[0].postMessage({ ok: true }))
    });
    const register = vi.fn().mockResolvedValue({ installing: worker });
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { register } });
    vi.stubGlobal('performance', { now: () => 0, getEntriesByType: () => urls.map(name => ({ name })) });
    const prepared = prepareStorefrontShell();
    await Promise.resolve();
    expect(worker.postMessage).not.toHaveBeenCalled();
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    expect(await prepared).toBe(true);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'cache-shell', urls, version: storefrontVersion() }, [
      expect.anything()
    ]);
  });

  it('注册后没有可用外壳时报告错误', async () => {
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { register: async () => ({}) } });
    await expect(prepareStorefrontShell()).rejects.toThrow('no worker');
  });
});

describe('用户端的离线外壳（ADMIN-US-283 AC#4～AC#6、AC#13）', () => {
  it('注册在页面所在的目录：同源部署在 /shop/ 时 scope 是 /shop/，单独部署时是站点根', () => {
    expect(shellRegistration(`${origin}/shop/`)).toEqual({
      script: `${origin}/shop/storefront-sw.js`,
      scope: '/shop/'
    });
    expect(shellRegistration(`${origin}/`)).toEqual({ script: `${origin}/storefront-sw.js`, scope: '/' });
  });

  it('只应答自己 scope 之内的导航与静态资源；公开配置、带查询参数的与 scope 之外的地址不经它', () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    expect(handles(worker, `${origin}/shop/`)).toBe(true);
    expect(handles(worker, `${origin}/shop/main-ABC.js`, 'no-cors')).toBe(true);
    expect(handles(worker, `${origin}/shop/sqlite-wasm/wa-sqlite-async.wasm`, 'no-cors')).toBe(true);
    expect(handles(worker, `${origin}/shop/main-ABC.js?v=1`, 'no-cors')).toBe(false);
    expect(handles(worker, `${origin}/collaboration-api/config`, 'no-cors')).toBe(false);
    // 公开目录的版本清单与共享快照（US-248）由协作服务给出缓存头，外壳不经手
    expect(handles(worker, `${origin}/collaboration-api/catalog/manifest`, 'no-cors')).toBe(false);
    expect(
      handles(worker, `${origin}/collaboration-api/catalog/snapshot?backend=b&version=1&limit=1000`, 'no-cors')
    ).toBe(false);
    // 管理端的地址不归用户端的外壳
    expect(handles(worker, `${origin}/`)).toBe(false);
    expect(handles(worker, `${origin}/entities/assets/Asset`)).toBe(false);
    expect(handles(worker, `${origin}/main-XYZ.js`, 'no-cors')).toBe(false);
    expect(handles(worker, 'https://supabase.example/rest/v1/rpc/rx_pull_changes', 'no-cors')).toBe(false);
  });

  it('管理端外壳的导航回退不接管用户端的地址（同源部署在 /shop/）', () => {
    // 管理端三端都把订单页登记在注册地址里（协作包的 `offlineShellFor`）
    const admin = loadWorker(adminScript, '/', 'collaboration-sw.js?pages=orders');
    expect(handles(admin, `${origin}/shop/`)).toBe(false);
    expect(handles(admin, `${origin}/shop`)).toBe(false);
    expect(handles(admin, `${origin}/shop/anything`)).toBe(false);
    // 对照：管理端自己的工作台路由与登记的页面照常由它应答
    expect(handles(admin, `${origin}/entities/assets/Asset`)).toBe(true);
    expect(handles(admin, `${origin}/orders`)).toBe(true);
  });

  it('开发入口依赖的 Vite 模块可离线读取，不接管其他开发服务路径或跨域资源', () => {
    const worker = loadWorker(storefrontScript, '/');
    const env = '/@fs/workspace/node_modules/vite/dist/client/env.mjs';
    expect(handles(worker, `${origin}/@vite/client`, 'cors')).toBe(true);
    expect(handles(worker, `${origin}${env}`, 'cors')).toBe(true);
    expect(handles(worker, `${origin}/@fs/workspace/private.mjs`, 'cors')).toBe(false);
    expect(handles(worker, `${origin}/@vite/client?v=1`, 'cors')).toBe(false);
    expect(handles(worker, `https://other.example${env}`, 'cors')).toBe(false);
    expect(handles(loadWorker(storefrontScript, '/shop/'), `${origin}/@vite/client`, 'cors')).toBe(false);
  });

  it('模块请求与预缓存都按同一个 URL 匹配，不受请求头 Origin 差异影响', async () => {
    const worker = loadWorker(storefrontScript, '/');
    const url = `${origin}/main.js`;
    worker.fetcher.mockRejectedValue(new TypeError('offline'));
    const script = new Response('export {}');
    worker.cache.match.mockImplementation(async (key: unknown) => (key === url ? script : undefined));
    const result = Promise.withResolvers<Response>();
    worker.handlers.get('fetch')!({
      request: { url, method: 'GET', mode: 'cors' },
      respondWith: result.resolve
    });
    expect(await result.promise).toBe(script);
  });

  it('缓存前缀与管理端不同：激活时只清自己前缀下的旧缓存', async () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    worker.caches.keys.mockResolvedValue([
      'admin-collaboration-shell-v4:app-1',
      'admin-collaboration-shell-v3',
      'storefront-shell-v0',
      'storefront-shell-v1:storefront-1'
    ]);
    const tasks: Promise<unknown>[] = [];
    worker.handlers.get('activate')!({ waitUntil: (task: Promise<unknown>) => tasks.push(task) });
    await Promise.all(tasks);
    expect(worker.caches.delete.mock.calls.map(([name]) => name)).toEqual(['storefront-shell-v0']);
  });

  it('同一 scope 的页面交来清单时缓存外壳与静态资源，写进这一版的一代，删去自己前缀的其余各代', async () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    worker.caches.keys.mockResolvedValue([
      'storefront-shell-v1:old',
      'storefront-shell-v1:storefront-new',
      'admin-collaboration-shell-v4:app-1'
    ]);
    const port = { postMessage: vi.fn() };
    const tasks: Promise<unknown>[] = [];
    worker.handlers.get('message')!({
      origin,
      source: { url: `${origin}/shop/` },
      data: {
        type: 'cache-shell',
        version: 'storefront-new',
        urls: [`${origin}/shop/main-A.js`, `${origin}/main-admin.js`, `${origin}/shop/x.js?v=1`]
      },
      ports: [port],
      waitUntil: (task: Promise<unknown>) => tasks.push(task)
    });
    await Promise.all(tasks);
    expect(worker.caches.open).toHaveBeenCalledWith('storefront-shell-v1:storefront-new');
    expect(worker.cache.addAll).toHaveBeenCalledWith([`${origin}/shop/`, `${origin}/shop/main-A.js`]);
    expect(worker.caches.delete.mock.calls.map(([name]) => name)).toEqual(['storefront-shell-v1:old']);
    expect(port.postMessage).toHaveBeenCalledWith({ ok: true });
  });

  it('同一版只补缓存缺项，补齐失败保留上一版', async () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    worker.caches.keys.mockResolvedValue(['storefront-shell-v1:old']);
    worker.cache.match.mockImplementation(async (key: string) =>
      key.endsWith('missing.js') ? undefined : new Response('ok')
    );
    worker.cache.addAll.mockRejectedValueOnce(new Error('offline'));
    const port = { postMessage: vi.fn() };
    const tasks: Promise<unknown>[] = [];
    worker.handlers.get('message')!({
      origin,
      source: { url: `${origin}/shop/` },
      ports: [port],
      data: { type: 'cache-shell', version: 'new', urls: ['main.js', 'missing.js', 'main.js'] },
      waitUntil: (task: Promise<unknown>) => tasks.push(task)
    });
    await Promise.all(tasks);
    expect(worker.cache.addAll).toHaveBeenCalledWith([`${origin}/shop/missing.js`]);
    expect(port.postMessage).toHaveBeenCalledWith({ ok: false });
    expect(worker.caches.delete).not.toHaveBeenCalled();
  });

  it('scope 之外的页面发来的清单不理会', () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    const tasks: Promise<unknown>[] = [];
    worker.handlers.get('message')!({
      origin,
      source: { url: `${origin}/entities` },
      data: { type: 'cache-shell', urls: [] },
      ports: [],
      waitUntil: (task: Promise<unknown>) => tasks.push(task)
    });
    expect(tasks).toEqual([]);
  });

  it('离线时导航回放外壳文档', async () => {
    const worker = loadWorker(storefrontScript, '/shop/');
    worker.fetcher.mockRejectedValue(new TypeError('Failed to fetch'));
    worker.caches.keys.mockResolvedValue(['storefront-shell-v1:storefront-1']);
    const shell = new Response('<html>shell</html>');
    worker.cache.match.mockImplementation(async (key: unknown) => (key === `${origin}/shop/` ? shell : undefined));
    let answer: Promise<Response> | undefined;
    worker.handlers.get('fetch')!({
      request: { url: `${origin}/shop/?q=1`, method: 'GET', mode: 'navigate' },
      respondWith: (response: Promise<Response>) => {
        answer = response;
      },
      waitUntil: () => undefined
    });
    expect(await answer).toBe(shell);
  });

  it('应用版本取自模块入口脚本的地址', () => {
    const page = (sources: string[]) =>
      ({
        querySelectorAll: () => sources.map(src => ({ src }))
      }) as unknown as Pick<Document, 'querySelectorAll'>;
    expect(storefrontVersion(page(['/main-A.js']))).toMatch(/^storefront-[0-9a-f]{8}$/);
    expect(storefrontVersion(page(['/main-A.js']))).not.toBe(storefrontVersion(page(['/main-B.js'])));
  });
});
