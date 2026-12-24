/**
 * 离线外壳（ADMIN-US-237，D-25 改写）：站点根范围，应答三类导航——工作台路由（站点根与路由清单里的段，含
 * `/dashboard`、`/search`）、本机数据子树 `/local/…`，以及旧地址 `/s`、`/s/…`、
 * `/collaboration`（由客户端重定向），共用一份外壳文档、一个固定的缓存键；登录页与其他地址不应答。
 * 资源只缓存同源、不带查询参数、在管理端产物位置上的静态资源，协作接口、其他业务请求与同源子路径下另一个应用的资源不经缓存。
 *
 * 缓存按应用版本分代（ADMIN-US-239 AC#12）：页面交来的版本标识决定写进哪一代（`<前缀>:<版本>`），新一代预取完成后删去其余各代；
 * 按请求缓存的资源写进最新的一代（`caches.keys()` 按创建顺序排列，最后一个以前缀开头的就是最新的），离线时从新到旧逐代查找。
 * 外壳文档只在它引用的脚本都缓存好之后才换（`cacheDocument()`），导航取到的不存：发布之后第一次打开只取到文档就断了网时，离线仍是上一版。
 */
const PREFIX = 'admin-collaboration-shell-v4';
/** 还没有页面交来版本时的一代。 */
const INITIAL = `${PREFIX}:initial`;
const shell = new URL('/', self.location.origin).href;
/** 查缓存只比地址：服务器给资源加 `Vary: Origin` 时，预取的请求与页面加载模块脚本的请求对不上，离线就找不到。 */
const byAddress = { ignoreVary: true };
const generation = name => name.startsWith(`${PREFIX}:`);
/** 已有的各代，从新到旧；一代都没有时是 {@link INITIAL}。 */
async function generations() {
  const names = (await caches.keys()).filter(generation).reverse();
  return names.length ? names : [INITIAL];
}
/** 页面交来的版本标识：字母、数字、下划线与连字符，至多 64 个字符；不合格时不分代，写进最新的一代。 */
const versionOf = value =>
  typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? `${PREFIX}:${value}` : undefined;
/**
 * 工作台路由的第一级段：与 client/space-directory.ts 的路由清单一致（单测逐段核对），外加工作台页面的地址与三端登记进工作台的页面
 * （client/order-page-entry.ts 的订单页）。
 */
const workbenchSegments = [
  'entities',
  'my-changes',
  'pulls',
  'pull',
  'branches',
  'history',
  'audit',
  'notifications',
  'members',
  'invite',
  'invitations',
  'protection',
  'dashboard',
  'search',
  'usage',
  'orders'
];
const under = (pathname, root) => pathname === root || pathname.startsWith(`${root}/`);
const navigable = url =>
  url.pathname === '/' ||
  workbenchSegments.includes(url.pathname.split('/')[1]) ||
  under(url.pathname, '/local') ||
  under(url.pathname, '/s') ||
  url.pathname === '/collaboration';
/**
 * 管理端产物里放静态资源的目录：Angular 的产物在站点根与 `sqlite-wasm/`、`media/` 下，React 与 Vue（Vite）的在 `assets/` 下。
 * 同源部署时另一个应用（用户端，ADMIN-US-283 AC#13）放在一个子路径下（例如 `/shop/`），它的资源不在这些位置：外壳不拦截、
 * 不缓存、离线也不回放，交给那个应用自己的外壳。子路径因此不能与这几个目录同名。
 */
const assetDirectories = ['assets', 'sqlite-wasm', 'media'];
const ownLocation = pathname => {
  const [first, ...rest] = pathname.slice(1).split('/');
  return rest.length === 0 || assetDirectories.includes(first);
};
const asset = url =>
  url.origin === self.location.origin &&
  !url.pathname.startsWith('/collaboration-api') &&
  ownLocation(url.pathname) &&
  /\.(js|css|woff2?|wasm|ico)$/.test(url.pathname) &&
  !url.search;
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  // 升版后清掉旧版的外壳缓存（旧范围 /collaboration 时期的 v1、空间子树时期的 v2、不分代的 v3）
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(name => name.startsWith('admin-collaboration-shell') && !generation(name))
          .map(name => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});
/** 只信任带字符串 url 的同源客户端；MessagePort、ServiceWorker 等来源没有 url，一律忽略。 */
const fromOwnOrigin = source => {
  if (!source || typeof source.url !== 'string') return false;
  try {
    return new URL(source.url).origin === self.location.origin;
  } catch {
    return false;
  }
};
/** 能存的资源答复：不少服务器对不存在的文件答 200 和页面文档，按脚本存下它，离线打开就是空白的。 */
const storable = response => response.ok && !/^text\/html\b/i.test(response.headers.get('content-type') ?? '');
/** 取清单里的资源存进这一代：都取到了才开始写。各自读完内容再等别的，没读的答复会占住连接。 */
async function cacheAssets(cache, urls) {
  const answers = await Promise.all(
    urls.map(async url => {
      const response = await fetch(url);
      if (!storable(response)) throw new Error(`${url}: ${response.status} is not the asset`);
      return [url, new Response(await response.blob(), response)];
    })
  );
  await Promise.all(answers.map(([url, response]) => cache.put(url, response)));
}
/** 文档里的模块脚本，只取归本外壳缓存的；地址按文档的 `<base href>` 解析，注释掉的不算。 */
const moduleScripts = html => {
  const text = html.replace(/<!--[\s\S]*?-->/g, '');
  const base = new URL(/<base\b[^>]*?\shref=["']?([^"'\s>]+)/i.exec(text)?.[1] ?? '', shell);
  return [...text.matchAll(/<script\b[^>]*>/gi)]
    .filter(([tag]) => /\stype=["']?module\b/i.test(tag))
    .map(([tag]) => /\ssrc=["']?([^"'\s>]+)/i.exec(tag)?.[1])
    .filter(Boolean)
    .map(src => new URL(src, base))
    .filter(asset)
    .map(url => url.href);
};
/**
 * 取外壳文档存进这一代。它引用的模块脚本都在这一代里才存：发布前后交错时（还开着的旧页面交来清单，或服务器还没全部换完）取到的是另一版
 * 的文档，与这一代的脚本配不上，离线打开是空白的。配不上时留着已存的那份；一份都没有就报失败，别的各代也就不删。
 */
async function cacheDocument(cache) {
  const response = await fetch(shell, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${shell}: ${response.status}`);
  const scripts = moduleScripts(await response.clone().text());
  const found = await Promise.all(scripts.map(url => cache.match(url, byAddress)));
  // 重新包一份再存：地址有跳转时，浏览器不肯用跳转得到的答复打开页面
  if (found.every(Boolean)) return cache.put(shell, new Response(response.body, response));
  if (!(await cache.match(shell, byAddress))) throw new Error('The page document belongs to another release');
}
/** 预取页面交来的资源与外壳文档，完成后删去其余各代，缓存不随发布无限增长。 */
async function cacheShell({ urls, version }) {
  const wanted =
    Array.isArray(urls) ?
      urls
        .filter(value => typeof value === 'string')
        .map(value => new URL(value, self.location.origin))
        .filter(asset)
        .map(url => url.href)
    : [];
  const name = versionOf(version) ?? (await generations())[0];
  const cache = await caches.open(name);
  await cacheAssets(cache, [...new Set(wanted)]);
  await cacheDocument(cache);
  const stale = (await caches.keys()).filter(other => generation(other) && other !== name);
  await Promise.all(stale.map(other => caches.delete(other)));
}
/** 上一条消息的处理。一条做完再做下一条：新旧两个版本的页面同时交来时，交错着做会互相删掉对方那一代，两边都答成功、缓存却没了。 */
let turn = Promise.resolve();
self.addEventListener('message', event => {
  if (event.origin !== self.location.origin || event.data?.type !== 'cache-shell' || !fromOwnOrigin(event.source))
    return;
  const answer = ok => event.ports[0]?.postMessage({ ok });
  turn = turn
    .then(() => cacheShell(event.data))
    .then(
      () => answer(true),
      () => answer(false)
    );
  event.waitUntil(turn);
});
/**
 * 网络优先：只有网络失败才回放缓存。资源顺带写进缓存，交给 waitUntil 在后台完成——
 * 打不开缓存或写入失败（如配额超限）不能把已经成功的网络响应变成错误。外壳文档不在这里存。
 */
async function networkFirst(event, key) {
  let response;
  try {
    response = await fetch(event.request);
  } catch (error) {
    for (const name of await generations()) {
      const cached = await (await caches.open(name)).match(key, byAddress);
      if (cached) return cached;
    }
    throw error;
  }
  if (key !== shell && storable(response)) {
    // 先同步克隆：页面开始读取响应体后再克隆会失败
    const copy = response.clone();
    event.waitUntil(
      generations()
        .then(([latest]) => caches.open(latest))
        .then(cache => cache.put(key, copy))
    );
  }
  return response;
}
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const navigation = event.request.mode === 'navigate' && url.origin === self.location.origin && navigable(url);
  if (!navigation && !asset(url)) return;
  // 与预取一样以地址为键：以请求为键时，带 Vary 的资源会另存一份，离线回放的是预取的旧的那份
  event.respondWith(networkFirst(event, navigation ? shell : url.href));
});
