import { TeamPullClient } from '@aiao/rx-plugin-team';
import type { APIRequestContext, Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  CommandRoute,
  type CommandRouteOptions
} from '../../../../../packages/rx-collaboration/src/client/command-route.js';
import type { AdminTeamFetch } from '../../../../../packages/rx-collaboration/src/client/team-transport.js';
import { CollaborationError, type Command } from '../../../../../packages/rx-collaboration/src/model.js';
import { supabaseReadSource } from '../../../../../packages/rx-collaboration/src/read-source.js';
import { CollaborationReader, type WorkspaceEntry } from '../../../../../packages/rx-collaboration/src/reader.js';
import { namespaceOf } from '../../../../../packages/rx-collaboration/src/schema.js';
import { parseTeamCommand } from '../../../../../packages/rx-collaboration/src/server/input.js';
import {
  adminMessages,
  teamCodeTable,
  type TransportOutcome
} from '../../../../../packages/rx-collaboration/src/team-commands/errors.js';
import { isTeamCommandType } from '../../../../../packages/rx-collaboration/src/team-commands/families.js';
import {
  requestFingerprint,
  taskRef,
  type TeamCommandRequest
} from '../../../../../packages/rx-collaboration/src/team-commands/request.js';
import {
  platformResolutionOf,
  recordIndexOf,
  type TeamRecordIndex
} from '../../../../../packages/rx-collaboration/src/team-commands/resolutions.js';
import { adminFailure, parsed } from './commands.js';
import { currentAccount, pageFetch, pageStack, retryingGateway } from './members.js';
import type { StackKeys, WorkspaceKey } from './types.js';

/**
 * 走平台的十三种命令的支持层（ADMIN-US-290 阶段 E2，构建计划 §6.3、T53；D-49 第 3 项）。
 *
 * 推送、变更请求、审核、合并与主干保护改发平台的团队路由之后，全栈用例照旧以命令的形状（`{ type: 'submit', … }`）调用 `api()` / `act()`，
 * 拿到的仍是协作命令入口的状态与正文，用例的断言不改；少数不同之处见 {@link teamCall}。这里不另写翻译：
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

/** 带着冲突选择重新生成合并预览。 */
type Regeneration = Extract<Command, { type: 'candidate' }>;
/** 冲突选择指向的位置翻不出来：不在当前预览里（或没有预览）时应用就拒绝了，按记录找（{@link indexOf}）也找不到时说法相同。 */
const isUnplaced = (command: Command, error: unknown): command is Regeneration =>
  command.type === 'candidate' && error instanceof CollaborationError && error.code === 'stale';
/** 平台上不会有的位置：选择落在它上面时，平台按「冲突位置已变化」拒绝。 */
const nowhere = { namespace: 'public', entity: 'Unplaced', field: null, choice: 'source' } as const;
/** 冲突键 `记录/字段` 里的记录标识。 */
const recordIdOf = ({ key }: Regeneration['resolutions'][number]) => key.split('/')[0];

/**
 * 冲突选择点到的记录各在哪个实体：以这个会话读来源分支与主干此刻的内容，不看预览。哪里都没有的记录、这个会话读不到的，不在索引里。
 */
async function indexOf(
  { reads }: TeamCaller,
  workspace: WorkspaceEntry,
  { prId, resolutions }: Regeneration
): Promise<TeamRecordIndex> {
  const pull = await reads.pullRequest(workspace, prId);
  const head = pull && (await reads.refHead(workspace, taskRef(pull.taskId)));
  if (head === null) return recordIndexOf([]);
  const { records, schema } = await reads.issueRecords(workspace, head, resolutions.map(recordIdOf));
  const namespace = namespaceOf(schema);
  return recordIndexOf(
    Object.entries(records).flatMap(([entityId, row]) =>
      row === null ? [] : [{ namespace: namespace(row.entity), entity: row.entity, entityId }]
    )
  );
}
/** 冲突选择按索引写成平台的位置；有一处找不到，整组换成 {@link nowhere}：这样的命令一定被拒，由平台按它的先后说是哪一种。 */
function placed(command: Regeneration, index: TeamRecordIndex): readonly object[] {
  try {
    return command.resolutions.map(resolution => platformResolutionOf(resolution, index));
  } catch (error) {
    if (!isUnplaced(command, error)) throw error;
    return [{ ...nowhere, entityId: recordIdOf(command.resolutions[0]) }];
  }
}
/**
 * 应用因为位置不在当前预览里而没有翻的那条：先不带选择翻一遍，再把选择与这条命令自己的指纹写回去。命令入口按主干此刻的内容重新算冲突，
 * 预览生成之后主干又改了同一处时，用例可以不打开页面就带着选择重新生成；应用要先看到冲突才选得了，预览里没有就不发。
 */
async function regenerationOf(
  caller: TeamCaller,
  route: CommandRoute,
  workspace: WorkspaceEntry,
  command: Regeneration
): Promise<TeamCommandRequest | null> {
  const unresolved = await route.prepare(workspace, { ...command, resolutions: [] });
  if (unresolved === null) return null;
  const { admin } = unresolved.body['meta'] as { readonly admin: object };
  const meta = { admin: { ...admin, fingerprint: await requestFingerprint(command) } };
  const resolutions = placed(command, await indexOf(caller, workspace, command));
  return { ...unresolved, body: { ...unresolved.body, resolutions, meta } };
}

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
 * 翻译一条命令。应用见到当前预览里没有的冲突选择、没有带预览的批准就不发了，绕过界面的用例要的却是服务端的裁决：
 * - 冲突选择指着的位置改从记录此刻的内容里找（{@link regenerationOf}）：预览生成之后才出现的冲突照样按所选处理。不存在的记录、不是冲突的
 *   字段仍发出去，由平台拒绝；没有权限、不能改状态、修订号不符都先于它们（角色越权的用例就靠它）；
 * - 没有带预览的批准换成 {@link unreasoned} 发出去，由平台按它的先后拒绝（审核资格的用例就靠它）。
 */
async function translate(
  caller: TeamCaller,
  route: CommandRoute,
  workspace: WorkspaceEntry,
  command: Command
): Promise<TeamCommandRequest> {
  const sent = isBlindApproval(command) ? { ...command, ...unreasoned } : command;
  const request = await route.prepare(workspace, sent).catch((error: unknown) => {
    if (!isUnplaced(command, error)) throw error;
    return regenerationOf(caller, route, workspace, command);
  });
  if (request === null) throw new Error(`${command.type} 不走平台`);
  return request;
}

/**
 * 发一条走平台的命令，写成命令入口的回答。
 *
 * 成功时的正文比命令入口少下面几项（平台随回执存的结果体积有上限，见 `team-commands/result.ts` 的 `adminResultOf()`），读它们得到
 * undefined，不会报错。要断言它们的用例读这条命令的审计，全文在那里：
 * - 合并的结果（`merge`、`approve_merge`、`merge_branch`，以及批准触发自动合并时的 `autoMerged`）里，`policy` 只有修订号 `version` 与
 *   要不要保留批准 `keepApprovals`，没有 `stages`；
 * - 改主干保护（`policy`）的结果没有 `previousStages`；
 * - `approvals`、`approvalPreviews` 与 `reopenedThreads` 超过 100 项时只有前 100 项，另有 `omitted` 写明各少了几项。
 *
 * 被拒时有两处与命令入口不同：合并因审核或讨论被拦下时，详情里的列表同样至多 100 项；参数自身就不合格的（审批阶段、没有阶段却保留批准、手动
 * 填写的冲突取值）先于没有权限与修订号过期报 `invalid`，说明可能是「请求字段不合法」。
 *
 * @param caller - 以谁的身份、经哪条路发
 * @param workspace - 工作台
 * @param command - 命令入口形状的命令，带幂等键 `operationId`
 * @returns 成功时状态 200、正文是 Admin 的结果（少上面几项）；被拒时是命令入口的状态码与 `{ error, message, details }`；网关的回应原样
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
    const received = parseTeamCommand(JSON.parse(JSON.stringify(command)));
    const request = await requestFor(caller, workspace, received, () => translate(caller, route, at, received));
    const answer = route.send(at, received, request);
    return { status: 200, body: await (isBlindApproval(received) ? answer.catch(missingPreview) : answer) };
  } catch (error) {
    const raw = foreign();
    if (raw !== null) return raw();
    if (!(error instanceof CollaborationError)) throw error;
    return adminFailure({ error: error.code, message: error.message, details: error.details });
  }
}
