/**
 * @fileoverview 把 fetch 风格的处理函数挂到 `node:http` 上（US-321 的 Node 入口）。
 *
 * @remarks
 * 只按结构使用 `IncomingMessage` / `ServerResponse`，不导入任何 `node:` 模块：`./server` 因此在 Deno 与 Workers 里同样能导入。
 * 请求体以流交给处理函数，超过上限时处理函数取消读取，这里随之停止迭代请求。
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
 * @returns `createServer()` 收的监听器
 *
 * @example
 * ```ts
 * import { createServer } from 'node:http';
 *
 * createServer(teamCommitNodeListener(handler)).listen(8088);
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
