import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect } from 'node:net';

/**
 * 开发导航：只监听本机回环地址、只接受指向回环地址的 Host 头（挡住 DNS 重绑定）、不缓存、不带来源、不允许被嵌入。
 * 页面里可能有本地数据库口令等本机才有的信息，所以只在本地开发时运行，不进任何构建产物；service role key、JWT 密钥这类
 * 能越权的密钥一概不要放进页面。
 */

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** HTML 转义。 */
export const escapeHtml = (value: unknown): string => String(value).replace(/[&<>"']/g, char => entities[char]);

/** 模板取值：字符串与数字一律转义，`{ html }` 是已经转义好的片段。 */
export type TemplateValue = string | number | { html: string };

/**
 * 把取值填进模板的 `{{ 名称 }}`：字符串一律转义，`{ html }` 原样放入。模板引用了没有的取值时抛出。
 *
 * @param template - 模板文本
 * @param values - 取值
 * @returns 填好的页面
 */
export function renderTemplate(template: string, values: Readonly<Record<string, TemplateValue>>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`导航模板引用了未知的占位符：${name}`);
    const value = values[name];
    return typeof value === 'object' ? value.html : escapeHtml(value);
  });
}

/** 一次探测的结果：运行中、异常（5xx）或未响应。 */
export interface ProbeResult {
  state: 'up' | 'degraded' | 'down';
  status?: number;
  body?: unknown;
}

/**
 * HTTP 探测：拿到应答就算运行中（5xx 算异常），连不上或超时算未响应；不跟随重定向。JSON 应答带回响应体。
 *
 * @param url - 探测地址
 * @param options - 请求头与超时（毫秒，默认 1500）
 */
export async function probeHttp(
  url: string,
  options: { headers?: Record<string, string>; timeout?: number } = {}
): Promise<ProbeResult> {
  const { headers = {}, timeout = 1500 } = options;
  try {
    const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    const state = response.status < 500 ? 'up' : 'degraded';
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) {
      await response.body?.cancel();
      return { state, status: response.status };
    }
    return { state, status: response.status, body: await response.json() };
  } catch {
    return { state: 'down' };
  }
}

/**
 * TCP 探测（数据库与连接池）：能连上就算运行中。
 *
 * @param port - 端口
 * @param options - 地址（默认 `127.0.0.1`）与超时（毫秒，默认 1500）
 */
export function probeTcp(port: number, options: { host?: string; timeout?: number } = {}): Promise<ProbeResult> {
  const { host = '127.0.0.1', timeout = 1500 } = options;
  return new Promise(resolve => {
    const socket = connect({ host, port, timeout });
    const settle = (state: ProbeResult['state']) => {
      socket.destroy();
      resolve({ state });
    };
    socket.once('connect', () => settle('up'));
    socket.once('timeout', () => settle('down'));
    socket.once('error', () => settle('down'));
  });
}

const securityHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;

function respond(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  type: string,
  body: string,
  headers: Record<string, string> = {}
): void {
  response.writeHead(status, { 'Content-Type': type, ...securityHeaders, ...headers });
  response.end(request.method === 'HEAD' ? undefined : body);
}
const json = (request: IncomingMessage, response: ServerResponse, status: number, value: unknown) =>
  respond(request, response, status, 'application/json; charset=utf-8', JSON.stringify(value));
const text = 'text/plain; charset=utf-8';

/** 回环 Host：`127.0.0.1:<端口>`、`localhost:<端口>` 或 `[::1]:<端口>`；其余主机名一律拒绝（防 DNS 重绑定）。 */
export const isLoopbackHost = (host: string | undefined, port: number): boolean =>
  host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;

/** 重置只接受本页发起的 POST（Origin 与 Host 一致），同一时间只跑一次，结束后才应答。 */
function resetRoute(reset: () => Promise<unknown>): Handler {
  let resetting = false;
  return async (request, response) => {
    if (request.method !== 'POST')
      return respond(request, response, 405, text, 'Method Not Allowed', { Allow: 'POST' });
    if (request.headers.origin !== `http://${request.headers.host}`)
      return json(request, response, 403, { error: '请从开发导航发起重置。' });
    if (resetting) return json(request, response, 409, { error: '后台数据正在重置，请等待当前操作完成。' });
    resetting = true;
    try {
      await reset();
      json(request, response, 200, { ok: true });
    } catch (error) {
      console.error(`后台数据重置失败：${(error as Error).message}`);
      json(request, response, 500, { error: '后台数据重置失败，请查看开发终端日志后重试。' });
    } finally {
      resetting = false;
    }
  };
}

/** {@link createDashboardServer} 的处理函数：每个都由使用方提供（预置账号、服务清单等产品数据经这里注入）。 */
export interface DashboardHandlers {
  /** 导航页 HTML（每次请求重新渲染，改模板刷新即见）。 */
  render: () => Promise<string>;
  /** `/status.json`：各服务的状态。 */
  status: () => Promise<unknown>;
  /** `/codes.json`：测试账号的最新验证码；出错时回 502 与原因。 */
  codes: () => Promise<unknown>;
  /** `/reset-data`：重置本地数据（同源 POST）；不给即不提供该入口（404）。 */
  reset?: () => Promise<unknown>;
}

/**
 * 开发导航服务：`/` 导航页，`/status.json` 服务状态，`/codes.json` 测试账号的验证码，`/reset-data` 重置数据。
 * 所有请求都校验回环 Host；读取只接受 GET 与 HEAD，重置只接受同源 POST。用 {@link listenLoopback} 只在 127.0.0.1 上监听。
 *
 * @param handlers - 页面、状态、验证码与重置
 * @returns 尚未监听的 HTTP 服务
 */
export function createDashboardServer(handlers: DashboardHandlers): Server {
  const reset = handlers.reset ? resetRoute(handlers.reset) : undefined;
  const routes: Record<string, Handler> = {
    '/': async (request, response) =>
      respond(request, response, 200, 'text/html; charset=utf-8', await handlers.render()),
    '/status.json': async (request, response) => json(request, response, 200, await handlers.status()),
    '/codes.json': (request, response) =>
      handlers.codes().then(
        value => json(request, response, 200, value),
        (error: Error) => json(request, response, 502, { error: error.message })
      )
  };
  const route = async (request: IncomingMessage, response: ServerResponse, handler: Handler | undefined) => {
    if (!handler) return respond(request, response, 404, text, 'Not Found');
    try {
      await handler(request, response);
    } catch (error) {
      console.error(`开发导航出错：${(error as Error).message}`);
      respond(request, response, 500, text, `开发导航出错：${(error as Error).message}`);
    }
  };
  const server = createServer((request, response) => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    if (!isLoopbackHost(request.headers.host, port)) return respond(request, response, 403, text, 'Forbidden');
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/reset-data' && reset) return reset(request, response);
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return respond(request, response, 405, text, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return route(request, response, routes[pathname]);
  });
  return server;
}

/**
 * 只在 127.0.0.1 上监听固定端口：端口被占用时报错，不换号。
 *
 * @param server - 开发导航服务
 * @param port - 固定端口（测试可给 0）
 * @returns 实际监听的端口
 */
export function listenLoopback(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : port);
    });
  });
}
