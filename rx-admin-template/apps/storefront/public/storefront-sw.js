/**
 * 用户端的离线外壳（ADMIN-US-283 AC#4～AC#6、AC#13）：完成过一次打开之后，离线也能打开页面、读本机库里的内容。
 *
 * 与管理端的外壳（协作包 `public/collaboration-sw.js`，scope 是站点根 `/`）分开：
 * - scope 是用户端自己所在的目录（注册时按页面的 base 给出，同源部署时例如 `/shop/`），只应答这个目录下的地址，
 *   管理端的地址不归它；管理端外壳的导航回退也只认工作台的路由，用户端的地址不会打开管理端的外壳；
 * - 缓存前缀 `storefront-shell-v1` 与管理端的 `admin-collaboration-shell-*` 不同，两边清旧缓存时互不删除对方的。
 *
 * 只缓存外壳文档与 scope 之内的静态资源（不带查询参数的 js、css、字体、wasm、图标）；公开配置、Supabase 的请求与其他业务请求
 * 不经缓存。网络优先：只有网络失败才回放缓存。缓存按应用版本分代：页面交来的版本标识决定写进哪一代（`<前缀>:<版本>`），
 * 新一代预取完成后删去本前缀的其余各代。
 */
const PREFIX = 'storefront-shell-v1';
const INITIAL = `${PREFIX}:initial`;
const scope = new URL(self.registration.scope);
/** 外壳文档：scope 本身（用户端只有一个页面）。 */
const shell = scope.href;
const generation = name => name.startsWith(`${PREFIX}:`);
async function generations() {
  const names = (await caches.keys()).filter(generation).reverse();
  return names.length ? names : [INITIAL];
}
const versionOf = value =>
  typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? `${PREFIX}:${value}` : undefined;
const inScope = url => url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
const viteModule = path =>
  path === '/@vite/client' || (path.startsWith('/@fs/') && path.endsWith('/vite/dist/client/env.mjs'));
const asset = url =>
  inScope(url) && !url.search && (/\.(js|css|woff2?|wasm|ico)$/.test(url.pathname) || viteModule(url.pathname));
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  // 只清自己前缀下不分代的旧缓存，不碰管理端的
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter(name => name.startsWith('storefront-shell') && !generation(name)).map(name => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});
const fromOwnScope = source => {
  if (!source || typeof source.url !== 'string') return false;
  try {
    return inScope(new URL(source.url));
  } catch {
    return false;
  }
};
self.addEventListener('message', event => {
  if (event.origin !== scope.origin || event.data?.type !== 'cache-shell' || !fromOwnScope(event.source)) return;
  event.waitUntil(
    (async () => {
      try {
        const urls =
          Array.isArray(event.data.urls) ?
            event.data.urls
              .filter(value => typeof value === 'string')
              .map(value => new URL(value, scope))
              .filter(asset)
              .map(url => url.href)
          : [];
        const name = versionOf(event.data.version) ?? (await generations())[0];
        const cache = await caches.open(name);
        const keys = [...new Set([shell, ...urls])];
        const cached = await Promise.all(keys.map(key => cache.match(key)));
        const missing = keys.filter((_, index) => !cached[index]);
        if (missing.length) await cache.addAll(missing);
        const stale = (await caches.keys()).filter(other => generation(other) && other !== name);
        await Promise.all(stale.map(other => caches.delete(other)));
        event.ports[0]?.postMessage({ ok: true });
      } catch {
        event.ports[0]?.postMessage({ ok: false });
      }
    })()
  );
});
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
  const navigation = event.request.mode === 'navigate' && inScope(url);
  if (!navigation && !asset(url)) return;
  // 与 addAll 的 URL 键一致，避免预取与模块加载的 Origin 不同导致 Vary 匹配失败。
  event.respondWith(networkFirst(event, navigation ? shell : url.href));
});
