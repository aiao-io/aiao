/**
 * 一次性栈上的 Edge Function 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `supabase/edge-runtime` 容器里跑）：与 Node 入口
 * 同一个处理函数，只是环境取自 `Deno.env`、路径前缀是函数名。前缀之下是与 README「部署命令入口」的 Edge Function 示例同一份
 * 装配（不装扩展）；`/rx-team-commits/ext` 之下另挂 US-334 的测试应用、`/rx-team-commits/push` 之下另挂 US-339 打开了
 * 审核中推送的命令入口、`/rx-team-commits/active-reviewers` 之下另挂 US-322 后续打开了 `onlyActiveReviewersBlock` 的命令入口
 * （`stack-extension.ts`），`/rx-team-commits/deploy` 与 `/rx-team-commits/deploy-only` 之下另挂 US-340 的部署登记（`stack-schema.ts`）。
 */
import pg from 'pg';
import { stackHandler } from '../stack-extension.js';
import { withSchemaDeploy } from '../stack-schema.js';

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const env = Deno.env.toObject();
const pool = new pg.Pool({ connectionString: env['RX_TEAM_DATABASE_URL'], max: 3 });
const basePath = '/rx-team-commits';
Deno.serve(withSchemaDeploy(env, pool, 'edge', basePath, stackHandler(env, pool, 'edge', basePath)));
