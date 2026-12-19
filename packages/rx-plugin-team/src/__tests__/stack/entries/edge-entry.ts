/**
 * 一次性栈上的 Edge Function 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `supabase/edge-runtime` 容器里跑）：与 Node 入口
 * 同一个处理函数，只是环境取自 `Deno.env`、路径前缀是函数名。前缀之下是与 README「部署命令入口」的 Edge Function 示例同一份
 * 装配（不装扩展）；`/rx-team-commits/ext` 之下另挂 US-334 的测试应用（`stack-extension.ts`）。
 */
import pg from 'pg';
import { stackHandler } from '../stack-extension.js';

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const env = Deno.env.toObject();
const pool = new pg.Pool({ connectionString: env['RX_TEAM_DATABASE_URL'], max: 3 });
Deno.serve(stackHandler(env, pool, 'edge', '/rx-team-commits'));
