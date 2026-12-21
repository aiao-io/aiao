import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CollaborationError, demand, type Command, type QuotaSettings } from '../model.js';
import type { WorkspaceEntry } from '../reader.js';
import {
  isPlatformCommand,
  platformReceipt,
  runPlatformCommand,
  type PlatformClients,
  type PlatformCommandType,
  type PlatformFacts
} from '../team-commands.js';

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
/** 命令的响应读不出结果（不是 JSON、正文损坏）时的说法：命令可能已经生效，调用方用原幂等键确认或重试。 */
const uncertainMessage = '请求结果不确定，请确认或重试原请求';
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
/** 解析声明为 JSON 的响应体（任何 JSON 值，含 `null`）；正文损坏时为 undefined。 */
function parsedBody(body: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(body) as unknown };
  } catch {
    return undefined;
  }
}
/** 命令入口上的分区。 */
const partitionOf = (context: WorkspaceEntry) => ({ teamId: context.teamId, appId: context.appId });
/** 发出一次请求并读完响应体，超过 `timeoutMs` 即中止；网络失败或超时返回「没有收到响应」。 */
async function fetchReply(
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: BodyInit | null },
  timeoutMs: number
): Promise<Reply> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, cache: 'no-store', signal: abort.signal });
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

/**
 * 上移命令（`team-commands.ts` 的 {@link PlatformCommandType}）要用到的两样东西：以当前用户身份连接的 Supabase 客户端（平台的提交交换客户端
 * 必填，上传与查回执不经它），与按客户端此刻状态给出的几项（冲突位置、已有的变更请求、现行的保留批准）。
 */
export interface PlatformSupport {
  /** 当前用户的 Supabase 客户端；认证未配置时应抛出。 */
  readonly supabase: () => SupabaseClient;
  /** 命令发出时才读：此刻的冲突位置、已有的变更请求与现行主干保护。 */
  readonly facts: () => PlatformFacts;
}

/**
 * 协作命令入口的 HTTP 客户端：只有公开配置与命令两个接口，读取一律经 Supabase 的只读投影（见 `reader.ts`）。
 * Admin 自己的命令发往 `POST workspaces/:团队/:应用/commands`；十二种上移命令经平台的提交交换与数据 PR 客户端发往同一个地址的
 * `teams/:团队/apps/:应用/...`（ADMIN-US-290 阶段 E2），平台客户端的 `fetch` 注入的是本类的传输：重试、超时、上下文切换与错误分类
 * 与 Admin 自己的命令完全相同，回执也按幂等键经平台的只读接口查（{@link CollaborationApi.platformReceipt}）。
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
   * @param platform 上移命令用的平台客户端所需；只发 Admin 自己的命令与读公开配置时不需要。
   */
  constructor(
    readonly base: string,
    private readonly token: () => Promise<string>,
    private readonly context: () => unknown = () => undefined,
    private readonly wait: (ms: number) => Promise<void> = sleep,
    private readonly platform?: PlatformSupport
  ) {}
  /** 读取公开配置（Supabase 地址与公开密钥），无需登录。 */
  async config() {
    return this.request<{ supabaseUrl: string; supabaseKey: string; quota: QuotaSettings }>('/config', false);
  }
  /**
   * 提交一条命令。命令入口暂时不可用时自动用同一个请求重发；重发用尽仍不可用时抛出 `unavailable`。
   * 响应不是 JSON 或正文损坏时按「结果不确定」报错，调用方可用原幂等键查询回执或重试。
   */
  async command(context: WorkspaceEntry, command: Command): Promise<Record<string, unknown>> {
    if (isPlatformCommand(command)) {
      const facts = this.support().facts();
      return this.onPlatform(clients => runPlatformCommand(clients, partitionOf(context), command, facts));
    }
    return this.request<Record<string, unknown>>(
      `/workspaces/${encodeURIComponent(context.teamId)}/${encodeURIComponent(context.appId)}/commands`,
      true,
      command
    );
  }
  /**
   * 按幂等键查一条上移命令的回执（只读，不执行、不重发；确认待确认请求用）：上传查提交交换的回执，其余查数据 PR 命令的回执。
   * 传输与重试同命令；Admin 自己的命令的回执仍由读取投影查（`CollaborationReader.receipt`）。
   */
  async platformReceipt(
    context: WorkspaceEntry,
    type: PlatformCommandType,
    operationId: string
  ): Promise<{ status: 'accepted' | 'unknown'; value?: Record<string, unknown> }> {
    return this.onPlatform(clients => platformReceipt(clients, partitionOf(context), type, operationId));
  }
  private support(): PlatformSupport {
    demand(this.platform, 'configuration', '认证未配置');
    return this.platform;
  }
  /**
   * 用平台的客户端做一件事：客户端的 `fetch` 是本类的传输（{@link CollaborationApi.exchange}）。平台客户端会把 `fetch` 抛出的任何错误改写成
   * `unavailable`，所以传输自己的失败（取消、结果不确定、网络、重发用尽）记下来，这件事失败时优先抛它。
   */
  private async onPlatform<T>(run: (clients: PlatformClients) => Promise<T>): Promise<T> {
    const scope = this.context();
    let failure: unknown;
    const transport: typeof fetch = async (input, init) => {
      try {
        return await this.exchange(String(input), init, scope);
      } catch (error) {
        failure = error;
        throw error;
      }
    };
    const accessToken = () => this.token();
    const clients: PlatformClients = {
      commits: new TeamCommitClient({
        supabase: this.support().supabase(),
        url: this.base,
        accessToken,
        fetch: transport
      }),
      pulls: new TeamPullClient({ url: this.base, accessToken, fetch: transport })
    };
    try {
      return await run(clients);
    } catch (error) {
      throw failure ?? error;
    }
  }
  private async request<T>(path: string, authenticated: boolean, command?: Command): Promise<T> {
    const context = this.context();
    for (let attempt = 1; ; attempt++) {
      const reply = await this.send(path, authenticated, context, command);
      const exhausted = attempt >= retryPolicy.attempts;
      if (!retryableStatuses.has(reply.status)) return this.parse<T>(reply, command);
      if (exhausted) return this.unavailable(reply, !!command);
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
    return fetchReply(
      `${this.base}${path}`,
      { method: command ? 'POST' : 'GET', headers, body: command ? JSON.stringify(command) : undefined },
      command ? retryPolicy.timeoutMs : retryPolicy.configTimeoutMs
    );
  }
  /**
   * 平台客户端的传输（它们的 `fetch`）：与 {@link CollaborationApi.request} 同一套重发、超时与取消，对象是平台客户端交来的请求。第一次发送用客户端
   * 取来的令牌，重发前重新取（等待期间令牌可能已刷新）；换了账号或团队即取消。得到响应（含平台的拒绝）时交回，由客户端按平台的错误体解析；
   * 响应读不出结果（不是 JSON）、不是平台的错误体、重发用尽时抛出 Admin 的错误（`uncertain`、`http`、`unavailable`、`network`）。
   */
  private async exchange(url: string, init: RequestInit | undefined, scope: unknown): Promise<Response> {
    const headers = { ...(init?.headers as Record<string, string>) };
    const body = init?.body ?? undefined;
    const timeout = body === undefined ? retryPolicy.configTimeoutMs : retryPolicy.timeoutMs;
    for (let attempt = 1; ; attempt++) {
      if (attempt > 1) headers['authorization'] = `Bearer ${await this.token()}`;
      demand(scope === this.context(), 'cancelled', '上下文已切换');
      const reply = await fetchReply(url, { method: init?.method, headers, body }, timeout);
      if (!retryableStatuses.has(reply.status)) return this.accept(reply);
      if (attempt >= retryPolicy.attempts) return this.unavailable(reply, true);
      await this.wait(retryDelay(reply, attempt));
      demand(scope === this.context(), 'cancelled', '上下文已切换');
    }
  }
  /** 平台客户端收到的响应：必须是 JSON（读不出结果即「结果不确定」）；失败的响应必须带平台的错误体，网关等平台层的 JSON 错误统一显示「请求失败」。 */
  private accept(reply: Reply): Response {
    const parsed = reply.json ? parsedBody(reply.body) : undefined;
    const body = parsed?.value;
    const isObject = typeof body === 'object' && body !== null;
    // 失败的响应必须是 JSON 对象（与 Admin 自己的命令一致），成功的响应可以是任何 JSON（查不到的回执是 `null`）
    if (!parsed || (!reply.ok && !isObject)) throw new CollaborationError('uncertain', uncertainMessage);
    if (!reply.ok && typeof (body as { error?: unknown }).error !== 'string')
      throw new CollaborationError('http', '请求失败', (body as { details?: Record<string, unknown> }).details);
    return new Response(reply.body, { status: reply.status, headers: { 'Content-Type': 'application/json' } });
  }
  private parse<T>(reply: Reply, command?: Command): T {
    const result = jsonBody(reply) as
      { error?: string; message?: string; details?: Record<string, unknown> } | undefined;
    // 不是 JSON 或正文损坏：读不出结果，命令按「结果不确定」交给调用方用原幂等键确认
    if (!result)
      throw new CollaborationError(
        command ? 'uncertain' : 'configuration',
        command ? uncertainMessage : '协作服务尚未配置或响应格式不正确'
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
  private unavailable(reply: Reply, command: boolean): never {
    if (command && reply.status === 0) throw new CollaborationError('network', networkMessage);
    const result = jsonBody(reply) ?? {};
    if (result['error'] === 'unavailable' && typeof result['message'] === 'string')
      throw new CollaborationError('unavailable', result['message'], result['details'] as Record<string, unknown>);
    throw new CollaborationError('unavailable', unavailableMessage);
  }
}
