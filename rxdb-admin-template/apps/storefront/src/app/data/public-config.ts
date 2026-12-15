/** 公开配置：Supabase 的地址与公开密钥（anon / publishable），与管理端读到的是同一份。 */
export interface PublicConfig {
  readonly supabaseUrl: string;
  readonly supabaseKey: string;
}

/**
 * 公开配置读不到的原因：`first-open-offline` 从没在这台设备上读到过、现在又连不上（首次打开需要联网）；
 * `misconfigured` 服务明确答复了、但内容不是公开配置（部署没配好）。
 */
export type PublicConfigFailure = 'first-open-offline' | 'misconfigured';

/** 读不到公开配置。 */
export class PublicConfigError extends Error {
  /**
   * @param reason - 读不到的原因
   * @param message - 给日志看的说明
   */
  constructor(
    readonly reason: PublicConfigFailure,
    message: string
  ) {
    super(message);
    this.name = 'PublicConfigError';
  }
}

/** 读公开配置要用的环境：单测换成假的。 */
export interface PublicConfigSource {
  /** 公开配置的地址（站点根之下的绝对路径）。 */
  readonly path: string;
  /** 本机缓存的键。 */
  readonly cacheKey: string;
  /** 发请求（浏览器的 `fetch`）。 */
  readonly fetch: (path: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;
  /** 本机存储（浏览器的 `localStorage`）。 */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  /** 浏览器是否在线。 */
  readonly online: () => boolean;
}

/** 访客库按项目地址的 origin 隔离，缓存与服务返回的地址都要能解析。 */
export function publicConfigOf(value: unknown): PublicConfig | null {
  if (typeof value !== 'object' || value === null) return null;
  const { supabaseUrl, supabaseKey } = value as Record<keyof PublicConfig, unknown>;
  if (typeof supabaseUrl !== 'string' || typeof supabaseKey !== 'string' || !supabaseKey) return null;
  if (!URL.canParse(supabaseUrl) || !['http:', 'https:'].includes(new URL(supabaseUrl).protocol)) return null;
  return { supabaseUrl, supabaseKey };
}

function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** 本机缓存的公开配置；损坏或形状不对的缓存值清掉，按没有缓存处理。 */
export function cachedPublicConfig(source: PublicConfigSource): PublicConfig | null {
  const raw = source.storage.getItem(source.cacheKey);
  if (raw === null) return null;
  const config = publicConfigOf(parsed(raw));
  if (!config) source.storage.removeItem(source.cacheKey);
  return config;
}

function cachedOrFirstOpen(source: PublicConfigSource): PublicConfig {
  const config = cachedPublicConfig(source);
  if (!config) throw new PublicConfigError('first-open-offline', 'The public configuration has never been read here.');
  return config;
}

/**
 * 读公开配置（ADMIN-US-283 技术笔记「公开配置」）：在线时从服务读并缓存；离线、或连不上服务时用这台设备上次读到的那份。
 *
 * @remarks
 * 用户端只读这一项，不调用任何协作命令。完成过一次之后离线可用（AC#4）；从没读到过又连不上时报 `first-open-offline`，
 * 页面写明首次打开需要联网（AC#5）。服务答复了但内容不对（部署没配好）时报 `misconfigured`，不拿缓存掩盖。
 *
 * @param source - 地址、缓存与网络
 * @param local - 已用于打开本地访客库的配置，刷新时只允许同项目更新密钥
 * @returns 公开配置
 * @throws {@link PublicConfigError}
 */
export async function loadPublicConfig(
  source: PublicConfigSource,
  local: PublicConfig | null = null
): Promise<PublicConfig> {
  const offlineConfig = () => local ?? cachedOrFirstOpen(source);
  if (!source.online()) return offlineConfig();
  let response: Pick<Response, 'ok' | 'status' | 'json'>;
  try {
    response = await source.fetch(source.path);
  } catch {
    return offlineConfig();
  }
  // 网关或服务暂时不可用（5xx）与断网同样处理：用上次读到的那份
  if (response.status >= 500) return offlineConfig();
  const config = response.ok ? publicConfigOf(await response.json().catch(() => null)) : null;
  if (!config)
    throw new PublicConfigError('misconfigured', `The public configuration is missing (${response.status}).`);
  if (local && new URL(config.supabaseUrl).origin !== new URL(local.supabaseUrl).origin)
    throw new PublicConfigError('misconfigured', 'The public configuration belongs to a different project.');
  source.storage.setItem(source.cacheKey, JSON.stringify(config));
  return config;
}
