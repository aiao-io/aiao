/**
 * @fileoverview 提交交换的客户端（US-321）：上传经命令入口，下载与读头经只读投影。
 */
import {
  CommitExchangeJsonError,
  parseCommitExchangeRecord,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  TeamCommitError,
  teamCommitErrorCodes,
  teamCommitPageLimit,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamCommitUploadBody,
  type TeamJsonObject,
  type TeamWithExtension
} from './commit-protocol.js';
import type { TeamSquashMerge } from './pull-protocol.js';

/**
 * {@link TeamCommitClient} 的选项。
 *
 * @public
 */
export interface TeamCommitClientOptions {
  /** 以当前用户身份连接的 Supabase 客户端（与 Supabase 适配器、会话层用同一个）；下载与读头经它 */
  readonly supabase: SupabaseClient;
  /**
   * 命令入口的地址：Edge Function 为 `<SUPABASE_URL>/functions/v1/<函数名>`，Node 入口为它对外的地址
   */
  readonly url: string;
  /** 取当前会话的 access token；不给时读 `supabase.auth.getSession()` */
  readonly accessToken?: () => Promise<string | null | undefined>;
  /** 上传用的 fetch，默认全局 `fetch` */
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * 一次上传：一批提交（父先于子，最后一个是新头）连同预期的远端头。
 *
 * @public
 */
export interface TeamCommitUploadRequest {
  /** 幂等键：超时重试用同一个 ID，服务端返回原回执 */
  readonly operationId: string;
  /** 目标引用 */
  readonly ref: string;
  /** 预期的远端头；引用还不存在时为 `null` */
  readonly expectedHead: string | null;
  /** `exportCommits()` 交出的那种记录 */
  readonly commits: readonly CommitExchangeRecord[];
  /**
   * 交给服务端扩展的不透明数据（US-334，如一次性的登记信息）；规范化 JSON 至多 16 KiB，计入请求指纹：用同一个操作 ID 重试时要带同一个
   * `meta`。命令入口没装扩展时带它被拒（`invalid`，`field: meta`）；不带时请求体没有这一项
   */
  readonly meta?: TeamJsonObject;
}

/**
 * 上传的结果：成功带回执（命令入口装了扩展、扩展有输出时回执带 `extension`，US-334；重放的原回执也带着）；预期头过期时带回当前头
 * （之后可以另存为新分支再上传）。其余失败抛 {@link TeamCommitError}。
 *
 * @public
 */
export type TeamCommitUploadResult =
  | { readonly ok: true; readonly receipt: TeamWithExtension<TeamCommitReceipt> }
  | { readonly ok: false; readonly reason: 'diverged'; readonly head: string | null };

/**
 * 一次下载：某个已知提交之后的一页。
 *
 * @public
 */
export interface TeamCommitDownloadRequest {
  /** 引用 */
  readonly ref: string;
  /** 本机已有的、这条引用第一父链上的最后一个提交；从根开始时为 `null` */
  readonly afterCommitId: string | null;
  /** 一页至多几个提交（1～100），默认 100 */
  readonly limit?: number;
}

/**
 * 下载的一页：父先于子，可以原样交给 `importCommits()`。
 *
 * @public
 */
export interface TeamCommitPage {
  /** 引用此刻的头；引用不存在时为 `null` */
  readonly head: string | null;
  /** 这一页之后还有 */
  readonly more: boolean;
  /** 从 `afterCommitId` 之后到头还要下发的提交数（含本页） */
  readonly remaining: number;
  /** 这一页的提交；下一页以最后一个为 `afterCommitId` */
  readonly commits: readonly CommitExchangeRecord[];
  /**
   * 这一页里主干上的压缩合并与它们的候选引用（US-336），按页里的顺序；只在下载工作台的主干、页里有压缩合并时带。
   * `TeamCommitSync` 拉取时据它认出本机被合并的分支
   */
  readonly squashes?: readonly TeamSquashMerge[];
}

/**
 * 引用的头（只读投影 `rx_team_refs` 的一行）。
 *
 * @public
 */
export interface TeamCommitHead {
  readonly head: string;
  readonly revision: number;
}

/** 服务端说明了错误码的响应体。 */
interface ErrorBody {
  error?: unknown;
  message?: unknown;
  details?: unknown;
}

const isErrorCode = (value: unknown): value is TeamCommitErrorCode => teamCommitErrorCodes.some(code => code === value);

/** 读错误响应：服务端给了错误码就照用，否则按暂不可用（网关错误页等）。 */
async function failureOf(response: Response): Promise<TeamCommitError> {
  const body = (await response.json().catch(() => null)) as ErrorBody | null;
  if (body === null || typeof body !== 'object')
    return new TeamCommitError('unavailable', '命令入口暂时不可用', { status: response.status });
  const code = isErrorCode(body.error) ? body.error : 'internal';
  const details =
    typeof body.details === 'object' && body.details !== null ? (body.details as Record<string, unknown>) : {};
  return new TeamCommitError(code, typeof body.message === 'string' ? body.message : code, details);
}

/** 服务端交回的一条记录：严格解析，不合格说明两端协议不一致。 */
function recordOf(json: unknown): CommitExchangeRecord {
  try {
    return parseCommitExchangeRecord(json);
  } catch (error) {
    if (!(error instanceof CommitExchangeJsonError)) throw error;
    throw new TeamCommitError('internal', '服务端交回的提交记录格式不对', {
      problem: error.problem,
      path: error.path,
      commitId: error.commitId
    });
  }
}

const squashFields = ['commitId', 'pullId', 'candidateId', 'sourceRef', 'sourceHead'] as const;

const invalidSquash = () =>
  new TeamCommitError('internal', '服务端交回的压缩合并格式不对', { problem: 'invalid_squash' });

/** 服务端交回的一个压缩合并：五个字段都是非空字符串，不合格说明两端协议不一致。 */
function squashOf(json: unknown): TeamSquashMerge {
  if (typeof json !== 'object' || json === null) throw invalidSquash();
  const [commitId, pullId, candidateId, sourceRef, sourceHead] = squashFields.map(field => {
    const value: unknown = Reflect.get(json, field);
    if (typeof value !== 'string' || value.length === 0) throw invalidSquash();
    return value;
  });
  return { commitId, pullId, candidateId, sourceRef, sourceHead };
}

/** 一页的压缩合并：服务端只在页里有时才带这一项（一个数组）。 */
function squashesOf(json: unknown): Pick<TeamCommitPage, 'squashes'> {
  if (json === undefined) return {};
  if (!Array.isArray(json)) throw invalidSquash();
  return { squashes: json.map(squashOf) };
}

/**
 * 提交交换的客户端：上传经命令入口（`POST <url>/teams/:teamId/apps/:appId/commits`），下载经只读函数
 * `rx_team_commit_page()`，读头经只读投影 `rx_team_refs`，按操作 ID 查回执经命令入口（`GET .../receipts/commits/:operationId`，
 * US-342）。都只认当前会话的身份，权限在服务端按成员表裁决。
 *
 * @example
 * ```ts
 * const commits = new TeamCommitClient({ supabase, url: `${supabaseUrl}/functions/v1/rx-team-commits` });
 * const partition = { teamId: 'acme', appId: 'notes' };
 * const { commits: records } = await rx.workingTree.exportCommits();
 * const result = await commits.upload(partition, { operationId: crypto.randomUUID(), ref: 'tasks/42', expectedHead: null, commits: records });
 * const page = await commits.download(partition, { ref: 'tasks/42', afterCommitId: null });
 * ```
 *
 * @public
 */
export class TeamCommitClient {
  readonly #options: TeamCommitClientOptions;

  /** @param options - 见 {@link TeamCommitClientOptions} */
  constructor(options: TeamCommitClientOptions) {
    this.#options = options;
  }

  /**
   * 上传一批提交。
   *
   * @param partition - 分区
   * @param request - 见 {@link TeamCommitUploadRequest}
   * @returns 见 {@link TeamCommitUploadResult}
   * @throws {@link TeamCommitError} 没有会话（`unauthenticated`）、网络或网关错误（`unavailable`，用同一个操作 ID 重试）、
   *   服务端拒绝（`forbidden`、`invalid`、`ancestry`、`conflict`、`idempotency` 等）
   */
  async upload(partition: TeamCommitPartition, request: TeamCommitUploadRequest): Promise<TeamCommitUploadResult> {
    const token = await this.#accessToken();
    const body: TeamCommitUploadBody = {
      operationId: request.operationId,
      ref: request.ref,
      expectedHead: request.expectedHead,
      commits: request.commits.map(serializeCommitExchangeRecord),
      ...(request.meta === undefined ? {} : { meta: request.meta })
    };
    const target = this.#endpoint(partition, 'commits');
    const send = this.#options.fetch ?? ((input, init) => fetch(input, init));
    const response = await send(target, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).catch(() => {
      throw new TeamCommitError('unavailable', '连不上命令入口，请稍后用同一个操作 ID 重试');
    });
    if (response.ok) return { ok: true, receipt: (await response.json()) as TeamWithExtension<TeamCommitReceipt> };
    const failure = await failureOf(response);
    if (failure.code !== 'diverged') throw failure;
    const head = failure.details['head'];
    return { ok: false, reason: 'diverged', head: typeof head === 'string' ? head : null };
  }

  /**
   * 下载某个已知提交之后的一页提交。
   *
   * @param partition - 分区
   * @param request - 见 {@link TeamCommitDownloadRequest}
   * @returns 见 {@link TeamCommitPage}；工作台的主干按主干序号分页，页里的压缩合并带在 `squashes`（US-336）
   * @throws {@link TeamCommitError} 不是该团队的可读成员（`forbidden`）、已知提交不在这条分支的第一父链上（`ancestry`）、
   *   其余失败（`internal`）
   */
  async download(partition: TeamCommitPartition, request: TeamCommitDownloadRequest): Promise<TeamCommitPage> {
    const { data, error } = await this.#options.supabase.rpc('rx_team_commit_page', {
      p_team_id: partition.teamId,
      p_app_id: partition.appId,
      p_ref: request.ref,
      p_after: request.afterCommitId,
      p_limit: request.limit ?? teamCommitPageLimit
    });
    if (error?.message === 'ancestry')
      throw new TeamCommitError('ancestry', '已知提交不在这条分支的第一父链上', { ref: request.ref });
    if (error) throw new TeamCommitError('internal', error.message, { code: error.code });
    if (data === null) throw new TeamCommitError('forbidden', '不是这个团队的可读成员');
    const page = data as {
      head: string | null;
      more: boolean;
      remaining: number;
      commits: unknown[];
      squashes?: unknown;
    };
    const { head, more, remaining } = page;
    return { head, more, remaining, commits: page.commits.map(recordOf), ...squashesOf(page.squashes) };
  }

  /**
   * 读一条引用的头与修订号。
   *
   * @param partition - 分区
   * @param ref - 引用
   * @returns 头与修订号；引用不存在或读不到（不是可读成员）时为 `null`
   * @throws {@link TeamCommitError} 读取失败（`internal`）
   */
  async head(partition: TeamCommitPartition, ref: string): Promise<TeamCommitHead | null> {
    const { data, error } = await this.#options.supabase
      .from('rx_team_refs')
      .select('head, revision')
      .eq('team_id', partition.teamId)
      .eq('app_id', partition.appId)
      .eq('ref', ref)
      .maybeSingle();
    if (error) throw new TeamCommitError('internal', error.message, { code: error.code });
    const row = data as { head: string; revision: number | string } | null;
    return row && { head: row.head, revision: Number(row.revision) };
  }

  /**
   * 按操作 ID 查自己上传的回执（US-342）：确认一次不知道结果的上传（断网、超时）时用，不执行任何东西、不重发。服务端没有这个操作 ID
   * 的回执（上传没落库、是别人的操作 ID、过了保留期 `teamCommitReceiptRetentionMs`）即 `null`。`null` 只说明查询那一刻服务端没有
   * 这条回执：客户端超时之后那次上传可能仍在服务端执行、稍后才落库，据 `null` 判定它没有生效之前要确认请求已经结束（例如隔一会儿
   * 再查一次）。
   *
   * @param partition - 分区
   * @param operationId - 上传时的操作 ID
   * @returns 上传成功时的原回执（装了扩展时带当时的 `extension`）；没有为 `null`
   * @throws {@link TeamCommitError} 没有会话（`unauthenticated`）、网络或网关错误（`unavailable`）、不是该团队的可读成员
   *   （`forbidden`）、操作 ID 不合规（`invalid`）
   */
  async receipt(
    partition: TeamCommitPartition,
    operationId: string
  ): Promise<TeamWithExtension<TeamCommitReceipt> | null> {
    const token = await this.#accessToken();
    const target = this.#endpoint(partition, `receipts/commits/${encodeURIComponent(operationId)}`);
    const send = this.#options.fetch ?? ((input, init) => fetch(input, init));
    const response = await send(target, { method: 'GET', headers: { authorization: `Bearer ${token}` } }).catch(() => {
      throw new TeamCommitError('unavailable', '连不上命令入口，请稍后再查');
    });
    if (!response.ok) throw await failureOf(response);
    return (await response.json()) as TeamWithExtension<TeamCommitReceipt> | null;
  }

  /** 命令入口上一个分区的接口地址。 */
  #endpoint(partition: TeamCommitPartition, path: string): string {
    const base = this.#options.url.replace(/\/+$/, '');
    return `${base}/teams/${encodeURIComponent(partition.teamId)}/apps/${encodeURIComponent(partition.appId)}/${path}`;
  }

  async #accessToken(): Promise<string> {
    const read =
      this.#options.accessToken ??
      (async () => (await this.#options.supabase.auth.getSession()).data.session?.access_token);
    const token = await read();
    if (!token) throw new TeamCommitError('unauthenticated', '请登录');
    return token;
  }
}
