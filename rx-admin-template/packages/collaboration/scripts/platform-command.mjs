// 基准里经 Edge Function 发命令的一份共用写法（ADMIN-US-290 阶段 E2，AC#15）：Admin 的命令入口只收 16 种 Admin 专属命令，13 种上移命令改经
// 平台的命令入口（浏览器同一份客户端映射，`runOnPlatform`）；Admin 专属命令照旧 POST `workspaces/:团队/:应用/commands`。两条路都交回
// 状态、结果、服务端耗时（Server-Timing）与端到端耗时，一条上移命令可能发出不止一个 HTTP 请求（`requests` 逐个列出）。
import { CollaborationError } from '../dist/server/model.js';
import { runOnPlatform } from '../dist/server/server/team-route.js';
import { isPlatformCommand } from '../dist/server/team-commands.js';

const serverMsOf = response => {
  const timing = /app;dur=([\d.]+)/.exec(response.headers.get('server-timing') ?? '');
  return timing ? Number(timing[1]) : null;
};

/**
 * 发一条命令。
 * @param {object} options
 * @param {string} options.url Edge Function 的地址（含函数名）
 * @param {import('pg').Pool} options.pool 读客户端「此刻的状态」的连接池（平台 PR 的修订号、记录的位置；不经 Edge Function，不计时）
 * @param {string} options.token 调用者的令牌
 * @param {{ teamId: string, appId: string }} options.partition 团队与应用
 * @param {{ type: string, operationId: string }} options.command 命令（带 `operationId`）
 * @returns {Promise<{ status: number, body: Record<string, unknown>, wallMs: number, serverMs: number | null, requests: { wallMs: number, serverMs: number | null, bytes: number }[] }>}
 */
export async function sendCommand({ url, pool, token, partition, command }) {
  const requests = [];
  const started = performance.now();
  if (!isPlatformCommand(command)) {
    const response = await fetch(`${url}/workspaces/${partition.teamId}/${partition.appId}/commands`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(command)
    });
    const body = await response.json().catch(() => ({}));
    const wallMs = performance.now() - started;
    const serverMs = serverMsOf(response);
    return {
      status: response.status,
      body,
      wallMs,
      serverMs,
      requests: [{ wallMs, serverMs, bytes: Buffer.byteLength(JSON.stringify(command)) }]
    };
  }
  const recording = async (input, init) => {
    const begun = performance.now();
    const response = await fetch(input, init);
    requests.push({
      wallMs: performance.now() - begun,
      serverMs: serverMsOf(response),
      bytes: typeof init?.body === 'string' ? Buffer.byteLength(init.body) : 0
    });
    return response;
  };
  try {
    const body = await runOnPlatform(pool, { url, fetch: recording }, token, partition, command);
    return { status: 200, ...summary(requests, started), body };
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return {
      status: 400,
      ...summary(requests, started),
      body: { error: error.code, message: error.message, details: error.details }
    };
  }
}

/** 一条上移命令的耗时：服务端耗时取最重的一个请求（写命令本身），端到端取整条命令。 */
function summary(requests, started) {
  const served = requests.map(request => request.serverMs).filter(value => value !== null);
  return {
    wallMs: performance.now() - started,
    serverMs: served.length ? Math.max(...served) : null,
    requests
  };
}
