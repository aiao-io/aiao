import { edgeEntry, shopService } from './service.js';

/**
 * Supabase Edge Function 入口（Deno）：与 Node 入口共用同一份装配，只是路径多一段函数名。`scripts/build.mjs` 把它打成自包含的
 * `supabase/functions/admin-shop/dist/shop.js`，函数目录的 `index.ts` 只导入这个产物。配置不全时模块求值即失败，平台按启动失败
 * （503 BOOT_ERROR）回应。
 */
declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

Deno.serve(shopService(Deno.env.toObject(), edgeEntry));
