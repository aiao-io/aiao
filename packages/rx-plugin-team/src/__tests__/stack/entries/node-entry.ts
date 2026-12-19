/**
 * 一次性栈上的 Node 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `node:26-slim` 容器里跑）：`pg` 连接池以
 * `rx_team_commands` 的成员连库，挂到 `node:http`。路径前缀之下是与 README「部署命令入口」的 Node 示例同一份装配
 * （`pgCommitDatabase` + `teamCommitHandlerFromEnv`，不装扩展）；`/ext` 之下另挂 US-334 的测试应用（`stack-extension.ts`）。
 */
import { createServer } from 'node:http';
import pg from 'pg';
import { teamCommitNodeListener } from '../../../server.js';
import { stackHandler } from '../stack-extension.js';

const pool = new pg.Pool({ connectionString: process.env['RX_TEAM_DATABASE_URL'], max: 10 });
const server = createServer(teamCommitNodeListener(stackHandler(process.env, pool, 'node', '')));
// 空闲的长连接让客户端先关：Node 默认 5 秒就关掉空闲连接，真实设备的用例在 PGlite 上一算就是几秒，测试进程的计时器
// 来不及收回连接时，会把下一个请求写进服务端刚关掉的连接（fetch 报连不上）
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(Number(process.env['PORT'] ?? 8088), '0.0.0.0');
