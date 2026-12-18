/**
 * 一次性栈上的 Node 命令入口（`scripts/stack.mjs` 用 esbuild 打包，在 `node:26-slim` 容器里跑）：与 README「部署命令入口」的
 * Node 示例同一份代码——`pg` 连接池以 `rx_team_commands` 的成员连库，处理函数按环境装配，挂到 `node:http`。
 */
import { createServer } from 'node:http';
import pg from 'pg';
import { pgCommitDatabase, teamCommitHandlerFromEnv, teamCommitNodeListener } from '../../../server.js';

const pool = new pg.Pool({ connectionString: process.env['RX_TEAM_DATABASE_URL'], max: 10 });
const handler = teamCommitHandlerFromEnv(process.env, { database: pgCommitDatabase(pool), entry: 'node' });
createServer(teamCommitNodeListener(handler)).listen(Number(process.env['PORT'] ?? 8088), '0.0.0.0');
