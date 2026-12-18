/**
 * 一次性栈上的 Edge Function 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `supabase/edge-runtime` 容器里跑）：与 README
 * 「部署命令入口」的 Edge Function 示例同一份代码——同一个处理函数，只是环境取自 `Deno.env`、路径前缀是函数名。
 */
import pg from 'pg';
import { pgCommitDatabase, teamCommitHandlerFromEnv } from '../../../server.js';

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const env = Deno.env.toObject();
const pool = new pg.Pool({ connectionString: env['RX_TEAM_DATABASE_URL'], max: 3 });
Deno.serve(
  teamCommitHandlerFromEnv(env, { database: pgCommitDatabase(pool), entry: 'edge', basePath: '/rx-team-commits' })
);
