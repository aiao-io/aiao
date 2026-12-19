/**
 * @fileoverview 把 fetch 风格的处理函数挂到 `node:http` 上（US-321 的 Node 入口）。
 *
 * @remarks
 * 只按结构使用 `IncomingMessage` / `ServerResponse`，不导入任何 `node:` 模块：`./server` 因此在 Deno 与 Workers 里同样能导入。
 * 请求体以流交给处理函数，超过上限时处理函数取消读取，这里随之停止迭代请求。服务器本身的连接参数见
 * {@link teamCommitNodeServerOptions}。
 */
import type { TeamCommitRequestHandler } from './commit-handler.js';

/**
 * `node:http` 的请求（`IncomingMessage`）里用到的部分。
 *
 * @public
 */
export interface TeamCommitNodeRequest extends AsyncIterable<Uint8Array | string> {
  readonly method?: string;
  readonly url?: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

/**
 * `node:http` 的响应（`ServerResponse`）里用到的部分。
 *
 * @public
 */
export interface TeamCommitNodeResponse {
  writeHead(status: number, headers: Record<string, string>): unknown;
  end(body?: Uint8Array): unknown;
}

/**
 * 命令入口的 `node:http` 服务器要定的连接参数（`createServer()` 的选项里的两项）。
 *
 * @public
 */
export interface TeamCommitNodeServerOptions {
  /** 写完一个响应之后，空闲的长连接留多久（毫秒） */
  readonly keepAliveTimeout: number;
  /** 收齐一个请求的请求头的期限（毫秒），不短于 `keepAliveTimeout` */
  readonly headersTimeout: number;
}

/**
 * 命令入口的 `node:http` 服务器参数：与 {@link teamCommitNodeListener} 一起交给 `createServer()`。
 *
 * @remarks
 * `node:http` 默认空闲长连接 5 秒（另加 1 秒余量）就关。客户端或代理比这更久地复用一条空闲连接时，请求恰好在服务端关连接的那一刻
 * 发出，就在半路被关掉，客户端只看到连接断了（命令按 `unavailable` 失败）。会这样复用的有：反向代理与负载均衡（空闲期常见 60 秒）；
 * Node 的 fetch（undici）在事件循环被长任务卡住时，可能来不及丢掉已经到点的空闲连接。
 * 这里的空闲期定为 65 秒，长于这些复用窗口；收齐请求头的期限定为 66 秒，不短于空闲期。
 * Edge Function 的连接由它的运行时管理，不用这一项。
 *
 * @example
 * ```ts
 * import { createServer } from 'node:http';
 *
 * createServer(teamCommitNodeServerOptions, teamCommitNodeListener(handler)).listen(8088);
 * ```
 *
 * @public
 */
export const teamCommitNodeServerOptions: TeamCommitNodeServerOptions = Object.freeze({
  keepAliveTimeout: 65_000,
  headersTimeout: 66_000
});

/** Node 的 fetch 要求以流作请求体时声明半双工。 */
type StreamingInit = RequestInit & { duplex: 'half' };

/** 请求的迭代器包成可取消的流：处理函数读一块才取一块（不预读），取消读取时结束迭代。 */
function streamOf(request: TeamCommitNodeRequest): ReadableStream<Uint8Array> {
  const iterator = request[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(typeof next.value === 'string' ? encoder.encode(next.value) : next.value);
      },
      async cancel() {
        await iterator.return?.();
      }
    },
    { highWaterMark: 0 }
  );
}

/** `node:http` 的请求转成 fetch 的 Request；请求目标连 URL 都构不成时为 `null`。 */
function toRequest(request: TeamCommitNodeRequest): Request | null {
  if (!URL.canParse(request.url ?? '/', 'http://localhost')) return null;
  const url = new URL(request.url ?? '/', 'http://localhost');
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers))
    if (value !== undefined) headers.set(name, typeof value === 'string' ? value : value.join(', '));
  const method = request.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD') return new Request(url, { method, headers });
  const init: StreamingInit = { method, headers, body: streamOf(request), duplex: 'half' };
  return new Request(url, init);
}

/** 请求目标不合法时的响应。 */
const badTarget = () =>
  new Response(JSON.stringify({ error: 'invalid', message: '请求格式错误', details: { problem: 'invalid_path' } }), {
    status: 400,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

/**
 * 把处理函数包成 `node:http` 的请求监听器。
 *
 * @param handler - {@link teamCommitHandler} 或 {@link teamCommitHandlerFromEnv} 的返回值
 * @returns `createServer()` 收的监听器，服务器参数用 {@link teamCommitNodeServerOptions}
 *
 * @example
 * ```ts
 * import { createServer } from 'node:http';
 *
 * createServer(teamCommitNodeServerOptions, teamCommitNodeListener(handler)).listen(8088);
 * ```
 *
 * @public
 */
export function teamCommitNodeListener(
  handler: TeamCommitRequestHandler
): (request: TeamCommitNodeRequest, response: TeamCommitNodeResponse) => Promise<void> {
  return async (request, response) => {
    const converted = toRequest(request);
    const reply = converted ? await handler(converted) : badTarget();
    response.writeHead(reply.status, Object.fromEntries(reply.headers.entries()));
    response.end(new Uint8Array(await reply.arrayBuffer()));
  };
}
