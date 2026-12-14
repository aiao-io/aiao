/**
 * 离线外壳（ADMIN-US-237，D-25 改写）：站点根范围，应答三类导航——工作台路由（站点根与路由清单里的段，含
 * `/dashboard`、`/search`）、本机数据子树 `/local/…`，以及旧地址 `/s`、`/s/…`、
 * `/collaboration`（由客户端重定向），共用一份外壳文档、一个固定的缓存键；登录页与其他地址不应答。
 * 资源只缓存同源、不带查询参数、在管理端产物位置上的静态资源，协作接口、其他业务请求与同源子路径下另一个应用的资源不经缓存。
 *
 * 缓存按应用版本分代（ADMIN-US-239 AC#12）：页面交来的版本标识决定写进哪一代（`<前缀>:<版本>`），新一代预取完成后删去其余各代；
 * 按请求缓存的资源写进最新的一代（`caches.keys()` 按创建顺序排列，最后一个以前缀开头的就是最新的），离线时从新到旧逐代查找。
 */
const PREFIX = 'admin-collaboration-shell-v4';
/** 还没有页面交来版本时的一代。 */
const INITIAL = `${PREFIX}:initial`;
const shell = new URL('/', self.location.origin).href;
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
self.addEventListener('message', event => {
  if (event.origin !== self.location.origin || event.data?.type !== 'cache-shell' || !fromOwnOrigin(event.source))
    return;
  event.waitUntil(
    (async () => {
      try {
        // 解析放在 try 内：无法解析的条目（如 'http://'）也应答失败，页面不必等到超时
        const urls =
          Array.isArray(event.data.urls) ?
            event.data.urls
              .filter(value => typeof value === 'string')
              .map(value => new URL(value, self.location.origin))
              .filter(asset)
              .map(url => url.href)
          : [];
        const name = versionOf(event.data.version) ?? (await generations())[0];
        const cache = await caches.open(name);
        await cache.addAll([...new Set([shell, ...urls])]);
        // 新一代预取完成后删去其余各代，缓存不随发布无限增长
        const stale = (await caches.keys()).filter(other => generation(other) && other !== name);
        await Promise.all(stale.map(other => caches.delete(other)));
        event.ports[0]?.postMessage({ ok: true });
      } catch {
        event.ports[0]?.postMessage({ ok: false });
      }
    })()
  );
});
/**
 * 网络优先：只有网络失败才回放缓存。写缓存是附带动作，交给 waitUntil 在后台完成——
 * 打不开缓存或写入失败（如配额超限）不能把已经成功的网络响应变成错误。
 */
async function networkFirst(event, key) {
  let response;
  try {
    response = await fetch(event.request);
  } catch (error) {
    for (const name of await generations()) {
      const cached = await (await caches.open(name)).match(key);
      if (cached) return cached;
    }
    throw error;
  }
  if (response.ok) {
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
  event.respondWith(networkFirst(event, navigation ? shell : event.request));
});
