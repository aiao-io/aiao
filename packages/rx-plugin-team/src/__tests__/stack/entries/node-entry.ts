/**
 * 一次性栈上的 Node 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `node:26-slim` 容器里跑）：`pg` 连接池以
 * `rx_team_commands` 的成员连库，挂到 `node:http`，服务器参数与 README「部署命令入口」的 Node 示例相同
 * （`teamCommitNodeServerOptions`）。路径前缀之下是与那个示例同一份装配（`pgCommitDatabase` + `teamCommitHandlerFromEnv`，
 * 不装扩展）；`/ext` 之下另挂 US-334 的测试应用、`/push` 之下另挂 US-339 打开了审核中推送的命令入口、`/active-reviewers` 之下另挂
 * US-322 后续打开了 `onlyActiveReviewersBlock` 的命令入口（`stack-extension.ts`），`/deploy` 与 `/deploy-only` 之下另挂 US-340 的
 * 部署登记（`stack-schema.ts`）。
 */
import { createServer } from 'node:http';
import pg from 'pg';
import { teamCommitNodeListener, teamCommitNodeServerOptions } from '../../../server.js';
import { stackHandler } from '../stack-extension.js';
import { withSchemaDeploy } from '../stack-schema.js';

const pool = new pg.Pool({ connectionString: process.env['RX_TEAM_DATABASE_URL'], max: 10 });
const handler = withSchemaDeploy(process.env, pool, 'node', '', stackHandler(process.env, pool, 'node', ''));
createServer(teamCommitNodeServerOptions, teamCommitNodeListener(handler)).listen(
  Number(process.env['PORT'] ?? 8088),
  '0.0.0.0'
);
