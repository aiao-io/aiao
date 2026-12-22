import { TeamPullClient } from '@aiao/rx-plugin-team';
import type { APIRequestContext, Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CommandRoute, type CommandRouteOptions } from '../../src/client/command-route.js';
import type { AdminTeamFetch } from '../../src/client/team-transport.js';
import { CollaborationError, type Command } from '../../src/model.js';
import { supabaseReadSource } from '../../src/read-source.js';
import { CollaborationReader, type WorkspaceEntry } from '../../src/reader.js';
import { parseCommand } from '../../src/server/input.js';
import { adminMessages, teamCodeTable, type TransportOutcome } from '../../src/team-commands/errors.js';
import { isTeamCommandType } from '../../src/team-commands/families.js';
import { requestFingerprint, type TeamCommandRequest } from '../../src/team-commands/request.js';
import { adminFailure, parsed } from './commands.js';
import { currentAccount, pageFetch, pageStack, retryingGateway } from './members.js';
import type { StackKeys, WorkspaceKey } from './types.js';

/**
 * 走平台的十三种命令的支持层（ADMIN-US-290 阶段 E2，构建计划 §6.3、T53；D-49 第 3 项，待产品负责人确认）。
 *
 * 推送、变更请求、审核、合并与主干保护改发平台的团队路由之后，全栈用例照旧以命令的形状（`{ type: 'submit', … }`）调用 `api()` / `act()`，
 * 拿到的仍是协作命令入口的状态与正文，用例的断言不改。这里不另写翻译：
 * - 请求、结果与错误都经应用自己的去向（`client/command-route.ts` 的 `CommandRoute`），只把传输换成给定的 fetch（页面的会话见
 *   {@link pageCaller}），翻译之前要读的、写错误详情要读的也以同一个会话读；
 * - 命令先按命令入口的规则核对字段（`server/input.ts`），多带或写错字段照样是 `invalid`；
 * - 每条命令只发一次，与直接请求命令入口时一样：用例经 `failNextCommands` 注入的失败逐次计数，网关的回应原样交回，没有收到响应时抛错；
 * - 同一个幂等键的同一条命令第二次起不再读、不再翻译，发出去的逐字节相同（{@link requestFor}）：平台按幂等键认重放，重新翻译会读到新的
 *   修订号，就成了另一个请求。
 */

/** 以谁的身份、经哪条路发命令。 */
export interface TeamCaller {
  /** 带着这个账号会话的 fetch */
  readonly fetcher: typeof fetch;
  /** 命令入口的地址，末尾不带斜杠；平台的团队路由挂在它之下 */
  readonly base: string;
  /** 这个账号的用户标识 */
  readonly userId: string;
  /** 以同一个会话读只读投影 */
  readonly reads: CommandRouteOptions['reads'];
}

/** 命令入口的回答：状态与正文。 */
interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** 三端应用与部署出的站点把命令入口挂在同一个地址上。 */
const entryBase = '/collaboration-api';

/**
 * 以一个带着会话的 fetch 发：命令入口的地址是相对的，只读投影与浏览器的读取同一份代码（网关偶尔的 5xx 重发几次）。
 *
 * @param fetcher - 带着这个账号会话的 fetch
 * @param stack - Supabase 的地址与公开 key
 * @param userId - 这个账号的用户标识
 */
export function sessionCaller(fetcher: typeof fetch, stack: StackKeys, userId: string): TeamCaller {
  const client = createClient(stack.supabaseUrl, stack.supabaseKey, {
    global: { fetch: retryingGateway(fetcher) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  return { fetcher, base: entryBase, userId, reads: new CollaborationReader(() => supabaseReadSource(client)) };
}

/**
 * 以页面里的会话发：命令与读取都从页面里发出，浏览器上下文上的拦截照样拦得到。
 *
 * @param page - 已登录的页面
 */
export async function pageCaller(page: Page): Promise<TeamCaller> {
  const [stack, { id }] = await Promise.all([pageStack(page), currentAccount(page)]);
  return sessionCaller(pageFetch(page), stack, id);
}

/**
 * 以一个账号的 access token 经 Playwright 的请求上下文发（不开页面的用例）：命令入口的地址相对于它的 `baseURL`。
 *
 * @param request - 请求上下文
 * @param token - 账号的 access token
 * @param stack - Supabase 的地址与公开 key
 */
export function tokenCaller(request: APIRequestContext, token: string, stack: StackKeys): TeamCaller {
  const fetcher: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${token}`);
    const response = await request.fetch(input instanceof Request ? input.url : String(input), {
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(headers.entries()),
      // 按字节给：字符串会被请求上下文按内容类型重新编排
      ...(typeof init?.body === 'string' ? { data: Buffer.from(init.body) } : {})
    });
    return new Response(await response.text(), { status: response.status(), headers: response.headers() });
  };
  const { sub } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string };
  return sessionCaller(fetcher, stack, sub);
}

/**
 * 这条命令是不是走平台的十三种之一（走 {@link teamCall}）。
 *
 * @param command - 命令
 */
export const isTeamCommand = (command: Readonly<Record<string, unknown>>): boolean =>
  typeof command['type'] === 'string' && isTeamCommandType(command['type']);

/** 正文是不是平台写的：成功的是 JSON，拒绝的带平台的错误码（网关与函数平台自己的错误没有）。 */
function fromPlatform(ok: boolean, text: string): boolean {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return false;
  }
  if (ok) return true;
  const code = (value as { error?: unknown } | null)?.error;
  return typeof code === 'string' && Object.hasOwn(teamCodeTable, code);
}

/** 每次请求只发一次的传输；不是平台答的那一次留下 `foreign`：没有收到响应时再抛一次原来的错误，网关的回应原样交回。 */
function onceOver(fetcher: typeof fetch, label: string) {
  const seen: { outcome: TransportOutcome; foreign: (() => Reply) | null } = { outcome: 'answered', foreign: null };
  // 读取发出之前没有命令可以算进去，网关偶尔的 5xx 重发；命令只发一次
  const reading = retryingGateway(fetcher);
  const send: typeof fetch = async (input, init) => {
    const response = await (init?.method === 'POST' ? fetcher : reading)(input, init).catch((error: unknown) => {
      seen.outcome = 'network';
      seen.foreign = () => {
        throw error;
      };
      throw error;
    });
    const { status, ok } = response;
    const text = await response.text();
    if (fromPlatform(ok, text)) {
      seen.outcome = 'answered';
      return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
    }
    seen.outcome = 'uncertain';
    seen.foreign = () => parsed<Record<string, unknown>>(label, { status, text });
    return new Response(null, { status: ok ? 502 : status });
  };
  const transport: AdminTeamFetch = { fetch: send, outcome: () => seen.outcome };
  return { transport: () => transport, foreign: () => seen.foreign };
}

/** 翻译好的请求，按谁在哪个工作台、哪个幂等键与请求指纹记着。 */
const prepared = new Map<string, Promise<TeamCommandRequest>>();
/**
 * 一条命令的平台请求：同一个人的同一条命令（同一个幂等键）只翻译一次，此后原样交回同一份，中间状态变过也一样。翻译失败的不记，下一次重新
 * 读；同一个幂等键换了参数是另一份，由平台按幂等键拒绝。
 */
async function requestFor(
  { userId }: TeamCaller,
  { teamId, appId }: WorkspaceKey,
  command: Command,
  translate: () => Promise<TeamCommandRequest>
): Promise<TeamCommandRequest> {
  const key = JSON.stringify([userId, teamId, appId, command.operationId, await requestFingerprint(command)]);
  const known = prepared.get(key);
  if (known !== undefined) return known;
  const translated = translate();
  prepared.set(key, translated);
  translated.catch(() => prepared.delete(key));
  return translated;
}

/** 冲突选择指向的位置不在当前预览里（或没有预览）：翻译在本机就拒绝了。 */
const isUnplaced = (command: Command, error: unknown): command is Extract<Command, { type: 'candidate' }> =>
  command.type === 'candidate' && error instanceof CollaborationError && error.code === 'stale';
/** 平台上不会有的实体：选择落在它上面时，平台按「冲突位置已变化」拒绝。 */
const nowhere = { namespace: 'public', entity: 'Unplaced', field: null, choice: 'source' } as const;

/** 没有带预览的批准：平台的解析不收，翻译在本机就拒绝了。 */
const isBlindApproval = (command: Command): command is Extract<Command, { type: 'review' }> =>
  command.type === 'review' && command.decision === 'approve' && command.candidateId === null;
/**
 * 没有带预览的批准换成一条没写原因、也不带预览的退回修改：权限、状态、来源版本、修订号与审核资格的核对是同一串、先后相同，只有最后一步不同，
 * 批准缺的是预览，它缺的是原因（`team-rules.ts` 的 `reviewGuards()`）。两条都一定被拒，不会写下审核。
 */
const unreasoned = { decision: 'request_changes', reason: '' } as const;
/** 换过的那一条只差原因：写回批准的说法，缺的是预览。 */
function missingPreview(error: unknown): never {
  const last = error instanceof CollaborationError && error.code === 'invalid';
  throw last ? new CollaborationError('candidate', adminMessages.noPreview) : error;
}

/**
 * 翻译一条命令。应用见到指向不明的冲突选择、没有带预览的批准就不发了，绕过界面的用例要的却是服务端的裁决：没有权限、不能改状态、修订号
 * 不符都先于它们（角色越权与审核资格的用例就靠它）。这样的选择换成平台上不会有的位置、这样的批准换成 {@link unreasoned}，照样发出去，
 * 由平台按它的先后拒绝。
 */
async function translate(
  route: CommandRoute,
  workspace: WorkspaceEntry,
  command: Command
): Promise<TeamCommandRequest> {
  const sent = isBlindApproval(command) ? { ...command, ...unreasoned } : command;
  const request = await route.prepare(workspace, sent).catch(async (error: unknown) => {
    if (!isUnplaced(command, error)) throw error;
    const unresolved = await route.prepare(workspace, { ...command, resolutions: [] });
    const entityId = command.resolutions[0].key.split('/')[0];
    return unresolved && { ...unresolved, body: { ...unresolved.body, resolutions: [{ ...nowhere, entityId }] } };
  });
  if (request === null) throw new Error(`${command.type} 不走平台`);
  return request;
}

/**
 * 发一条走平台的命令，写成命令入口的回答。
 *
 * @param caller - 以谁的身份、经哪条路发
 * @param workspace - 工作台
 * @param command - 命令入口形状的命令，带幂等键 `operationId`
 * @returns 成功时状态 200、正文是 Admin 的结果；被拒时是命令入口的状态码与 `{ error, message, details }`；网关的回应原样
 * @throws Error 没有收到响应、页面没有会话，或回应的正文不是 JSON
 */
export async function teamCall(
  caller: TeamCaller,
  workspace: WorkspaceKey,
  command: Readonly<Record<string, unknown>>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { fetcher, base, userId, reads } = caller;
  const { transport, foreign } = onceOver(fetcher, `命令 ${String(command['type'])}`);
  const route = new CommandRoute({
    // 只发走平台的命令：命令入口的客户端用不到；会话令牌由 fetcher 写进请求头
    api: { base, command: () => Promise.reject(new Error('teamCall 只发走平台的命令')) },
    token: async () => userId,
    context: () => caller,
    userId: () => userId,
    // 平台上传客户端的必填项，推送不经它
    supabase: () => ({}) as SupabaseClient,
    pulls: options => new TeamPullClient(options),
    reads,
    transport
  });
  const at = { ...workspace, name: workspace.appId };
  try {
    // 服务端收到的是 JSON：没有取值的键不在里面
    const received = parseCommand(JSON.parse(JSON.stringify(command)));
    const request = await requestFor(caller, workspace, received, () => translate(route, at, received));
    const answer = route.send(at, received, request);
    return { status: 200, body: await (isBlindApproval(received) ? answer.catch(missingPreview) : answer) };
  } catch (error) {
    const raw = foreign();
    if (raw !== null) return raw();
    if (!(error instanceof CollaborationError)) throw error;
    return adminFailure({ error: error.code, message: error.message, details: error.details });
  }
}
