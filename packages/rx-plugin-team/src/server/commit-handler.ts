/**
 * @fileoverview 团队的命令入口（US-321 提交交换、US-322 数据 PR，epic-017 决策 1）：fetch 风格的处理函数，Supabase Edge Function
 * （`Deno.serve`）与 Node（`teamCommitNodeListener` 挂到 `node:http`）共用同一个，业务都在领域引擎里（`commit-engine.ts`、
 * `pull-engine.ts`）。
 *
 * @remarks
 * 接口都在 `/teams/:teamId/apps/:appId` 之下：
 * - `POST commits`：上传一批提交（US-321）；
 * - `GET workbench`、`POST workbench/schema`、`POST workbench/policy`：读工作台、登记 schema 版本（`deployOnlySchema` 时一律拒绝，
 *   schema 只由部署经 `deployTeamSchema()` 登记，US-340）、改合并规则；
 * - `GET pulls`、`POST pulls`：列出与新建数据 PR；`GET pulls/:pullId`：读一个 PR（候选、审核、阻塞原因与调用者的入口）；
 * - `POST pulls/:pullId/candidates`、`reviews`、`merge`、`close`、`reopen`：生成候选、审核、合并、关闭与重开；
 * - 组合命令（US-338）：`POST pulls/submit` 一步送审、`POST pulls/merge-branch` 一键合并、`POST pulls/:pullId/approve-merge`
 *   批准并合并、`POST pulls/:pullId/auto-merge` 开启或关闭自动合并；
 * - 预览生命周期（US-339）：`POST pulls/:pullId/edit` 改标题与描述、`POST pulls/:pullId/draft` 转草稿或待审核、
 *   `POST pulls/:pullId/retarget` 改指来源（审核者刷新过期的候选走 `candidates`，`regenerateOnPush` 打开时上传当场重算正在审核的
 *   PR 的候选）；
 * - 一步转到目标状态（Admin ADMIN-US-290 E2 的平台后续 P-E5）：`POST pulls/:pullId/transition` 在一个事务里把 PR 转为待审核（重开、
 *   改标题与描述、转待审核、生成候选）、草稿或关闭；
 * - 只读查询（US-342，`read-engine.ts`）：`GET receipts/commits/:operationId` 与 `GET receipts/pulls/:operationId` 按操作 ID 查
 *   调用者自己的回执（不执行任何东西），`GET pull-page` 分页筛选的 PR 列表，`GET inbox` 审核收件箱，
 *   `GET pulls/:pullId/candidates/:candidateId` 按标识读候选与结果增量，`GET audit` 给 manage 成员的审计页。
 *
 * 下载不经这里：客户端经 PostgREST 调只读函数 `rx_team_commit_page()`，授权由 RLS 投影的成员资格条件裁决。身份来自每个请求
 * 本地验签的 Supabase access token（`@aiao/supabase-jwt`，稳态不访问 Auth）；成员资格与权限在命令的事务里按成员表裁决，
 * 撤权即时生效。意外错误一律回 500 `internal`、不带细节，原错误交给上报钩子（`@aiao/error-reporting` 脱敏后写日志或发给收集器）。
 */
import { createErrorReporter, errorReport, type ErrorReporter, type RequestContext } from '@aiao/error-reporting';
import {
  createSupabaseJwtVerifier,
  SupabaseJwtError,
  supabaseJwtRulesFromEnv,
  type SupabaseJwtVariables
} from '@aiao/supabase-jwt';
import {
  demandCommit,
  isTeamCommitPartition,
  teamCommitBodyLimit,
  TeamCommitError,
  type TeamCommitErrorBody,
  type TeamCommitErrorCode,
  type TeamCommitPartition
} from '../commit-protocol.js';
import { isTeamPullId, type TeamMergePolicy } from '../pull-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from './commit-engine.js';
import type { TeamServerExtension } from './extension.js';
import {
  approveAndMergeTeamPull,
  createTeamPull,
  editTeamPull,
  generateTeamCandidate,
  listTeamPulls,
  mergeTeamBranch,
  mergeTeamPull,
  readTeamPull,
  readTeamWorkbench,
  registerTeamSchema,
  retargetTeamPull,
  reviewTeamPull,
  setTeamAutoMerge,
  setTeamMergePolicy,
  setTeamPullDraft,
  setTeamPullState,
  submitTeamPull,
  transitionTeamPull,
  type TeamPullContext
} from './pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamMergePolicy,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamPullStateCommand,
  parseTeamPullTransitionCommand,
  parseTeamReviewCommand,
  parseTeamSchemaCommand,
  parseTeamSubmitCommand
} from './pull-parse.js';
import type { TeamPullDatabase } from './pull-store.js';
import {
  pageTeamAudit,
  pageTeamPulls,
  parseTeamAuditQuery,
  parseTeamCandidateChangeQuery,
  parseTeamPullPageQuery,
  readTeamCandidate,
  readTeamCommitReceipt,
  readTeamPullReceipt,
  readTeamReviewInbox
} from './read-engine.js';

/**
 * fetch 风格的处理函数。
 *
 * @public
 */
export type TeamCommitRequestHandler = (request: Request) => Promise<Response>;

/**
 * 本地验签：交出令牌的 `sub`；不合格抛 `@aiao/supabase-jwt` 的 `SupabaseJwtError`（`createSupabaseJwtVerifier()` 的返回值即是）。
 *
 * @public
 */
export interface TeamCommitVerifier {
  verify(token: string): Promise<{ readonly sub: string }>;
}

/**
 * {@link teamCommitHandler} 的装配项。
 *
 * @public
 */
export interface TeamCommitHandlerOptions<X = void> {
  /** 存储（PostgreSQL 见 `pgCommitDatabase()`，装应用存储见 `pgTeamDatabase()`）：提交交换与数据 PR 共用 */
  readonly database: TeamPullDatabase<X>;
  /** 事务内扩展（US-334）：应用的检查、推导、合并阻塞与副作用，与平台在同一个事务里；不给时行为与之前相同 */
  readonly extension?: TeamServerExtension<X>;
  /** 本地验签 */
  readonly verifier: TeamCommitVerifier;
  /** 允许的浏览器来源（含协议与端口）；不带 `Origin` 的请求（服务端调用）不受限 */
  readonly origins: readonly string[];
  /** 入口自身的路径前缀：Supabase 把函数名作为第一段路径交给 Edge Function（如 `/rx-team-commits`），Node 入口没有 */
  readonly basePath?: string;
  /** 请求体的字节上限，默认 4 MiB */
  readonly bodyLimit?: number;
  /**
   * 意外错误（500）的记录钩子：拿到原错误与请求的方法、路径和操作 ID（读到请求体之后才有），不进响应；处理函数等它完成再回 500
   */
  readonly onError?: (error: unknown, request: RequestContext) => void | Promise<void>;
  /** 当前时刻（毫秒），供测试注入；默认 `Date.now` */
  readonly now?: () => number;
  /**
   * 应用的默认合并规则：分区第一次登记工作台时采用，默认平台的 `teamDefaultMergePolicy`（US-322）。
   * 建处理函数时按设规则的同一套解析校验（阶段标识与前置、人数 1～100），不合规就抛出 `invalid`；
   * 指定审核人是否持有 review 要看分区的成员，在设规则时才校验（US-337）。
   */
  readonly defaultPolicy?: TeamMergePolicy;
  /**
   * 关掉成员会话登记 schema（US-340，默认关）：打开后 `POST workbench/schema` 对任何会话（持有 manage 的管理员也一样）以
   * `forbidden`（`schema_deploy_only`）拒绝，在验签之后、读请求体之前；schema 只由部署脚本在服务端连接上经 `deployTeamSchema()`
   * 登记。不打开时与之前相同：持有 manage 的成员可以登记
   */
  readonly deployOnlySchema?: boolean;
  /**
   * 审核中推送当场重算（US-339，默认关）：打开后上传推进一个打开着、不是草稿的 PR 的来源引用时，在上传的同一个事务里不带冲突选择
   * 重算候选、旧批准随之不再计数、关掉开启着的自动合并，扩展在上传事件的 `regenerated` 里拿到它（见 `uploadTeamCommits()` 的
   * `regenerateOnPush`）。重算的拒绝（`limit`、`ancestry`）让整笔上传失败，客户端分批推送时每批各重算一次。不打开时与之前相同：
   * 推送只让候选过期
   */
  readonly regenerateOnPush?: boolean;
  /**
   * 只有此刻还能审核的人的要求修改阻塞合并（US-322，默认关）：打开后，要求修改过的审核者不再是带 review 的有效成员（被移除或收回
   * 了 review）期间，他的要求修改不再阻塞——读 PR、PR 列表与审核收件箱、批准、合并、批准并合并、自动合并与交给扩展的聚合同一口径，
   * 这期间也没有可撤销的（`nothing_to_dismiss`）；他恢复审核权之后重新阻塞，只是权限代次变了照样阻塞。记录一条不改。不打开时与
   * 之前相同：遗留的要求修改一直阻塞，直到有 manage 与 review 的成员撤销
   */
  readonly onlyActiveReviewersBlock?: boolean;
}

const statusOf: Readonly<Record<TeamCommitErrorCode, number>> = {
  unauthenticated: 401,
  forbidden: 403,
  invalid: 400,
  limit: 413,
  not_found: 404,
  diverged: 409,
  ancestry: 409,
  conflict: 409,
  idempotency: 409,
  stale: 409,
  state: 409,
  blocked: 409,
  empty: 409,
  unavailable: 503,
  internal: 500
};

/** 每个响应都带的头：不缓存、JSON、禁止内容嗅探。 */
const baseHeaders = () =>
  new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff'
  });

const json = (body: unknown, status: number, headers: Headers) =>
  new Response(JSON.stringify(body), { status, headers });

/**
 * 把错误转成响应：{@link TeamCommitError} 按错误码给状态与原说明，`unavailable` 另带 `Retry-After`；其余一律 500 `internal`，
 * 不透露内部细节。
 */
function errorResponse(error: unknown, headers: Headers): Response {
  if (!(error instanceof TeamCommitError)) {
    const body: TeamCommitErrorBody = {
      error: 'internal',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: {}
    };
    return json(body, 500, headers);
  }
  if (error.code === 'unavailable') headers.set('Retry-After', '1');
  const body: TeamCommitErrorBody = { error: error.code, message: error.message, details: error.details };
  return json(body, statusOf[error.code], headers);
}

/** 去掉路径开头的前缀（只按整段匹配）。 */
function stripPrefix(pathname: string, prefix: string): string {
  if (!prefix || !(pathname === prefix || pathname.startsWith(`${prefix}/`))) return pathname;
  return pathname.slice(prefix.length) || '/';
}

/** 一个请求落到的接口：分区、方法与分区之下的路径段。 */
interface Route {
  readonly partition: TeamCommitPartition;
  readonly method: string;
  readonly rest: readonly string[];
}

/** 路由：`/teams/:teamId/apps/:appId/...`；残缺的百分号编码是客户端错误。 */
function routeOf(request: Request, basePath: string): Route {
  let segments: string[];
  try {
    segments = stripPrefix(new URL(request.url).pathname, basePath).split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new TeamCommitError('invalid', '请求路径格式错误', { problem: 'invalid_path' });
  }
  const [teams, teamId, apps, appId, ...rest] = segments;
  demandCommit(teams === 'teams' && apps === 'apps' && appId !== undefined, 'not_found', '接口不存在');
  return { partition: { teamId, appId }, method: request.method, rest };
}

/** 处理途中得知、意外错误时要写进报告的事：操作 ID 在请求体里，读过之后才知道。 */
type RequestNotes = Pick<RequestContext, 'operationId'>;

/** 一个接口的处理：拿到调用者与请求，交回响应体。 */
type Endpoint<X> = (context: TeamPullContext<X>, request: Request, notes: RequestNotes) => Promise<unknown>;

/** 请求体里的操作 ID，没有时什么都不记。不合规的由各命令的解析拒绝，走不到意外错误。 */
function notesOf(body: unknown): RequestNotes {
  const operationId: unknown = typeof body === 'object' && body !== null ? Reflect.get(body, 'operationId') : undefined;
  return typeof operationId === 'string' ? { operationId } : {};
}

/** 读 JSON 请求体的接口。 */
const withBody =
  <X>(
    options: TeamCommitHandlerOptions<X>,
    work: (context: TeamPullContext<X>, body: unknown) => Promise<unknown>
  ): Endpoint<X> =>
  async (context, request, notes) => {
    const body = await readJson(request, options.bodyLimit ?? teamCommitBodyLimit);
    Object.assign(notes, notesOf(body));
    return work(context, body);
  };

/** 数据 PR 下的接口：`pulls/:pullId/<action>`。 */
function pullEndpoint<X>(
  options: TeamCommitHandlerOptions<X>,
  pullId: string,
  action: string | undefined
): Endpoint<X> | null {
  if (action === 'candidates')
    return withBody(options, (context, body) =>
      generateTeamCandidate(context, pullId, parseTeamCandidateCommand(body))
    );
  if (action === 'reviews')
    return withBody(options, (context, body) => reviewTeamPull(context, pullId, parseTeamReviewCommand(body)));
  if (action === 'merge')
    return withBody(options, (context, body) => mergeTeamPull(context, pullId, parseTeamMergeCommand(body)));
  if (action === 'close')
    return withBody(options, (context, body) =>
      setTeamPullState(context, pullId, 'closed', parseTeamPullStateCommand(body))
    );
  if (action === 'reopen')
    return withBody(options, (context, body) =>
      setTeamPullState(context, pullId, 'open', parseTeamPullStateCommand(body))
    );
  if (action === 'approve-merge')
    return withBody(options, (context, body) =>
      approveAndMergeTeamPull(context, pullId, parseTeamApproveMergeCommand(body))
    );
  if (action === 'auto-merge')
    return withBody(options, (context, body) => setTeamAutoMerge(context, pullId, parseTeamAutoMergeCommand(body)));
  return lifecycleEndpoint(options, pullId, action);
}

/** 预览生命周期的接口（US-339）：`pulls/:pullId/edit`、`draft` 与 `retarget`，以及一步转到目标状态的 `transition`（P-E5）。 */
function lifecycleEndpoint<X>(
  options: TeamCommitHandlerOptions<X>,
  pullId: string,
  action: string | undefined
): Endpoint<X> | null {
  if (action === 'edit')
    return withBody(options, (context, body) => editTeamPull(context, pullId, parseTeamPullEditCommand(body)));
  if (action === 'draft')
    return withBody(options, (context, body) => setTeamPullDraft(context, pullId, parseTeamPullDraftCommand(body)));
  if (action === 'retarget')
    return withBody(options, (context, body) => retargetTeamPull(context, pullId, parseTeamPullRetargetCommand(body)));
  if (action === 'transition')
    return withBody(options, (context, body) =>
      transitionTeamPull(context, pullId, parseTeamPullTransitionCommand(body))
    );
  return null;
}

/** 建出新 PR 的组合命令（US-338）：`POST pulls/submit` 与 `POST pulls/merge-branch`。 */
function raiseEndpoint<X>(options: TeamCommitHandlerOptions<X>, name: string): Endpoint<X> | null {
  if (name === 'submit')
    return withBody(options, (context, body) => submitTeamPull(context, parseTeamSubmitCommand(body)));
  if (name === 'merge-branch')
    return withBody(options, (context, body) => mergeTeamBranch(context, parseTeamSubmitCommand(body)));
  return null;
}

/**
 * 上传：装了扩展时把它交给引擎（钩子与 `meta`），打开了审核中推送时（US-339）连同重算一起交给引擎，否则与之前相同（带 `meta` 被拒）。
 */
function upload<X>(context: TeamPullContext<X>, body: unknown, regenerateOnPush: boolean) {
  const command = parseTeamCommitUpload(context.partition, body);
  const { database, userId, now, extension } = context;
  if (regenerateOnPush) return uploadTeamCommits(database, userId, command, { now, extension, regenerateOnPush });
  if (extension === undefined) return uploadTeamCommits(database, userId, command, { now });
  return uploadTeamCommits(database, userId, command, { now, extension });
}

/** 请求的查询串。 */
const searchOf = (request: Request) => new URL(request.url).searchParams;

/** 不收查询参数的只读接口：带了即 `invalid`，`field` 是第一个参数名。 */
function demandNoQuery(request: Request): void {
  const [name] = [...searchOf(request).keys()];
  demandCommit(name === undefined, 'invalid', '请求字段不合法', { problem: 'invalid_request', field: name });
}

/** 按操作 ID 查回执（US-342）：`receipts/commits/:operationId` 与 `receipts/pulls/:operationId`。 */
function receiptEndpoint<X>(kind: string | undefined, operationId: string): Endpoint<X> | null {
  if (kind === 'commits')
    return async (context, request) => {
      demandNoQuery(request);
      return readTeamCommitReceipt(context, operationId);
    };
  if (kind === 'pulls')
    return async (context, request) => {
      demandNoQuery(request);
      return readTeamPullReceipt(context, operationId);
    };
  return null;
}

/** 只读查询（US-342）的 `GET` 接口；不是它们即 `null`（交给原来的路由）。 */
function readEndpoint<X>(route: Route): Endpoint<X> | null {
  if (route.method !== 'GET') return null;
  const [head, second = '', third = '', fourth = ''] = route.rest;
  const size = route.rest.length;
  if (size === 1 && head === 'pull-page')
    return (context, request) => pageTeamPulls(context, parseTeamPullPageQuery(searchOf(request)));
  if (size === 1 && head === 'audit')
    return (context, request) => pageTeamAudit(context, parseTeamAuditQuery(searchOf(request)));
  if (size === 1 && head === 'inbox')
    return async (context, request) => {
      demandNoQuery(request);
      return readTeamReviewInbox(context);
    };
  if (size === 3 && head === 'receipts') return receiptEndpoint(second, third);
  if (size === 4 && head === 'pulls' && third === 'candidates')
    return (context, request) =>
      readTeamCandidate(context, second, fourth, parseTeamCandidateChangeQuery(searchOf(request)));
  return null;
}

/** 关掉成员会话登记时的 `POST workbench/schema`（US-340）：验签之后一律拒绝，不读请求体、不碰存储。 */
const deployOnly = async (): Promise<never> => {
  throw new TeamCommitError('forbidden', 'schema 只由部署登记', { problem: 'schema_deploy_only' });
};

/** 按方法与路径找接口；没有即 `not_found`。 */
function endpointOf<X>(options: TeamCommitHandlerOptions<X>, route: Route): Endpoint<X> {
  const read = readEndpoint<X>(route);
  if (read !== null) return read;
  const [head, second, third, ...extra] = route.rest;
  const post = route.method === 'POST';
  const shape = `${route.method} ${[head, second === undefined ? '' : '*', third ?? ''].join('/')}`;
  const table: Readonly<Record<string, Endpoint<X>>> = {
    'POST commits//': withBody(options, (context, body) => upload(context, body, options.regenerateOnPush === true)),
    'GET workbench//': context => readTeamWorkbench(context),
    'GET pulls//': context => listTeamPulls(context),
    'POST pulls//': withBody(options, (context, body) => createTeamPull(context, parseTeamPullCreateCommand(body))),
    'GET pulls/*/': context => readTeamPull(context, second ?? '')
  };
  const workbench = post && head === 'workbench' && third === undefined;
  if (workbench && second === 'schema' && options.deployOnlySchema === true) return deployOnly;
  if (workbench && second === 'schema')
    return withBody(options, (context, body) => registerTeamSchema(context, parseTeamSchemaCommand(body)));
  if (workbench && second === 'policy')
    return withBody(options, (context, body) => setTeamMergePolicy(context, parseTeamPolicyCommand(body)));
  const pullRoute = head === 'pulls' && second !== undefined;
  demandCommit(!pullRoute || isTeamPullId(second), 'not_found', '接口不存在');
  const raise = post && pullRoute && third === undefined ? raiseEndpoint(options, second) : null;
  if (raise !== null) return raise;
  const action = post && pullRoute && extra.length === 0 ? pullEndpoint(options, second, third) : null;
  const endpoint = action ?? (extra.length === 0 ? table[shape] : undefined);
  demandCommit(endpoint, 'not_found', '接口不存在');
  return endpoint;
}

/** 本地验签，交出调用者；验签不通过按 `unauthenticated`（不说是哪一项），暂不可用按 `unavailable`。 */
async function callerOf(request: Request, verifier: TeamCommitVerifier): Promise<string> {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  demandCommit(token, 'unauthenticated', '请登录');
  try {
    return (await verifier.verify(token)).sub;
  } catch (error) {
    if (!(error instanceof SupabaseJwtError)) throw error;
    if (error.code === 'unavailable') throw new TeamCommitError('unavailable', '暂时无法校验会话，请稍后按原请求重试');
    throw new TeamCommitError('unauthenticated', '会话已失效，请重新登录');
  }
}

/** 读完请求体并检查上限：超过即停止读取并拒绝。 */
async function collect(body: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new TeamCommitError('limit', '请求体超过上限', { problem: 'body_limit', limit });
    }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** 读 JSON 请求体：先看声明的长度，再边读边数。 */
async function readJson(request: Request, limit: number): Promise<unknown> {
  demandCommit(
    request.headers.get('content-type')?.split(';')[0].trim() === 'application/json',
    'invalid',
    '需要 JSON 请求',
    {
      problem: 'content_type'
    }
  );
  const declared = Number(request.headers.get('content-length'));
  demandCommit(!(declared > limit), 'limit', '请求体超过上限', { problem: 'body_limit', limit });
  const bytes = request.body ? await collect(request.body, limit) : new Uint8Array();
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new TeamCommitError('invalid', '请求不是合法的 JSON', { problem: 'invalid_json' });
  }
}

/**
 * 处理一个请求：来源与预检、路由、验签，再交给接口（读请求体、解析、执行）。
 */
async function respond<X>(
  request: Request,
  options: TeamCommitHandlerOptions<X>,
  headers: Headers,
  notes: RequestNotes
): Promise<Response> {
  const origin = request.headers.get('origin');
  demandCommit(!origin || options.origins.includes(origin), 'forbidden', '来源未获授权');
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Expose-Headers', 'Retry-After');
    headers.set('Vary', 'Origin');
  }
  if (request.method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    return new Response(null, { status: 204, headers });
  }
  const route = routeOf(request, options.basePath ?? '');
  const endpoint = endpointOf(options, route);
  const userId = await callerOf(request, options.verifier);
  demandCommit(isTeamCommitPartition(route.partition), 'invalid', '请求字段不合法', {
    problem: 'invalid_request',
    field: 'partition'
  });
  const context: TeamPullContext<X> = {
    database: options.database,
    extension: options.extension,
    userId,
    partition: route.partition,
    now: options.now?.(),
    defaultPolicy: options.defaultPolicy,
    onlyActiveReviewersBlock: options.onlyActiveReviewersBlock
  };
  return json(await endpoint(context, request, notes), 200, headers);
}

/**
 * 建出命令入口的处理函数：Edge Function 里 `Deno.serve(handler)`，Node 里 `createServer(teamCommitNodeListener(handler))`。
 *
 * @param options - 见 {@link TeamCommitHandlerOptions}
 * @returns fetch 风格的处理函数；它自己不抛错，任何失败都是一个错误响应
 *
 * @example
 * ```ts
 * const handler = teamCommitHandler({
 *   database: pgCommitDatabase(pool),
 *   verifier: createSupabaseJwtVerifier({ rules: supabaseJwtRulesFromEnv(env, teamCommitTokenVariables) }),
 *   origins: ['https://app.example.com']
 * });
 * ```
 *
 * @public
 */
export function teamCommitHandler(options: TeamCommitHandlerOptions): TeamCommitRequestHandler;
/**
 * 装了事务内扩展的命令入口（US-334）：存储交出的应用存储与扩展要的必须是同一种。
 *
 * @param options - 见 {@link TeamCommitHandlerOptions}，`extension` 必填
 * @returns fetch 风格的处理函数
 *
 * @example
 * ```ts
 * const handler = teamCommitHandler({
 *   database: pgTeamDatabase(pool, {}, (sql, mode) => new AppTx(sql, mode)),
 *   extension: appExtension,
 *   verifier,
 *   origins: ['https://app.example.com']
 * });
 * ```
 *
 * @public
 */
export function teamCommitHandler<X>(
  options: TeamCommitHandlerOptions<X> & { readonly extension: TeamServerExtension<X> }
): TeamCommitRequestHandler;
export function teamCommitHandler<X>(options: TeamCommitHandlerOptions<X>): TeamCommitRequestHandler {
  return teamCommitHandlerOf(options);
}

/**
 * 命令入口的处理函数（不分重载）：`teamCommitHandler`、`teamCommitHandlerFromEnv` 与内存里的命令入口共用。
 *
 * @param options - 见 {@link TeamCommitHandlerOptions}
 * @returns fetch 风格的处理函数
 */
export function teamCommitHandlerOf<X>(options: TeamCommitHandlerOptions<X>): TeamCommitRequestHandler {
  // 应用的默认规则与设规则的请求走同一个解析：配错了在建处理函数时就抛出，不等到第一个分区登记才默默采用
  const defaultPolicy = options.defaultPolicy === undefined ? undefined : parseTeamMergePolicy(options.defaultPolicy);
  const checked: TeamCommitHandlerOptions<X> = { ...options, defaultPolicy };
  return async request => {
    const headers = baseHeaders();
    const notes: RequestNotes = {};
    try {
      return await respond(request, checked, headers, notes);
    } catch (error) {
      if (!(error instanceof TeamCommitError))
        await options.onError?.(error, { method: request.method, path: new URL(request.url).pathname, ...notes });
      return errorResponse(error, headers);
    }
  };
}

/**
 * 身份校验的三个设置在部署环境里的变量名：JWKS 地址、HS256 共享密钥与签发者。
 *
 * @remarks
 * 不用 `SUPABASE_` 前缀：Supabase 不接受这个前缀的函数密钥，平台还会自行注入同名变量；两个入口用同一组名字。
 *
 * @public
 */
export const teamCommitTokenVariables: SupabaseJwtVariables = Object.freeze({
  jwksUrl: 'RX_TEAM_JWKS_URL',
  jwtSecret: 'RX_TEAM_JWT_SECRET',
  jwtIssuer: 'RX_TEAM_JWT_ISSUER'
});

/**
 * {@link teamCommitHandlerFromEnv} 的装配项。
 *
 * @public
 */
export interface TeamCommitEnvOptions<X = void> {
  /** 存储：部署方按 `RX_TEAM_DATABASE_URL` 建连接池，交给 `pgCommitDatabase()`（装应用存储时交给 `pgTeamDatabase()`） */
  readonly database: TeamPullDatabase<X>;
  /** 见 {@link TeamCommitHandlerOptions.extension} */
  readonly extension?: TeamServerExtension<X>;
  /** 入口名，出现在错误报告里 */
  readonly entry: 'node' | 'edge';
  /** 见 {@link TeamCommitHandlerOptions.basePath} */
  readonly basePath?: string;
  /** 取 JWKS 与投递错误报告用的 fetch，默认全局 `fetch` */
  readonly fetch?: typeof globalThis.fetch;
  /** 错误上报器；不给时按环境建（控制台一行 `AIAO_ERROR <JSON>`，配置了收集器地址时另发 HTTP） */
  readonly reporter?: ErrorReporter;
  /** 见 {@link TeamCommitHandlerOptions.defaultPolicy} */
  readonly defaultPolicy?: TeamMergePolicy;
  /** 见 {@link TeamCommitHandlerOptions.deployOnlySchema} */
  readonly deployOnlySchema?: boolean;
  /** 见 {@link TeamCommitHandlerOptions.regenerateOnPush} */
  readonly regenerateOnPush?: boolean;
  /** 见 {@link TeamCommitHandlerOptions.onlyActiveReviewersBlock} */
  readonly onlyActiveReviewersBlock?: boolean;
}

/**
 * 按部署环境装配命令入口，Node 与 Edge Function 两个入口共用：
 * - 身份校验：`RX_TEAM_JWKS_URL`（生产）与 `RX_TEAM_JWT_SECRET`（本机隔离栈的 HS256）恰好一个，用 JWKS 时 `RX_TEAM_JWT_ISSUER` 必填；
 * - `RX_TEAM_ALLOWED_ORIGINS`：允许的浏览器来源，逗号分隔（空串表示只接受服务端调用）；
 * - 可选的 `RX_TEAM_RELEASE`（发布标识，出现在错误报告里）与 `RX_TEAM_ERROR_REPORT_URL`（错误收集器地址）。
 *
 * @param env - 部署环境（`process.env` 或 `Deno.env.toObject()`）
 * @param options - 见 {@link TeamCommitEnvOptions}
 * @returns 处理函数
 * @throws {@link SupabaseJwtError} 身份校验配置不全或矛盾（只带变量名）
 * @throws Error 缺少 `RX_TEAM_ALLOWED_ORIGINS`
 *
 * @public
 */
export function teamCommitHandlerFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  options: TeamCommitEnvOptions
): TeamCommitRequestHandler;
/**
 * 按部署环境装配装了事务内扩展的命令入口（US-334），Node 与 Edge Function 两个入口共用同一个扩展。
 *
 * @param env - 部署环境
 * @param options - 见 {@link TeamCommitEnvOptions}，`extension` 必填
 * @returns 处理函数
 * @throws {@link SupabaseJwtError} 身份校验配置不全或矛盾（只带变量名）
 * @throws Error 缺少 `RX_TEAM_ALLOWED_ORIGINS`
 *
 * @public
 */
export function teamCommitHandlerFromEnv<X>(
  env: Readonly<Record<string, string | undefined>>,
  options: TeamCommitEnvOptions<X> & { readonly extension: TeamServerExtension<X> }
): TeamCommitRequestHandler;
export function teamCommitHandlerFromEnv<X>(
  env: Readonly<Record<string, string | undefined>>,
  options: TeamCommitEnvOptions<X>
): TeamCommitRequestHandler {
  const rules = supabaseJwtRulesFromEnv(env, teamCommitTokenVariables);
  const allowed = env['RX_TEAM_ALLOWED_ORIGINS'];
  if (allowed === undefined) throw new Error('Missing environment variable RX_TEAM_ALLOWED_ORIGINS');
  const origins = allowed
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const release = env['RX_TEAM_RELEASE'] || null;
  const reporter =
    options.reporter ?? createErrorReporter({ collectorUrl: env['RX_TEAM_ERROR_REPORT_URL'], fetch: options.fetch });
  return teamCommitHandlerOf({
    database: options.database,
    extension: options.extension,
    verifier: createSupabaseJwtVerifier({ rules, fetch: options.fetch }),
    origins,
    basePath: options.basePath,
    defaultPolicy: options.defaultPolicy,
    deployOnlySchema: options.deployOnlySchema,
    regenerateOnPush: options.regenerateOnPush,
    onlyActiveReviewersBlock: options.onlyActiveReviewersBlock,
    onError: (error, request) =>
      reporter.report(errorReport(error, { entry: options.entry, release, source: 'request', request }))
  });
}
