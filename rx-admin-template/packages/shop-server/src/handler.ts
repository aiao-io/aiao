import type { RequestContext } from '@aiao/error-reporting';
import {
  catalogManifest,
  catalogSnapshot,
  MANIFEST_SHARED_MAX_AGE,
  SNAPSHOT_SHARED_MAX_AGE,
  snapshotRequestOf,
  type CatalogConfig
} from './catalog.js';
import { baseHeaders, demand, errorResponse, ShopError } from './errors.js';

/** fetch 风格的处理函数：Node 入口（`server.ts`）与 Supabase Edge Function（`edge.ts`）共用同一个。 */
export type ShopHandler = (request: Request) => Promise<Response>;

/** 处理函数的装配项。 */
export interface ShopHandlerOptions {
  /** 读公开目录的地址与公开 key。 */
  readonly catalog: CatalogConfig;
  /** 允许的用户端来源（含协议与端口）。 */
  readonly origins: readonly string[];
  /** 入口自身的路径前缀：Supabase 把函数名作为第一段路径交给 Edge Function；Node 入口没有，传空串。 */
  readonly basePath: string;
  /** 内部错误（500）的记录钩子，不进入响应；处理函数等它完成再答复。 */
  readonly onError: (error: unknown, request: RequestContext) => Promise<void>;
}

/** 一个接口：读目录，需要时改写缓存头，交回内容。 */
type Route = (params: URLSearchParams, catalog: CatalogConfig, headers: Headers) => Promise<unknown>;

const manifest: Route = async (_params, catalog, headers) => {
  const body = await catalogManifest(catalog);
  headers.set('Cache-Control', `public, max-age=0, s-maxage=${MANIFEST_SHARED_MAX_AGE}`);
  return body;
};

const snapshot: Route = async (params, catalog, headers) => {
  const wanted = snapshotRequestOf(params);
  const body = await catalogSnapshot(catalog, wanted);
  // 版本对得上才按版本缓存（地址里带着远端身份，远端重建之后同一个版本号是另一个地址）：请求之后又发布过时交回的是
  // 更新的快照，不能存在旧版本的地址下
  if (body.version === wanted.version)
    headers.set('Cache-Control', `public, max-age=31536000, s-maxage=${SNAPSHOT_SHARED_MAX_AGE}, immutable`);
  return body;
};

/** 全部接口，只认 GET，路径逐字匹配：同一份内容只有一个地址，共享缓存才不会各存一份。 */
const routes = new Map<string, Route>([
  ['/catalog/manifest', manifest],
  ['/catalog/snapshot', snapshot]
]);

/** 去掉入口自身的路径前缀（只按整段匹配）。 */
function routePath(pathname: string, basePath: string): string {
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : pathname;
}

/** 核对来源并写下跨源许可；来源不在白名单里即拒绝。 */
function allowOrigin(request: Request, origins: readonly string[], headers: Headers): void {
  const origin = request.headers.get('origin');
  if (!origin) return;
  demand(origins.includes(origin), 'forbidden', '来源未获授权');
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Expose-Headers', 'Retry-After, Server-Timing');
  headers.set('Vary', 'Origin');
}

/** 处理一个请求（不含计时）：来源与预检、接口，错误统一转成响应。 */
async function respond(request: Request, options: ShopHandlerOptions): Promise<Response> {
  const headers = baseHeaders();
  const { pathname, searchParams } = new URL(request.url);
  try {
    allowOrigin(request, options.origins, headers);
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      return new Response(null, { status: 204, headers });
    }
    const route = request.method === 'GET' ? routes.get(routePath(pathname, options.basePath)) : undefined;
    demand(route, 'not_found', '接口不存在');
    // 共享缓存按来源分开存：不带 Origin 的请求存下的那一份没有跨源许可，不能交给跨源的浏览器
    headers.set('Vary', 'Origin');
    const body = await route(searchParams, options.catalog, headers);
    return new Response(JSON.stringify(body), { status: 200, headers });
  } catch (error) {
    if (!(error instanceof ShopError)) await options.onError(error, { method: request.method, path: pathname });
    return errorResponse(error, headers);
  }
}

/**
 * 商城服务的处理函数：访客读公开目录的版本清单与共享快照（`GET /catalog/manifest`、`GET /catalog/snapshot?backend=&version=&limit=`，
 * US-248），都不要求令牌，以公开 key 读。来源不在白名单里的请求一律拒绝，别的地址与方法回 404。
 * 每个响应都带 `Server-Timing: app;dur=<毫秒>`：处理函数自己的耗时，不含网关、冷启动与网络。
 *
 * @param options - 装配项
 * @returns fetch 风格的处理函数
 */
export function shopHandler(options: ShopHandlerOptions): ShopHandler {
  return async request => {
    const started = performance.now();
    const response = await respond(request, options);
    response.headers.set('Server-Timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
    return response;
  };
}
