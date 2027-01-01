/**
 * 本地开发的商城服务（Node 入口，`127.0.0.1:8089`），用户端开发服务器把 `/shop-api/*` 去掉前缀代理到这里。
 * 与部署时同一份装配（`shopServer`），环境变量从本地栈的 `deploy/local/.env.local` 拼出，只拿到 anon key：它经网关读公开目录，
 * 不连数据库。未处理错误脱敏后另发本地错误收集器。改了服务的代码要重启 nx dev（跑的是 `rx-admin-template-shop-server:build` 的产物）。
 */
import { shopServer } from '@aiao/rx-admin-template-shop-server';
import { untilStopped } from '@aiao/supabase-dev';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv } from '../../deploy/scripts/lib/env.mjs';
import { devOrigins, host, shop, shopUrl, stack } from './services.mjs';

/**
 * 商城服务的环境变量（见 `packages/shop-server/src/service.ts`）。
 *
 * @param {Record<string, string>} secrets `.env.local` 的内容
 * @returns {Record<string, string>}
 */
export function shopEnvironment(secrets) {
  return {
    SUPABASE_URL: stack.gateway,
    SUPABASE_ANON_KEY: secrets.ANON_KEY,
    ADMIN_ALLOWED_ORIGINS: devOrigins.join(','),
    ADMIN_ERROR_REPORT_URL: `${stack.collector}/ingest`,
    ADMIN_RELEASE: 'dev'
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = shopServer(shopEnvironment(await loadEnv()));
  untilStopped(() => {
    server.closeAllConnections();
    server.close();
  });
  server.once('error', error => {
    console.error(`商城服务无法监听 ${shopUrl}：${error.message}`);
    process.exit(1);
  });
  server.listen(shop.port, host, () => console.info(`商城服务已就绪：${shopUrl}`));
}
