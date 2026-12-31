/**
 * 离线外壳（ADMIN-US-237，D-25 改写）：站点根范围，应答三类导航——工作台路由（站点根与路由清单里的段，含
 * `/dashboard`、`/search`）、本机数据子树 `/local/…`，以及旧地址 `/s`、`/s/…`、
 * `/collaboration`（由客户端重定向），共用一份外壳文档、一个固定的缓存键；登录页与其他地址不应答。
 * 资源只缓存同源、不带查询参数、在管理端产物位置上的静态资源，协作接口、其他业务请求与同源子路径下另一个应用的资源不经缓存。
 *
 * 缓存按应用版本分代（ADMIN-US-239 AC#12）：页面交来的版本标识决定写进哪一代（`<前缀>:<版本>`），新一代预取完成后删去其余各代；
 * 按请求缓存的资源写进最新的、已经有外壳文档的一代（`caches.keys()` 按创建顺序排列，最后一个以前缀开头的就是最新的），离线时从新到旧
 * 逐代查找。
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
/** 这一代里存下的外壳文档。 */
const documentIn = name => caches.match(shell, { ...byAddress, cacheName: name });
/**
 * 最新的、已经有外壳文档的一代，一代都没有时是 {@link INITIAL}。没有文档的一代正在存或没存完：没存成时会整个删掉，别的标签页写进去的
 * 资源会跟着丢。
 */
async function latest() {
  for (const name of await generations()) {
    if (await documentIn(name)) return name;
  }
  return INITIAL;
}
/** 页面交来的版本标识：字母、数字、下划线与连字符，至多 64 个字符；不合格时不分代，写进 {@link latest} 的一代。 */
const versionOf = value =>
  typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? `${PREFIX}:${value}` : undefined;
/**
 * 工作台路由的第一级段：与 client/space-directory.ts 的路由清单一致（单测逐段核对），外加工作台页面的地址，以及应用登记进工作台的页面
 * （注册地址的 `pages` 参数，逗号分隔，由 client/offline-shell.ts 的 `offlineShellFor()` 拼上）。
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
  ...(new URL(self.location.href).searchParams.get('pages') ?? '').split(',').filter(Boolean)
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
/** 图标与字体缺了页面照样能用；`/favicon.ico` 是浏览器自己请求的，应用未必有这个文件。 */
const optional = url => /\.(woff2?|ico)$/.test(url);
/** 连续多久没有进展就放弃；早于页面等应答的 30 秒。 */
const IDLE_LIMIT = 25_000;
/**
 * 交给 `work` 一个取地址的函数，它把内容读完才交回：没读的答复会占住连接。来一个答复、来一段内容都算进展、重新计时，到时没有进展就全部
 * 中止：一个没有答复的请求不能一直占着，后面的消息都在等它。不按总时长算（浏览器自己另有上限），连接慢、但一直有答复的存得完；页面可能先不等了，存完之后下一次
 * 打开就能离线。`work` 结束时还没取完的也中止。
 */
async function download(work) {
  const controller = new AbortController();
  let timer;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), IDLE_LIMIT);
  };
  const transform = (chunk, stream) => {
    progress();
    stream.enqueue(chunk);
  };
  const get = async (url, init) => {
    const response = await fetch(url, { ...init, signal: controller.signal });
    progress();
    const content = await new Response(response.body?.pipeThrough(new TransformStream({ transform }))).blob();
    // 重新包一份：地址有跳转时，浏览器不肯用跳转得到的答复打开页面
    return new Response(content, response);
  };
  progress();
  try {
    return await work(get);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
/** 取一个资源；取不到、或答的是页面文档，都是没有这个资源。 */
async function load(get, url) {
  const response = await get(url);
  if (!storable(response)) throw new Error(`${url}: ${response.status} is not the asset`);
  return response;
}
/** 取页面离不开的资源存进这一代：都取到了才开始写。 */
async function cacheAssets(cache, urls) {
  const answers = await download(get => Promise.all(urls.map(async url => [url, await load(get, url)])));
  await Promise.all(answers.map(([url, response]) => cache.put(url, response)));
}
/**
 * 补上缺了也不要紧的：取到一个存一个，取不到、没有答复或写不进的都不管。一个做完再取下一个：浏览器对同一台服务器的连接数有限，几个没有
 * 答复的字体一起取会占满它们，后面的消息就取不到东西了。
 */
async function cacheOptional(cache, urls) {
  for (const url of urls) {
    await download(async get => cache.put(url, await load(get, url))).catch(() => undefined);
  }
}
const isModule = tag => /^<script\b.*\stype=["']?module\b/is.test(tag);
/** 现在的浏览器会执行的普通脚本：`nomodule` 的、`type` 是 JSON 或模板的不算。 */
const isClassic = tag =>
  /^<script\b/i.test(tag) &&
  !/\snomodule\b/i.test(tag) &&
  !/\stype=["']?(?!(text|application)\/javascript\b)[^"'\s>]/i.test(tag);
const isStylesheet = tag => /^<link\b.*\srel=["']?stylesheet\b/is.test(tag);
/**
 * 文档引用的模块脚本（`modules`）、普通脚本与样式表（`others`），只取归本外壳缓存的；`modular` 是有没有
 * `<script type="module" src>`，不论归谁缓存。地址按文档的 `<base href>` 解析。
 */
const references = html => {
  // 注释与脚本的正文整段匹配掉，里面的标签（例如 document.write 要写的）就不会再单独匹配到；只留开头的标签
  const elements = /<!--[\s\S]*?--!?>|<script\b[^>]*>(?:[\s\S]*?<\/script\b[^>]*>)?|<(?:base|link)\b[^>]*>/gi;
  const tags = [...html.matchAll(elements)].map(([element]) => element.slice(0, element.indexOf('>') + 1));
  const values = (kind, address) =>
    tags
      .filter(tag => kind(tag))
      .map(tag => address.exec(tag)?.[1])
      .filter(Boolean);
  const source = /\ssrc=["']?([^"'\s>]+)/i;
  const target = /\shref=["']?([^"'\s>]+)/i;
  const base = new URL(values(tag => /^<base\b/i.test(tag), target)[0] ?? '', shell);
  const addresses = (kind, address) =>
    values(kind, address)
      .filter(value => URL.canParse(value, base))
      .map(value => new URL(value, base))
      .filter(asset)
      .map(url => url.href);
  return {
    modular: values(isModule, source).length > 0,
    modules: addresses(isModule, source),
    others: [...addresses(isClassic, source), ...addresses(isStylesheet, target)]
  };
};
/** 这些地址里还不在这一代的。 */
async function missingFrom(cache, urls) {
  const found = await Promise.all(urls.map(url => cache.match(url, byAddress)));
  return urls.filter((_, index) => !found[index]);
}
/** 页面上没有 `<script type="module" src>` 时交来的版本标识（`appVersion()`）：入口是普通脚本或写在页面里的模块脚本，各次发布都是它。 */
const UNVERSIONED = 'app-811c9dc5';
/**
 * 取外壳文档存进这一代。它引用的脚本与样式表都在这一代里才存，配不上时留着这一代已存的那份；一份都没有就报失败，别的各代也就不删。
 *
 * - 缺模块脚本：发布前后交错时（还开着的旧页面交来清单，或服务器还没全部换完）取到的是另一版的文档，与这一代的脚本配不上，离线打开是空白的。
 * - 没有模块脚本，而交来清单的页面有：同样是另一版的文档，或者不是应用的页面（例如维护页），不要它。页面自己也没有的，应用的入口就不是
 *   这种脚本，版本标识一直不变、各次发布都写进同一代，每次都要换上新的文档。
 * - 缺普通脚本与样式表：只改了它们的发布，版本标识没变，随文档一起取下来。
 */
async function cacheDocument(cache, version) {
  const response = await download(get => get(shell, { cache: 'no-cache' }));
  if (!response.ok) throw new Error(`${shell}: ${response.status}`);
  const { modular, modules, others } = references(await response.clone().text());
  try {
    if ((await missingFrom(cache, modules)).length || (!modular && version !== UNVERSIONED))
      throw new Error('The page document belongs to another release');
    await cacheAssets(cache, await missingFrom(cache, others));
  } catch (error) {
    if (await cache.match(shell, byAddress)) return;
    throw error;
  }
  await cache.put(shell, response);
}
/**
 * 预取页面交来的资源与外壳文档，完成后删去其余各代，缓存不随发布无限增长；没存成时删掉这条消息新建的一代，别的各代不动。
 * 图标与字体不影响结果，交回补上它们的函数，由调用方在应答之后再做。
 */
async function cacheShell({ urls, version }) {
  const wanted =
    Array.isArray(urls) ?
      urls
        .filter(value => typeof value === 'string')
        .map(value => new URL(value, self.location.origin))
        .filter(asset)
        .map(url => url.href)
    : [];
  const unique = [...new Set(wanted)];
  const name = versionOf(version) ?? (await latest());
  // INITIAL 里可能有别的标签页按请求存下的资源，不算这条消息新建的
  const existed = name === INITIAL || (await caches.keys()).includes(name);
  const cache = await caches.open(name);
  try {
    await cacheAssets(
      cache,
      unique.filter(url => !optional(url))
    );
    await cacheDocument(cache, version);
  } catch (error) {
    if (!existed) await caches.delete(name);
    throw error;
  }
  const stale = (await caches.keys()).filter(other => generation(other) && other !== name);
  await Promise.all(stale.map(other => caches.delete(other)));
  return () => cacheOptional(cache, unique.filter(optional));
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
      addOptional => {
        answer(true);
        // 不排在队里：一个没有答复的字体不挡住后面的消息
        event.waitUntil(addOptional());
      },
      () => answer(false)
    );
  event.waitUntil(turn);
});
/** 把按请求取到的资源存进 {@link latest} 的一代；内容读完才选是哪一代：读的时候新的一代可能刚好存完、旧的删掉了。 */
async function keep(key, response) {
  const content = await response.blob();
  const cache = await caches.open(await latest());
  await cache.put(key, new Response(content, response));
}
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
    event.waitUntil(keep(key, response.clone()));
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
