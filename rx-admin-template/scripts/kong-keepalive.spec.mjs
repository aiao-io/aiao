import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { composeFile } from '../deploy/scripts/lib/paths.mjs';

/** PostgREST 的连接空闲这么久之后随时可能关闭。 */
const POSTGREST_IDLE_SECONDS = 30;

// Kong 复用到 PostgREST 的连接，默认空闲 60 秒才丢。PostgREST 关闭的那一刻正好有 POST 走这条连接时，Kong 不能重发
// （POST 不是幂等的），浏览器收到 502。
test('预演栈的 Kong 先于 PostgREST 丢掉空闲连接', async () => {
  const compose = await readFile(composeFile, 'utf8');
  const kong = compose.split(/^(?= {2}[\w-]+:$)/m).find(service => service.startsWith('  kong:\n'));
  const [, seconds] = kong.match(/^ {6}KONG_UPSTREAM_KEEPALIVE_IDLE_TIMEOUT: (\d+)$/m) ?? [];
  assert.ok(seconds, 'Kong 没有设空闲超时，沿用默认的 60 秒');
  assert.ok(Number(seconds) > 0, '0 表示永不丢弃');
  assert.ok(Number(seconds) < POSTGREST_IDLE_SECONDS, `${seconds} 秒不早于 PostgREST 的 ${POSTGREST_IDLE_SECONDS} 秒`);
});
