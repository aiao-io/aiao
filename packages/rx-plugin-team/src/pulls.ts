/**
 * @fileoverview 数据 PR 的客户端（US-322）：工作台、PR、候选、审核与合并，全部经命令入口；以及给三端绑定订阅的 PR 会话。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { BehaviorSubject, type Observable } from 'rxjs';
import {
  TeamCommitError,
  teamCommitErrorCodes,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamJsonObject
} from './commit-protocol.js';
import type {
  TeamApproveMergeResult,
  TeamCandidate,
  TeamMergeBranchResult,
  TeamMergePolicy,
  TeamMergeReceipt,
  TeamPull,
  TeamPullEntries,
  TeamPullTransitionResult,
  TeamPullTransitionTarget,
  TeamPullView,
  TeamResolution,
  TeamReviewResult,
  TeamReviewVerdict,
  TeamSchemaField,
  TeamSchemaManifest,
  TeamSubmitResult,
  TeamWorkbench
} from './pull-protocol.js';
import type {
  TeamAuditPage,
  TeamAuditQuery,
  TeamCandidateChangePage,
  TeamCandidateChangeQuery,
  TeamPullListItem,
  TeamPullPage,
  TeamPullPageQuery
} from './read-protocol.js';

/**
 * {@link TeamPullClient} 的选项。
 *
 * @public
 */
export interface TeamPullClientOptions {
  /** 命令入口的地址（与提交交换同一个）：Edge Function 为 `<SUPABASE_URL>/functions/v1/<函数名>` */
  readonly url: string;
  /** 取当前会话的 access token */
  readonly accessToken: () => Promise<string | null | undefined>;
  /** 发请求用的 fetch，默认全局 `fetch` */
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * 每条命令都可带的选项：幂等键与交给扩展的 `meta`。
 *
 * @public
 */
export interface TeamPullCommandOptions {
  /** 幂等键：不给时客户端随机生成；超时重试要传同一个 */
  readonly operationId?: string;
  /**
   * 交给服务端扩展的不透明字段（US-334）：JSON 对象，规范化之后至多 16 KiB，计入请求指纹（键序不影响）——用同一个 `operationId`
   * 重试时要带同一个，否则 `idempotency`；服务端没装扩展时带它回 `invalid`（`field: meta`）。不带时请求体里没有这一项
   */
  readonly meta?: TeamJsonObject;
}

const isErrorCode = (value: unknown): value is TeamCommitErrorCode => teamCommitErrorCodes.some(code => code === value);

/** 查询串：按给定的顺序编码，取值为 `undefined` 的参数不带；没有参数时为空串。 */
function searchOf(entries: readonly (readonly [string, string | number | undefined])[]): string {
  const params = new URLSearchParams();
  for (const [name, value] of entries) if (value !== undefined) params.append(name, String(value));
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/** 读错误响应：服务端给了错误码就照用，否则按暂不可用（网关错误页等）。 */
async function failureOf(response: Response): Promise<TeamCommitError> {
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (body === null || typeof body !== 'object')
    return new TeamCommitError('unavailable', '命令入口暂时不可用', { status: response.status });
  const code = isErrorCode(body['error']) ? body['error'] : 'internal';
  const details = body['details'];
  const message = body['message'];
  return new TeamCommitError(
    code,
    typeof message === 'string' ? message : code,
    typeof details === 'object' && details !== null ? (details as Record<string, unknown>) : {}
  );
}

/**
 * 数据 PR 的客户端：每个方法对应命令入口的一个接口（`/teams/:teamId/apps/:appId/...`），身份取当前会话，
 * 权限在服务端按成员表裁决。失败抛 {@link TeamCommitError}（错误码与命令入口一致）。
 *
 * @example
 * ```ts
 * const pulls = new TeamPullClient({ url: `${supabaseUrl}/functions/v1/rx-team`, accessToken });
 * const pull = await pulls.create(partition, { sourceRef: 'tasks/42', title: '调价' });
 * const candidate = await pulls.generateCandidate(partition, pull.pullId, { expectedRevision: pull.revision, resolutions: [] });
 * ```
 *
 * @public
 */
export class TeamPullClient {
  readonly #options: TeamPullClientOptions;

  /** @param options - 见 {@link TeamPullClientOptions} */
  constructor(options: TeamPullClientOptions) {
    this.#options = options;
  }

  /** 读工作台；没登记为 `null`。规则的每个阶段都带标识与前置（旧形状按先后推出，US-337）。 */
  workbench(partition: TeamCommitPartition): Promise<TeamWorkbench | null> {
    return this.#send(partition, 'GET', 'workbench');
  }

  /** 登记 schema 清单的新版本（第一次即建工作台，可选主干名）：只有 manage 成员能登记。 */
  registerSchema(
    partition: TeamCommitPartition,
    request: { readonly schema: TeamSchemaManifest; readonly trunk?: string } & TeamPullCommandOptions
  ): Promise<TeamWorkbench> {
    return this.#send(partition, 'POST', 'workbench/schema', request);
  }

  /**
   * 修改合并规则：只有 manage 成员能改，带预期的规则版本。阶段带标识与 `after` 时按前置并行（US-337），所需人数 1～100，指定的
   * 审核人必须都是持有 review 的有效成员（否则 `invalid`，`details.reviewers` 逐个列出）；交回的规则与请求同形。
   */
  setPolicy(
    partition: TeamCommitPartition,
    request: { readonly expectedRevision: number; readonly policy: TeamMergePolicy } & TeamPullCommandOptions
  ): Promise<TeamWorkbench> {
    return this.#send(partition, 'POST', 'workbench/policy', request);
  }

  /** 列出分区里的数据 PR（新的在前）。 */
  list(partition: TeamCommitPartition): Promise<TeamPull[]> {
    return this.#send(partition, 'GET', 'pulls');
  }

  /**
   * 建数据 PR：带 edit 的成员把一条已上传的任务分支提交合并；可带描述、建为草稿（US-339）。可带客户端选定的 PR 标识 `pullId`
   * （1～128 位字母、数字、下划线与连字符，Admin ADMIN-US-290 阶段 C 的平台后续 P1）：已被任何状态的 PR 用过即 `state`
   * （`pull_id_taken`）；不带时服务端生成 UUID。
   */
  create(
    partition: TeamCommitPartition,
    request: {
      readonly sourceRef: string;
      readonly title: string;
      readonly description?: string;
      readonly draft?: boolean;
      readonly pullId?: string;
    } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', 'pulls', request);
  }

  /** 读一个数据 PR：当前候选、审核历史、阶段进度、阻塞原因与调用者的入口。 */
  read(partition: TeamCommitPartition, pullId: string): Promise<TeamPullView> {
    return this.#send(partition, 'GET', `pulls/${encodeURIComponent(pullId)}`);
  }

  /**
   * 按操作 ID 查自己发的数据 PR 命令的回执（US-342）：确认一次不知道结果的命令（断网、超时）时用，不执行任何东西、不重发。
   * 服务端没有这个操作 ID 的回执（命令没落库、是别人的操作 ID、过了 30 天保留期）即 `null`。`null` 只说明查询那一刻服务端没有这条
   * 回执：客户端超时之后那条命令可能仍在服务端执行、稍后才落库，据 `null` 判定它没有生效之前要确认请求已经结束（例如隔一会儿再查
   * 一次）。
   */
  receipt(partition: TeamCommitPartition, operationId: string): Promise<TeamJsonObject | null> {
    return this.#send(partition, 'GET', `receipts/pulls/${encodeURIComponent(operationId)}`);
  }

  /**
   * 分页筛选的 PR 列表（US-342）：按状态、作者与来源引用筛，按更新时间新的在前、游标翻页，每条带调用者的入口（与 {@link TeamPullClient.read}
   * 的 `viewer.can` 同一推导）。翻页过程中新建的 PR 不打乱后面的页。
   */
  listPage(partition: TeamCommitPartition, query: TeamPullPageQuery = {}): Promise<TeamPullPage> {
    const search = searchOf([
      ['state', query.state],
      ['authorId', query.authorId],
      ['sourceRef', query.sourceRef],
      ['cursor', query.cursor],
      ['limit', query.limit]
    ]);
    return this.#send(partition, 'GET', `pull-page${search}`);
  }

  /**
   * 审核收件箱（US-342）：调用者此刻能批准、尚未批准的打开着的 PR，一次请求交回；每条带调用者的入口。给三端订阅的见
   * `TeamReviewInbox`。
   */
  inbox(partition: TeamCommitPartition): Promise<TeamPullListItem[]> {
    return this.#send(partition, 'GET', 'inbox');
  }

  /**
   * 按标识读一个 PR 的候选与它的结果增量（US-342）：当前候选与旧候选都可以，内容与生成时相同；改动（每条记录的位置与字段新旧值）
   * 按记录位置排序、分页。
   */
  candidate(
    partition: TeamCommitPartition,
    pullId: string,
    candidateId: string,
    query: TeamCandidateChangeQuery = {}
  ): Promise<TeamCandidateChangePage> {
    const search = searchOf([
      ['cursor', query.cursor],
      ['limit', query.limit]
    ]);
    const path = `pulls/${encodeURIComponent(pullId)}/candidates/${encodeURIComponent(candidateId)}${search}`;
    return this.#send(partition, 'GET', path);
  }

  /** 给 manage 成员分页读本分区的平台审计（US-342）：按类别、PR 与时间范围筛，新的在前；没有 manage 即 `forbidden`。 */
  audit(partition: TeamCommitPartition, query: TeamAuditQuery = {}): Promise<TeamAuditPage> {
    const search = searchOf([
      ...(query.kinds ?? []).map(kind => ['kind', kind] as const),
      ['pullId', query.pullId],
      ['from', query.from],
      ['to', query.to],
      ['cursor', query.cursor],
      ['limit', query.limit]
    ]);
    return this.#send(partition, 'GET', `audit${search}`);
  }

  /**
   * 生成候选（并提交冲突选择）：PR 作者（带 edit）或带 merge 的成员，带预期的 PR 修订号。只有 review 的成员只能刷新已过期的候选
   * （US-339）：不带冲突选择、PR 不是草稿，候选仍是当前的时 `state`（`candidate_current`）。
   */
  generateCandidate(
    partition: TeamCommitPartition,
    pullId: string,
    request: {
      readonly expectedRevision: number;
      readonly resolutions: readonly TeamResolution[];
    } & TeamPullCommandOptions
  ): Promise<TeamCandidate> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/candidates`, request);
  }

  /**
   * 审核：批准当前候选、要求修改，或撤销别人的要求修改；带预期的审核修订号。PR 开启了自动合并时（US-338），批准可能在同一个事务里
   * 触发合并（结果带 `autoMerged`），或复核不过而清掉开启状态（结果带 `autoMergeLapsed`）。
   */
  review(
    partition: TeamCommitPartition,
    pullId: string,
    request: {
      readonly verdict: TeamReviewVerdict;
      readonly expectedRevision: number;
      readonly candidateId?: string;
      readonly reviewerId?: string;
      readonly reason?: string;
    } & TeamPullCommandOptions
  ): Promise<TeamReviewResult> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/reviews`, request);
  }

  /** 合并：带候选、预期的来源头与主干头；同一幂等键重发返回原回执。 */
  merge(
    partition: TeamCommitPartition,
    pullId: string,
    request: {
      readonly candidateId: string;
      readonly expectedSourceHead: string;
      readonly expectedTargetHead: string;
    } & TeamPullCommandOptions
  ): Promise<TeamMergeReceipt> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/merge`, request);
  }

  /** 关闭：PR 作者（带 edit）或带 merge 的成员，带预期的 PR 修订号。 */
  close(
    partition: TeamCommitPartition,
    pullId: string,
    request: { readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/close`, request);
  }

  /** 重开：同上；同一条来源上不能另有打开着的 PR。 */
  reopen(
    partition: TeamCommitPartition,
    pullId: string,
    request: { readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/reopen`, request);
  }

  /**
   * 一步送审（US-338）：建 PR 并生成候选，一个事务；带预期的来源头，对不上即 `stale`、什么都不建。有冲突也成功，候选带着冲突。
   * 可带客户端选定的 PR 标识 `pullId`（同 {@link TeamPullClient.create}，ADMIN-US-290 P1）。
   */
  submit(
    partition: TeamCommitPartition,
    request: TeamPullRaiseRequest & { readonly pullId?: string } & TeamPullCommandOptions
  ): Promise<TeamSubmitResult> {
    return this.#send(partition, 'POST', 'pulls/submit', request);
  }

  /**
   * 一键合并（US-338）：只在 `direct` 档，调用者同时带 edit 与 merge、是来源分支的作者；建 PR、生成候选、检查、合并一个事务，
   * 有冲突或检查有发现即 `blocked`、整笔回滚。
   */
  mergeBranch(
    partition: TeamCommitPartition,
    request: TeamPullRaiseRequest & TeamPullCommandOptions
  ): Promise<TeamMergeBranchResult> {
    return this.#send(partition, 'POST', 'pulls/merge-branch', request);
  }

  /** 批准并合并（US-338）：批准当前候选与合并一个事务，合并条件不全时批准也不落；要 review 与 merge。 */
  approveAndMerge(
    partition: TeamCommitPartition,
    pullId: string,
    request: {
      readonly candidateId: string;
      readonly expectedRevision: number;
      readonly expectedSourceHead: string;
      readonly expectedTargetHead: string;
      readonly reason?: string;
    } & TeamPullCommandOptions
  ): Promise<TeamApproveMergeResult> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/approve-merge`, request);
  }

  /** 开启或关闭自动合并（US-338）：带 merge 的成员，带预期的 PR 修订号；交回改过的 PR（`autoMerge` 是开启状态）。 */
  autoMerge(
    partition: TeamCommitPartition,
    pullId: string,
    request: { readonly enabled: boolean; readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/auto-merge`, request);
  }

  /**
   * 改标题与描述（US-339）：打开着的 PR，PR 作者（带 edit）或带 merge 的成员，带预期的 PR 修订号；带了的才改，描述改成空串即去掉。
   */
  edit(
    partition: TeamCommitPartition,
    pullId: string,
    request: TeamPullEditRequest & { readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/edit`, request);
  }

  /**
   * 转为草稿（`draft: true`）或转为待审核（`false`，US-339）：同上；转为草稿清掉开启着的自动合并。草稿不能审核、不能合并。
   */
  setDraft(
    partition: TeamCommitPartition,
    pullId: string,
    request: { readonly draft: boolean; readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/draft`, request);
  }

  /**
   * 改指来源（US-339）：PR 作者（带 edit）或带 manage 的成员把打开着的 PR 改指另一条来源引用，带预期的 PR 修订号；PR 标识与审核历史
   * 保留，当前候选清空、批准随之过期。新引用已是另一个打开着的 PR 的来源时 `state`（`pull_exists`）。
   */
  retarget(
    partition: TeamCommitPartition,
    pullId: string,
    request: { readonly sourceRef: string; readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/retarget`, request);
  }

  /**
   * 一步转到目标状态（Admin ADMIN-US-290 E2 的平台后续 P-E5）：PR 作者（带 edit）或带 merge 的成员把打开着或已关闭的 PR 转为待审核、草稿
   * 或关闭，带预期的 PR 修订号，一个事务——按需重开、改标题与描述、转草稿或待审核，转为待审核时生成候选。已经是目标状态时交回没改过的
   * PR（`candidate` 为 `null`）；已合并的 PR 不能转（`state`，`not_open`）。
   */
  transition(
    partition: TeamCommitPartition,
    pullId: string,
    request: TeamPullTransitionRequest & { readonly expectedRevision: number } & TeamPullCommandOptions
  ): Promise<TeamPullTransitionResult> {
    return this.#send(partition, 'POST', `pulls/${encodeURIComponent(pullId)}/transition`, request);
  }

  async #send<T>(partition: TeamCommitPartition, method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const token = await this.#options.accessToken();
    if (!token) throw new TeamCommitError('unauthenticated', '请登录');
    const headers: Record<string, string> = { authorization: `Bearer ${token}` };
    if (body) headers['content-type'] = 'application/json';
    const payload = body && JSON.stringify({ operationId: crypto.randomUUID(), ...body });
    const target = `${this.#options.url.replace(/\/+$/, '')}/teams/${encodeURIComponent(partition.teamId)}/apps/${encodeURIComponent(partition.appId)}/${path}`;
    const send = this.#options.fetch ?? ((input, init) => fetch(input, init));
    const response = await send(target, { method, headers, body: payload }).catch(() => {
      throw new TeamCommitError('unavailable', '连不上命令入口，请稍后用同一个操作 ID 重试');
    });
    if (!response.ok) throw await failureOf(response);
    return (await response.json()) as T;
  }
}

/**
 * 进行中的操作：`idle` 空闲，`loading` 读取中，`working` 命令执行中。
 *
 * @public
 */
export type TeamPullSessionStatus = 'idle' | 'loading' | 'working';

/**
 * 一个 PR 会话的状态：读到的 PR、调用者的入口、阻塞原因、上一次合并的回执与上一次操作的错误（下一次开始时清空）。
 *
 * @public
 */
export interface TeamPullSessionState {
  readonly status: TeamPullSessionStatus;
  readonly view: TeamPullView | null;
  /** 调用者的入口：还没读到时全部为 `false` */
  readonly can: TeamPullEntries;
  /** 合并的阻塞原因：还没读到时为空 */
  readonly blockers: TeamPullView['blockers'];
  readonly lastMerge: TeamMergeReceipt | null;
  readonly error: TeamCommitError | null;
}

const noEntries: TeamPullEntries = Object.freeze({
  generateCandidate: false,
  approve: false,
  requestChanges: false,
  dismiss: false,
  merge: false,
  close: false,
  reopen: false,
  approveAndMerge: false,
  enableAutoMerge: false,
  disableAutoMerge: false,
  refreshCandidate: false,
  edit: false,
  convertToDraft: false,
  markReady: false,
  retarget: false
});

const initialSession: TeamPullSessionState = Object.freeze({
  status: 'idle',
  view: null,
  can: noEntries,
  blockers: Object.freeze([]),
  lastMerge: null,
  error: null
});

/**
 * {@link TeamPullSession} 的选项。
 *
 * @public
 */
export interface TeamPullSessionOptions {
  readonly client: Pick<
    TeamPullClient,
    | 'read'
    | 'generateCandidate'
    | 'review'
    | 'merge'
    | 'close'
    | 'reopen'
    | 'submit'
    | 'mergeBranch'
    | 'approveAndMerge'
    | 'autoMerge'
    | 'edit'
    | 'setDraft'
    | 'retarget'
    | 'transition'
  >;
  readonly partition: TeamCommitPartition;
  /** 会话的 PR；`null` 表示还没有，由 {@link TeamPullSession.submit} 或 {@link TeamPullSession.mergeBranch} 建出（US-338） */
  readonly pullId: string | null;
}

/**
 * 一步送审与一键合并的请求（US-338）：来源引用、标题与预期的来源头，可带描述（US-339）。
 *
 * @public
 */
export interface TeamPullRaiseRequest {
  readonly sourceRef: string;
  readonly title: string;
  readonly expectedSourceHead: string;
  /** 描述（US-339） */
  readonly description?: string;
}

/**
 * 改标题与描述的请求（US-339）：至少带一项；描述改成空串即去掉。
 *
 * @public
 */
export interface TeamPullEditRequest {
  readonly title?: string;
  readonly description?: string;
}

/**
 * 一步转到目标状态的请求（Admin ADMIN-US-290 E2 的平台后续 P-E5）。
 *
 * @public
 */
export interface TeamPullTransitionRequest {
  /** 目标状态：`review` 待审核，`draft` 草稿，`closed` 关闭 */
  readonly to: TeamPullTransitionTarget;
  /** 顺带改标题 */
  readonly title?: string;
  /** 顺带改描述；空串即去掉 */
  readonly description?: string;
  /** 冲突选择，交给生成候选；只能在转到待审核时带 */
  readonly resolutions?: readonly TeamResolution[];
  /** 预期的来源头，对不上即 `stale`、什么都不改；只能在转到待审核时带 */
  readonly expectedSourceHead?: string;
}

/**
 * 一个数据 PR 的会话：读它、按它的当前状态发命令（预期的修订号、候选与两个头都取自读到的状态），每条命令之后重新读。
 * Angular / React / Vue 的 `useTeamPull` 只订阅 {@link TeamPullSession.state$}，入口（`can`）就是服务端判定的那一份。
 *
 * @remarks
 * 命令排队执行；失败时错误记进状态并原样抛出（{@link TeamCommitError}）。合并与批准并合并的幂等键由 PR 与候选决定：同一个候选
 * 重试就是同一个键，服务端返回原回执；候选变了就是新的键。
 *
 * 组合命令（US-338）：会话可以先不带 PR（`pullId: null`），{@link TeamPullSession.submit} 或 {@link TeamPullSession.mergeBranch}
 * 建出 PR 之后会话就跟着它（带着 PR 时再调这两个，会话改跟新建的那个）；还没有 PR 时读与别的命令以 `state`（`no_pull`）拒绝。
 *
 * @example
 * ```ts
 * const session = team.pull({ teamId: 'acme', appId: 'prices' }, pullId);
 * await session.refresh();
 * if (session.snapshot.can.approve) await session.approve();
 * ```
 *
 * @public
 */
export class TeamPullSession {
  readonly #options: TeamPullSessionOptions;
  readonly #state$ = new BehaviorSubject<TeamPullSessionState>(initialSession);
  #queue: Promise<unknown> = Promise.resolve();
  #pullId: string | null;

  /** 状态流：由 BehaviorSubject 支撑，订阅当场交出当前快照。 */
  readonly state$: Observable<TeamPullSessionState> = this.#state$.asObservable();

  /** 当前快照。 */
  get snapshot(): TeamPullSessionState {
    return this.#state$.value;
  }

  /** 会话此刻跟着的 PR；还没有为 `null`（US-338）。 */
  get pullId(): string | null {
    return this.#pullId;
  }

  /** @param options - 见 {@link TeamPullSessionOptions} */
  constructor(options: TeamPullSessionOptions) {
    this.#options = options;
    this.#pullId = options.pullId;
  }

  /** 重新读这个 PR。 */
  refresh(): Promise<TeamPullView> {
    return this.#run('loading', null);
  }

  /** 生成（或重新生成）候选，可带冲突选择。 */
  generateCandidate(resolutions: readonly TeamResolution[] = []): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.generateCandidate(partition, pullId, { expectedRevision: view.pull.revision, resolutions });
    });
  }

  /** 批准当前候选；这份批准触发了自动合并时（US-338），`lastMerge` 是合并的回执。 */
  approve(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      const review = await client.review(partition, pullId, {
        verdict: 'approve',
        candidateId: view.pull.candidateId ?? '',
        expectedRevision: view.viewer.reviewRevision
      });
      if (review.autoMerged !== undefined) this.#patch({ lastMerge: review.autoMerged });
    });
  }

  /** 要求修改。 */
  requestChanges(reason = ''): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.review(partition, pullId, {
        verdict: 'request_changes',
        reason,
        expectedRevision: view.viewer.reviewRevision
      });
    });
  }

  /** 撤销某名审核者仍生效的要求修改（须写理由）。 */
  dismiss(reviewerId: string, reason: string): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      const expectedRevision = view.reviews.filter(review =>
        review.verdict === 'dismiss' ? review.dismissedReviewerId === reviewerId : review.reviewerId === reviewerId
      ).length;
      await client.review(partition, pullId, { verdict: 'dismiss', reviewerId, reason, expectedRevision });
    });
  }

  /** 合并当前候选。 */
  merge(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      const { candidate } = view;
      if (candidate === null) throw new TeamCommitError('blocked', '还没有候选', { reasons: ['no_candidate'] });
      const receipt = await client.merge(partition, pullId, {
        operationId: `merge-${pullId}-${candidate.candidateId}`,
        candidateId: candidate.candidateId,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      });
      this.#patch({ lastMerge: receipt });
    });
  }

  /** 关闭这个 PR。 */
  close(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.close(partition, pullId, { expectedRevision: view.pull.revision });
    });
  }

  /** 重开这个 PR。 */
  reopen(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.reopen(partition, pullId, { expectedRevision: view.pull.revision });
    });
  }

  /** 一步送审（US-338）：建 PR 并生成候选；会话随即跟着新建的 PR。 */
  submit(request: TeamPullRaiseRequest): Promise<TeamPullView> {
    return this.#raise(async ({ client, partition }) => (await client.submit(partition, request)).pull.pullId);
  }

  /** 一键合并（US-338）：建 PR、生成候选、合并；会话随即跟着新建的 PR，`lastMerge` 是合并的回执。 */
  mergeBranch(request: TeamPullRaiseRequest): Promise<TeamPullView> {
    return this.#raise(async ({ client, partition }) => {
      const landed = await client.mergeBranch(partition, request);
      this.#patch({ lastMerge: landed.merge });
      return landed.pull.pullId;
    });
  }

  /** 批准并合并当前候选（US-338）：`lastMerge` 是合并的回执。 */
  approveAndMerge(reason = ''): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      const { candidate } = view;
      if (candidate === null) throw new TeamCommitError('blocked', '还没有候选', { reasons: ['no_candidate'] });
      const result = await client.approveAndMerge(partition, pullId, {
        operationId: `approve-merge-${pullId}-${candidate.candidateId}`,
        candidateId: candidate.candidateId,
        expectedRevision: view.viewer.reviewRevision,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target,
        reason
      });
      this.#patch({ lastMerge: result.merge });
    });
  }

  /** 开启或关闭自动合并（US-338）。 */
  setAutoMerge(enabled: boolean): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.autoMerge(partition, pullId, { enabled, expectedRevision: view.pull.revision });
    });
  }

  /**
   * 刷新过期的候选（US-339）：不带冲突选择重新生成，只有 review 的成员也能用（入口见 `can.refreshCandidate`）；两人同时刷新时
   * 后到的得到 `conflict`（错误进状态），{@link TeamPullSession.refresh} 之后读到别人刷新出的候选。
   */
  refreshCandidate(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.generateCandidate(partition, pullId, { expectedRevision: view.pull.revision, resolutions: [] });
    });
  }

  /** 改标题与描述（US-339）。 */
  edit(changes: TeamPullEditRequest): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.edit(partition, pullId, { ...changes, expectedRevision: view.pull.revision });
    });
  }

  /** 转为草稿（`true`）或转为待审核（`false`，US-339）。 */
  setDraft(draft: boolean): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.setDraft(partition, pullId, { draft, expectedRevision: view.pull.revision });
    });
  }

  /** 改指来源（US-339）：会话仍跟着同一个 PR。 */
  retarget(sourceRef: string): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.retarget(partition, pullId, { sourceRef, expectedRevision: view.pull.revision });
    });
  }

  /** 一步转到目标状态（P-E5）：待审核、草稿或关闭，可顺带改标题与描述；转到待审核时生成候选。 */
  transition(request: TeamPullTransitionRequest): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.transition(partition, pullId, { ...request, expectedRevision: view.pull.revision });
    });
  }

  /** 会话跟着的 PR；还没有即 `state`（`no_pull`）。 */
  #bound(): string {
    const pullId = this.#pullId;
    if (pullId === null) throw new TeamCommitError('state', '这个会话还没有数据 PR', { problem: 'no_pull' });
    return pullId;
  }

  /** 排在前一个操作之后：先确保读过，执行命令，再重新读。 */
  #run(
    status: Exclude<TeamPullSessionStatus, 'idle'>,
    command:
      ((view: TeamPullView, options: TeamPullSessionOptions & { readonly pullId: string }) => Promise<void>) | null
  ): Promise<TeamPullView> {
    return this.#enqueue(status, async () => {
      const pullId = this.#bound();
      const options = { ...this.#options, pullId };
      const { client, partition } = options;
      if (command) await command(this.snapshot.view ?? (await client.read(partition, pullId)), options);
      return pullId;
    });
  }

  /** 建出新 PR 的命令（一步送审、一键合并）：会话改跟它，再读它。 */
  #raise(command: (options: TeamPullSessionOptions) => Promise<string>): Promise<TeamPullView> {
    return this.#enqueue('working', async () => {
      const pullId = await command(this.#options);
      this.#pullId = pullId;
      return pullId;
    });
  }

  /** 排队执行一个操作（交回之后要读的 PR），读到的状态与错误记进状态。 */
  #enqueue(status: Exclude<TeamPullSessionStatus, 'idle'>, work: () => Promise<string>): Promise<TeamPullView> {
    const run = this.#queue.then(async () => {
      this.#patch({ status, error: null });
      try {
        const pullId = await work();
        const view = await this.#options.client.read(this.#options.partition, pullId);
        this.#patch({ status: 'idle', view, can: view.viewer.can, blockers: view.blockers });
        return view;
      } catch (error) {
        const failure = error instanceof TeamCommitError ? error : new TeamCommitError('internal', String(error), {});
        this.#patch({ status: 'idle', error: failure });
        throw failure;
      }
    });
    // 队列只管先后，不管成败：前一个失败不挡后一个
    this.#queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  #patch(patch: Partial<TeamPullSessionState>): void {
    this.#state$.next(Object.freeze({ ...this.#state$.value, ...patch }));
  }
}

/** 实体主键之外的系统字段（`EntityBase` 的审计字段），不进清单。 */
const bookkeeping = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

/**
 * 由实体声明生成 schema 清单（「仅经 PR」的实体）：属性的 `nullable`、`default`、`unique` 与 `enum` 生成必填、唯一与取值，
 * 多对一 / 一对一关系生成外键字段（`<关系名>Id`）的引用；引用清单外的实体时只登记字段、不查引用。
 *
 * @param entities - 仅经 PR 的实体
 * @param version - 清单版本号（正整数，每次登记必须大于上一版）
 * @returns 清单
 *
 * @example
 * ```ts
 * await pulls.registerSchema(partition, { schema: teamSchemaOf([Price, Category], 1) });
 * ```
 *
 * @public
 */
export function teamSchemaOf(entities: readonly EntityType[], version: number): TeamSchemaManifest {
  const metadata = entities.map(entity => getEntityMetadata(entity));
  const known = new Set(metadata.map(item => `${item.namespace}.${item.name}`));
  return {
    version,
    entities: metadata.map(item => {
      const fields: TeamSchemaField[] = item.properties
        .filter(property => !bookkeeping.has(property.name))
        .map(property => ({
          name: property.name,
          ...(property.nullable !== true && property.default === undefined ? { required: true } : {}),
          ...(property.unique ? { unique: true } : {}),
          ...('enum' in property && Array.isArray(property.enum) ? { values: [...(property.enum as string[])] } : {})
        }));
      for (const relation of item.foreignKeyRelations) {
        const target = { namespace: relation.mappedNamespace ?? 'public', entity: relation.mappedEntity };
        const linked = known.has(`${target.namespace}.${target.entity}`);
        fields.push({ name: `${relation.name}Id`, ...(linked ? { references: target } : {}) });
      }
      return { namespace: item.namespace, entity: item.name, fields };
    })
  };
}
