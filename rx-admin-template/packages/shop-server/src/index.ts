/**
 * 商城服务：模板自己的服务端（ADMIN-US-293），现在有公开目录的版本清单与共享快照两个接口（US-248）。
 * Node 进程的产物是 `dist/main.js`，Supabase Edge Function 在 `supabase/functions/admin-shop`；这里导出的是嵌进别的进程用的部分。
 */
export type { ShopHandler } from './handler.js';
export { listenPort, shopServer } from './server.js';
export {
  edgeEntry,
  edgeFunctionName,
  nodeEntry,
  shopService,
  type ShopEntry,
  type ShopEnvironment,
  type ShopServiceOptions
} from './service.js';
