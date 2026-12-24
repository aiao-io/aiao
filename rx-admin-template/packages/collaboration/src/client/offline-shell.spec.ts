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

  it('首次接管期间才加载完的脚本在返回就绪前补进同一代缓存，只补缺少的脚本', async () => {
    const { worker } = fakeWorker();
    stubBrowser({ active: worker });
    const entries = [{ name: 'https://app.example/main.js' }];
    vi.stubGlobal('performance', { getEntriesByType: () => entries });
    worker.postMessage.mockImplementationOnce((_, ports) => {
      entries.push({ name: 'https://app.example/sync.js' }, { name: 'https://app.example/sync.js' });
      entries.push({ name: 'https://app.example/collaboration-api/config' });
      ports[0].postMessage({ ok: true });
    });
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    expect(worker.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: 'cache-shell', urls: ['https://app.example/main.js'], version: 'build-1' },
      { type: 'cache-shell', urls: ['https://app.example/sync.js'], version: 'build-1' }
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
  /** 在沙箱里跑一份脚本，浏览器的 Cache 换成「缓存名 → 地址」；`failing` 时一律写不进。 */
  function run(script: string, failing = false) {
    const handlers = new Map<string, (event: unknown) => void>();
    const stored = new Map<string, Set<string>>();
    const open = async (name: string) => {
      const urls = stored.get(name) ?? new Set<string>();
      stored.set(name, urls);
      const addAll = async (added: string[]) => {
        if (failing) throw new Error('quota');
        added.forEach(url => urls.add(url));
      };
      return { addAll };
    };
    const caches = { open, keys: async () => [...stored.keys()], delete: async (name: string) => stored.delete(name) };
    const self = {
      location: { origin },
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler)
    };
    runInNewContext(script, { self, caches, URL, console: { error: () => undefined } });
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
    return { worker, stored: () => Object.fromEntries([...stored].map(([name, urls]) => [name, [...urls]])) };
  }
  /** 页面已加载的资源：接口请求与别的来源也在其中，页面交出的清单不筛。 */
  const resources = [
    `${origin}/admin/assets/app.js`,
    `${origin}/admin/collaboration-api/config`,
    'https://cdn.example/font.woff2'
  ];
  const page = (worker: Slots['active']) => {
    stubBrowser({ active: worker });
    vi.stubGlobal('performance', { getEntriesByType: () => resources.map(name => ({ name })) });
  };

  it('README 的示例脚本照约定应答：只缓存自己路径下的静态资源与外壳文档，换版本后只留新的一份', async () => {
    const { worker, stored } = run(example());
    page(worker);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    await expect(prepareOfflineShell('build-2')).resolves.toBe(true);
    expect(worker.postMessage.mock.calls[0][0]).toEqual({ type: 'cache-shell', urls: resources, version: 'build-1' });
    expect(stored()).toEqual({ 'admin-shell:build-2': [`${origin}/admin/`, `${origin}/admin/assets/app.js`] });
  });
  it.each([
    ['README 的示例脚本', example],
    ['包自带的脚本', () => read('../../public/collaboration-sw.js')]
  ])('%s：写不进缓存时应答失败，页面不必等到超时', async (_name, script) => {
    page(run(script()).worker);
    await expect(prepareOfflineShell('build-1')).resolves.toBe(true);
    page(run(script(), true).worker);
    await expect(prepareOfflineShell('build-1')).rejects.toThrow('离线页面缓存失败');
  });
});
