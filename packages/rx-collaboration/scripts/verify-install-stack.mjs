import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { verifyInstallSet } from '../dist/server/install-check.js';
import { loadE2eApp } from './e2e-app.mjs';

/**
 * 一次性栈跑完之后的安装集核对（ADMIN-US-281 AC#10，取代「public 里 AiaoRX 的对象只有授权函数」）：按
 * 登记的基线（`supabase/install-baseline.json`，应用登记了应用目录的再加上它自己的那一份）逐表、逐函数、逐角色比对，有偏差时逐条列出并以
 * 非零退出。隔离栈的数据库端口不映射到宿主机，与 `browser-server.mjs` 一样经 `docker exec … nc` 转发；栈由 `SUPABASE_CI_ID` 指定，应用由
 * `ADMIN_E2E_APP` 指定。
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const stackId = process.env['SUPABASE_CI_ID'];
if (!stackId) throw new Error('SUPABASE_CI_ID is required');
const compose = await readFile(path.join(root, 'docker/docker-compose.ci.yml'), 'utf8');
const password = compose
  .match(/POSTGRES_PASSWORD:\s*([^\n]+)/)?.[1]
  .trim()
  .replace(/^['"]|['"]$/g, '');
if (!password) throw new Error('Missing POSTGRES_PASSWORD in docker/docker-compose.ci.yml');
const container = `rx-supabase-db-${stackId}`;
const relay = net.createServer(socket => {
  const tunnel = spawn('docker', ['exec', '-i', container, 'nc', '127.0.0.1', '5432'], {
    stdio: ['pipe', 'pipe', 'ignore']
  });
  socket.pipe(tunnel.stdin);
  tunnel.stdout.pipe(socket);
  socket.on('error', () => tunnel.stdin.end());
  tunnel.stdin.on('error', () => socket.destroy());
  tunnel.on('exit', () => socket.destroy());
});
await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
const url = new URL(`postgres://127.0.0.1:${relay.address().port}/postgres`);
url.username = 'postgres';
url.password = password;
const client = new pg.Client({ connectionString: url.href });
try {
  await client.connect();
  const deviations = await verifyInstallSet(client, { application: (await loadE2eApp()).application });
  if (deviations.length) {
    console.error(`安装集核对失败（${deviations.length} 处）：\n${deviations.map(line => `  - ${line}`).join('\n')}`);
    process.exitCode = 1;
  } else console.info('安装集核对通过');
} finally {
  await client.end().catch(() => undefined);
  relay.close();
}
