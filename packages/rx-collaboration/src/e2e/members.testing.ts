import { TeamMembersClient } from '@aiao/rx-plugin-team';
import type { Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { memberWireError } from '../../../../../packages/rx-collaboration/src/client/member-errors.js';
import {
  memberActions,
  permissions,
  type MemberAction,
  type Permission
} from '../../../../../packages/rx-collaboration/src/model.js';
import type { StackKeys } from './types.js';

/**
 * 成员与邀请动作的支持层（ADMIN-US-290 阶段 M，构建计划 M18）。
 *
 * 阶段 M 起邀请或重发、撤销邀请、接受、拒绝、调整权限或移出、退出六个动作不再经协作命令入口，而由浏览器直接调用平台的 `rx_team_*` RPC。
 * 全栈用例在阶段 C 合入之前不改断言（ADMIN-US-290「交付阶段」），所以用例照旧以命令的形状（`{ type: 'invite', … }`）调用 `api()` / `act()`，
 * 这里把这六种命令换成对应的 RPC：
 * - 经平台的 `TeamMembersClient` 调用（与应用同一个客户端），请求从页面里以页面的会话发出，浏览器上下文上的拦截照样拦得到；
 * - 失败按应用同一份映射（`client/member-errors.ts` 的 {@link memberWireError}）写成命令入口的错误形状 `{ status, body: { error, message } }`，
 *   用例里的状态码、错误码与中文提示不变；
 * - 邀请的令牌由服务端生成：用例给的 `tokenHash` 只是一个名字，邀请成功之后记下它对应的服务端令牌，之后的接受与拒绝带同一个名字时换成
 *   服务端令牌（{@link serverToken}）；用例按这个名字拼出的邀请链接同样换（{@link withServerToken}：`invitationLink()` 与 `login()`
 *   的回跳目标），落地卡片读到的是服务端令牌；
 * - 请求经 Kong 与 PostgREST，网关偶尔自己回 502、503、504（成员动作多的用例里一百多次请求撞上一次就失败）：这几种至多再发几次
 *   （{@link retryingGateway}）。用例经 `failNextCommands` 注入的失败、PostgREST 的应答与没有收到响应都原样交回，注入与丢回执的语义不变。
 */

/** 六种成员与邀请命令各自对应的平台 RPC。 */
export const memberRpcs: Readonly<Record<MemberAction, string>> = Object.freeze({
  invite: 'rx_team_invite',
  revoke_invite: 'rx_team_invitation_revoke',
  accept_invite: 'rx_team_invitation_accept',
  decline_invite: 'rx_team_invitation_decline',
  member: 'rx_team_set_permissions',
  leave: 'rx_team_leave'
});
/** 六个成员与邀请 RPC 的请求地址（拦截用）：`<Supabase>/rest/v1/rpc/<函数>`。 */
export const memberRpcRoute = new RegExp(`/rest/v1/rpc/(${Object.values(memberRpcs).join('|')})$`);
/**
 * 一个请求地址对应的成员与邀请命令。
 *
 * @param url - 请求地址
 * @returns 命令类型；不是这六个 RPC 时为 undefined
 */
export function memberCommandOf(url: string): MemberAction | undefined {
  const fn = memberRpcRoute.exec(new URL(url).pathname)?.[1];
  return memberActions.find(action => memberRpcs[action] === fn);
}
/**
 * 是不是六种成员与邀请命令之一。
 *
 * @param command - 用例的命令
 */
export function isMemberCommand(command: Readonly<Record<string, unknown>>): boolean {
  return memberActions.some(action => action === command['type']);
}

/** 用例给的令牌名 → 服务端返回的令牌（一个 worker 进程里共享，令牌名由用例随机生成）。 */
const issuedTokens = new Map<string, string>();
/**
 * 用例给的令牌名对应的服务端令牌：经 {@link memberCall} 发出的邀请记下过它时换成服务端令牌，否则原样交回（本来就是服务端令牌，
 * 例如夹具交来的 `fixture.token` 与签发邀请返回的令牌）。
 *
 * @param named - 用例手里的令牌
 * @returns 发给服务端的令牌
 */
export function serverToken(named: string): string {
  return issuedTokens.get(named) ?? named;
}
/** 邀请片段的开头：`#join=<encodeURIComponent 转义的 JSON>`（与应用的 `createInvitationLink()` 读法相同）。 */
const joinFragment = '#join=';
/** 邀请片段里的 JSON；解析不出来或不是对象时为 null（这样的片段里没有记下过的令牌名）。 */
function ticketOf(encoded: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(encoded));
  } catch {
    return null;
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ?
      (parsed as Record<string, unknown>)
    : null;
}
/**
 * 用例按令牌名拼出的邀请链接（或拼好之后交给 `login()` 的回跳目标，例如旧地址 `/collaboration#join=…`）里的令牌换成服务端令牌
 * （{@link serverToken}）：片段里的 `token` 是经 {@link memberCall} 发出的邀请记下过的名字时才换，路径、片段里的其余字段与转义写法不变。
 * 不带邀请片段、片段解析不出来、令牌本来就是服务端的（夹具与签发邀请交来的）或故意改坏的，原样交回：这些用例要的就是原来那个地址。
 *
 * @param target - 完整链接或站内地址
 * @returns 令牌换过之后的同一个地址
 */
export function withServerToken(target: string): string {
  const at = target.indexOf(joinFragment);
  if (at < 0) return target;
  const ticket = ticketOf(target.slice(at + joinFragment.length));
  const named = ticket?.['token'];
  if (!ticket || !isText(named) || serverToken(named) === named) return target;
  const replaced = encodeURIComponent(JSON.stringify({ ...ticket, token: serverToken(named) }));
  return `${target.slice(0, at)}${joinFragment}${replaced}`;
}

/** 命令里的一个字段，类型不对时报错（用例写错了，不当成服务端的拒绝）。 */
function field<T>(command: Readonly<Record<string, unknown>>, name: string, is: (value: unknown) => value is T): T {
  const value = command[name];
  if (!is(value)) throw new Error(`Member command ${String(command['type'])} needs a valid ${name}: ${String(value)}`);
  return value;
}
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isPermissions = (value: unknown): value is Permission[] =>
  Array.isArray(value) && value.every(item => permissions.some(permission => permission === item));

/** 按命令备好一次平台调用（先核对字段，字段不对在发出之前就报错）。 */
function prepare(
  members: TeamMembersClient,
  teamId: string,
  command: Readonly<Record<string, unknown>>
): () => Promise<object> {
  const type = command['type'];
  if (type === 'invite') {
    const invitation = {
      id: field(command, 'id', isText),
      email: field(command, 'email', isText),
      permissions: field(command, 'permissions', isPermissions),
      expiresAt: field(command, 'expiresAt', isNumber),
      expectedVersion: field(command, 'expectedVersion', isNumber)
    };
    const named = command['tokenHash'];
    return async () => {
      const issued = await members.invite(teamId, invitation);
      if (isText(named)) issuedTokens.set(named, issued.token);
      return issued;
    };
  }
  if (type === 'revoke_invite') {
    const [id, version] = [field(command, 'id', isText), field(command, 'expectedVersion', isNumber)];
    return () => members.revokeInvitation(teamId, id, version);
  }
  if (type === 'accept_invite' || type === 'decline_invite') {
    const [id, token] = [field(command, 'id', isText), serverToken(field(command, 'tokenHash', isText))];
    return () =>
      type === 'accept_invite' ?
        members.acceptInvitation(teamId, id, token)
      : members.declineInvitation(teamId, id, token);
  }
  if (type === 'member') {
    const userId = field(command, 'userId', isText);
    const granted = field(command, 'active', isBoolean) ? field(command, 'permissions', isPermissions) : [];
    const generation = field(command, 'expectedGeneration', isNumber);
    return () => members.setPermissions(teamId, userId, granted, generation);
  }
  if (type === 'leave') return () => members.leave(teamId);
  throw new Error(`Not a member command: ${String(type)}`);
}

/**
 * 以一条成员与邀请命令调用平台的 RPC，结果写成命令入口的形状。
 *
 * @param fetcher - 发请求的 fetch（页面里以页面的会话发出见 {@link pageFetch}；已部署目标的 RLS 用例用带令牌的 Node fetch）
 * @param stack - Supabase 的地址与公开 key
 * @param teamId - 团队
 * @param command - 六种成员与邀请命令之一（命令入口的形状）
 * @returns 成功时状态 200、正文是平台的结果；被拒时是命令入口的状态码、错误码与中文提示
 */
export async function memberCall(
  fetcher: typeof fetch,
  stack: StackKeys,
  teamId: string,
  command: Readonly<Record<string, unknown>>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const client = createClient(stack.supabaseUrl, stack.supabaseKey, {
    global: { fetch: retryingGateway(fetcher) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const call = prepare(new TeamMembersClient(client), teamId, command);
  try {
    return { status: 200, body: { ...(await call()) } };
  } catch (error) {
    const wire = memberWireError(error);
    return { status: wire.status, body: { error: wire.error, message: wire.message } };
  }
}

/** 网关错误最多发几次（第一次加重发）。 */
export const gatewayAttempts = 4;
/** 重发之前的等待（毫秒）：第一次重发等 250，之后每次翻倍。 */
const gatewayDelayMs = 250;
/** 网关会回的状态码。 */
const gatewayStatuses: readonly number[] = Object.freeze([502, 503, 504]);
/** PostgREST 没有执行请求就回的 503：正在重载结构缓存（与读取的 `settledRead` 同一种）。 */
const notExecuted: readonly string[] = Object.freeze(['PGRST002']);
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 这个应答是不是网关自己给的错误、可以按原样重发：状态是 502、503、504，正文不是 PostgREST 的错误（PostgREST 的错误带 `code`，SQLSTATE 或
 * `PGRST*`；只有「正在重载结构缓存」算没有执行），也不是用例注入的（`failNextCommands` 回命令入口的形状，带 `error`）。Kong 的错误正文只有
 * `message`，或者干脆不是 JSON（网关的 HTML 错误页）。
 */
async function fromGateway(response: Response): Promise<boolean> {
  if (!gatewayStatuses.includes(response.status)) return false;
  const text = await response.clone().text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return true;
  }
  if (!body || typeof body !== 'object') return true;
  const { code, error } = body as { code?: unknown; error?: unknown };
  if (error !== undefined) return false;
  return code === undefined || (typeof code === 'string' && notExecuted.includes(code));
}

/**
 * 给成员与邀请 RPC 的 fetch 包一层：网关自己给的 502、503、504（{@link fromGateway}）按原样重发，至多 {@link gatewayAttempts} 次，等待
 * 250、500、1000 毫秒；其余应答（成功、PostgREST 的拒绝与 SQLSTATE、用例注入的失败）与没有收到响应（抛出）都原样交回。六个 RPC 由
 * 版本、代次的比较交换或状态守着（预期值为 NULL 由平台拒绝），重发不会重复生效；网关在请求已执行之后才出错时，重发得到的是比较交换的
 * 拒绝，用例照样看到失败，不会被当成成功。
 *
 * @param fetcher - 原来的 fetch
 * @param wait - 重发之前的等待，测试可注入
 * @returns 包了一层的 fetch
 */
export function retryingGateway(fetcher: typeof fetch, wait: (ms: number) => Promise<void> = pause): typeof fetch {
  return async (input, init) => {
    for (let attempt = 1; ; attempt++) {
      const response = await fetcher(input, init);
      if (attempt >= gatewayAttempts || !(await fromGateway(response))) return response;
      await wait(gatewayDelayMs * 2 ** (attempt - 1));
    }
  };
}

/** 没有响应体的状态码（`Response` 不能给它们带正文）。 */
const bodiless = [101, 204, 205, 304];
/**
 * 在页面里以页面的会话发请求的 fetch：请求经浏览器上下文发出（上下文上的拦截与计数都看得到它），`Authorization` 换成页面当前会话的
 * access token。请求没有收到响应（被中止、连接被重置）时与浏览器一样抛 `TypeError`。
 *
 * @param page - 已登录的页面
 * @returns fetch
 */
export function pageFetch(page: Page): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    headers.delete('authorization');
    const sent = init?.body ?? null;
    if (sent !== null && typeof sent !== 'string') throw new Error('pageFetch only sends text bodies');
    const outcome = await page.evaluate(
      async ({ url, method, headers, body }) => {
        const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
        const stored = key ? localStorage.getItem(key) : null;
        if (!stored) throw new Error('Missing authenticated test session');
        const session = JSON.parse(stored) as { access_token: string };
        try {
          const response = await fetch(url, {
            method,
            headers: { ...headers, Authorization: `Bearer ${session.access_token}` },
            body
          });
          return { status: response.status, text: await response.text(), headers: [...response.headers.entries()] };
        } catch (error) {
          return { failure: error instanceof Error ? error.message : String(error) };
        }
      },
      { url, method: init?.method ?? 'GET', headers: Object.fromEntries(headers.entries()), body: sent }
    );
    if ('failure' in outcome) throw new TypeError(outcome.failure);
    return new Response(bodiless.includes(outcome.status) ? null : outcome.text, {
      status: outcome.status,
      headers: outcome.headers
    });
  };
}

/** 页面里当前登录的账号：读全局会话（Supabase 会话存在 localStorage），没有会话时报错。 */
export async function currentAccount(page: Page): Promise<{ id: string; email: string }> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
    if (!key) throw new Error('Missing authenticated test session');
    const session = JSON.parse(localStorage.getItem(key)!) as { user: { id: string; email: string } };
    return { id: session.user.id, email: session.user.email };
  });
}
/**
 * 页面所用的 Supabase 地址与公开 key：取自页面本机缓存的公开配置（`admin-collaboration-config:*`，登录之前由命令入口的 `/config` 下发）。
 *
 * @param page - 已登录的页面
 */
export async function pageStack(page: Page): Promise<StackKeys> {
  const config = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-config:'));
    return key ? localStorage.getItem(key) : null;
  });
  if (!config) throw new Error('Missing collaboration config in the page');
  const parsed = JSON.parse(config) as Partial<StackKeys>;
  if (!isText(parsed.supabaseUrl) || !isText(parsed.supabaseKey))
    throw new Error(`Collaboration config without supabaseUrl / supabaseKey: ${config}`);
  return { supabaseUrl: parsed.supabaseUrl, supabaseKey: parsed.supabaseKey };
}

/**
 * 页面里拿到的一个成员与邀请 RPC 的响应（状态码与正文，例如 `page.waitForResponse` 等到的那一个）经平台客户端与应用同一份映射写成命令入口
 * 的形状：成功时状态 200、正文是平台的结果；被拒时是命令入口的状态码、错误码与中文提示。平台客户端对六个 RPC 的错误换算相同，这里按退出
 * 命令重放（只重放这个响应，不发任何请求）。
 *
 * @param status - 响应的状态码
 * @param text - 响应正文
 */
export function memberResponse(
  status: number,
  text: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const replay: typeof fetch = async () => new Response(bodiless.includes(status) ? null : text, { status });
  return memberCall(replay, { supabaseUrl: 'http://replay.invalid', supabaseKey: 'replay' }, 'replay', {
    type: 'leave'
  });
}

/**
 * 带一个固定 access token 的 Node fetch：不经浏览器的用例（已部署目标的 RLS 矩阵）以某个账号调成员与邀请 RPC 时用（见 {@link memberCall}）。
 *
 * @param token - 账号的 access token
 */
export function bearerFetch(token: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
}
