/**
 * @fileoverview 组合入口（ADMIN-US-290 阶段 E2，构建计划 X1、§3.1）：平台的命令入口与 Admin 的命令入口共用一个地址、一个前缀与一份来源白名单。
 * Node 入口（`http.ts`）与 Supabase Edge Function（`edge.ts`）拿到的都是它，不必知道一个命令归谁处理。
 */
import { entryPath, type CommandHandler } from './handler.js';

/** {@link compositeHandler} 的装配项。两个处理函数都不带自己的 `basePath`：前缀由组合入口去掉。 */
export interface CompositeHandlerOptions {
  /** Admin 的命令入口（`commandHandler()`）：`/teams` 之外的全部接口。 */
  readonly admin: CommandHandler;
  /** 平台的命令入口（`teamCommitHandler()`）：`/teams` 之下的全部接口。 */
  readonly team: (request: Request) => Promise<Response>;
  /** 入口自身的路径前缀，没有时传空串；开发代理带来的 `/collaboration-api` 同样可有可无（见 `handler.ts` 的 `entryPath()`）。 */
  readonly basePath: string;
}

/** Node 的 fetch 要求以流作请求体时声明半双工。 */
type StreamingInit = RequestInit & { duplex: 'half' };

/**
 * 同一个请求换成去掉前缀的路径：路径保持编码原样，由各自的处理函数解码一次；请求体是同一个流，不先读完，上限由处理函数边读边核对。
 * 只改路径，不拿它重新解析地址：以 `//` 开头的路径会被当成另一个主机。
 */
function forwarded(request: Request, path: string): Request {
  const url = new URL(request.url);
  url.pathname = path;
  const { method, headers, signal } = request;
  if (method === 'GET' || method === 'HEAD') return new Request(url, { method, headers, signal });
  const init: StreamingInit = { method, headers, signal, body: request.body, duplex: 'half' };
  return new Request(url, init);
}

/**
 * 组合入口：去掉入口的前缀之后，`/teams` 之下交给平台，其余交给 Admin（只按整段匹配），两边拿到的都是去掉前缀的请求。预检同样按路径
 * 分发，两边回同样的方法与头。
 *
 * 每个响应都带 `Server-Timing: app;dur=<毫秒>`（组合入口自己的耗时，含处理函数；口径同 `commandHandler()`，ADMIN-US-217 AC#6）；放行的
 * 跨源响应露出 `Retry-After` 与 `Server-Timing`，浏览器脚本才读得到。平台自己只露出 `Retry-After`，也不报耗时，在这里补齐。
 *
 * @param options - 两个处理函数与入口的前缀
 * @returns 挂到 Node 或 Edge Function 上的处理函数
 */
export function compositeHandler(options: CompositeHandlerOptions): CommandHandler {
  const { admin, team, basePath } = options;
  return async request => {
    const started = performance.now();
    const path = entryPath(new URL(request.url).pathname, basePath);
    const handle = path === '/teams' || path.startsWith('/teams/') ? team : admin;
    const response = await handle(forwarded(request, path));
    const { headers } = response;
    headers.set('Server-Timing', `app;dur=${(performance.now() - started).toFixed(1)}`);
    // 来源没有放行的响应不带任何跨源许可（两边都在核对来源之后才写），这里也不补
    if (headers.has('Access-Control-Allow-Origin'))
      headers.set('Access-Control-Expose-Headers', 'Retry-After, Server-Timing');
    return response;
  };
}
