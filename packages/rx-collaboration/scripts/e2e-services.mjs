import { printFunctionLog } from './isolated-stack.mjs';

/**
 * 全栈用例里应用自己的服务（`E2eApp.services`，见 `e2e-app.mjs`）：和协作服务同一种运行模式地起，测试服务把产物所在的源上的前缀转发过去。
 *
 * @typedef {object} RunningService
 * @property {string} prefix 源上的地址前缀
 * @property {string} base 服务的地址，前缀去掉之后接在它后面
 * @property {() => Promise<void>} printLog 停之前打印日志：Edge 模式是函数容器的日志，Node 模式的错误已经在标准错误里
 * @property {() => Promise<void>} stop
 */

/** 只在这一段连接上有效的响应头，以及 fetch 解压之后不再成立的两个：转发时不带。 */
const connectionHeaders = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length'
]);
/** 转发时不带给上游的请求头：它们由转发的那次请求自己写。 */
const requestHeaders = new Set(['host', 'connection', 'content-length']);

/** 监听本机的随机端口，返回地址；端口监听不了时报错。 */
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

/**
 * 起一个服务：Node 模式在本进程里监听随机端口，Edge 模式单独一个函数容器——主服务把容器的环境变量交给每个函数，与协作服务同一个容器就会
 * 拿到它的数据库口令与签名密钥。
 *
 * @param {import('./e2e-app.mjs').E2eService} service
 * @param {object} options
 * @param {'node' | 'edge'} options.mode
 * @param {Record<string, string>} options.env 交给服务的环境变量
 * @param {string} [options.network] 函数容器加入的 docker 网络
 * @param {(options: { functions: string, network?: string, env: Record<string, string> }) => Promise<{ origin: string, container: string, logs(): Promise<string>, stop(): Promise<void> }>} options.startFunction
 *   起函数容器，即 `startEdgeFunction`
 * @returns {Promise<RunningService>}
 */
export async function startService({ name, prefix, server, functions }, { mode, env, network, startFunction }) {
  if (mode === 'edge') {
    const edge = await startFunction({ functions, network, env });
    return { prefix, base: `${edge.origin}/${name}`, printLog: () => printFunctionLog(edge), stop: () => edge.stop() };
  }
  const http = server(env);
  const base = await listen(http);
  const stop = () =>
    new Promise(resolve => {
      http.close(() => resolve());
      http.closeAllConnections();
    });
  return { prefix, base, printLog: async () => undefined, stop };
}

/**
 * 这个地址归哪个服务，返回转发到的地址；不归任何服务时为 undefined。前缀只按整段匹配。
 *
 * @param {readonly RunningService[]} services
 * @param {string} url 请求的地址，含查询串
 * @returns {string | undefined}
 */
export function serviceUrl(services, url) {
  const service = services.find(({ prefix }) => url.startsWith(prefix) && /^[/?]/.test(url.slice(prefix.length)));
  return service && `${service.base}${url.slice(service.prefix.length)}`;
}

/**
 * 把一个请求转发到上游，状态、内容与响应头（缓存头也在内）原样带回，与正式部署的反向代理相同。
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} url 上游的地址
 */
export async function forward(request, response, url) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const upstream = await fetch(url, {
    method: request.method,
    headers: Object.fromEntries(Object.entries(request.headers).filter(([name]) => !requestHeaders.has(name))),
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : Buffer.concat(chunks)
  });
  const headers = [...upstream.headers].filter(([name]) => !connectionHeaders.has(name));
  response.writeHead(upstream.status, Object.fromEntries(headers));
  response.end(Buffer.from(await upstream.arrayBuffer()));
}
