/**
 * @fileoverview 平台客户端用的传输（ADMIN-US-290 阶段 E2，构建计划 X12、X15、§4.1）：给 `TeamCommitClient` 与 `TeamPullClient` 的
 * `fetch`，重发的次数、等待与时限与命令入口的客户端（`api.ts`）是同一份 {@link retryPolicy}。
 *
 * 平台客户端把连不上、网关的错误页与 Edge Function 平台自己的 JSON 错误（`BOOT_ERROR`、`WORKER_LIMIT` 等，没有 `error` 一项）都换成
 * `unavailable` 或 `internal`，分不出命令有没有可能已经执行。这里另记这次请求怎么结束的（{@link TransportOutcome}），与平台客户端抛出的
 * 错误一起交给 `adminErrorOf()`；没有得到平台的回应时只看它。
 */
import { CollaborationError } from '../model.js';
import { adminMessages, teamCodeTable, type TransportOutcome } from '../team-commands/errors.js';
import { jsonValue, retryableStatuses, retryDelay, retryPolicy, sendOnce, sleep, type Reply } from './retry.js';

/** {@link adminTeamFetch} 的装配项：与命令入口的客户端（`CollaborationApi`）同样的三项。 */
export interface AdminTeamFetchOptions {
  /** 当前上下文的标识：与建这份传输时不同，即账号或工作台已切换，不再发出。 */
  readonly context: () => unknown;
  /**
   * 当前会话的访问令牌，与平台客户端的 `accessToken` 给同一个：第一次发送用平台客户端写好的，之后每次重发换上最新的（等待期间令牌可能已
   * 刷新）。
   */
  readonly token: () => Promise<string>;
  /** 重发之前的等待，默认按毫秒计时；测试可注入。 */
  readonly wait?: (ms: number) => Promise<void>;
}

/** 一次平台调用用的传输。 */
export interface AdminTeamFetch {
  /** 交给平台客户端的 `fetch`。 */
  readonly fetch: typeof globalThis.fetch;
  /**
   * 请求怎么结束的，平台客户端抛错之后读。请求没有发出、平台客户端在本机就拒绝（例如没有会话）时是 `answered`：不是传输的失败，按错误
   * 本身换。
   */
  readonly outcome: () => TransportOutcome;
}

/** 平台格式的错误响应体：`error` 是平台的错误码（{@link teamCodeTable} 穷尽了它们）。网关与 Edge Function 平台的 JSON 错误不是。 */
function isRefusal(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const code: unknown = Reflect.get(value, 'error');
  return typeof code === 'string' && Object.hasOwn(teamCodeTable, code);
}

/** 不再重发之后这次请求怎么结束的。成功的回应只要是 JSON（没有回执时就是 `null`），不成功的要是平台的格式。 */
function outcomeOf(reply: Reply): TransportOutcome {
  if (reply.status === 0) return 'network';
  if (retryableStatuses.has(reply.status)) return 'unavailable';
  const value = jsonValue(reply);
  const answered = reply.ok ? value !== undefined : isRefusal(value);
  return answered ? 'answered' : 'uncertain';
}

/**
 * 交给平台客户端的响应：平台的回应原样；一次回应都没有收到时与原生 `fetch` 一样失败；其余没有可读的内容，只留状态码，2xx 写成 502——平台
 * 客户端对 2xx 会直接解析正文。
 */
function responseOf(reply: Reply, outcome: TransportOutcome): Response {
  if (outcome === 'network') throw new CollaborationError(outcome, adminMessages[outcome]);
  if (outcome !== 'answered') return new Response(null, { status: reply.ok ? 502 : reply.status });
  return new Response(reply.body, { status: reply.status, headers: { 'Content-Type': 'application/json' } });
}

/** 换上最新会话令牌的同一个请求。 */
function renewed(init: RequestInit | undefined, token: string): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token}`);
  return { ...init, headers };
}

/**
 * 建一次平台调用用的传输：每次调用新建一份，在平台客户端取令牌之前建（上下文的标识在此刻记下）。
 *
 * 没有收到回应、503、504 与 546 按 {@link retryPolicy} 重发，每次的地址与请求体逐字节相同；单次满 60 秒中止；不经缓存；每次发出之前核对
 * 上下文。重发之前取不到令牌时不再重发，按上一次发送的结果结束——那一次可能已经执行。
 *
 * @param options - 见 {@link AdminTeamFetchOptions}
 * @returns 见 {@link AdminTeamFetch}
 *
 * @example
 * ```ts
 * const transport = adminTeamFetch({ context: () => this.generation, token });
 * const pulls = new TeamPullClient({ url: '/collaboration-api', accessToken: token, fetch: transport.fetch });
 * try {
 *   return await pulls.merge(partition, pullId, request);
 * } catch (error) {
 *   if (!(error instanceof TeamCommitError)) throw error;
 *   throw adminErrorOf(error, transport.outcome(), { command: 'merge' });
 * }
 * ```
 */
export function adminTeamFetch({ context, token, wait = sleep }: AdminTeamFetchOptions): AdminTeamFetch {
  const started = context();
  let outcome: TransportOutcome = 'answered';
  const demandContext = () => {
    if (context() === started) return;
    outcome = 'cancelled';
    throw new CollaborationError(outcome, adminMessages[outcome]);
  };
  const send: typeof globalThis.fetch = async (input, init) => {
    let request = init;
    for (let attempt = 1; ; attempt++) {
      demandContext();
      const reply = await sendOnce(input, request, retryPolicy.timeoutMs);
      outcome = outcomeOf(reply);
      if (!retryableStatuses.has(reply.status) || attempt >= retryPolicy.attempts) return responseOf(reply, outcome);
      await wait(retryDelay(reply, attempt));
      demandContext();
      request = renewed(init, await token());
    }
  };
  return { fetch: send, outcome: () => outcome };
}
