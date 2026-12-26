import type { Request, Route } from '@playwright/test';
import { errorStatus } from '../../../../../packages/rx-collaboration/src/model.js';

/**
 * 全栈用例拦截、记录命令与版本下载的共同写法（ADMIN-US-290 阶段 E2，D-49 第 3 项）。上移的命令从协作命令入口
 * （`/collaboration-api/workspaces/:团队/:应用/commands`，请求体带 `type`）改发平台的团队路由（`/collaboration-api/teams/:团队/apps/:应用/…`），
 * 这里两边都认，用例换客户端前后不用再改。版本下载只走平台的 `rx_team_commit_page()`。
 *
 * 只管传输：地址、请求体里的命令类型与上传内容、注入失败时服务端那一侧的响应形状。断言留在用例里。
 */

/**
 * 把请求拿回的状态码与正文解析为 JSON。正文不是 JSON（如网关返回的 HTML 错误页）时带上请求、状态码与正文开头报错，
 * 而不是抛出无从定位的 SyntaxError。
 */
export function parsed<T>(
  label: string,
  { status, text }: { status: number; text: string }
): { status: number; body: T } {
  try {
    return { status, body: JSON.parse(text) as T };
  } catch {
    throw new Error(`${label} 返回 ${status}，正文不是 JSON：${text.slice(0, 200)}`);
  }
}

/** 读请求用到的部分（用例的假请求也只给这些）。 */
type SentRequest = Pick<Request, 'url' | 'method' | 'postDataJSON'>;
/** 命令请求体里用到的字段：Admin 命令入口的 `type`；平台路由的 `meta.admin.type`；上传带幂等键与版本。 */
interface CommandBody {
  type?: string;
  operationId?: string;
  commits?: { commitId: string }[];
  meta?: { admin?: { type?: string } };
}

/**
 * 命令的地址（拦截用）：Admin 的命令入口与平台的写路由。只列收 POST 的地址，不含同在 `/pulls/` 之下的读取：客户端发变更请求命令之前先读一次
 * `pulls/:id`，算进来会占掉用例给的拦截次数，断网注入也会断在预读上。`pulls` 本身另有 GET（列表），照旧由处理函数看方法。
 * 写成一条正则，`unroute()` 一次撤掉、`{ times }` 的次数两种地址共用。
 */
export const commandRoutes =
  /\/collaboration-api\/(?:workspaces\/[^/?#]+\/[^/?#]+\/commands|teams\/[^/?#]+\/apps\/[^/?#]+\/(?:commits|pulls(?:\/(?:submit|merge-branch|[^/?#]+\/[^/?#]+))?|workbench\/[^/?#]+))$/;
/** 平台上传提交的地址。 */
const uploadRoute = /\/collaboration-api\/teams\/[^/?#]+\/apps\/[^/?#]+\/commits$/;
/** 平台的团队路由（响应是平台的错误形状）。 */
const platformRoute = /\/collaboration-api\/teams\//;
/** 查幂等命令回执的地址（拦截用）：Admin 的只读投影，与平台的回执接口。 */
export const receiptRoutes =
  /\/rest\/v1\/admin_receipts\?|\/collaboration-api\/teams\/[^/?#]+\/apps\/[^/?#]+\/receipts\//;
/** 按页下载版本的读取函数（拦截用）：首次载入、拉取与取回分支都走它。 */
export const downloadRoutes = /\/rest\/v1\/rpc\/rx_team_commit_page$/;

/** 是不是发出的命令：POST 到命令入口或平台的写路由。 */
export const isCollaborationWrite = (request: SentRequest) =>
  request.method() === 'POST' && commandRoutes.test(request.url());
/** 是不是版本下载。 */
export const isDownload = (request: SentRequest) => downloadRoutes.test(request.url());

/**
 * 发往 `url` 的命令的 Admin 类型（`upload`、`submit`、`candidate`……）：Admin 的命令入口按请求体的 `type`，平台路由按 `meta.admin.type`，
 * 平台的上传按地址。不是命令、请求体里没写明类型时没有。
 */
export function commandTypeIn(url: string, body: unknown): string | undefined {
  if (!commandRoutes.test(url)) return undefined;
  const command = body as CommandBody | null;
  return command?.type ?? command?.meta?.admin?.type ?? (uploadRoute.test(url) ? 'upload' : undefined);
}
/** 这个请求发出的命令的 Admin 类型（见 {@link commandTypeIn}）；读取没有类型。 */
export const commandTypeOf = (request: SentRequest) =>
  isCollaborationWrite(request) ? commandTypeIn(request.url(), request.postDataJSON()) : undefined;

/** 一次上传的幂等键与版本标识（取自请求体）。先用 {@link commandTypeOf} 认出上传再读。 */
export function uploadBodyOf(request: SentRequest): { operationId: string; commits: { commitId: string }[] } {
  if (commandTypeOf(request) !== 'upload') throw new Error(`${request.url()} 不是上传命令`);
  const { operationId, commits } = request.postDataJSON() as Required<Pick<CommandBody, 'operationId' | 'commits'>>;
  return { operationId, commits: commits.map(({ commitId }) => ({ commitId })) };
}

/** 两边同名的错误（登录、暂时不可用、内部错误）：平台原样交出，不带 `problem`。 */
const nativeErrors = { unauthenticated: 401, unavailable: 503, internal: 500 } as const;
/**
 * Admin 的拒绝在平台响应里的错误码与状态：Admin 的规则在平台里作扩展执行，拒绝经相近的平台错误码交出，原来的错误码写在
 * `details.problem`（`ext:` 开头），客户端据它换回。与 `src/server/team-errors.ts` 的 `adminRefusal()`、平台命令入口的状态表一致
 * （`tests/e2e-commands.spec.ts` 核对）。
 */
const extensionErrors = {
  forbidden: ['forbidden', 403],
  invalid: ['invalid', 400],
  not_found: ['not_found', 404],
  exists: ['state', 409],
  state: ['state', 409],
  stale: ['stale', 409],
  empty: ['empty', 409],
  conflict: ['conflict', 409],
  checks: ['blocked', 409],
  limit: ['limit', 413],
  ancestry: ['ancestry', 409],
  diverged: ['conflict', 409],
  idempotency: ['conflict', 409],
  review: ['blocked', 409],
  thread: ['blocked', 409],
  approval: ['blocked', 409],
  stage: ['blocked', 409],
  candidate: ['state', 409]
} as const;
type NativeErrorCode = keyof typeof nativeErrors;
/** 能注入的 Admin 错误码。 */
export type CommandErrorCode = NativeErrorCode | keyof typeof extensionErrors;
/** 命令入口的错误：Admin 的错误码、说明与详情。 */
export interface CommandError {
  error: CommandErrorCode;
  message: string;
  details?: Record<string, unknown>;
}
const isNative = (code: CommandErrorCode): code is NativeErrorCode => code in nativeErrors;

/** 平台的团队路由答出这个错误时的状态与正文。 */
function platformFailure({ error, message, details = {} }: CommandError) {
  if (isNative(error)) return { status: nativeErrors[error], body: { error, message, details } };
  const [code, status] = extensionErrors[error];
  return { status, body: { error: code, message, details: { ...details, problem: `ext:${error}` } } };
}
/**
 * 协作命令入口答出这个错误时的状态与正文：内部错误是 500（不经 `errorStatus`），其余按 Admin 的状态表。
 *
 * @param failure - Admin 的错误码、说明与详情
 */
export function adminFailure({ error, message, details = {} }: Omit<CommandError, 'error'> & { error: string }) {
  return { status: error === 'internal' ? 500 : errorStatus(error), body: { error, message, details } };
}
/**
 * 让拦下的这条命令以 `failure` 失败，不转发：给的是 Admin 的错误，按请求的地址写成那一侧服务端的响应，客户端读出的是同一个错误。
 */
export async function fulfillCommandError(route: Route, failure: CommandError) {
  const { status, body } = platformRoute.test(route.request().url()) ? platformFailure(failure) : adminFailure(failure);
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: failure.error === 'unavailable' ? { 'Retry-After': '1' } : {},
    body: JSON.stringify(body)
  });
}

/** 放行一次版本下载，但每页只给 `limit` 个版本（只改 `p_limit`）：版本不多也能分成多页。 */
export async function rewriteDownloadLimit(route: Route, limit: number) {
  const body = route.request().postDataJSON() as Record<string, unknown>;
  await route.continue({ postData: JSON.stringify({ ...body, p_limit: limit }) });
}
/** 这次下载从哪个已知版本（`p_after`）接着读，写成一组：从头读即空数组。 */
export function downloadKnown(request: SentRequest): unknown[] {
  const { p_after: after } = request.postDataJSON() as { p_after: string | null };
  return after === null ? [] : [after];
}
