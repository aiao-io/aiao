import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { errorResponse, ShopError } from './errors.js';
import type { ShopHandler } from './handler.js';
import { nodeEntry, shopService, type ShopEnvironment, type ShopServiceOptions } from './service.js';

/**
 * 慢速客户端防护：Node 默认允许 60 秒收完请求头、300 秒收完整个请求，且每 30 秒才检查一次，少量慢速连接就能长期占住服务。
 * 服务只有不带请求体的读接口，收紧为 10 秒与 30 秒，每 5 秒检查一次。
 */
const requestLimits = { headersTimeout: 10_000, requestTimeout: 30_000, connectionsCheckingInterval: 5_000 };
/** 没有设置 `ADMIN_SHOP_PORT` 时监听的端口。 */
const defaultPort = 8089;

/** node:http 的请求转为 fetch 的 Request，不带请求体：没有接口读它。地址构不成 URL 或方法不被 fetch 接受时按请求格式错误拒绝。 */
function toRequest({ url, method, headers }: IncomingMessage): Request {
  const entries = Object.entries(headers).map(([name, value]): [string, string] => [name, String(value)]);
  try {
    return new Request(new URL(url ?? '/', 'http://localhost'), { method, headers: entries });
  } catch {
    throw new ShopError('invalid', '请求格式错误');
  }
}

async function serve(handle: ShopHandler, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = await Promise.resolve()
    .then(() => handle(toRequest(request)))
    .catch((error: unknown) => errorResponse(error));
  response.writeHead(reply.status, Object.fromEntries(reply.headers));
  response.end(Buffer.from(await reply.arrayBuffer()));
}

/**
 * 按部署环境建出商城服务的 Node 服务器，尚未监听；环境变量见 `shopService`。进程入口（`main.ts`）、本地开发与全栈用例共用这一份。
 *
 * @param env - 环境变量
 * @param options - 注入项
 * @returns node:http 的服务器，已收紧接收请求的时限
 */
export function shopServer(env: ShopEnvironment, options: ShopServiceOptions = {}): Server {
  const handle = shopService(env, nodeEntry, options);
  return createServer(requestLimits, (request, response) => void serve(handle, request, response));
}

/**
 * Node 进程的监听端口：`ADMIN_SHOP_PORT`，没有设置或是空串时用 8089。
 *
 * @param env - 环境变量
 * @returns 端口号
 * @throws Error 取值不是 1～65535 的整数
 */
export function listenPort(env: ShopEnvironment): number {
  const value = env['ADMIN_SHOP_PORT'];
  if (!value) return defaultPort;
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) throw new Error('ADMIN_SHOP_PORT 必须是 1～65535 的整数');
  return port;
}
