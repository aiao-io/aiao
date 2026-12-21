import type { RequestContext } from '@aiao/error-reporting';
import { requestBodyLimit } from '../commit.js';
import type { QuotaSettings } from '../model.js';
import { CollaborationError, demand, errorStatus, type Identity } from '../model.js';
import {
  catalogManifest,
  catalogSnapshot,
  MANIFEST_SHARED_MAX_AGE,
  SNAPSHOT_SHARED_MAX_AGE,
  snapshotRequestOf,
  type CatalogConfig
} from './catalog-snapshot.js';
import { fromUtf8 } from './encoding.js';
import type { HealthReport } from './health.js';
import type { Identities } from './identity.js';
import { parseCommand } from './input.js';
import type { CollaborationRepository } from './repository.js';

/** HTTP 层用到的仓储接口：只有命令写入。读取经 Supabase 的只读投影，不经本服务。 */
export type RepositoryApi = Pick<CollaborationRepository, 'operation'>;
/** fetch 风格的命令处理函数：Node 入口（`http.ts`）与 Supabase Edge Function（`edge.ts`）共用同一个。 */
export type CommandHandler = (request: Request) => Promise<Response>;
/** 命令处理函数的装配项。 */
export interface HandlerOptions {
  repository: RepositoryApi;
  /** 命令入口的身份校验：每个请求本地验签，不访问 Auth（见 `identity.ts`）。 */
  identities: Identities;
  /** 允许的工作台来源（含协议与端口）。 */
  origins: readonly string[];
  /** 浏览器经 `GET /config` 读取的公开配置。 */
  /** 公开配置：Supabase 地址与公开密钥，以及部署级的配额设置（ADMIN-US-248：用量区按它显示没有覆盖时生效的配额） */
  publicConfig: { supabaseUrl: string; supabaseKey: string; quota: QuotaSettings };
  /**
   * 入口自身的路径前缀：Supabase 把函数名作为第一段路径交给 Edge Function（`/admin-collaboration/...`），Node 入口没有前缀。
   * 去掉它之后，开发代理带来的 `/collaboration-api` 前缀同样可有可无。
   */
  basePath?: string;
  /**
   * 内部错误（500）的记录钩子：拿到错误与请求的方法和路径，交给上报器脱敏后写运维日志（`@aiao/error-reporting`），不进入响应。
   * 处理函数等它完成再回 500（上报器自带超时）。
   */
  onError?: (error: unknown, request: RequestContext) => void | Promise<void>;
  /** 健康检查（`GET /health`，不要求令牌）：报告 ok 回 200，否则 503（见 `health.ts`）；不装配时没有这个接口。 */
  health?: () => Promise<HealthReport>;
  /**
   * 公开目录的版本清单与共享快照（`GET /catalog/manifest`、`GET /catalog/snapshot?backend=&version=&limit=`，不要求令牌，US-248）：
   * 入口访问 Supabase 的地址与公开 key（见 `catalog-snapshot.ts`）；不装配时没有这两个接口。
   */
  catalog?: CatalogConfig;
  /**
   * 平台的命令入口（`@aiao/rx-plugin-team` 的 `teamCommitHandler`，见 `team-entry.ts`，ADMIN-US-290 阶段 E2）：去掉 `basePath` 与开发代理前缀
   * 之后第一段路径是 `teams` 的请求（`teams/:teamId/apps/:appId/...`）整个交给它，来源校验、预检、验签与错误响应都由它自己做；
   * 其余请求仍走 Admin 自己的路由。不装配时 `teams/...` 与别的未知路径一样以 `not_found` 拒绝。
   */
  team?: CommandHandler;
}
/** 单个请求体的上限：与客户端分批上传用的是同一个常量（`requestBodyLimit`，取值理由见那里）。 */
export const bodyLimit = requestBodyLimit;
/** 可重试的不可用（503）没有给出等待时间时，客户端至少等待的秒数。 */
const defaultRetryAfter = 1;

/** 每个响应都带的头：不缓存、JSON、禁止内容嗅探。 */
function baseHeaders(): Headers {
  return new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff'
  });
}
const json = (body: unknown, status: number, headers: Headers) =>
  new Response(JSON.stringify(body), { status, headers });

/** 不可用错误建议的重试等待（秒）：取自错误详情的 `retryAfter`，没有时为 {@link defaultRetryAfter}。 */
function retryAfterOf(error: CollaborationError): number {
  const value = error.details['retryAfter'];
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : defaultRetryAfter;
}

/**
 * 把错误转成响应：已知错误按错误码给出状态（401 / 403 / 503 / 409）与原消息，其余一律 500 `internal`，不透露内部细节。
 * `unavailable`（冷启动依赖不可用、连接池耗尽、数据库超时等，见 `repository.ts`）是可重试的明确错误：503 加 `Retry-After`，
 * 客户端按它用同一个幂等键重发，服务端的回执保证同一操作不会执行两次。
 */
export function errorResponse(error: unknown, headers: Headers = baseHeaders()): Response {
  if (!(error instanceof CollaborationError))
    return json({ error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} }, 500, headers);
  if (error.code === 'unavailable') headers.set('Retry-After', String(retryAfterOf(error)));
  return json({ error: error.code, message: error.message, details: error.details }, errorStatus(error.code), headers);
}

/** 开发代理带来的路径前缀：去掉入口自身的前缀之后同样可有可无。 */
const proxyPrefix = '/collaboration-api';

/** 去掉路径开头的前缀（只按整段匹配）。 */
function stripPrefix(pathname: string, prefix: string): string {
  if (!prefix) return pathname;
  if (pathname === prefix) return '/';
  return pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : pathname;
}
/** 把路径拆成已解码的路径段；残缺的百分号编码是客户端错误，不是服务端故障。 */
function pathSegments(pathname: string, basePath: string): string[] {
  try {
    return stripPrefix(stripPrefix(pathname, basePath), proxyPrefix).split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new CollaborationError('invalid', '请求格式错误');
  }
}

/** 读完请求体并检查上限：超过上限立即停止读取并拒绝。 */
async function collect(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.byteLength;
    if (length > bodyLimit) {
      await reader.cancel().catch(() => undefined);
      throw new CollaborationError('limit', '请求不能超过 4 MiB');
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
async function readJson(request: Request): Promise<unknown> {
  demand(!(Number(request.headers.get('content-length')) > bodyLimit), 'limit', '请求不能超过 4 MiB');
  const bytes = request.body ? await collect(request.body) : new Uint8Array();
  try {
    return JSON.parse(fromUtf8(bytes)) as unknown;
  } catch {
    throw new CollaborationError('invalid', 'JSON 格式错误');
  }
}

/**
 * Admin 自己的业务接口：`POST /workspaces/:teamId/:appId/commands`，只收 16 种 Admin 专属命令。命令使用本地验签得到的身份，成员关系与
 * 权限由仓储在命令事务里按成员表裁决。成员与邀请动作不经这里（ADMIN-US-290 阶段 M：浏览器直接调用平台的 `rx_team_*` RPC），13 种上移命令
 * 也不经这里（阶段 E2：浏览器经平台的客户端调平台的命令入口 `teams/...`，Admin 的规则由命令扩展在那里生效），解析即以 `invalid` 拒绝，
 * 邀请令牌因此不进入命令入口。
 */
async function route(request: Request, path: string[], user: Identity, options: HandlerOptions) {
  demand(
    request.method === 'POST' &&
      path[0] === 'workspaces' &&
      path[1] &&
      path[2] &&
      path[3] === 'commands' &&
      path.length === 4,
    'not_found',
    '接口不存在'
  );
  const [, teamId, appId] = path;
  demand(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'invalid', '需要 JSON 请求');
  const command = parseCommand(await readJson(request));
  return options.repository.operation(user, teamId, appId, command);
}

/**
 * 协作命令入口的处理函数：浏览器只能读取公开配置、公开目录的版本清单与共享快照（`GET /catalog/*`，装配了才有）与提交命令，
 * 监控另可访问健康检查（`GET /health`）。用户身份来自每个请求本地验签的 Supabase access token，
 * 不访问 Auth。来源不在白名单里的请求一律拒绝；
 * 跨源调用时额外暴露 `Retry-After` 与 `Server-Timing`，浏览器脚本才能读到可重试错误的等待时间与服务端耗时。
 * 每个响应都带 `Server-Timing: app;dur=<毫秒>`：本处理函数自己的耗时（不含网关、Edge Function 冷启动与网络），
 * 监控与预算核对据此区分服务端耗时与端到端耗时（ADMIN-US-217 AC#6）。
 * 装配了 `team` 时，`teams/...` 的请求整个交给平台的命令入口（ADMIN-US-290 阶段 E2），它的响应同样带 Server-Timing。
 */
export function commandHandler(options: HandlerOptions): CommandHandler {
  return async request => {
    const started = performance.now();
    const teamRequest = options.team ? teamRequestOf(request, options.basePath ?? '') : null;
    const response = options.team && teamRequest ? await options.team(teamRequest) : await respond(request, options);
    response.headers.set('Server-Timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
    // 平台的响应只暴露 Retry-After：跨源时浏览器脚本同样要读到服务端耗时
    const exposed = teamRequest ? response.headers.get('Access-Control-Expose-Headers') : null;
    if (exposed !== null) response.headers.set('Access-Control-Expose-Headers', `${exposed}, Server-Timing`);
    return response;
  };
}

/**
 * 交给平台命令入口的请求：路径（去掉 `basePath` 与开发代理前缀之后）的第一段是 `teams` 才是；不是即 `null`。
 * 平台入口只认 `basePath`，不认开发代理前缀，所以带着代理前缀的请求改写成不带它的（`basePath` 原样保留，其余部分与请求体不变）。
 * 只看第一段的原文，不解码：`teams` 里没有要解码的字符，残缺的百分号编码留给平台入口按客户端错误处理。
 */
function teamRequestOf(request: Request, basePath: string): Request | null {
  const url = new URL(request.url);
  const afterBase = stripPrefix(url.pathname, basePath);
  const rest = stripPrefix(afterBase, proxyPrefix);
  if (rest.split('/').find(Boolean) !== 'teams') return null;
  if (rest === afterBase) return request;
  url.pathname = `${basePath}${rest}`;
  return new Request(url, request);
}

/** 处理一个请求（不含计时）：来源与预检、公开配置、公开目录、健康检查、身份校验与命令路由，错误统一转成响应。 */
async function respond(request: Request, options: HandlerOptions): Promise<Response> {
  const headers = baseHeaders();
  try {
    const origin = request.headers.get('origin');
    demand(!origin || options.origins.includes(origin), 'forbidden', '来源未获授权');
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Expose-Headers', 'Retry-After, Server-Timing');
      headers.set('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      return new Response(null, { status: 204, headers });
    }
    const url = new URL(request.url);
    const path = pathSegments(url.pathname, options.basePath ?? '');
    if (request.method === 'GET' && path.join('/') === 'config') return json(options.publicConfig, 200, headers);
    // 公开目录的版本清单与共享快照（US-248）：不要求令牌，以公开密钥读，可以被共享缓存。
    // 共享缓存按来源分开存：不带 Origin 的请求存下的那一份没有跨源许可，不能交给跨源的浏览器
    if (request.method === 'GET' && path.join('/') === 'catalog/manifest' && options.catalog) {
      headers.set('Vary', 'Origin');
      const manifest = await catalogManifest(options.catalog);
      headers.set('Cache-Control', `public, max-age=0, s-maxage=${MANIFEST_SHARED_MAX_AGE}`);
      return json(manifest, 200, headers);
    }
    if (request.method === 'GET' && path.join('/') === 'catalog/snapshot' && options.catalog) {
      headers.set('Vary', 'Origin');
      const wanted = snapshotRequestOf(url.searchParams);
      const snapshot = await catalogSnapshot(options.catalog, wanted);
      // 版本对得上才按版本缓存（地址里带着远端身份，远端重建之后同一个版本号是另一个地址）：请求之后又发布过时交回的是
      // 更新的快照，不能存在旧版本的地址下
      if (snapshot.version === wanted.version)
        headers.set('Cache-Control', `public, max-age=31536000, s-maxage=${SNAPSHOT_SHARED_MAX_AGE}, immutable`);
      return json(snapshot, 200, headers);
    }
    if (request.method === 'GET' && path.join('/') === 'health' && options.health) {
      const report = await options.health();
      return json(report, report.status === 'ok' ? 200 : 503, headers);
    }
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    demand(token, 'unauthenticated', '请登录');
    const user = await options.identities.verify(token);
    return json(await route(request, path, user, options), 200, headers);
  } catch (error) {
    if (!(error instanceof CollaborationError))
      await options.onError?.(error, { method: request.method, path: new URL(request.url).pathname });
    return errorResponse(error, headers);
  }
}
