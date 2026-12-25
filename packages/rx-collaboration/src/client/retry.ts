/**
 * @fileoverview 命令请求的自动重发：次数、等待、时限与单次发送，两处共用——命令入口的客户端（`api.ts`）与平台客户端用的传输
 * （`team-transport.ts`，ADMIN-US-290 阶段 E2）。重发的循环各写各的：成功与失败怎么交回不同。
 */

/**
 * 命令入口暂时不可用时的自动重试：最多发送 {@link retryPolicy.attempts} 次（首次加三次重发），每次等待服务端 `Retry-After` 给出的秒数，
 * 没有给出时按 0.5、1、2 秒退避；单次等待不超过 {@link retryPolicy.maxDelayMs}。重发的是同一个请求、同一个幂等键，
 * 服务端按回执保证同一操作只执行一次。单次请求（含读完响应体）超时即中止，与断网一样按不可用重发：命令的上限
 * {@link retryPolicy.timeoutMs} 留足 4 MiB 请求体在慢速上行链路上传完的时间；公开配置很小，上限 {@link retryPolicy.configTimeoutMs}
 * 短得多，假在线（连着网络却到不了服务）时登录会话能尽快改用缓存的配置。
 */
export const retryPolicy = {
  attempts: 4,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  timeoutMs: 60_000,
  configTimeoutMs: 10_000
};
/**
 * 可重试的响应：没有收到响应（`0`：断网、连接被重置、DNS 失败或客户端超时），本服务的 503 `unavailable`（连接池耗尽、数据库超时等），
 * 以及 Supabase Edge Function 平台的冷启动失败（503 BOOT_ERROR）、网关超时（504）与资源上限（546 WORKER_LIMIT）。
 * 其余失败（含结果不确定的 502）只发一次。
 */
export const retryableStatuses: ReadonlySet<number> = new Set([0, 503, 504, 546]);

/** 一次请求的结果：响应体已读完；`status` 为 0 表示没有收到响应（网络失败或超时）。 */
export interface Reply {
  readonly status: number;
  readonly ok: boolean;
  /** 声明为 JSON（正文是不是合法的 JSON 见 {@link jsonValue}） */
  readonly json: boolean;
  readonly retryAfter: string | null;
  readonly body: string;
}
const noReply: Reply = { status: 0, ok: false, json: false, retryAfter: null, body: '' };

/**
 * 这次可重试失败之后应等待多久：优先服务端的 `Retry-After`（秒），否则指数退避，都不超过 {@link retryPolicy.maxDelayMs}。
 *
 * @param reply - 这次请求的结果
 * @param attempt - 这是第几次发送，从 1 起
 * @returns 毫秒数
 */
export function retryDelay(reply: Reply, attempt: number): number {
  const header = Number(reply.retryAfter);
  const delay = Number.isFinite(header) && header > 0 ? header * 1000 : retryPolicy.baseDelayMs * 2 ** (attempt - 1);
  return Math.min(delay, retryPolicy.maxDelayMs);
}

/**
 * 声明为 JSON 的响应体解析出的值（可以是 `null`）。
 *
 * @param reply - 一次请求的结果
 * @returns 解析出的值；没有声明为 JSON 或正文损坏时为 undefined
 */
export function jsonValue(reply: Reply): unknown {
  if (!reply.json) return undefined;
  try {
    return JSON.parse(reply.body);
  } catch {
    return undefined;
  }
}

/**
 * 重发之前的等待，按毫秒计时。
 *
 * @param ms - 毫秒数
 * @returns 到时兑现
 */
export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 用全局 `fetch` 发出一次请求（不经缓存）并读完响应体；网络失败，或满 `timeoutMs` 还没读完（中止这次请求）时返回「没有收到响应」，
 * 交给调用方的重试循环。
 *
 * @param input - 请求地址
 * @param init - 请求的方法、头与正文
 * @param timeoutMs - 时限（毫秒）
 * @returns 这次请求的结果
 */
export async function sendOnce(
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Reply> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, cache: 'no-store', signal: abort.signal });
    return {
      status: response.status,
      ok: response.ok,
      json: !!response.headers.get('content-type')?.includes('application/json'),
      retryAfter: response.headers.get('retry-after'),
      body: await response.text()
    };
  } catch {
    return noReply;
  } finally {
    clearTimeout(timer);
  }
}
