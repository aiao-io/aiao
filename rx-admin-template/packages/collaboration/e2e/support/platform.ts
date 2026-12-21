import { TeamCommitClient, TeamCommitError, TeamPullClient, type TeamCommitChange } from '@aiao/rx-plugin-team';
import type { APIRequestContext, Page, Request as PlaywrightRequest } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { CollaborationError, errorStatus } from '../../src/model.js';
import { statusOf } from '../../src/platform-reads.js';
import {
  isPlatformType,
  runPlatformCommand,
  type PlatformCommand,
  type PlatformFacts,
  type PlatformPartition,
  type RecordLocation
} from '../../src/team-commands.js';
import { pageFetch, pageStack, retryingGateway } from './members.js';
import type { StackKeys } from './types.js';

/**
 * 上移命令与平台读取的支持层（ADMIN-US-290 阶段 E2，D-49 第 3 项）。
 *
 * 阶段 E2 起十二种上移命令（`team-commands.ts` 的 `platformCommandTypes`）不再发往 Admin 的命令入口，浏览器经平台客户端发到命令入口同一个地址的
 * `teams/:团队/apps/:应用/...`。全栈用例照旧以 Admin 命令的形状（`{ type: 'upload', … }`）调用 `api()` / `act()`，这里把它们换成浏览器同一份写法
 * （{@link runPlatformCommand}）：
 * - 请求从页面里以页面的会话发出（{@link pageFetch}），浏览器上下文上的拦截与计数都看得到它（Playwright 的 `route` 拦不到 `page.request`）；
 * - 平台的拒绝换回 Admin 的错误（`decodePlatformError`），再写成命令入口的形状 `{ status, body: { error, message, details } }`，用例里的状态码、
 *   错误码与中文提示不变；
 * - 要按客户端此刻的状态才写得出的几项（已有的变更请求、现行的保留批准、冲突位置）由客户端会知道的读取给出：平台的 `GET pulls/:id`、`GET workbench`
 *   与主干记录、分支改动的读取函数。
 */

/** 命令入口的地址前缀（浏览器与 dev 代理同一个）。 */
export const entryUrl = '/collaboration-api';

/** 平台入口的一端：传输、命令入口地址、会话令牌与 Supabase 的地址与公开 key（读取函数经它调用）。 */
export interface PlatformEntry {
  /** 发请求的 fetch：页面里发出（{@link pageFetch}）或带固定令牌的 Node fetch */
  readonly fetch: typeof fetch;
  /** 命令入口的地址（`<地址>/teams/:团队/apps/:应用/...` 挂在它下面） */
  readonly url: string;
  /** 当前会话的令牌 */
  readonly accessToken: () => Promise<string>;
  /** Supabase 的地址与公开 key */
  readonly stack: StackKeys;
}

/** 页面里当前会话的访问令牌。 */
async function pageToken(page: Page): Promise<string> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
    if (!key) throw new Error('Missing authenticated test session');
    return (JSON.parse(localStorage.getItem(key)!) as { access_token: string }).access_token;
  });
}

/**
 * 页面这一端的平台入口：请求从页面里以页面当前的会话发出。
 *
 * @param page - 已登录的页面
 * @param stack - Supabase 的地址与公开 key；不给时取页面本机缓存的公开配置
 * @returns 平台入口
 */
export async function pagePlatform(page: Page, stack?: StackKeys): Promise<PlatformEntry> {
  return {
    fetch: pageFetch(page),
    url: entryUrl,
    accessToken: () => pageToken(page),
    stack: stack ?? (await pageStack(page))
  };
}

/** 没有响应体的状态码（`Response` 不能给它们带正文）。 */
const bodiless = [101, 204, 205, 304];
/**
 * 经 Playwright 的 `APIRequestContext` 发请求、带固定令牌的 fetch：不经浏览器的用例（已部署目标的 RLS 矩阵、直接用请求上下文的用例）以某个账号走
 * 平台入口时用。
 *
 * @param request - 请求上下文
 * @param token - 账号的访问令牌
 */
export function requestFetch(request: APIRequestContext, token: string): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${token}`);
    const sent = init?.body ?? undefined;
    if (sent !== undefined && typeof sent !== 'string') throw new Error('requestFetch only sends text bodies');
    const response = await request.fetch(url, {
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(headers.entries()),
      data: sent,
      failOnStatusCode: false
    });
    const text = await response.text();
    return new Response(bodiless.includes(response.status()) ? null : text, {
      status: response.status(),
      headers: response.headers()
    });
  };
}

/**
 * 请求上下文这一端的平台入口。
 *
 * @param request - 请求上下文
 * @param token - 账号的访问令牌
 * @param stack - Supabase 的地址与公开 key
 * @param url - 命令入口的完整地址（相对地址要先拼上站点）
 */
export function requestPlatform(
  request: APIRequestContext,
  token: string,
  stack: StackKeys,
  url: string
): PlatformEntry {
  return { fetch: requestFetch(request, token), url, accessToken: async () => token, stack };
}

/**
 * 平台的两个客户端：命令与命令入口的读取走 `fetch`，版本历史的读取函数经 Supabase 客户端（它的 `fetch` 同一个传输、网关的 502、503、504 自动重发）。
 *
 * @param entry - 平台入口
 * @param transport - 命令用的传输，默认入口自己的
 */
export function platformClients(entry: PlatformEntry, transport: typeof fetch = entry.fetch) {
  const supabase = createClient(entry.stack.supabaseUrl, entry.stack.supabaseKey, {
    global: { fetch: retryingGateway(entry.fetch) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const options = { url: entry.url, accessToken: entry.accessToken, fetch: transport };
  return { commits: new TeamCommitClient({ supabase, ...options }), pulls: new TeamPullClient(options) };
}
/** 平台的两个客户端。 */
export type PlatformClientSet = ReturnType<typeof platformClients>;

/** 平台的错误换成「读不到」：不存在或没有读权限都是读不到，其余错误照常抛出。 */
async function unlessRefused<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof TeamCommitError && (error.code === 'not_found' || error.code === 'forbidden'))
      return undefined;
    throw error;
  }
}

/** 记下平台的单元所在的命名空间与实体。 */
const locationOf = (entry: { readonly namespace: string; readonly entity: string }): RecordLocation => ({
  namespace: entry.namespace,
  entity: entry.entity
});

/**
 * 一条冲突选择里的记录在哪个命名空间与实体：先在主干记录里找；主干上没有的（两边各自新建同一个标识）在来源分支的提交改动里找。
 */
async function locations(
  clients: PlatformClientSet,
  partition: PlatformPartition,
  prId: string,
  recordIds: readonly string[]
): Promise<Map<string, RecordLocation>> {
  const found = new Map<string, RecordLocation>();
  if (recordIds.length === 0) return found;
  const trunk = await unlessRefused(() => clients.commits.records(partition, { entityIds: recordIds }));
  for (const record of trunk?.records ?? []) found.set(record.entityId, locationOf(record));
  const missing = recordIds.filter(id => !found.has(id));
  if (missing.length === 0) return found;
  const view = await unlessRefused(() => clients.pulls.read(partition, prId));
  const head = view && (await unlessRefused(() => clients.commits.head(partition, view.pull.sourceRef)))?.head;
  if (!head) return found;
  const lineage = await clients.commits.lineage(partition, head);
  const changes: readonly TeamCommitChange[] = await clients.commits.changes(partition, {
    commitIds: lineage.slice(0, 100).map(commit => commit.commitId),
    entityIds: missing
  });
  for (const change of changes) found.set(change.entityId, locationOf(change));
  return found;
}

/** 编造的记录位置：绕过界面的冲突选择指向不存在的记录时用。 */
const unknownLocation: RecordLocation = { namespace: 'bypass', entity: 'Bypass' };
/** 冲突选择里的记录标识：键是 `记录/字段`。 */
const recordOfKey = (key: string) => key.slice(0, key.indexOf('/'));

/**
 * 命令要按客户端此刻的状态才写得出的几项（`PlatformFacts`），按客户端会知道的读取算出：送审要看分支上已有的同标识变更请求（`GET pulls/:id`），
 * 改保护要看现行的保留批准（`GET workbench`），生成预览的冲突选择要找记录的位置。读不到（没有、没有读权限）按没有处理，命令自己由服务端裁决。
 */
async function factsOf(
  clients: PlatformClientSet,
  partition: PlatformPartition,
  command: PlatformCommand
): Promise<PlatformFacts> {
  const pulls = new Map<string, { revision: number; status: ReturnType<typeof statusOf> }>();
  if (command.type === 'submit') {
    const view = await unlessRefused(() => clients.pulls.read(partition, command.id));
    if (view) pulls.set(command.id, { revision: view.pull.revision, status: statusOf(view.pull) });
  }
  const workbench =
    command.type === 'policy' ? await unlessRefused(() => clients.pulls.workbench(partition)) : undefined;
  const places =
    command.type === 'candidate' ?
      await locations(clients, partition, command.prId, [
        ...new Set(command.resolutions.map(item => recordOfKey(item.key)))
      ])
    : new Map<string, RecordLocation>();
  return {
    // 找不到位置的记录（用例绕过界面带的、根本不存在的记录）：真实的客户端不会发，绕过界面的请求不在乎位置，带一个编造的位置发出，由服务端先按权限裁决
    locate: recordId => places.get(recordId) ?? unknownLocation,
    pull: prId => pulls.get(prId),
    keepApprovals: workbench?.policy.keepApprovals
  };
}

/** 每种上移命令的字段（Admin 命令的形状，`type` 与 `operationId` 另算）：命令里多出来的字段是绕过界面带进去的，原样带进平台的请求体。 */
const commandFields: Readonly<Record<string, readonly string[]>> = {
  upload: ['taskId', 'expectedHead', 'commits', 'register'],
  pr: ['id', 'taskId', 'title', 'description', 'target'],
  submit: ['id', 'taskId', 'title', 'description', 'expectedSource'],
  merge_branch: ['taskId', 'title', 'description', 'expectedSource'],
  pr_state: ['prId', 'status', 'expectedRevision'],
  candidate: ['prId', 'expectedRevision', 'resolutions'],
  review: ['prId', 'candidateId', 'expectedSource', 'decision', 'reason', 'expectedRevision'],
  dismiss: ['prId', 'reviewerId', 'reason', 'expectedRevision'],
  merge: ['prId', 'candidateId', 'expectedSource', 'expectedTarget'],
  approve_merge: ['prId', 'candidateId', 'expectedSource', 'expectedTarget', 'reason', 'expectedRevision'],
  auto_merge: ['prId', 'enabled', 'expectedRevision'],
  policy: ['stages', 'expectedVersion', 'keepApprovals']
};

/**
 * 命令里命令类型不认识的字段：Admin 的命令入口把它们当多余字段以 `invalid` 拒绝，平台的请求体解析同样拒绝（`details.field` 指明哪个字段）；
 * 平台客户端的调用写不出这样的字段，所以要在发出之前原样带进请求体，用例才能验证绕过界面的请求被拒。
 */
function extrasOf(command: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const known = commandFields[String(command['type'])];
  if (known === undefined) throw new Error(`Not a lifted command: ${String(command['type'])}`);
  return Object.fromEntries(
    Object.entries(command).filter(([name]) => name !== 'type' && name !== 'operationId' && !known.includes(name))
  );
}

/** 用例手里的命令是不是经平台客户端发出的上移命令。 */
export function isLiftedCommand(command: Readonly<Record<string, unknown>>): boolean {
  return typeof command['type'] === 'string' && isPlatformType(command['type']);
}

/**
 * 以一条上移命令调用平台入口，结果写成命令入口的形状。
 *
 * @param entry - 平台入口
 * @param partition - 团队与应用
 * @param command - Admin 形状的命令（`operationId` 由 `operationId` 参数给，命令里带的会被覆盖）
 * @param operationId - 幂等键，默认每次新生成；同一幂等键重发用例传同一个
 * @returns 成功时状态 200、正文是 Admin 命令的结果；被拒时是命令入口的状态码（平台层的 5xx 原样）、错误码、中文提示与详情
 */
export async function platformCommand(
  entry: PlatformEntry,
  partition: PlatformPartition,
  command: Readonly<Record<string, unknown>>,
  operationId: string = randomUUID()
): Promise<{ status: number; body: Record<string, unknown> }> {
  const sent = { ...command, operationId } as unknown as PlatformCommand;
  let last = 0;
  const extras = extrasOf(command);
  const withExtras = (init: RequestInit | undefined): RequestInit | undefined =>
    typeof init?.body === 'string' && Object.keys(extras).length > 0 ?
      { ...init, body: JSON.stringify({ ...(JSON.parse(init.body) as object), ...extras }) }
    : init;
  const transport: typeof fetch = async (input, init) => {
    const response = await entry.fetch(input, withExtras(init));
    last = response.status;
    return response;
  };
  const clients = platformClients(entry, transport);
  try {
    const facts = await factsOf(clients, partition, sent);
    return { status: 200, body: await runPlatformCommand(clients, partition, sent, facts) };
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return {
      status: last >= 500 ? last : errorStatus(error.code),
      body: { error: error.code, message: error.message, details: error.details }
    };
  }
}

/** 平台命令入口上的写请求路径（相对 `teams/:团队/apps/:应用/`）：提交、变更请求的各个动作与改保护。 */
const platformWrite =
  /^(?:commits|pulls|pulls\/(?:submit|merge-branch)|pulls\/[^/]+\/(?:close|reopen|draft|ready|edit|retarget|candidates|reviews|merge|approve-merge|auto-merge)|workbench\/(?:policy|schema))$/;
/**
 * 发往命令入口的写请求（拦截用）：Admin 自己的 `workspaces/:团队/:应用/commands`，与十二种上移命令经平台客户端发出的
 * `teams/:团队/apps/:应用/...`（上传、变更请求的各个动作、改保护）。平台命令入口上的 GET 读取不在其内。
 */
export const commandRoute =
  /\/collaboration-api\/(?:workspaces\/[^/]+\/[^/]+\/commands|teams\/[^/]+\/apps\/[^/]+\/(?:commits|pulls(?:\/submit|\/merge-branch|\/[^/]+\/(?:close|reopen|draft|ready|edit|retarget|candidates|reviews|merge|approve-merge|auto-merge))?|workbench\/(?:policy|schema)))(?:\?.*)?$/;

/** 平台入口的写请求按路径对应的 Admin 命令类型；不是写请求为 undefined。 */
function liftedTypeOf(path: string, body: Readonly<Record<string, unknown>>): string | undefined {
  if (!platformWrite.test(path)) return undefined;
  const parts = path.split('/');
  if (path === 'commits') return 'upload';
  if (path === 'pulls') return 'pr';
  if (path === 'pulls/submit') return 'submit';
  if (path === 'pulls/merge-branch') return 'merge_branch';
  if (path === 'workbench/policy') return 'policy';
  if (path === 'workbench/schema') return 'schema';
  const action = parts[2];
  if (action === 'close' || action === 'draft' || action === 'reopen') return 'pr_state';
  // 带标题或说明的组合送审是原地送审草稿，不带的是改状态为待审核
  if (action === 'ready') return 'title' in body || 'description' in body ? 'submit' : 'pr_state';
  if (action === 'candidates') return 'candidate';
  if (action === 'reviews') return body['verdict'] === 'dismiss' ? 'dismiss' : 'review';
  if (action === 'merge') return 'merge';
  if (action === 'approve-merge') return 'approve_merge';
  if (action === 'auto-merge') return 'auto_merge';
  return undefined;
}

/**
 * 一个发往命令入口的写请求对应的 Admin 命令：类型（上移命令按路径、Admin 自己的命令按请求体的 `type`）、幂等键与请求体的其余字段（平台请求体的
 * 字段名，如 `sourceRef`、`expectedSourceHead`，不换回 Admin 的）。拦截与计数的用例按它判断是哪一种命令。
 *
 * @param request - 请求（{@link commandRoute} 匹配的写请求）
 * @returns 命令；不是写请求或没有请求体时为 null
 */
export function commandOf(
  request: PlaywrightRequest
): ({ type?: string; operationId?: string } & Record<string, unknown>) | null {
  if (request.method() !== 'POST') return null;
  const body = request.postDataJSON() as Record<string, unknown> | null;
  if (body === null) return null;
  const url = new URL(request.url());
  const platform = /\/teams\/[^/]+\/apps\/[^/]+\/(.+)$/.exec(url.pathname);
  if (!platform) return body;
  const type = liftedTypeOf(platform[1]!, body);
  return type === undefined ? null : { ...body, type };
}

/**
 * 是不是一条写命令的请求：命令入口（Admin 自己的与平台的）上的 POST。
 *
 * @param request - 请求
 */
export function isCommandRequest(request: PlaywrightRequest): boolean {
  return request.method() === 'POST' && commandRoute.test(request.url());
}

/** 浏览器下发的读取函数（拦截与计数用）：平台的 `rx_team_commit_page`。 */
export const downloadRoute = '**/rest/v1/rpc/rx_team_commit_page';

/**
 * 一次下发请求里客户端已有的版本：平台的下载只带一个起点（`p_after`，没有为 `null`），原来的下发函数带一个已知版本的列表；这里写成列表（没有起点是
 * 空列表）。
 *
 * @param request - 发往 `rx_team_commit_page` 的请求
 */
export function knownOfDownload(request: PlaywrightRequest): string[] {
  const after = (request.postDataJSON() as { p_after: string | null }).p_after;
  return after === null ? [] : [after];
}

/**
 * 按幂等键查回执的读取（拦截与计数用）：Admin 自己的命令查回执投影 `admin_receipts`，十二种上移命令查命令入口的 `GET teams/:团队/apps/:应用/receipts/commits|pulls/:幂等键`。
 */
export const receiptRoute =
  /\/(?:rest\/v1\/admin_receipts\?|collaboration-api\/teams\/[^/]+\/apps\/[^/]+\/receipts\/(?:commits|pulls)\/)/;

/**
 * 变更请求此刻的平台修订号（`TeamPull.revision`）：改状态、生成预览与开关自动合并的命令把它作 `expectedRevision`。用例原来写死的 Admin 编号
 * （新建的是 0、送审之后是 1）不再对得上平台的修订号（平台的组合送审一个事务里加几次），改为读出此刻的值。
 *
 * @param entry - 平台入口
 * @param partition - 团队与应用
 * @param prId - 变更请求标识
 */
export async function pullRevisionOf(
  entry: PlatformEntry,
  partition: PlatformPartition,
  prId: string
): Promise<number> {
  return (await platformClients(entry).pulls.read(partition, prId)).pull.revision;
}

/** 页面这一端读变更请求此刻的平台修订号（见 {@link pullRevisionOf}）。 */
export async function pullRevision(page: Page, partition: PlatformPartition, prId: string): Promise<number> {
  return pullRevisionOf(await pagePlatform(page), partition, prId);
}
