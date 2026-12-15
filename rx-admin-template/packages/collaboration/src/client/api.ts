import { CollaborationError, demand, type Command, type QuotaSettings } from '../model.js';
import type { WorkspaceEntry } from '../reader.js';

export type { WorkspaceEntry } from '../reader.js';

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
const retryableStatuses = new Set([0, 503, 504, 546]);
const unavailableMessage = '服务暂时不可用，请稍后按原请求重试';
/** 命令一直没有收到回应（断网、连接被重置、超时）时的说法：命令可能已经送到，按原请求核对或重试（ADMIN-US-232 AC#8）。 */
const networkMessage = '网络中断：没有收到服务端的回应，可以按原请求重试';

/** 一次请求的结果：响应体已读完；`status` 为 0 表示没有收到响应（网络失败或超时）。 */
interface Reply {
  status: number;
  ok: boolean;
  json: boolean;
  retryAfter: string | null;
  body: string;
}
const noReply: Reply = { status: 0, ok: false, json: false, retryAfter: null, body: '' };

/** 这次可重试失败之后应等待的毫秒数：优先服务端的 `Retry-After`（秒），否则指数退避。 */
function retryDelay(reply: Reply, attempt: number): number {
  const header = Number(reply.retryAfter);
  const delay = Number.isFinite(header) && header > 0 ? header * 1000 : retryPolicy.baseDelayMs * 2 ** (attempt - 1);
  return Math.min(delay, retryPolicy.maxDelayMs);
}
/** 声明为 JSON 的响应体解析成对象；不是 JSON、正文损坏或不是对象时为 undefined。 */
function jsonBody(reply: Reply): Record<string, unknown> | undefined {
  if (!reply.json) return undefined;
  try {
    const value: unknown = JSON.parse(reply.body);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 协作命令入口的 HTTP 客户端：只有公开配置与命令两个接口，读取一律经 Supabase 的只读投影（见 `reader.ts`）。
 * 命令请求先向 `token` 取一次最新会话令牌（服务端本地验签）；取令牌期间 `context` 的返回值变化（账号或团队已切换）则放弃请求，
 * 避免用旧上下文发出新请求。命令入口暂时不可用（冷启动失败、超时、连接池耗尽）或请求没有送达（断网、客户端超时）时
 * 按 {@link retryPolicy} 用同一个请求自动重发。
 */
export class CollaborationApi {
  /**
   * @param base 接口路径前缀（同源路径，或 Edge Function 的完整地址）。
   * @param token 返回当前会话的访问令牌；会话失效时应抛出。
   * @param context 返回当前上下文的标识，用于发现取令牌或等待重试期间账号或团队已切换。
   * @param wait 重试前的等待，默认按毫秒计时；测试可注入。
   */
  constructor(
    readonly base: string,
    private readonly token: () => Promise<string>,
    private readonly context: () => unknown = () => undefined,
    private readonly wait: (ms: number) => Promise<void> = sleep
  ) {}
  /** 读取公开配置（Supabase 地址与公开密钥），无需登录。 */
  async config() {
    return this.request<{ supabaseUrl: string; supabaseKey: string; quota: QuotaSettings }>('/config', false);
  }
  /**
   * 提交一条命令。命令入口暂时不可用时自动用同一个请求重发；重发用尽仍不可用时抛出 `unavailable`。
   * 响应不是 JSON 或正文损坏时按「结果不确定」报错，调用方可用原幂等键查询回执或重试。
   */
  async command(context: WorkspaceEntry, command: Command) {
    return this.request<Record<string, unknown>>(
      `/workspaces/${encodeURIComponent(context.teamId)}/${encodeURIComponent(context.appId)}/commands`,
      true,
      command
    );
  }
  private async request<T>(path: string, authenticated: boolean, command?: Command): Promise<T> {
    const context = this.context();
    for (let attempt = 1; ; attempt++) {
      const reply = await this.send(path, authenticated, context, command);
      const exhausted = attempt >= retryPolicy.attempts;
      if (!retryableStatuses.has(reply.status)) return this.parse<T>(reply, command);
      if (exhausted) return this.unavailable(reply, command);
      await this.wait(retryDelay(reply, attempt));
      demand(context === this.context(), 'cancelled', '上下文已切换');
    }
  }
  /** 发出一次请求并读完响应体；网络失败或超时（见 {@link retryPolicy}）时返回「没有收到响应」，交给重试循环。 */
  private async send(path: string, authenticated: boolean, context: unknown, command?: Command): Promise<Reply> {
    const headers: Record<string, string> = {};
    if (authenticated) headers['Authorization'] = `Bearer ${await this.token()}`;
    demand(context === this.context(), 'cancelled', '上下文已切换');
    if (command) headers['Content-Type'] = 'application/json';
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), command ? retryPolicy.timeoutMs : retryPolicy.configTimeoutMs);
    try {
      const response = await fetch(`${this.base}${path}`, {
        method: command ? 'POST' : 'GET',
        headers,
        body: command ? JSON.stringify(command) : undefined,
        cache: 'no-store',
        signal: abort.signal
      });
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
  private parse<T>(reply: Reply, command?: Command): T {
    const result = jsonBody(reply) as
      { error?: string; message?: string; details?: Record<string, unknown> } | undefined;
    // 不是 JSON 或正文损坏：读不出结果，命令按「结果不确定」交给调用方用原幂等键确认
    if (!result)
      throw new CollaborationError(
        command ? 'uncertain' : 'configuration',
        command ? '请求结果不确定，请确认或重试原请求' : '协作服务尚未配置或响应格式不正确'
      );
    // 平台层（网关、Edge Runtime）的 JSON 错误不是本服务的格式，消息不在词条表里，统一显示「请求失败」
    if (!reply.ok)
      throw new CollaborationError(
        result.error ?? 'http',
        result.error ? (result.message ?? '请求失败') : '请求失败',
        result.details
      );
    return result as T;
  }
  /**
   * 重发用尽仍不可用：本服务的 `unavailable` 原样抛出，平台层的失败统一为同一个稳定错误码；命令一次回应都没收到（网络失败或超时）时
   * 是 `network`，写明网络中断（结果仍不确定，调用方按原幂等键核对），读配置时仍是 `unavailable`。
   */
  private unavailable(reply: Reply, command?: Command): never {
    if (command && reply.status === 0) throw new CollaborationError('network', networkMessage);
    const result = jsonBody(reply) ?? {};
    if (result['error'] === 'unavailable' && typeof result['message'] === 'string')
      throw new CollaborationError('unavailable', result['message'], result['details'] as Record<string, unknown>);
    throw new CollaborationError('unavailable', unavailableMessage);
  }
}
