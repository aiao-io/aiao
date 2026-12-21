// 基准脚本的平台路线（ADMIN-US-290 阶段 E2，D-46 判据 C24 的复测）：十二种上移命令（`team-commands.ts` 的 `platformCommandTypes`）与浏览器
// 同一条路——客户端的命令映射 `runPlatformCommand`、平台的 `TeamCommitClient` / `TeamPullClient`，请求落在运行时同一个入口的
// `teams/:团队/apps/:应用/...`；Admin 专属命令（分支、讨论、通知等）照旧走 Admin 自己的命令入口（`POST workspaces/:团队/:应用/commands`）。
// 两种用法：
// - 进程内（种子与不含 HTTP 的基准）：`platformRepository()` 给仓储套一层，`operation()` 对上移命令装一个与运行时同样装配的处理函数
//   （`commandHandler` 加 `teamCommandEntry`），其余照旧交给仓储；
// - 经 HTTP（Edge Function 的基准）：`liftedRequest()` 对一个已经在跑的入口发一条上移命令，返回状态、结果与每个 HTTP 请求的响应头，调用方据此取
//   服务端耗时与关闭事件。
import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import { CollaborationError } from '../dist/server/model.js';
import { commandHandler } from '../dist/server/server/handler.js';
import { defaultQuota } from '../dist/server/server/quota.js';
import { pgAdminCommandApp } from '../dist/server/server/team-app-store.js';
import { adminCommandExtension } from '../dist/server/server/team-command-extension.js';
import { teamCommandEntry } from '../dist/server/server/team-entry.js';
import { isPlatformCommand, runPlatformCommand } from '../dist/server/team-commands.js';

export { isPlatformCommand };

/**
 * 命令发出时客户端要知道的几项：基准的场景里没有冲突选择（`resolutions` 一律为空）、变更请求都是新建的（送审走一步送审），改保护的命令自己带
 * `keepApprovals`，所以三项都是空的；要知道变更请求的修订号时读平台（{@link pullOf}），与浏览器从读取层拿到的是同一个值。
 */
export const noFacts = { locate: () => undefined, pull: () => undefined, keepApprovals: undefined };

/**
 * 用 `token` 的身份连到 `url` 的平台入口的两个客户端（提交交换的 `supabase` 只在下发时用，这里不需要）。
 *
 * @param {{ url: string; token: string; fetch: typeof fetch }} options - 入口地址（含 Edge Function 的路径前缀）、访问令牌与发请求用的 fetch
 */
export function platformClients({ url, token, fetch }) {
  const options = { url, accessToken: async () => token, fetch };
  return { commits: new TeamCommitClient({ ...options, supabase: {} }), pulls: new TeamPullClient(options) };
}

/**
 * 读一个变更请求（平台的 GET）：发依赖修订号的命令之前取它的修订号，与浏览器从读取层拿到的是同一个值。
 *
 * @returns 平台的变更请求（`revision`、`candidateId` 等）
 */
export async function pullOf(options, partition, prId) {
  return (await platformClients(options).pulls.read(partition, prId)).pull;
}

/**
 * 对一个在跑的入口发一条上移命令，每个 HTTP 请求的状态、响应头与请求体字节数记在 `requests` 里。成功时 `body` 是 Admin 命令的结果，
 * Admin 的拒绝换成 `{ error, message, details }`，`status` 是那个唯一响应的状态。调用方按「一个命令一个请求」取样：发出的不是一个请求（重试、预检）时报错；
 * 没带令牌、或客户端在发请求之前就拒绝（没有应答可报状态）时同样报错，不编一个状态码。
 *
 * @param {{ url: string; token: string; fetch?: typeof fetch; partition: { teamId: string; appId: string }; command: object }} options
 */
export async function liftedRequest({ url, token, fetch: transport = globalThis.fetch, partition, command }) {
  if (!token) throw new Error(`${command.type} 缺少访问令牌`);
  const requests = [];
  const recording = async (input, init) => {
    const response = await transport(input, init);
    requests.push({ status: response.status, headers: response.headers, bytes: Buffer.byteLength(init?.body ?? '') });
    return response;
  };
  const started = performance.now();
  let body;
  let failure;
  try {
    body = await runPlatformCommand(platformClients({ url, token, fetch: recording }), partition, command, noFacts);
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    failure = error;
  }
  const wallMs = performance.now() - started;
  // 没有应答就没有状态可报：客户端在发请求之前抛的 Admin 错误原样抛出，不编一个状态码顶替
  if (requests.length === 0 && failure) throw failure;
  if (requests.length !== 1) throw new Error(`${command.type} 发出了 ${requests.length} 个请求，应当是 1 个`);
  if (failure) body = { error: failure.code, message: failure.message, details: failure.details };
  return { status: requests[0].status, body, wallMs, requests };
}

/** 进程内入口的地址：只用来拼请求的地址，处理函数不看主机。 */
const origin = 'http://bench.local';

/**
 * 给仓储套一层平台路线：`operation()` 对上移命令装一个与运行时同样装配的处理函数（`commandHandler` 加 `teamCommandEntry`，连接池与仓储同一个），
 * 经客户端映射与平台客户端执行，Admin 专属命令照旧交给仓储；`initialize()` 原样转给仓储。进程内的 `fetch` 不含网络，与阶段 C 基准里直接调仓储是
 * 同一种口径（含事务，不含 HTTP）。
 *
 * @param repository - Admin 的仓储（连的是迁移所有者或命令入口的角色，与 `pool` 同一个库）
 * @param pool - 平台入口用的连接池
 * @returns 带 `initialize`、`operation` 与 `pullRevision` 的仓储替身
 */
export function platformRepository(repository, pool) {
  const tokens = new Map();
  const identities = {
    verify: async token => {
      const found = tokens.get(token);
      if (!found) throw new CollaborationError('unauthenticated', '请登录');
      return found;
    }
  };
  const onError = error => {
    console.error(error);
  };
  const handler = commandHandler({
    repository,
    identities,
    origins: [],
    publicConfig: { supabaseUrl: 'http://localhost', supabaseKey: 'anon', quota: defaultQuota },
    onError,
    team: teamCommandEntry({
      pool,
      identities,
      origins: [],
      basePath: '',
      onError,
      extension: adminCommandExtension({ quota: defaultQuota }),
      app: sql => pgAdminCommandApp(sql)
    })
  });
  const options = actor => {
    const token = `bench-${actor.id}`;
    tokens.set(token, actor);
    return { url: origin, token, fetch: (input, init) => handler(new Request(input, init)) };
  };
  return {
    initialize: (...args) => repository.initialize(...args),
    operation(actor, teamId, appId, command) {
      if (!isPlatformCommand(command)) return repository.operation(actor, teamId, appId, command);
      return runPlatformCommand(platformClients(options(actor)), { teamId, appId }, command, noFacts);
    },
    /** 变更请求此刻的平台修订号（发 `pr_state`、`candidate` 之前读，不在计时里）。 */
    async pullRevision(actor, teamId, appId, prId) {
      return (await pullOf(options(actor), { teamId, appId }, prId)).revision;
    }
  };
}
