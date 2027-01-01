import { listenPort, shopServer } from './server.js';

/**
 * 商城服务的 Node 进程（产物 `dist/main.js`，自包含）：环境变量见 `service.ts`，另有监听端口 `ADMIN_SHOP_PORT`（默认 8089）与
 * 监听地址 `ADMIN_SHOP_HOST`（默认全部地址）。收到 SIGTERM 或 SIGINT 后不再接受新连接，等在途请求结束；10 秒后强制断开。
 */
const shutdownGraceMs = 10_000;
const server = shopServer(process.env);
const port = listenPort(process.env);
const host = process.env['ADMIN_SHOP_HOST'] || undefined;

function stop(): void {
  server.close();
  setTimeout(() => server.closeAllConnections(), shutdownGraceMs).unref();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
server.listen({ port, host }, () => console.info(`商城服务已就绪：${host ?? '*'}:${port}`));
