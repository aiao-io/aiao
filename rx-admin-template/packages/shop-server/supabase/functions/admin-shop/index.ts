/**
 * 商城服务的 Supabase Edge Function：只导入 `pnpm nx build rx-admin-template-shop-server` 打出的自包含产物（入口 `src/edge.ts`）。
 */
import './dist/shop.js';
