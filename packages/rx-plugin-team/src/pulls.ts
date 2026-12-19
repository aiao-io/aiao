/**
 * @fileoverview 数据 PR 的客户端（US-322）：工作台、PR、候选、审核与合并，全部经命令入口；以及给三端绑定订阅的 PR 会话。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { BehaviorSubject, type Observable } from 'rxjs';
import {
  TeamCommitError,
  teamCommitErrorCodes,
  type TeamCommitErrorCode,
  type TeamCommitPartition
} from './commit-protocol.js';
import type {
  TeamCandidate,
  TeamMergePolicy,
  TeamMergeReceipt,
  TeamPull,
  TeamPullEntries,
  TeamPullView,
  TeamResolution,
  TeamReview,
  TeamReviewVerdict,
  TeamSchemaField,
  TeamSchemaManifest,
  TeamWorkbench
} from './pull-protocol.js';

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
 * 命令的幂等键：不给时客户端随机生成；超时重试要传同一个。
 *
 * @public
 */
export interface TeamPullCommandOptions {
  readonly operationId?: string;
}

const isErrorCode = (value: unknown): value is TeamCommitErrorCode => teamCommitErrorCodes.some(code => code === value);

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

  /** 建数据 PR：带 edit 的成员把一条已上传的任务分支提交合并。 */
  create(
    partition: TeamCommitPartition,
    request: { readonly sourceRef: string; readonly title: string } & TeamPullCommandOptions
  ): Promise<TeamPull> {
    return this.#send(partition, 'POST', 'pulls', request);
  }

  /** 读一个数据 PR：当前候选、审核历史、阶段进度、阻塞原因与调用者的入口。 */
  read(partition: TeamCommitPartition, pullId: string): Promise<TeamPullView> {
    return this.#send(partition, 'GET', `pulls/${encodeURIComponent(pullId)}`);
  }

  /** 生成候选（并提交冲突选择）：PR 作者（带 edit）或带 merge 的成员，带预期的 PR 修订号。 */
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

  /** 审核：批准当前候选、要求修改，或撤销别人的要求修改；带预期的审核修订号。 */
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
  ): Promise<TeamReview> {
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
  reopen: false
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
  readonly client: Pick<TeamPullClient, 'read' | 'generateCandidate' | 'review' | 'merge' | 'close' | 'reopen'>;
  readonly partition: TeamCommitPartition;
  readonly pullId: string;
}

/**
 * 一个数据 PR 的会话：读它、按它的当前状态发命令（预期的修订号、候选与两个头都取自读到的状态），每条命令之后重新读。
 * Angular / React / Vue 的 `useTeamPull` 只订阅 {@link TeamPullSession.state$}，入口（`can`）就是服务端判定的那一份。
 *
 * @remarks
 * 命令排队执行；失败时错误记进状态并原样抛出（{@link TeamCommitError}）。合并的幂等键由 PR 与候选决定：同一个候选重试合并
 * 就是同一个键，服务端返回原回执；候选变了就是新的键。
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

  /** 状态流：由 BehaviorSubject 支撑，订阅当场交出当前快照。 */
  readonly state$: Observable<TeamPullSessionState> = this.#state$.asObservable();

  /** 当前快照。 */
  get snapshot(): TeamPullSessionState {
    return this.#state$.value;
  }

  /** @param options - 见 {@link TeamPullSessionOptions} */
  constructor(options: TeamPullSessionOptions) {
    this.#options = options;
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

  /** 批准当前候选。 */
  approve(): Promise<TeamPullView> {
    return this.#run('working', async (view, { client, partition, pullId }) => {
      await client.review(partition, pullId, {
        verdict: 'approve',
        candidateId: view.pull.candidateId ?? '',
        expectedRevision: view.viewer.reviewRevision
      });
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

  /** 排在前一个操作之后：先确保读过，执行命令，再重新读。 */
  #run(
    status: Exclude<TeamPullSessionStatus, 'idle'>,
    command: ((view: TeamPullView, options: TeamPullSessionOptions) => Promise<void>) | null
  ): Promise<TeamPullView> {
    const run = this.#queue.then(async () => {
      this.#patch({ status, error: null });
      try {
        const { client, partition, pullId } = this.#options;
        if (command) await command(this.snapshot.view ?? (await client.read(partition, pullId)), this.#options);
        const view = await client.read(partition, pullId);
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
