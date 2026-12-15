/**
 * 用户端离线外壳的注册（ADMIN-US-283 AC#4～AC#6、AC#13）：Service Worker 是 `public/storefront-sw.js`，scope 是用户端所在的目录
 * （页面的 base），比管理端外壳的 scope（站点根 `/`）窄；不复用协作包的 `prepareOfflineShell()`。
 */

/**
 * 资源计时缓冲的条数：交给外壳的清单取自资源计时，浏览器默认只留 250 条，满了之后的请求不再记录、因而漏缓存。
 * 本模块随首屏载入，载入时即调大。
 */
const resourceTimingBuffer = 2000;
if (typeof performance !== 'undefined' && typeof performance.setResourceTimingBufferSize === 'function')
  performance.setResourceTimingBufferSize(resourceTimingBuffer);

/**
 * 应用版本：页面上模块入口脚本的地址合在一起取摘要（构建产物的入口带内容哈希），发布新版本即得到新的版本标识。
 *
 * @param page - 页面文档
 * @returns 版本标识：字母、数字与连字符
 */
export function storefrontVersion(page: Pick<Document, 'querySelectorAll'> = document): string {
  const sources = [...page.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(s => s.src);
  // FNV-1a 32 位：只用来区分版本，不作安全用途
  let hash = 0x811c9dc5;
  for (const char of sources.sort().join('|')) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `storefront-${hash.toString(16).padStart(8, '0')}`;
}

/**
 * 外壳的注册位置：脚本与 scope 都按页面的 base 解析，用户端部署在哪个目录，外壳就只管那个目录。
 *
 * @param baseURI - 页面的 base（`document.baseURI`）
 * @returns 脚本地址与 scope（以 `/` 结尾的路径）
 */
export function shellRegistration(baseURI: string): { readonly script: string; readonly scope: string } {
  const base = new URL('./', baseURI);
  return { script: new URL('storefront-sw.js', base).href, scope: base.pathname };
}

function activation(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      worker.removeEventListener('statechange', settle);
      if (worker.state === 'activated') resolve();
      else reject(new Error('The storefront offline shell did not activate.'));
    };
    worker.addEventListener('statechange', settle);
    settle();
  });
}

function cacheShell(worker: ServiceWorker, version: string, urls: readonly string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('Caching the storefront shell timed out.'));
    }, 30000);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      if ((event.data as { ok?: boolean } | null)?.ok) resolve();
      else reject(new Error('Caching the storefront shell failed.'));
    };
    worker.postMessage({ type: 'cache-shell', urls, version }, [channel.port2]);
  });
}

/**
 * 注册离线外壳并把页面已经加载的静态资源交给它缓存：之后离线也能打开页面。
 *
 * @returns 是否交给外壳缓存了：离线或浏览器不支持 Service Worker 时不注册、交回 false
 */
export async function prepareStorefrontShell(): Promise<boolean> {
  if (!navigator.onLine || !('serviceWorker' in navigator)) return false;
  const { script, scope } = shellRegistration(document.baseURI);
  const registration = await navigator.serviceWorker.register(script, { scope });
  const worker = registration.active ?? registration.installing ?? registration.waiting;
  if (!worker) throw new Error('The storefront offline shell has no worker.');
  await activation(worker);
  const resources = performance.getEntriesByType('resource').map(entry => entry.name);
  await cacheShell(worker, storefrontVersion(), resources);
  return true;
}
