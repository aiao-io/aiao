import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appVersion, markOfflineReady, offlineReadyFor, prepareOfflineShell } from './offline-shell.js';

type WorkerState = 'installing' | 'installed' | 'activating' | 'activated' | 'redundant';
type Reply = 'ok' | 'fail' | 'silent';
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** 能收发 statechange 的假 Service Worker；按 reply 通过随消息转移的端口应答 cache-shell。 */
function fakeWorker(state: WorkerState = 'activated', reply: Reply = 'ok') {
  const worker = Object.assign(new EventTarget(), {
    state,
    postMessage: vi.fn((_message: unknown, ports: MessagePort[]) => {
      if (reply !== 'silent') ports[0].postMessage({ ok: reply === 'ok' });
    })
  });
  const become = (next: WorkerState) => {
    worker.state = next;
    worker.dispatchEvent(new Event('statechange'));
  };
  return { worker, become };
}

interface Slots {
  active?: ReturnType<typeof fakeWorker>['worker'];
  installing?: ReturnType<typeof fakeWorker>['worker'];
  waiting?: ReturnType<typeof fakeWorker>['worker'];
}

/** `ready` 永不 resolve：它按页面创建时的 URL 匹配 scope，从其他路由经 SPA 导航进入协作页时就是这样。 */
function stubBrowser(
  slots: Slots,
  online = true,
  registrations: { scope: string; unregister: () => Promise<boolean> }[] = []
) {
  const register = vi.fn().mockResolvedValue({ active: null, installing: null, waiting: null, ...slots });
  const getRegistrations = vi.fn().mockResolvedValue(registrations);
  vi.stubGlobal('navigator', {
    onLine: online,
    serviceWorker: { register, getRegistrations, ready: new Promise(() => undefined) }
  });
  vi.stubGlobal('performance', { getEntriesByType: () => [{ name: 'https://app.example/assets/app.js' }] });
  return register;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('离线页面外壳的准备', () => {
  it('在站点根范围注册 Service Worker、注销旧版 /collaboration 范围的注册，并把已加载的资源清单交给它缓存（ADMIN-US-237）', async () => {
    const { worker } = fakeWorker();
    const retired = { scope: 'https://app.example/collaboration', unregister: vi.fn().mockResolvedValue(true) };
    const other = { scope: 'https://app.example/', unregister: vi.fn().mockResolvedValue(true) };
    const register = stubBrowser({ active: worker }, true, [retired, other]);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    expect(retired.unregister).toHaveBeenCalledTimes(1);
    expect(other.unregister).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledWith('/collaboration-sw.js', { scope: '/' });
    expect(worker.postMessage).toHaveBeenCalledWith(
      { type: 'cache-shell', urls: ['https://app.example/assets/app.js'], version: 'build-1' },
      [expect.anything()]
    );
  });

  it('可以指定脚本地址与范围：应用在子路径下时不占用站点根，也不注销别人的注册', async () => {
    const register = stubBrowser({ active: fakeWorker().worker });
    await prepareOfflineShell('build-1', { script: '/admin/collaboration-sw.js', scope: '/admin/' });
    expect(register).toHaveBeenCalledWith('/admin/collaboration-sw.js', { scope: '/admin/' });
  });

  it('不依赖 navigator.serviceWorker.ready，否则经 SPA 路由进入协作页时会一直等待', async () => {
    stubBrowser({ active: fakeWorker().worker });
    await expect(prepareOfflineShell()).resolves.toBe(true);
  }, 1000);

  it('首次接管期间才加载完的脚本、样式与 wasm 在返回就绪前补进同一代缓存，只补缺少的；图标与字体不另发一条', async () => {
    const { worker } = fakeWorker();
    stubBrowser({ active: worker });
    const entries = [{ name: 'https://app.example/main.js' }];
    vi.stubGlobal('performance', { getEntriesByType: () => entries });
    worker.postMessage.mockImplementationOnce((_, ports) => {
      entries.push({ name: 'https://app.example/sync.js' }, { name: 'https://app.example/sync.js' });
      entries.push({ name: 'https://app.example/pulls.css' }, { name: 'https://app.example/engine.wasm' });
      entries.push(
        { name: 'https://app.example/collaboration-api/config' },
        { name: 'https://app.example/text.woff2' }
      );
      ports[0].postMessage({ ok: true });
    });
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    expect(worker.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: 'cache-shell', urls: ['https://app.example/main.js'], version: 'build-1' },
      {
        type: 'cache-shell',
        urls: ['https://app.example/sync.js', 'https://app.example/pulls.css', 'https://app.example/engine.wasm'],
        version: 'build-1'
      }
    ]);
  });

  it('补缓存失败时不报告离线就绪', async () => {
    const { worker } = fakeWorker('activated', 'fail');
    stubBrowser({ active: worker });
    worker.postMessage.mockImplementationOnce((_, ports) => {
      vi.stubGlobal('performance', { getEntriesByType: () => [{ name: 'https://app.example/sync.js' }] });
      ports[0].postMessage({ ok: true });
    });
    await expect(prepareOfflineShell()).rejects.toThrow('离线页面缓存失败');
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
  });

  it('等安装中的 Service Worker 激活后才发送缓存请求', async () => {
    const { worker, become } = fakeWorker('installing');
    stubBrowser({ installing: worker });
    const prepared = prepareOfflineShell();
    await flush();
    become('installed');
    become('activating');
    await flush();
    expect(worker.postMessage).not.toHaveBeenCalled();
    become('activated');
    await expect(prepared).resolves.toBe(true);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
  }, 1000);

  it('active 指向仍在激活的 Service Worker 时，等它完成激活再采集资源', async () => {
    const { worker, become } = fakeWorker('activating');
    stubBrowser({ active: worker });
    const prepared = prepareOfflineShell();
    await flush();
    expect(worker.postMessage).not.toHaveBeenCalled();
    become('activated');
    await expect(prepared).resolves.toBe(true);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
  }, 1000);

  it('等待中的 Service Worker 同样等到激活；安装失败（redundant）时明确报错而不是一直等待', async () => {
    const waiting = fakeWorker('installed');
    stubBrowser({ waiting: waiting.worker });
    const activated = prepareOfflineShell();
    await flush();
    waiting.become('activated');
    await expect(activated).resolves.toBe(true);
    const broken = fakeWorker('installing');
    stubBrowser({ installing: broken.worker });
    const failed = prepareOfflineShell();
    await flush();
    broken.become('redundant');
    await expect(failed).rejects.toThrow('离线页面缓存尚未激活');
    expect(broken.worker.postMessage).not.toHaveBeenCalled();
  }, 1000);

  it('注册后没有任何可用的 Service Worker 时报错', async () => {
    stubBrowser({});
    await expect(prepareOfflineShell()).rejects.toThrow('离线页面缓存尚未激活');
  });

  it('Service Worker 应答失败时报错', async () => {
    stubBrowser({ active: fakeWorker('activated', 'fail').worker });
    await expect(prepareOfflineShell()).rejects.toThrow('离线页面缓存失败');
  });

  it('Service Worker 30 秒内不应答时超时报错', async () => {
    vi.useFakeTimers();
    stubBrowser({ active: fakeWorker('activated', 'silent').worker });
    const outcome = prepareOfflineShell().catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(30000);
    await expect(outcome).resolves.toBe('离线页面缓存超时');
  });

  it('离线或浏览器不支持 Service Worker 时不注册也不报错，交回没有缓存（false）', async () => {
    const register = stubBrowser({}, false);
    await expect(prepareOfflineShell()).resolves.toBe(false);
    vi.stubGlobal('navigator', { onLine: true });
    await expect(prepareOfflineShell()).resolves.toBe(false);
    expect(register).not.toHaveBeenCalled();
  });
});

describe('按应用版本记的离线就绪标记（ADMIN-US-239 AC#12）', () => {
  /** 只有 querySelectorAll 的假文档：页面上的模块入口脚本。 */
  const page = (...sources: string[]) => ({
    querySelectorAll: () => sources.map(src => ({ src })) as unknown as NodeListOf<HTMLScriptElement>
  });

  it('应用版本取自模块入口脚本的地址（发布新版本时带哈希的文件名随之变）：同一组入口得到同一个版本，换了入口就不同；只由字母、数字与连字符组成', () => {
    const first = appVersion(page('https://app.example/main-AAAA.js', 'https://app.example/polyfills-BBBB.js'));
    expect(first).toMatch(/^[\w-]{1,64}$/);
    expect(appVersion(page('https://app.example/polyfills-BBBB.js', 'https://app.example/main-AAAA.js'))).toBe(first);
    expect(appVersion(page('https://app.example/main-CCCC.js', 'https://app.example/polyfills-BBBB.js'))).not.toBe(
      first
    );
    expect(appVersion(page())).toMatch(/^[\w-]{1,64}$/);
  });

  it('就绪标记记下预取时的应用版本：版本相同才算已可离线使用，换了版本即不算', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value)
    };
    expect(offlineReadyFor('v1', storage)).toBe(false);
    markOfflineReady('v1', storage);
    expect(offlineReadyFor('v1', storage)).toBe(true);
    expect(offlineReadyFor('v2', storage)).toBe(false);
  });
});

describe('脚本与页面之间的 cache-shell 约定（OfflineShellLocation）', () => {
  const origin = 'https://app.example';
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  /** README「用自己的离线脚本」一节里的示例脚本。 */
  const example = () => {
    const [, section = ''] = read('../../README.md').split('#### 用自己的离线脚本\n');
    return /```js\n([\s\S]*?)\n```/.exec(section)?.[1] ?? '';
  };
  type CacheKey = string | { url: string; headers: Headers };
  const keyOf = (key: CacheKey) => (typeof key === 'string' ? { url: key, headers: new Headers() } : key);
  /** 标成跳转之后得到的答复；`clone()` 不带这个标记，要再标一次。 */
  const marked = (response: Response, redirected: boolean) =>
    Object.defineProperty(response, 'redirected', { value: redirected });

  /** 浏览器一份 Cache 的替身：与真的一样按答复的 `Vary` 比对请求头，查找时给了 `ignoreVary` 才只比地址；`failing` 说写不进的地址写不进。 */
  function fakeCache(failing: (url: string) => boolean) {
    let entries: { url: string; headers: Headers; response: Response }[] = [];
    const matching = (key: CacheKey, ignoreVary = false) => {
      const { url, headers } = keyOf(key);
      return (entry: (typeof entries)[number]) => {
        const names = ignoreVary ? [] : (entry.response.headers.get('vary') ?? '').split(',').filter(Boolean);
        return entry.url === url && names.every(name => entry.headers.get(name) === headers.get(name));
      };
    };
    const match = async (key: CacheKey, options?: CacheQueryOptions) => {
      const response = entries.find(matching(key, options?.ignoreVary))?.response;
      return response && marked(response.clone(), response.redirected);
    };
    const put = async (key: CacheKey, response: Response) => {
      if (failing(keyOf(key).url)) throw new DOMException('quota', 'QuotaExceededError');
      const same = matching(key);
      entries = [...entries.filter(entry => !same(entry)), { ...keyOf(key), response }];
    };
    return { match, put, urls: () => entries.map(entry => entry.url) };
  }

  /** 不看页面文档内容的用例用的那一份：模块入口在别的来源上，不必在缓存里。 */
  const shellPage = '<!doctype html><script type="module" src="https://cdn.example/app.js"></script>';

  /** 脚本的时钟：由用例往前拨，到点的定时器依次触发；页面自己的 30 秒不受影响。 */
  function fakeClock() {
    let now = 0;
    let last = 0;
    const timers = new Map<number, { at: number; fire: () => void }>();
    const advance = async (milliseconds: number) => {
      now += milliseconds;
      const due = [...timers].filter(([, timer]) => timer.at <= now);
      for (const [id, timer] of due) {
        timers.delete(id);
        timer.fire();
      }
      await flush();
    };
    return {
      advance,
      setTimeout: (fire: () => void, delay: number) => {
        last += 1;
        timers.set(last, { at: now + delay, fire });
        return last;
      },
      clearTimeout: (id: number) => void timers.delete(id)
    };
  }
  type Serve = (url: string, signal?: AbortSignal | null) => Response | Promise<Response>;
  /** 收下请求、一直不答复：脚本中止它才结束。 */
  const unanswered = (signal?: AbortSignal | null) =>
    new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });

  /** 在沙箱里跑一份脚本：`fetch` 向 `serve` 取答复（`disconnect()` 之后断网），缓存是 {@link fakeCache}，时钟是 {@link fakeClock}。 */
  function run(
    script: string,
    {
      failing = () => false,
      serve = () => new Response(shellPage)
    }: { failing?: (url: string) => boolean; serve?: Serve } = {}
  ) {
    const handlers = new Map<string, (event: unknown) => void>();
    const stored = new Map<string, ReturnType<typeof fakeCache>>();
    const fetcher = vi.fn<(key: CacheKey, init?: RequestInit) => Promise<Response>>(async (key, init) =>
      serve(keyOf(key).url, init?.signal)
    );
    const open = async (name: string) => {
      const cache = stored.get(name) ?? fakeCache(failing);
      stored.set(name, cache);
      return cache;
    };
    const match = async (key: CacheKey, options?: MultiCacheQueryOptions) => {
      const searched = [...stored].filter(([name]) => name === (options?.cacheName ?? name));
      const found = await Promise.all(searched.map(([, cache]) => cache.match(key, options)));
      return found.find(Boolean);
    };
    const keys = async () => [...stored.keys()];
    const caches = { open, match, keys, delete: async (name: string) => stored.delete(name) };
    const self = {
      location: { origin, href: `${origin}/collaboration-sw.js` },
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler)
    };
    const { advance, setTimeout, clearTimeout } = fakeClock();
    runInNewContext(script, {
      self,
      caches,
      fetch: fetcher,
      Response,
      URL,
      AbortController,
      TransformStream,
      setTimeout,
      clearTimeout,
      console: { error: () => undefined }
    });
    const worker = Object.assign(new EventTarget(), {
      state: 'activated' as const,
      postMessage: vi.fn((data: unknown, ports: MessagePort[]) =>
        handlers.get('message')?.({
          data,
          ports,
          origin,
          source: { url: `${origin}/admin/` },
          waitUntil: () => undefined
        })
      )
    });
    /** 页面发出一次 GET，取回脚本的应答；脚本登记的后台写入也等完。 */
    const get = async (url: string, mode: RequestMode, headers: HeadersInit = {}) => {
      const respondWith = vi.fn<(answer: Promise<Response>) => void>();
      const waitUntil = vi.fn<(task: Promise<unknown>) => void>();
      const request = { url, mode, method: 'GET', headers: new Headers(headers) };
      handlers.get('fetch')?.({ request, respondWith, waitUntil });
      const answer = await respondWith.mock.calls[0][0];
      await Promise.all(waitUntil.mock.calls.map(([task]) => task));
      return answer;
    };
    return {
      worker,
      get,
      fetcher,
      disconnect: () => void fetcher.mockRejectedValue(new TypeError('Failed to fetch')),
      advance,
      stored: () => Object.fromEntries([...stored].map(([name, cache]) => [name, cache.urls().sort()]))
    };
  }
  /** 页面已加载的资源：接口请求与别的来源也在其中，页面交出的清单不筛。 */
  const resources = [
    `${origin}/admin/assets/app.js`,
    `${origin}/admin/collaboration-api/config`,
    'https://cdn.example/font.woff2'
  ];
  const page = (worker: Slots['active'], loaded = resources) => {
    stubBrowser({ active: worker });
    vi.stubGlobal('performance', { getEntriesByType: () => loaded.map(name => ({ name })) });
  };
  /** 不经页面直接交一条消息、取回应答：页面只等 30 秒，脚本可以做得更久。 */
  const send = (worker: ReturnType<typeof run>['worker'], version: string, urls: string[]) =>
    new Promise<{ ok: boolean }>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = event => {
        channel.port1.close();
        resolve(event.data);
      };
      worker.postMessage({ type: 'cache-shell', urls, version }, [channel.port2]);
    });
  /** 两份脚本与各自应用所在的目录。 */
  const scripts: [string, () => string, string][] = [
    ['README 的示例脚本', example, `${origin}/admin/`],
    ['包自带的脚本', () => read('../../public/collaboration-sw.js'), `${origin}/`]
  ];

  it('README 的示例脚本照约定应答：只缓存自己路径下的静态资源与外壳文档，换版本后只留新的一份', async () => {
    const { worker, stored } = run(example());
    page(worker);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    await expect(prepareOfflineShell('build-2')).resolves.toBe(true);
    expect(worker.postMessage.mock.calls[0][0]).toEqual({ type: 'cache-shell', urls: resources, version: 'build-1' });
    expect(stored()).toEqual({ 'admin-shell:build-2': [`${origin}/admin/`, `${origin}/admin/assets/app.js`] });
  });
  it.each(scripts)('%s：写不进缓存时应答失败，页面不必等到超时', async (_name, script) => {
    page(run(script()).worker);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    page(run(script(), { failing: () => true }).worker);
    await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
  });
  it.each(scripts)('%s：答复带 Vary 时，离线照样找得到预取的脚本', async (_name, script, base) => {
    // 预取的请求不带 Origin，页面加载模块脚本的请求带：按 Vary 比对就对不上
    const serve = (url: string) =>
      new Response(url === base ? shellPage : `body of ${url}`, { headers: { vary: 'Origin' } });
    const { worker, get, disconnect } = run(script(), { serve });
    page(worker, [`${base}assets/app.js`]);
    await prepareOfflineShell('build-1');
    disconnect();
    const answer = await get(`${base}assets/app.js`, 'cors', { origin });
    expect(await answer.text()).toBe(`body of ${base}assets/app.js`);
  });
  /** 某次发布的页面文档：入口是带哈希的模块脚本；注释掉的、旧浏览器用的与别的来源的脚本不参与比对。 */
  const documentOf = (release: string, note = '') =>
    `<!doctype html><!-- <script type="module" src="./assets/unused.js"></script> -->` +
    `<script nomodule src="./assets/legacy-${release}.js"></script>` +
    `<script type="module" src="https://cdn.example/stats.js"></script>` +
    `<script type="module" crossorigin src="./assets/app-${release}.js"></script>${note}`;
  /** 按发布提供页面文档与资源的服务器；`current` 随时可换。已不在的文件（`gone`）照不少服务器的配置答 200 和页面文档。 */
  const releases = (base: string, current: { document: string; gone?: string }) => (url: string) =>
    url === base || url === current.gone ?
      new Response(current.document, { headers: { 'content-type': 'text/html' } })
    : new Response(`body of ${url}`);

  it.each(scripts)('%s：发布之后旧页面再交一次，这一版缓存的页面文档不换成新的', async (_name, script, base) => {
    const current = { document: documentOf('v1') };
    const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
    page(worker, [`${base}assets/app-v1.js`]);
    await prepareOfflineShell('build-1');
    current.document = documentOf('v2');
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    disconnect();
    expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
  });
  it.each(scripts)(
    '%s：发布之后还没缓存过的旧页面来缓存，取到的文档与它的脚本配不上：应答失败，新版本的缓存留着、离线照常打开',
    async (_name, script, base) => {
      const { worker, get, disconnect } = run(script(), { serve: releases(base, { document: documentOf('v2') }) });
      page(worker, [`${base}assets/app-v2.js`]);
      await prepareOfflineShell('build-2');
      page(worker, [`${base}assets/app-v1.js`]);
      await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v2'));
      expect(await (await get(`${base}assets/app-v2.js`, 'cors')).text()).toBe(`body of ${base}assets/app-v2.js`);
    }
  );
  it.each(scripts)(
    '%s：发布还没铺开、取到的仍是上一版的文档时应答失败并留着上一版，铺开之后再来就换上新的',
    async (_name, script, base) => {
      const current = { document: documentOf('v1') };
      const { worker, get, fetcher, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell('build-1');
      page(worker, [`${base}assets/app-v2.js`]);
      await expect(prepareOfflineShell('build-2')).rejects.toThrow('离线页面缓存失败');
      current.document = documentOf('v2');
      await expect(prepareOfflineShell('build-2')).resolves.toBe(true);
      // 不用浏览器 HTTP 缓存里可能还没过期的上一版
      expect(fetcher).toHaveBeenCalledWith(base, expect.objectContaining({ cache: 'no-cache' }));
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v2'));
    }
  );
  it.each(scripts)(
    '%s：取到的页面一个模块脚本都没有（例如维护页）时，不换掉已存的文档',
    async (_name, script, base) => {
      const current = { document: documentOf('v1') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell('build-1');
      current.document = '<!doctype html><h1>维护中</h1>';
      await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
    }
  );
  it.each(scripts)(
    '%s：新版本第一次来缓存就取到维护页：应答失败、不留下这一版，上一版离线照常打开；维护结束之后再来就换上新的',
    async (_name, script, base) => {
      const current = { document: documentOf('v1') };
      const { worker, get, stored, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell('build-1');
      const before = stored();
      current.document = '<!doctype html><h1>维护中</h1><script src="./assets/countdown.js"></script>';
      page(worker, [`${base}assets/app-v2.js`]);
      await expect(prepareOfflineShell('build-2')).rejects.toThrow('离线页面缓存失败');
      expect(stored()).toEqual(before);
      current.document = documentOf('v2');
      await expect(prepareOfflineShell('build-2')).resolves.toBe(true);
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v2'));
    }
  );
  it.each(
    scripts.flatMap(([name, script, base]) =>
      [
        ['写在页面里的模块脚本', '<script type="module">import "./assets/app-v2.js"</script>'],
        ['别的来源上的模块脚本', '<script type="module" src="https://cdn.example/app-v2.js"></script>'],
        ['普通脚本', '<script defer src="./assets/app-v2.js"></script>']
      ].map(([entry, tag]) => [name, entry, script, base, tag] as const)
    )
  )('%s：入口换成%s的发布：照常换上新的文档，不当成维护页', async (_name, _entry, script, base, tag) => {
    const current = { document: documentOf('v1') };
    const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
    await expect(send(worker, 'app-one', [`${base}assets/app-v1.js`])).resolves.toEqual({ ok: true });
    current.document = `<!doctype html>${tag}`;
    // 还开着的旧页面再交一次：取到的是新版本的文档，旧版本留着
    if (!tag.includes('https:')) await expect(send(worker, 'app-one', [])).resolves.toEqual({ ok: true });
    const version = tag.includes(' src') && tag.includes('module') ? 'app-two' : appVersion();
    await expect(send(worker, version, [`${base}assets/app-v2.js`])).resolves.toEqual({ ok: true });
    disconnect();
    expect(await (await get(base, 'navigate')).text()).toBe(current.document);
  });
  it.each(scripts)(
    '%s：还开着的旧页面取到没有模块脚本的新文档：留着旧版本的文档，离线照常打开',
    async (_name, script, base) => {
      const current = { document: documentOf('v1') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      await send(worker, 'app-one', [`${base}assets/app-v1.js`]);
      current.document = '<!doctype html><script type="module">import "./assets/app-v2.js"</script>';
      await expect(send(worker, 'app-one', [])).resolves.toEqual({ ok: true });
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
    }
  );
  it.each(scripts)(
    '%s：写在脚本正文里的标签不算引用：地址拼不出来、文件没有部署都不影响存下新的文档',
    async (_name, script, base) => {
      const inline =
        "<script>document.write('<script src=\"//' + location.hostname + '/x.js\"><\\/script>');" +
        'window.X || document.write(\'<script src="assets/old.js"><\\/script>\')</script>';
      const current = { document: documentOf('v1', inline), gone: `${base}assets/old.js` };
      const { worker, get, fetcher, disconnect } = run(script(), { serve: releases(base, current) });
      await expect(send(worker, 'app-one', [`${base}assets/app-v1.js`])).resolves.toEqual({ ok: true });
      expect(fetcher).not.toHaveBeenCalledWith(current.gone, expect.anything());
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(current.document);
    }
  );
  it('示例与包自带的脚本认得的固定版本，就是页面上没有模块入口脚本时算出来的那一个', () => {
    for (const [, script] of scripts) expect(script()).toContain(`'${appVersion()}'`);
  });
  /** 入口是普通脚本的页面文档：一个模块脚本都没有，应用版本因此一直不变。 */
  const classicOf = (release: string) =>
    `<!doctype html><script type="application/json" src="./assets/data-${release}.js"></script>` +
    `<script defer src="./assets/app-${release}.js"></script>`;
  it.each(scripts)(
    '%s：入口是普通脚本（`<script defer src>`）的应用连发三版：版本标识一直不变，每次都换上新的文档',
    async (_name, script, base) => {
      const current = { document: '' };
      const { worker, get, fetcher, disconnect } = run(script(), { serve: releases(base, current) });
      for (const release of ['v1', 'v2', 'v3']) {
        current.document = classicOf(release);
        page(worker, [`${base}assets/app-${release}.js`]);
        await expect(prepareOfflineShell()).resolves.toBe(true);
      }
      // JSON 数据不是要执行的脚本，不跟着文档取
      expect(fetcher).not.toHaveBeenCalledWith(`${base}assets/data-v3.js`, expect.anything());
      expect(new Set(worker.postMessage.mock.calls.map(([data]) => (data as { version: string }).version)).size).toBe(
        1
      );
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(classicOf('v3'));
      expect(await (await get(`${base}assets/app-v3.js`, 'no-cors')).text()).toBe(`body of ${base}assets/app-v3.js`);
    }
  );
  it.each(scripts)(
    '%s：文档引用的普通脚本不在这一版里就随它一起取下来；取不到就留着已存的文档，一份都没有时应答失败',
    async (_name, script, base) => {
      const entry = `${base}assets/app-v2.js`;
      const current: { document: string; gone?: string } = { document: classicOf('v1') };
      const serve = releases(base, current);
      const { worker, get, disconnect } = run(script(), { serve });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell();
      Object.assign(current, { document: classicOf('v2'), gone: entry });
      const other = run(script(), { serve });
      await expect(send(other.worker, appVersion(), [`${base}assets/app-v1.js`])).resolves.toEqual({ ok: false });
      await expect(send(worker, appVersion(), [])).resolves.toEqual({ ok: true });
      delete current.gone;
      await expect(send(other.worker, appVersion(), [])).resolves.toEqual({ ok: true });
      disconnect();
      other.disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(classicOf('v1'));
      expect(await (await other.get(base, 'navigate')).text()).toBe(classicOf('v2'));
      expect(await (await other.get(entry, 'no-cors')).text()).toBe(`body of ${entry}`);
    }
  );
  it.each(scripts)(
    '%s：只改了样式的发布，脚本与版本都没变：新文档引用的样式表随它一起取下来；取不到就留着已存的文档',
    async (_name, script, base) => {
      const styled = (style: string) =>
        documentOf('v1', `<link href="./assets/${style}.css" rel="stylesheet" media="print">`);
      const current: { document: string; gone?: string } = { document: styled('blue') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`, `${base}assets/blue.css`]);
      await prepareOfflineShell('build-1');
      Object.assign(current, { document: styled('green'), gone: `${base}assets/green.css` });
      await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
      expect(await (await get(base, 'navigate')).text()).toBe(styled('green'));
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(styled('blue'));
      const online = run(script(), { serve: releases(base, current) });
      page(online.worker, [`${base}assets/app-v1.js`, `${base}assets/blue.css`]);
      delete current.gone;
      await prepareOfflineShell('build-1');
      online.disconnect();
      expect(await (await online.get(base, 'navigate')).text()).toBe(styled('green'));
      const sheet = await online.get(`${base}assets/green.css`, 'no-cors');
      expect(await sheet.text()).toBe(`body of ${base}assets/green.css`);
    }
  );
  it.each(scripts)(
    '%s：图标与字体取不到、或答的是页面文档（浏览器自己会请求 /favicon.ico，没有这个文件的应用答 200 和页面）：不算失败，离线照常打开',
    async (_name, script, base) => {
      const document = documentOf('v1');
      const answers: Record<string, Response> = {
        [`${base}favicon.ico`]: new Response(document, { headers: { 'content-type': 'text/html' } }),
        [`${base}assets/missing.woff2`]: new Response('', { status: 404 })
      };
      const serve = releases(base, { document });
      const { worker, get, disconnect, stored } = run(script(), { serve: url => answers[url] ?? serve(url) });
      page(worker, [`${base}assets/app-v1.js`, ...Object.keys(answers), `${base}assets/text.woff2`]);
      await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
      const kept = [base, `${base}assets/app-v1.js`, `${base}assets/text.woff2`];
      await vi.waitFor(() => expect(Object.values(stored())).toEqual([kept]));
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(document);
    }
  );
  it.each(scripts)(
    '%s：一个字体一直没有答复：文档与脚本存好就应答，后面的消息不等它；25 秒没有进展就放弃它，接着补别的字体',
    async (_name, script, base) => {
      const serve = releases(base, { document: documentOf('v1') });
      const stuck = `${base}assets/stuck.woff2`;
      const { worker, fetcher, stored, advance } = run(script(), {
        serve: (url, signal) => (url === stuck ? unanswered(signal) : serve(url))
      });
      const answers: unknown[] = [];
      const urls = [stuck, `${base}assets/text.woff2`, `${base}assets/app-v1.js`];
      for (const version of ['build-1', 'build-1']) void send(worker, version, urls).then(data => answers.push(data));
      await vi.waitFor(() => expect(answers).toEqual([{ ok: true }, { ok: true }]));
      // 一个一个补：没有答复的几个不会占满连接
      expect(fetcher).not.toHaveBeenCalledWith(`${base}assets/text.woff2`, expect.anything());
      const pending = () => fetcher.mock.calls.filter(([key, init]) => key === stuck && !init?.signal?.aborted).length;
      expect(pending()).toBe(2);
      await advance(25_000);
      expect(pending()).toBe(0);
      const kept = [base, `${base}assets/app-v1.js`, `${base}assets/text.woff2`];
      await vi.waitFor(() => expect(Object.values(stored())).toEqual([kept]));
    }
  );
  it.each(scripts)(
    '%s：先存脚本与文档，图标与字体排在后面；它们写不进缓存（如配额用完）也不算失败',
    async (_name, script, base) => {
      const { worker, fetcher, stored } = run(script(), {
        serve: releases(base, { document: documentOf('v1') }),
        failing: url => url.endsWith('.woff2')
      });
      const [font, entry] = [`${base}assets/text.woff2`, `${base}assets/app-v1.js`];
      page(worker, [font, entry]);
      await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
      await vi.waitFor(() => expect(fetcher.mock.calls.map(([key]) => key)).toEqual([entry, base, font]));
      expect(Object.values(stored())).toEqual([[base, entry]]);
    }
  );
  it.each(scripts)(
    '%s：一个脚本取不到时立即按失败应答，没有答复的那些请求随即中止，不再占着连接',
    async (_name, script, base) => {
      const [gone, stuck] = [`${base}assets/gone.js`, `${base}assets/stuck.js`];
      const serve = releases(base, { document: documentOf('v1'), gone });
      const { worker, fetcher } = run(script(), {
        serve: (url, signal) => (url === stuck ? unanswered(signal) : serve(url))
      });
      expect(await send(worker, 'build-1', [gone, stuck])).toEqual({ ok: false });
      expect(fetcher.mock.calls.find(([key]) => key === stuck)?.[1]?.signal?.aborted).toBe(true);
    }
  );
  it.each(scripts)('%s：脚本与 wasm 取不到就是失败，什么都不写', async (_name, script, base) => {
    for (const missing of ['chunk.js', 'sqlite3.wasm']) {
      const serve = releases(base, { document: documentOf('v1'), gone: `${base}assets/${missing}` });
      const { worker, stored } = run(script(), { serve });
      page(worker, [`${base}assets/app-v1.js`, `${base}assets/${missing}`]);
      await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
      expect(Object.values(stored()).flat()).toEqual([]);
    }
  });
  it.each(scripts)(
    '%s：有一个请求一直没有答复时，25 秒没有进展就按失败应答（早于页面的 30 秒），不挡住后面的消息',
    async (_name, script, base) => {
      const { worker, fetcher, advance } = run(script(), { serve: releases(base, { document: documentOf('v1') }) });
      page(worker, [`${base}assets/app-v1.js`]);
      fetcher.mockImplementationOnce((_key, init) => unanswered(init?.signal));
      const stuck = prepareOfflineShell('build-1').catch((error: Error) => error.message);
      const next = prepareOfflineShell('build-1');
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
      await advance(24_999);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(await stuck).toBe('离线页面缓存失败');
      await expect(next).resolves.toBe(true);
    }
  );
  it.each(scripts)(
    '%s：连接慢但每个请求都有答复：时限只算没有进展的时间，总共 80 秒也存得完，下次离线打得开',
    async (_name, script, base) => {
      const serve = releases(base, { document: documentOf('v1') });
      const queue: (() => void)[] = [];
      const { worker, get, advance, disconnect } = run(script(), {
        serve: (url, signal) =>
          Promise.race([unanswered(signal), new Promise<Response>(resolve => queue.push(() => resolve(serve(url))))])
      });
      const urls = ['app-v1.js', 'chunk.js', 'sqlite3.wasm'].map(name => `${base}assets/${name}`);
      const answers: unknown[] = [];
      void send(worker, 'build-1', urls).then(data => answers.push(data));
      let seconds = 0;
      while (!answers.length) {
        await flush();
        await advance(20_000);
        seconds += queue.length ? 20 : 0;
        queue.shift()?.();
        await flush();
      }
      expect(answers).toEqual([{ ok: true }]);
      expect(seconds).toBe(80);
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
    }
  );
  it.each(scripts)(
    '%s：一个大文件先来答复、内容再一段一段来：每一步都算进展；中途停住 25 秒才算失败',
    async (_name, script, base) => {
      const serve = releases(base, { document: documentOf('v1') });
      const wasm = `${base}assets/sqlite3.wasm`;
      for (const [parts, ok] of [
        [4, true],
        [2, false]
      ] as const) {
        const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
        const writer = writable.getWriter();
        const opened: (() => void)[] = [];
        const { worker, advance } = run(script(), {
          serve: (url, signal) => {
            if (url !== wasm) return serve(url);
            signal?.addEventListener('abort', () => void writer.abort(new DOMException('aborted', 'AbortError')));
            const answer = new Response(readable, { headers: { 'content-type': 'application/wasm' } });
            return Promise.race([
              unanswered(signal),
              new Promise<Response>(resolve => opened.push(() => resolve(answer)))
            ]);
          }
        });
        const answers: unknown[] = [];
        void send(worker, 'build-1', [`${base}assets/app-v1.js`, wasm]).then(data => answers.push(data));
        await vi.waitFor(() => expect(opened).toHaveLength(1));
        await advance(20_000);
        opened[0]();
        await flush();
        for (let part = 0; part < parts; part++) {
          await advance(20_000);
          // 已经中止时写不进，由下面的应答断言
          await writer.write(new Uint8Array([part])).catch(() => undefined);
          await flush();
        }
        if (ok) await writer.close().catch(() => undefined);
        else await advance(25_000);
        await vi.waitFor(() => expect(answers).toEqual([{ ok }]));
      }
    }
  );
  it('包自带的脚本：新一代还在存的时候，别的标签页按请求取到的资源写进已经完整的那一代：这次没存成、删掉新一代时不丢', async () => {
    const [[, script, base]] = scripts.slice(1);
    const { worker, get, fetcher, stored, advance } = run(script(), {
      serve: releases(base, { document: documentOf('v1') })
    });
    page(worker, [`${base}assets/app-v1.js`]);
    await prepareOfflineShell('build-1');
    fetcher.mockClear();
    fetcher.mockImplementationOnce((_key, init) => unanswered(init?.signal));
    const filling = send(worker, 'build-2', [`${base}assets/app-v2.js`]);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    expect(Object.keys(stored())).toContain('admin-collaboration-shell-v4:build-2');
    await get(`${base}assets/later-v1.js`, 'cors');
    await advance(25_000);
    expect(await filling).toEqual({ ok: false });
    expect(stored()).toEqual({
      'admin-collaboration-shell-v4:build-1': [base, `${base}assets/app-v1.js`, `${base}assets/later-v1.js`]
    });
  });
  it('包自带的脚本：按请求取的大文件还没读完，新一代就存完、旧的删掉了：读完之后写进新的那一代', async () => {
    const [[, script, base]] = scripts.slice(1);
    const wasm = `${base}sqlite-wasm/wa-sqlite-async.wasm`;
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const current = { document: documentOf('v1') };
    const serve = releases(base, current);
    const { worker, get, stored } = run(script(), {
      serve: url =>
        url === wasm ? new Response(readable, { headers: { 'content-type': 'application/wasm' } }) : serve(url)
    });
    await send(worker, 'build-1', [`${base}assets/app-v1.js`]);
    const loading = get(wasm, 'cors');
    await flush();
    current.document = documentOf('v2');
    expect(await send(worker, 'build-2', [`${base}assets/app-v2.js`])).toEqual({ ok: true });
    await writable.close();
    await loading;
    expect(stored()).toEqual({ 'admin-collaboration-shell-v4:build-2': [base, `${base}assets/app-v2.js`, wasm] });
  });
  it('包自带的脚本：旧页面没存成时不留下它那一代，之后按请求缓存的资源仍写进完整的那一代', async () => {
    const [[, script, base]] = scripts.slice(1);
    const { worker, get, stored } = run(script(), { serve: releases(base, { document: documentOf('v2') }) });
    page(worker, [`${base}assets/app-v2.js`]);
    await prepareOfflineShell('build-2');
    page(worker, [`${base}assets/app-v1.js`]);
    await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
    await get(`${base}assets/later-v2.js`, 'cors');
    expect(stored()).toEqual({
      'admin-collaboration-shell-v4:build-2': [base, `${base}assets/app-v2.js`, `${base}assets/later-v2.js`]
    });
  });
  it.each(scripts)(
    '%s：发布之后旧脚本已不在、服务器答的是 200 和页面文档：旧页面再交一次时应答失败，已缓存的脚本不被换掉',
    async (_name, script, base) => {
      const current: { document: string; gone?: string } = { document: documentOf('v1') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      const entry = `${base}assets/app-v1.js`;
      page(worker, [entry]);
      await prepareOfflineShell('build-1');
      Object.assign(current, { document: documentOf('v2'), gone: entry });
      await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
      expect(await (await get(entry, 'cors')).text()).toBe(`body of ${entry}`);
    }
  );
  it.each(scripts)(
    '%s：发布正在铺开、新页面的脚本答的是 200 和页面文档：应答失败，上一版留着、离线照常打开',
    async (_name, script, base) => {
      const current: { document: string; gone?: string } = { document: documentOf('v1') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell('build-1');
      Object.assign(current, { document: documentOf('v2'), gone: `${base}assets/app-v2.js` });
      page(worker, [`${base}assets/app-v2.js`]);
      await expect(prepareOfflineShell('build-2')).rejects.toThrow('离线页面缓存失败');
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
    }
  );
  it.each(scripts)(
    '%s：发布之后第一次打开只取到页面文档就断了网：离线打开的仍是上一版',
    async (_name, script, base) => {
      const current = { document: documentOf('v1') };
      const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
      page(worker, [`${base}assets/app-v1.js`]);
      await prepareOfflineShell('build-1');
      current.document = documentOf('v2');
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v2'));
      disconnect();
      expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v1'));
    }
  );
  it.each(
    scripts.flatMap(([name, script, base]) => [
      [name, '旧页面先到', script, base, ['v1', 'v2']] as const,
      [name, '新页面先到', script, base, ['v2', 'v1']] as const
    ])
  )('%s：两个版本的页面同时交来（%s），新版本的缓存留着、离线照常打开', async (_name, _order, script, base, order) => {
    const current = { document: documentOf('v1') };
    const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
    page(worker, [`${base}assets/app-v1.js`]);
    await prepareOfflineShell('v1');
    current.document = documentOf('v2');
    const answers = await Promise.all(order.map(version => send(worker, version, [`${base}assets/app-${version}.js`])));
    expect(answers[order.indexOf('v2')]).toEqual({ ok: true });
    disconnect();
    expect(await (await get(base, 'navigate')).text()).toBe(documentOf('v2'));
    expect(await (await get(`${base}assets/app-v2.js`, 'cors')).text()).toBe(`body of ${base}assets/app-v2.js`);
  });
  it.each(scripts)('%s：页面文档带 <base href> 时，脚本的地址按它解析', async (_name, script, base) => {
    const document =
      `<!doctype html><!-- <base href="https://cdn.example/"> --><base target="_self" href="./assets/">` +
      `<script type="module" src="main.js"></script>`;
    const { worker, get, disconnect } = run(script(), { serve: releases(base, { document }) });
    page(worker, [`${base}assets/main.js`]);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    disconnect();
    expect(await (await get(base, 'navigate')).text()).toBe(document);
  });
  it.each(scripts)('%s：入口脚本没变、只换了页面文档的发布，下次打开就换上新的', async (_name, script, base) => {
    const current = { document: documentOf('v1') };
    const { worker, get, disconnect } = run(script(), { serve: releases(base, current) });
    page(worker, [`${base}assets/app-v1.js`]);
    await prepareOfflineShell('build-1');
    current.document = documentOf('v1', '<p>新的说明</p>');
    await prepareOfflineShell('build-1');
    disconnect();
    expect(await (await get(base, 'navigate')).text()).toContain('新的说明');
  });
  it('包自带的脚本：答复带 Vary 时，联网又取到的资源换掉预取的那一份，离线回放新的', async () => {
    let body = 'old';
    const serve = (url: string) =>
      new Response(url === `${origin}/` ? shellPage : body, { headers: { vary: 'Origin' } });
    const { worker, get, disconnect } = run(read('../../public/collaboration-sw.js'), { serve });
    const wasm = `${origin}/sqlite-wasm/wa-sqlite-async.wasm`;
    page(worker, [wasm]);
    await prepareOfflineShell('build-1');
    body = 'new';
    await get(wasm, 'cors', { origin });
    disconnect();
    expect(await (await get(wasm, 'cors', { origin })).text()).toBe('new');
  });
  it('README 的示例脚本：页面文档的地址有跳转时，存下的答复不带跳转标记（浏览器不收带标记的答复来应答导航）', async () => {
    const serve = (url: string) => marked(new Response(shellPage), url.endsWith('/'));
    const { worker, get, disconnect } = run(example(), { serve });
    page(worker);
    await prepareOfflineShell('build-1');
    disconnect();
    const answer = await get(`${origin}/admin/my-changes`, 'navigate');
    expect(answer.redirected).toBe(false);
    expect(await answer.text()).toBe(shellPage);
  });
  it('README 的示例脚本：页面文档取不到（如 500）时应答失败，不把错误页存成外壳', async () => {
    const serve = (url: string) => new Response('', { status: url.endsWith('/') ? 500 : 200 });
    const { worker, stored } = run(example(), { serve });
    page(worker);
    await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
    expect(Object.values(stored()).flat()).not.toContain(`${origin}/admin/`);
  });
});
