/** 内置站点：不走网络，直接在窗口里渲染。 */
export interface LocalSite {
  readonly title: string;
  readonly fav: string;
}

/** 地址栏输入的归类，决定页面怎么画。 */
export type PageKind = 'start' | 'local' | 'wiki' | 'video' | 'web' | 'search' | 'file';

/** 文件内自带的页面，其余地址一律走网络。 */
export const LOCAL_SITES: ReadonlyMap<string, LocalSite> = new Map([['apple.com', { title: 'Apple', fav: '#111' }]]);

const stripScheme = (url: string): string => url.replace(/^https?:\/\//, '');

/** 去掉协议和末尾斜杠。 */
const bare = (url: string): string => stripScheme(url).replace(/\/$/, '');

/** 地址栏里手写的百分号编码可能不合法，解不开就原样保留。 */
const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** 取主机名，不含协议和路径。 */
export const hostOf = (url: string): string => stripScheme(url).split('/')[0];

const LOCAL_FAVICONS = new Map([
  ['doubao.com', 'icons/safari/doubao.webp'],
  ['baidu.com', 'icons/safari/baidu.webp'],
  ['wenxin.baidu.com', 'icons/safari/wenxin.webp'],
  ['chat.deepseek.com', 'icons/safari/deepseek.webp'],
  ['archive.org', 'icons/safari/archive.webp'],
  ['apple.com.cn', 'icons/safari/apple.webp']
]);

/** 地址栏只读取随桌面发布的站点图标。 */
export const localFaviconOf = (host: string): string | undefined =>
  LOCAL_FAVICONS.get(host.toLowerCase().replace(/^www\./, ''));

/** 已随桌面发布的图标直接读本地资源，其余通过 DuckDuckGo 取得。 */
export const faviconOf = (host: string): string =>
  localFaviconOf(host) ?? `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`;

/** 补全协议，用于抓取与内嵌。 */
export const resolveUrl = (url: string): string => (/^https?:\/\//.test(url) ? url : `https://${url}`);

/**
 * 地址是否与 `origin` 同源，`url` 要已补全协议（见 `resolveUrl`）。内嵌框带 `allow-scripts allow-same-origin`：
 * 跨源网站只是保留它们自己的来源；与桌面同源的页面却能访问父页面的存储与 DOM，还能摘掉框上的 sandbox，所以不能内嵌。
 * 来源按 URL 标准规整（主机名大小写、默认端口、用户名密码都不影响）；解析不了的地址浏览器也加载不了，不算同源；
 * 从磁盘打开的桌面来源是 `"null"`（不透明来源），不与任何地址匹配。
 */
export function isSameOrigin(url: string, origin: string): boolean {
  if (origin === 'null' || !URL.canParse(url)) return false;
  return new URL(url).origin === origin;
}

/**
 * 桌面是跨源隔离页面（COEP `require-corp`，D-05）：普通网站不带 CORP 响应头，只能放进 `credentialless` 框里加载。
 * 不支持 `credentialless` 的引擎（安装版在 macOS 用的系统 WKWebView，见 ADESK-US-010 AC#8 自检）会拦下这些框、
 * 只留下空白，这时不能把网页当作已加载，要如实说明并给出在浏览器中打开的入口。
 */
export function canEmbedSites(
  scope: { readonly crossOriginIsolated?: boolean },
  iframe: object = HTMLIFrameElement.prototype
): boolean {
  return scope.crossOriginIsolated !== true || 'credentialless' in iframe;
}

/** 补全协议，用于分享与「在新窗口打开」。 */
export const externalUrl = (url: string): string => (/^https?:/.test(url) ? url : `https://${url}`);

/** 地址若对应内置站点，返回站点登记的键（如 `apple.com`）。 */
export const localKey = (url: string): string | undefined => (LOCAL_SITES.has(bare(url)) ? bare(url) : undefined);

/** 归类地址栏输入：含点且无空格的当作网址，`file://` 是磁盘文件，其余都是搜索，和真实的地址栏一致。 */
export function kindOf(url: string): PageKind {
  const text = stripScheme(url);
  if (!text.trim()) return 'start';
  if (text.startsWith('file://')) return 'file';
  if (LOCAL_SITES.has(text.replace(/\/$/, ''))) return 'local';
  if (/^en\.wikipedia\.org\/wiki\//.test(text)) return 'wiki';
  if (/(^|\.)youtube\.com\/watch\?v=|(^|\.)youtu\.be\//.test(text)) return 'video';
  if (/^[^\s/]+\.[a-z]{2,}(\/|$|\?)/i.test(text)) return 'web';
  return 'search';
}

/** 磁盘文件在地址栏里的写法：`file:///` 后跟逐段编码的卷内路径。 */
export const fileUrlOf = (path: readonly string[]): string =>
  `file:///${path.map(part => encodeURIComponent(part)).join('/')}`;

/** 从地址栏里的 file 地址取回卷内路径；不是 file 地址或解码不了时为 undefined。 */
export function filePathOf(url: string): readonly string[] | undefined {
  if (!url.startsWith('file:///')) return undefined;
  const parts = url.slice('file:///'.length).split('/');
  if (!parts.length || !parts[0]) return undefined;
  try {
    return parts.map(part => decodeURIComponent(part));
  } catch {
    return undefined;
  }
}

/** 本地 html 的字节解码：先认 BOM，再看文件头部声明的 `meta charset`，都没有按 UTF-8。 */
export function decodeHtmlFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  const head = Array.from(bytes.subarray(0, 1024), byte => String.fromCharCode(byte)).join('');
  const charset = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_-]+)/i)?.[1];
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      /* 浏览器对不认识的标签也退回默认解码，这里同样按 UTF-8。 */
    }
  }
  return new TextDecoder().decode(bytes);
}

/** 维基条目名；地址里没有条目时为空串。 */
export const wikiTitle = (url: string): string => decode(bare(url).split('/wiki/')[1] || '');

/** YouTube 视频 id，认不出时为 undefined。 */
export function videoId(url: string): string | undefined {
  const text = bare(url);
  return (text.match(/[?&]v=([\w-]{6,})/) ?? text.match(/youtu\.be\/([\w-]{6,})/))?.[1];
}

/**
 * 标题要在内容到达之前就定下来，否则标签条会闪。
 * `t` 提供时界面回退词与后缀随语言显示；缺省保持英文——存进库里的书签名走数据路径，不随界面语言变化。
 */
export function titleFor(url: string, t?: (key: string) => string): string {
  const site = LOCAL_SITES.get(bare(url));
  if (site) return site.title;
  const kind = kindOf(url);
  if (kind === 'start') return t ? t('apps.safari.startPage') : 'Start Page';
  if (kind === 'file') return filePathOf(url)?.at(-1) ?? (t ? t('apps.safari.file') : 'File');
  if (kind === 'wiki')
    return `${wikiTitle(url).replace(/_/g, ' ')}${t ? t('apps.safari.title.wikipediaSuffix') : ' — Wikipedia'}`;
  if (kind === 'search') return `${url}${t ? t('apps.safari.title.searchSuffix') : ' — Search'}`;
  return hostOf(url);
}

/** 标签与概览里的小色块；返回 null 表示要取真正的站点图标。 */
export function favColor(url: string): string | null {
  const site = LOCAL_SITES.get(bare(url));
  if (site) return site.fav;
  const kind = kindOf(url);
  return kind === 'search' || kind === 'start' || kind === 'file' ? '#8e8e93' : null;
}
