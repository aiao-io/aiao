/**
 * 命令入口的健康检查（ADMIN-US-217 AC#7）：`GET /health` 并行探测数据库与 Auth，两项都可用为 ok（200），任一不可用为
 * unavailable（503）。报告只带状态、耗时与可公开的原因（超时、出错及其 SQLSTATE / 系统错误码、HTTP 状态），不带连接串、密钥、
 * 令牌或错误原文。Node 入口与 Edge Function 共用（只用 fetch 与 `pg` 的查询接口）。
 */

import { trimTrailingSlashes } from '../trailing-slashes.js';

/** 一个组件的状态。 */
export type HealthState = 'ok' | 'unavailable';
/** 一个组件的检查结果。 */
export interface ComponentHealth {
  status: HealthState;
  /** 探测耗时（毫秒）。 */
  latencyMs: number;
  /** 不可用的原因：超时、出错，或对端以非 2xx 状态应答。 */
  reason?: 'timeout' | 'error' | 'status';
  /** 可公开的代码：数据库的 SQLSTATE、系统错误码（如 `ECONNREFUSED`）或 HTTP 状态；没有时不出现。 */
  code?: string;
}
/** `GET /health` 的响应体。 */
export interface HealthReport {
  status: HealthState;
  /** 入口：`node` 或 `edge`。 */
  entry: string;
  /** 发布标识（`ADMIN_RELEASE`），流水线据此确认在线的是哪一次发布；没有配置时为 null。 */
  release: string | null;
  checks: { database: ComponentHealth; auth: ComponentHealth };
}
/** 一个组件探针：正常返回即可用；抛错即不可用。超时由 {@link healthCheck} 经 `signal` 通知探针放弃。 */
export type HealthProbe = (signal: AbortSignal) => Promise<void>;
/** 健康检查的装配项。 */
export interface HealthOptions {
  entry: string;
  release: string | null;
  probes: { database: HealthProbe; auth: HealthProbe };
  /** 每个探针的时限，默认 3000 毫秒。 */
  timeoutMs?: number;
  /**
   * 一次探测结果的复用时长（毫秒），默认 1000，从探测结束算起：探测进行中与结束后这段时间里的请求共用同一份报告。
   * `/health` 不要求令牌（部署探针直接访问），复用使它无论被调用多频繁，每个进程同时最多只有一次探测占用连接池与出站 Auth 请求。
   */
  reuseMs?: number;
  /** 取当前毫秒数，测试注入。 */
  now?: () => number;
}

/** 探针以非 2xx 应答时抛出：只带 HTTP 状态，作为可公开的原因。 */
export class ProbeStatusError extends Error {
  constructor(readonly status: number) {
    super(`probe answered ${status}`);
    this.name = 'ProbeStatusError';
  }
}
/** 探针超时：带着它中止探针，并据此判为 timeout。 */
const timedOut = () => new DOMException('health probe timed out', 'TimeoutError');
/** 可公开的错误码：SQLSTATE（5 位）或系统错误码，其余不带出。 */
const publicCode = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{1,40})$/.test(code) ? code : undefined;
};

/** 失败的原因与代码：只取可公开的部分。 */
function failure(error: unknown, signal: AbortSignal): Pick<ComponentHealth, 'reason' | 'code'> {
  if (signal.aborted) return { reason: 'timeout' };
  if (error instanceof ProbeStatusError) return { reason: 'status', code: String(error.status) };
  const code = publicCode(error);
  return code ? { reason: 'error', code } : { reason: 'error' };
}

/** 在时限内运行一个探针：超时即中止并判为不可用，不等探针自己返回。 */
async function measure(probe: HealthProbe, timeoutMs: number, now: () => number): Promise<ComponentHealth> {
  const controller = new AbortController();
  const started = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort(timedOut());
      reject(timedOut());
    }, timeoutMs);
  });
  try {
    await Promise.race([probe(controller.signal), deadline]);
    return { status: 'ok', latencyMs: now() - started };
  } catch (error) {
    return { status: 'unavailable', latencyMs: now() - started, ...failure(error, controller.signal) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 建出健康检查：并行探测数据库与 Auth，返回 {@link HealthReport}。探测进行中与结束后 `reuseMs` 内的调用共用同一份报告
 * （见 {@link HealthOptions.reuseMs}）；探针从不抛错（失败都折算成报告），共用的 Promise 因此总能结算。
 */
export function healthCheck(options: HealthOptions): () => Promise<HealthReport> {
  const timeoutMs = options.timeoutMs ?? 3000;
  const reuseMs = options.reuseMs ?? 1000;
  const now = options.now ?? (() => Date.now());
  const probe = async (): Promise<HealthReport> => {
    const [database, auth] = await Promise.all([
      measure(options.probes.database, timeoutMs, now),
      measure(options.probes.auth, timeoutMs, now)
    ]);
    return {
      status: database.status === 'ok' && auth.status === 'ok' ? 'ok' : 'unavailable',
      entry: options.entry,
      release: options.release,
      checks: { database, auth }
    };
  };
  let latest: { report: Promise<HealthReport>; until: number } | undefined;
  return () => {
    if (latest && now() < latest.until) return latest.report;
    const current = { report: probe(), until: Number.POSITIVE_INFINITY };
    void current.report.then(() => {
      current.until = now() + reuseMs;
    });
    latest = current;
    return current.report;
  };
}

/**
 * 数据库探针的时限。pg 的查询不接受 AbortSignal，超时后探测仍会占着连接，所以探测自己有界：
 * 服务端语句时限只作用于这次探测（与查询同一条多语句消息，在其隐式事务里 `SET LOCAL`，结束即失效），数据库挂起或等锁时由数据库取消语句；
 * 客户端等应答的上限覆盖连接黑洞（数据库收不到取消也回不了话），到时 pg 以错误结束查询，连接池随之销毁这条连接、归还槽位。
 */
const databaseProbeLimits = { statementTimeoutMs: 3000, readTimeoutMs: 4000 };

/**
 * 数据库探针：以命令入口自己的连接池（协作专用角色，生产经 Supavisor）读一行治理表，连通、认证与授权都在其中——
 * 迁移把授权弄坏、口令不对或连接池不可达，都会在这里显出来。探测的工作本身有界（{@link databaseProbeLimits}），
 * 不因健康检查先超时返回而长期占用命令共用的连接池。
 */
export function databaseProbe(pool: {
  query(config: { text: string; query_timeout: number }): Promise<unknown>;
}): HealthProbe {
  return async () => {
    await pool.query({
      text: `SET LOCAL statement_timeout = ${databaseProbeLimits.statementTimeoutMs}; SELECT team_id FROM admin_private.workspaces LIMIT 1`,
      query_timeout: databaseProbeLimits.readTimeoutMs
    });
  };
}

/** Auth 探针：带公开 key 访问 GoTrue 的健康接口（`<SUPABASE_URL>/auth/v1/health`），2xx 即可用。 */
export function authProbe(options: { url: string; key: string; fetch?: typeof globalThis.fetch }): HealthProbe {
  const request = options.fetch ?? fetch;
  const endpoint = `${trimTrailingSlashes(options.url)}/auth/v1/health`;
  return async signal => {
    const response = await request(endpoint, { headers: { apikey: options.key, accept: 'application/json' }, signal });
    await response.body?.cancel();
    if (!response.ok) throw new ProbeStatusError(response.status);
  };
}
