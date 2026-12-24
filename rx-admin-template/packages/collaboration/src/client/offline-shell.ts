/**
 * 离线外壳的脚本地址与注册范围。脚本可以是包自带的 `public/collaboration-sw.js`，也可以是使用方自己的；自己的脚本必须应答
 * `cache-shell` 消息，不应答时协作页面一直报离线缓存失败。
 *
 * @remarks
 * 脚本激活之后，页面把已加载的资源交给它缓存：
 *
 * - 消息：`{ type: 'cache-shell', urls: string[], version: string }`。`urls` 是资源的完整地址，不重复，也没有筛过：接口请求与别的
 *   来源都在其中，要自己挑；页面文档不在其中，要自己加上。`version` 是应用版本（字母、数字与连字符），按页面上
 *   `<script type="module" src>` 的地址算，换了入口脚本就变；入口不是这种脚本时一直不变，要自己区分版本。
 * - 应答：都写进缓存之后，从随消息转移的端口发回 `{ ok: true }`（`event.ports[0].postMessage({ ok: true })`）；取不到或写不进时发回
 *   `{ ok: false }`。
 * - 时限：每条消息 30 秒，到时没有应答按失败处理。自己取资源也要设时限，短于 30 秒：一个没有答复的请求会挡住后面所有的消息。
 * - 次数：打开一次协作页面会收到不止一条，版本相同，有的只带后来加载的脚本。因此往这一版的缓存里加，不要先清空它。
 * - 先后：一条做完再做下一条；新旧两个版本的页面同时发来时，交错着做会互相删掉对方的缓存。
 * - 资源：都取到了才写；`content-type` 是 `text/html` 的按取不到处理（不少服务器对不存在的文件答 200 和页面文档）。图标与字体取不到的
 *   跳过，不算失败：浏览器会自己请求 `/favicon.ico`，它也在 `urls` 里，应用未必有这个文件。
 * - 页面文档：每次都取，它引用的模块脚本（相对地址按文档的 `<base href>` 解析）都在这一版的缓存里才存；发布前后取到的可能是另一版的
 *   文档。一份都没存下时应答失败，也不要删别的版本。平时打开页面取到的文档不要存，它的脚本可能还没取到。一个模块脚本都没有的多半是
 *   维护页，不要拿它换掉已存的。
 * - 样式表：只改了样式的发布，脚本与版本都没变。新文档引用的样式表不在缓存里就一起取下来，取不到就留着已存的文档。
 * - 查找：离线时查缓存带上 `ignoreVary`，否则服务器给脚本加了 `Vary: Origin` 时找不到。
 *
 * 失败时协作页面显示「离线页面缓存失败：离线时可能打不开页面，在线使用不受影响」，这一版没有成功过时
 * `data-offline-ready` 是 `false`；下次打开协作页面再试。最小示例见包的 README「用自己的离线脚本」。
 */
export interface OfflineShellLocation {
  /** Service Worker 脚本的地址；浏览器要求它在 `scope` 之上或同一级，除非服务器另发 `Service-Worker-Allowed` */
  readonly script: string;
  /** 注册范围：只有这个路径之下的页面由它应答 */
  readonly scope: string;
}

/**
 * 站点根范围（ADMIN-US-237）：Service Worker 只应答空间地址与本机数据的路由（见 `collaboration-sw.js`），
 * 其余地址照常走网络。旧版注册在 `/collaboration` 范围，升级后注销。
 */
const bundledShell: OfflineShellLocation = { script: '/collaboration-sw.js', scope: '/' };
/** 旧版的注册范围。 */
const retiredScope = '/collaboration';

/** 等 Service Worker 进入终态：激活则完成，安装失败（redundant）则报错。 */
function activation(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      worker.removeEventListener('statechange', settle);
      if (worker.state === 'activated') resolve();
      else reject(new Error('离线页面缓存尚未激活'));
    };
    worker.addEventListener('statechange', settle);
    settle();
  });
}

/**
 * 等注册对象里的 Service Worker 激活并返回它。
 * 不用 navigator.serviceWorker.ready：它按页面创建时的 URL 匹配 scope，
 * 从其他路由经 SPA 导航进入协作页时永远不会 resolve。
 */
async function activeWorker(registration: ServiceWorkerRegistration): Promise<ServiceWorker> {
  const worker = registration.active ?? registration.installing ?? registration.waiting;
  if (!worker) throw new Error('离线页面缓存尚未激活');
  await activation(worker);
  return worker;
}

/**
 * 资源计时缓冲的条数（ADMIN-US-239）：交给离线外壳的清单取自 `performance.getEntriesByType('resource')`，浏览器默认只留 250 条，
 * 满了之后的请求（懒加载分包、sqlite-wasm 资源）不再记录、因而漏缓存。本模块随外壳在首屏载入，载入时即调大。
 */
const resourceTimingBuffer = 5000;
if (typeof performance !== 'undefined' && typeof performance.setResourceTimingBufferSize === 'function')
  performance.setResourceTimingBufferSize(resourceTimingBuffer);

/** 离线就绪标记在本机存储里的键：设备共用（资源缓存按站点，不分账号），值是预取时的应用版本。 */
const readyKey = 'aiao.collaboration.offline-ready';

/**
 * 应用版本（ADMIN-US-239 AC#12）：页面上模块入口脚本的地址合在一起取摘要。构建产物的入口带内容哈希，入口按文件名引用各个分包，
 * 任一分包换了文件名入口也随之变，所以发布新版本即得到新的版本标识；不需要另在构建里注入。
 *
 * @param page - 页面文档（默认当前文档；没有文档时只得到一个固定值）
 * @returns 版本标识：字母、数字与连字符
 */
export function appVersion(page: Pick<Document, 'querySelectorAll'> | undefined = globalThis.document): string {
  const sources =
    page ? [...page.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(s => s.src) : [];
  // FNV-1a 32 位：只用来区分版本，不作安全用途
  let hash = 0x811c9dc5;
  for (const char of sources.sort().join('|')) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `app-${hash.toString(16).padStart(8, '0')}`;
}

/** 存放就绪标记的存储（浏览器里是 `localStorage`）。 */
export type OfflineReadyStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * 这一版应用是否已在此设备预取完、可离线使用：就绪标记记的是预取时的版本，版本相同才算。
 *
 * @param version - 当前应用版本
 * @param storage - 本机存储
 */
export function offlineReadyFor(version: string, storage: OfflineReadyStorage = localStorage): boolean {
  return storage.getItem(readyKey) === version;
}

/**
 * 记下这一版应用已预取完、可离线使用。
 *
 * @param version - 预取时的应用版本
 * @param storage - 本机存储
 */
export function markOfflineReady(version: string, storage: OfflineReadyStorage = localStorage): void {
  storage.setItem(readyKey, version);
}

/**
 * 只缓存外壳文档与静态资源，业务请求始终经过真实服务端或明确离线分支。资源写进这一版应用的一代缓存，完成后离线外壳删去其余各代
 * （ADMIN-US-239 AC#12）。
 *
 * @param version - 应用版本（默认取当前页面的）
 * @param location - 脚本地址与范围；默认是包自带的脚本、占用站点根。自带的脚本只认站点根下的工作台地址，应用在子路径下时要换成自己的脚本
 * @returns 是否交给离线外壳缓存了：离线或浏览器不支持 Service Worker 时不注册、交回 false
 */
export async function prepareOfflineShell(
  version: string = appVersion(),
  location: OfflineShellLocation = bundledShell
): Promise<boolean> {
  if (!navigator.onLine || !('serviceWorker' in navigator)) return false;
  if (location === bundledShell) await unregisterRetired();
  const registration = await navigator.serviceWorker.register(location.script, { scope: location.scope });
  const worker = await activeWorker(registration);
  const resources = () => new Set(performance.getEntriesByType('resource').map(entry => entry.name));
  const initial = resources();
  await cacheShell(worker, version, [...initial]);
  // 接管之前已发出的脚本请求不会触发 Worker 的 fetch，加载完成后才出现在资源计时里。
  const lateScripts = [...resources()].filter(url => url.endsWith('.js') && !initial.has(url));
  if (lateScripts.length) await cacheShell(worker, version, lateScripts);
  return true;
}

/** 注销旧版在 `/collaboration` 范围的注册；只在使用自带的脚本时做，宿主自己指定范围时那可能是别的应用的注册。 */
async function unregisterRetired(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations.filter(item => new URL(item.scope).pathname === retiredScope).map(item => item.unregister())
  );
}

function cacheShell(worker: ServiceWorker, version: string, urls: string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('离线页面缓存超时'));
    }, 30000);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      if (event.data?.ok) resolve();
      else reject(new Error('离线页面缓存失败'));
    };
    worker.postMessage({ type: 'cache-shell', urls, version }, [channel.port2]);
  });
}
