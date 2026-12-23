/**
 * @fileoverview 命令的去向（ADMIN-US-290 阶段 E2，构建计划 X12、X14～X16、§4.1、§4.3、§4.4）：控制器只有一条命令要发、一个幂等键要查，这里
 * 决定交给谁——Admin 自己的十六种照旧发给命令入口（`api.ts`）、回执在 Admin 的回执表；走平台的十三种翻成平台请求，经平台客户端发到
 * 团队路由、回执查平台的，结果与错误换回 Admin 的。
 *
 * 发送分两步，分开是为了待确认请求：{@link CommandRoute.prepare} 读平台此刻的状态、翻译出请求，这一步失败时命令没有发出；
 * {@link CommandRoute.send} 把翻译好的那一份发出去，失败时可能已经执行。结果不确定时把这一份原样存进待确认记录，用户重试时再原样交给
 * `send()`：不再读、不再翻译，逐字节相同，平台按幂等键交回原来的结果。重新翻译会读到新的平台修订号，就成了另一个请求。
 */
import {
  TeamCommitClient,
  TeamCommitError,
  type TeamCommitPartition,
  type TeamCommitUploadRequest,
  type TeamPullClient,
  type TeamPullClientOptions,
  type TeamPullView,
  type TeamWorkbench
} from '@aiao/rx-plugin-team';
import { parseCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { SupabaseClient } from '@supabase/supabase-js';
import { reviewExclusion } from '../approval.js';
import { CollaborationError, demand, type Command, type Commit, type PullRequest } from '../model.js';
import { readFailure } from '../read-source.js';
import type { CollaborationReader, WorkspaceEntry } from '../reader.js';
import {
  adminErrorOf,
  adminMessages,
  contestedPlaces,
  replyFactsNeeded,
  reportedRecords,
  type TeamReplyFact,
  type TeamReplyFacts,
  type TransportOutcome
} from '../team-commands/errors.js';
import { isTeamCommandType, receiptHomeOf, type TeamCommand, type TeamCommandType } from '../team-commands/families.js';
import {
  taskRef,
  teamRequestOf,
  type TeamCommandCall,
  type TeamCommandRequest,
  type TeamRequestFacts
} from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import type { CollaborationApi } from './api.js';
import { adminTeamFetch, type AdminTeamFetch } from './team-transport.js';

/** 走平台的命令用到的变更请求客户端：`TeamPullClient` 上的这几个方法。 */
export type TeamPullCommands = Pick<
  TeamPullClient,
  | 'create'
  | 'submit'
  | 'mergeBranch'
  | 'transition'
  | 'generateCandidate'
  | 'review'
  | 'merge'
  | 'approveAndMerge'
  | 'autoMerge'
  | 'setPolicy'
  | 'read'
  | 'workbench'
  | 'receipt'
>;

/** {@link CommandRoute} 的装配项。 */
export interface CommandRouteOptions {
  /** 命令入口的客户端：发 Admin 自己的命令；平台的团队路由挂在同一个地址之下 */
  readonly api: Pick<CollaborationApi, 'base' | 'command'>;
  /** 只读投影：Admin 自己的回执，以及翻译请求、换错误时要按标识读的几项 */
  readonly reads: Pick<
    CollaborationReader,
    'receipt' | 'refHead' | 'pullRequest' | 'candidateSummary' | 'reviewBranch' | 'issueRecords'
  >;
  /** 当前上下文的标识：账号或工作台切换之后不再发出 */
  readonly context: () => unknown;
  /**
   * 当前会话的访问令牌（`sessionToken()`）：会话失效时抛出 `unauthenticated`；令牌过期而连不上 Auth 时抛出 `unavailable`，不能也报成
   * `unauthenticated`——控制器见到它会退出登录
   */
  readonly token: () => Promise<string>;
  /** 当前用户 */
  readonly userId: () => string;
  /** 当前会话的 supabase-js 客户端：平台上传客户端的必填项，推送与查回执都不经它 */
  readonly supabase: () => SupabaseClient;
  /** 建平台的变更请求客户端；每次调用新建一个，传输只管这一次 */
  readonly pulls: (options: TeamPullClientOptions) => TeamPullCommands;
  /** 自动重发之前的等待，默认按毫秒计时；测试可注入 */
  readonly wait?: (ms: number) => Promise<void>;
  /**
   * 建一次平台调用（读取或发送）用的传输，默认 {@link adminTeamFetch}。全栈用例的支持层换成从页面里发、只发一次的那一份；给了它时
   * `context` 只管翻译期间的核对，`wait` 用不到
   */
  readonly transport?: () => AdminTeamFetch;
}

/** 按幂等键查到的：已被接受（带当时的结果），或查询那一刻服务端没有。 */
export type CommandReceipt = Awaited<ReturnType<CollaborationReader['receipt']>>;

/** 走平台的命令。 */
const isTeamCommand = (command: Command): command is TeamCommand => isTeamCommandType(command.type);

// ———————————————————————————————————————— 发给平台客户端 ————————————————————————————————————————

/** 一次平台调用用的两个客户端，共用一份传输。 */
interface TeamClients {
  readonly commits: Pick<TeamCommitClient, 'upload' | 'receipt'>;
  readonly pulls: TeamPullCommands;
}
/** 交给平台客户端的一次发送。 */
interface Delivery extends TeamClients {
  readonly partition: TeamCommitPartition;
  /** 路径里的变更请求标识；路径里没有标识的几种用不到 */
  readonly pullId: string;
  /** 请求体：翻译层已照平台的解析写好，或是存下的那一份。各方法的请求类型不同，这里按 `never` 交给它们，不逐个断言 */
  readonly body: never;
}

/** 推送：平台客户端收交换记录，请求体里是它的 JSON；分叉由平台客户端作为结果交回，这里照平台的错误抛出，与其余拒绝一起换。 */
async function upload({ commits, partition, body }: Delivery) {
  const request: Omit<TeamCommitUploadRequest, 'commits'> & { readonly commits: readonly Commit[] } = body;
  const records = request.commits.map(commit => parseCommitExchangeRecord(commit));
  const result = await commits.upload(partition, { ...request, commits: records });
  if (result.ok) return result.receipt;
  throw new TeamCommitError(result.reason, adminMessages.diverged, { head: result.head });
}

/** 每种请求用平台客户端的哪个方法发：只分发，不改请求。 */
const deliveries: Readonly<Record<TeamCommandCall, (delivery: Delivery) => Promise<object>>> = {
  upload,
  create: ({ pulls, partition, body }) => pulls.create(partition, body),
  submit: ({ pulls, partition, body }) => pulls.submit(partition, body),
  mergeBranch: ({ pulls, partition, body }) => pulls.mergeBranch(partition, body),
  transition: ({ pulls, partition, pullId, body }) => pulls.transition(partition, pullId, body),
  generateCandidate: ({ pulls, partition, pullId, body }) => pulls.generateCandidate(partition, pullId, body),
  review: ({ pulls, partition, pullId, body }) => pulls.review(partition, pullId, body),
  merge: ({ pulls, partition, pullId, body }) => pulls.merge(partition, pullId, body),
  approveAndMerge: ({ pulls, partition, pullId, body }) => pulls.approveAndMerge(partition, pullId, body),
  autoMerge: ({ pulls, partition, pullId, body }) => pulls.autoMerge(partition, pullId, body),
  setPolicy: ({ pulls, partition, body }) => pulls.setPolicy(partition, body)
};

/** 工作台在平台上的分区。 */
const partitionOf = ({ teamId, appId }: WorkspaceEntry): TeamCommitPartition => ({ teamId, appId });
/** 路径 `pulls/<标识>/<动作>` 里的标识。 */
const pullIdOf = (path: string) => decodeURIComponent(path.split('/').at(1) ?? '');

// ———————————————————————————————————————— 换错误要读的 ————————————————————————————————————————

/** 平台拒绝了哪条命令、回应了什么，以及从哪里读详情。 */
interface Refused extends Pick<CommandRouteOptions, 'reads' | 'userId'> {
  readonly workspace: WorkspaceEntry;
  readonly command: TeamCommand;
  readonly error: TeamCommitError;
}

/** 被拒的命令针对的变更请求，读此刻的。 */
async function refusedRequest({ reads, workspace, command }: Refused): Promise<PullRequest> {
  const id = 'prId' in command ? command.prId : command.type === 'submit' && command.id;
  if (!id) throw new Error(`${command.type} does not name a change request`);
  const found = await reads.pullRequest(workspace, id);
  demand(found, 'not_found', adminMessages.noRequest);
  return found;
}
/** 「版本已变化」的现值：Admin 的修订号（平台的是另一个编号，不能给用户看）。 */
const readRevision = async (refused: Refused) => ({ current: (await refusedRequest(refused)).revision });
/** 要批准的那份预览有几处冲突、检查过没过。 */
async function readPreview({ reads, workspace, command }: Refused) {
  const id = 'candidateId' in command && command.candidateId;
  if (!id) throw new Error(`${command.type} does not name a preview`);
  const { conflicts, checks } = await reads.candidateSummary(workspace, id);
  return { conflictCount: conflicts.length, checks };
}
/** 调用者在审核资格排除名单上是哪一类：平台只说他要回避。 */
async function readExclusion(refused: Refused) {
  const { reads, workspace, userId } = refused;
  const found = await refusedRequest(refused);
  const [preview, branch] = await Promise.all([
    found.candidateId === null ? null : reads.candidateSummary(workspace, found.candidateId),
    reads.reviewBranch(workspace, found.taskId)
  ]);
  return { exclusion: reviewExclusion(found, preview, branch)(userId()) };
}

/**
 * 一键合并的冲突与检查在哪：工作台此刻的数据模式清单，平台点到的每条记录的整行（{@link reportedRecords}），以及要看合并结果的几处唯一里
 * Admin 报哪几处（{@link contestedPlaces}）。
 */
async function readIssues({ reads, workspace, command, error }: Refused) {
  if (command.type !== 'merge_branch') throw new Error(`${command.type} does not merge a branch`);
  const issues = [workspace, command.expectedSource, reportedRecords(error, command.type)] as const;
  const unique = contestedPlaces(error, command.type);
  return unique.length === 0 ? reads.issueRecords(...issues) : reads.issueRecords(...issues, unique);
}

/** 平台的回应里没有、要先读的几项各怎么读；几项在同一次读取里的写同一个函数，只读一次。 */
const replyReads: Readonly<Record<TeamReplyFact, (refused: Refused) => Promise<Omit<TeamReplyFacts, 'command'>>>> = {
  current: readRevision,
  conflictCount: readPreview,
  checks: readPreview,
  exclusion: readExclusion,
  schema: readIssues,
  records: readIssues,
  duplicates: readIssues
};

/** 平台已经拒绝、原因要另读才知道却读不到时的说法。 */
const refusedUnread = '操作被拒绝，但没有读到原因，请刷新后重试';

/** 是不是暂时读不到（{@link readFailure}，或令牌过期而连不上 Auth）：说明不了会话与命令怎么样，其余的错误各有所指。 */
const isUnavailable = (error: unknown): boolean => error instanceof CollaborationError && error.code === 'unavailable';

/**
 * 平台已经拒绝、写详情要读的却读不到：拒绝是确定的，不能报成读取失败——`unavailable` 是结果不确定的错误码，调用方会把一条没有执行的命令
 * 记成待确认。修订号不符照样是「版本已变化」，只是没有现值；其余几种原因要读了才知道，只说明被拒绝、请刷新。会话失效等其余的错误原样交回。
 */
function unreadRefusal(needed: readonly TeamReplyFact[], error: unknown): unknown {
  if (!isUnavailable(error)) return error;
  if (needed.includes('current')) return new CollaborationError('stale', adminMessages.stale);
  return new CollaborationError('refused', refusedUnread);
}

/**
 * 读平台的状态或回执时的失败：读不到（没有回应、暂时不可用、平台内部错误、令牌过期而连不上 Auth）不是「命令的结果不确定」，说法与其余读取
 * 相同（{@link readFailure}）；平台明确拒绝的照 Admin 的说法。
 */
function readErrorOf(error: unknown, outcome: TransportOutcome, command: TeamCommandType): unknown {
  if (isUnavailable(error)) return readFailure(0, undefined);
  if (!(error instanceof TeamCommitError)) return error;
  const refused = outcome === 'answered' && error.code !== 'internal';
  return refused || outcome === 'cancelled' ? adminErrorOf(error, outcome, { command }) : readFailure(0, undefined);
}

// ———————————————————————————————————————————— 去向 ————————————————————————————————————————————

/**
 * 命令的去向：发一条命令、按幂等键查它的结果，都到执行它的那一边。
 *
 * 每个方法各自保证期间换了账号或工作台时不再发出（`cancelled`），以自己被调用的那一刻为准。所以分几步发的调用方要在两步之间自己核对：
 * 上一步交回之后才换的，{@link CommandRoute.send} 看不出来，会以新账号的令牌发出旧账号的命令。
 *
 * @example
 * ```ts
 * const started = context();
 * const receipt = await route.receipt(workspace, command);
 * demand(started === context(), 'cancelled', '上下文已切换');
 * if (receipt.status === 'accepted') return receipt.value;
 * const request = pending?.team ?? (await route.prepare(workspace, command)); // 到这里失败：没有发出，不留待确认记录
 * demand(started === context(), 'cancelled', '上下文已切换'); // 与 send() 之间不能再有 await
 * return await route.send(workspace, command, request); // 结果不确定（network、unavailable、uncertain……）：存下 request
 * ```
 */
export class CommandRoute {
  /** @param options - 见 {@link CommandRouteOptions} */
  constructor(private readonly options: CommandRouteOptions) {}

  /**
   * 把走平台的命令翻成平台请求，需要时先读平台此刻的状态。只读，什么都不执行。
   *
   * @param workspace - 工作台
   * @param command - 命令，带幂等键
   * @returns 平台请求，交给 {@link CommandRoute.send}，结果不确定时原样存下；Admin 自己的命令没有平台请求，为 null
   * @throws CollaborationError 读不到（`unavailable`）、平台明确拒绝、冲突位置已变化（`stale`）、会话里登记数据模式（`forbidden`）、期间换了
   *   账号或工作台（`cancelled`）
   */
  async prepare(workspace: WorkspaceEntry, command: Command): Promise<TeamCommandRequest | null> {
    return isTeamCommand(command) ? this.translate(workspace, command) : null;
  }

  /**
   * 发一条命令并交回 Admin 的结果。没有收到回应、暂时不可用时自动重发（同一个请求，共四次），用尽之后的错误码说明结果不确定
   * （`network`、`unavailable`、`uncertain`、`cancelled`、`internal`），调用方记成待确认请求。令牌过期而连不上 Auth 时也是 `unavailable`：
   * 其实没有发出，照样记下，之后查不到回执、按原请求重试。
   *
   * @param workspace - 工作台
   * @param command - 命令，带幂等键
   * @param request - {@link CommandRoute.prepare} 交回的，或待确认记录里存下的那一份，原样发出；不给时先翻译。给的时候调用方先核对账号与
   *   工作台没有换过（见类说明）
   * @returns Admin 的结果，与命令入口交回的同形
   * @throws CollaborationError Admin 的拒绝，或上面的结果不确定。平台已拒绝、但写详情要读的读不到时仍是确定的拒绝：`stale`（没有现值）或
   *   `refused`（没有读到原因）
   */
  async send(
    workspace: WorkspaceEntry,
    command: Command,
    request?: TeamCommandRequest | null
  ): Promise<Record<string, unknown>> {
    if (!isTeamCommand(command)) return this.options.api.command(workspace, command);
    // 传输先建：上下文的标识在此刻记下，翻译期间换了账号或工作台就不再发出
    const transport = this.transport();
    const { call, path, body } = request ?? (await this.translate(workspace, command));
    const partition = partitionOf(workspace);
    const delivery = { ...this.clients(transport), partition, pullId: pullIdOf(path), body: body as never };
    try {
      return adminResultOf(command.type, await deliveries[call](delivery));
    } catch (error) {
      if (!(error instanceof TeamCommitError)) throw error;
      throw await this.refusalOf(workspace, command, error, transport.outcome());
    }
  }

  /**
   * 按幂等键确认一条命令的结果：到执行它的那一边查回执，只读，不重发。
   *
   * @param workspace - 工作台
   * @param request - 命令的类型与幂等键（待确认记录或命令本身）
   * @returns 已被接受时带 Admin 当时的结果；查询那一刻没有，或这种命令不留回执，为 `unknown`
   * @throws CollaborationError 读不到（`unavailable`），或平台明确拒绝（`unauthenticated`、`forbidden`）
   */
  async receipt(
    workspace: WorkspaceEntry,
    request: { readonly type: string; readonly operationId: string }
  ): Promise<CommandReceipt> {
    const { operationId } = request;
    const type = request.type as Command['type'];
    const home = receiptHomeOf(type);
    if (home === null) return { status: 'unknown' };
    if (!isTeamCommandType(type)) return this.options.reads.receipt(workspace, operationId);
    const partition = partitionOf(workspace);
    const found = await this.read<object | null>(type, ({ commits, pulls }) =>
      (home === 'commits' ? commits : pulls).receipt(partition, operationId)
    );
    return found === null ? { status: 'unknown' } : { status: 'accepted', value: adminResultOf(type, found) };
  }

  /** 翻译一条命令。期间换了账号或工作台时不交出请求；那时读取的失败属于旧的上下文，也只报已切换。 */
  private async translate(workspace: WorkspaceEntry, command: TeamCommand): Promise<TeamCommandRequest> {
    const { context } = this.options;
    const started = context();
    try {
      return await teamRequestOf(command, await this.factsOf(workspace, command));
    } finally {
      demand(started === context(), 'cancelled', adminMessages.cancelled);
    }
  }
  /** 翻译一条命令之前要读的（§4.3）：只读这种命令用到的。 */
  private async factsOf(workspace: WorkspaceEntry, command: TeamCommand): Promise<TeamRequestFacts> {
    const { reads } = this.options;
    if (command.type === 'upload' && command.register !== null)
      return { refHead: await reads.refHead(workspace, taskRef(command.taskId)) };
    if (command.type === 'submit') return this.draftFacts(workspace, command);
    if (command.type === 'pr_state' || command.type === 'candidate' || command.type === 'auto_merge')
      return { view: await this.view(workspace, command.type, command.prId) };
    if (command.type === 'policy' && command.stages.length > 0 && command.keepApprovals === undefined)
      return { workbench: await this.workbench(workspace) };
    return {};
  }
  /** 送审：标识是这条分支打开着的草稿时原地转为待审核，要草稿的 Admin 修订号与平台此刻的修订号；其余一步建出，由平台裁决。 */
  private async draftFacts(
    workspace: WorkspaceEntry,
    { id, taskId }: Extract<TeamCommand, { type: 'submit' }>
  ): Promise<TeamRequestFacts> {
    const draft = await this.options.reads.pullRequest(workspace, id);
    if (draft?.status !== 'draft' || draft.taskId !== taskId) return { draft: null };
    return { draft, view: await this.view(workspace, 'submit', id) };
  }
  /** 平台此刻的变更请求。 */
  private view(workspace: WorkspaceEntry, type: TeamCommandType, prId: string): Promise<TeamPullView> {
    return this.read(type, ({ pulls }) => pulls.read(partitionOf(workspace), prId));
  }
  /** 平台此刻的工作台；Admin 的工作台建出来时就在平台上登记，没有说明部署不完整。 */
  private async workbench(workspace: WorkspaceEntry): Promise<TeamWorkbench> {
    const found = await this.read('policy', ({ pulls }) => pulls.workbench(partitionOf(workspace)));
    if (found === null) throw new Error(`workbench ${workspace.teamId}/${workspace.appId} is not registered`);
    return found;
  }

  /** 读平台的状态或回执：重发规则与命令相同，失败按读取的说法（{@link readErrorOf}）。 */
  private async read<T>(type: TeamCommandType, run: (clients: TeamClients) => Promise<T>): Promise<T> {
    const transport = this.transport();
    try {
      return await run(this.clients(transport));
    } catch (error) {
      throw readErrorOf(error, transport.outcome(), type);
    }
  }
  /** 一次平台调用的传输：每次新建，怎么结束的只说这一次。 */
  private transport(): AdminTeamFetch {
    const { context, token, wait, transport } = this.options;
    return transport === undefined ? adminTeamFetch({ context, token, wait }) : transport();
  }
  /** 接在这份传输上的平台客户端。 */
  private clients({ fetch }: AdminTeamFetch): TeamClients {
    const { api, token, supabase, pulls } = this.options;
    const options = { url: api.base, accessToken: token, fetch };
    return { commits: new TeamCommitClient({ ...options, supabase: supabase() }), pulls: pulls(options) };
  }
  /** 平台客户端抛出的错误换成 Admin 的：平台的回应里没有的详情先读（{@link replyFactsNeeded}），读不到时见 {@link unreadRefusal}。 */
  private async refusalOf(
    workspace: WorkspaceEntry,
    command: TeamCommand,
    error: TeamCommitError,
    outcome: TransportOutcome
  ): Promise<CollaborationError> {
    const { reads, userId } = this.options;
    const needed = outcome === 'answered' ? replyFactsNeeded(error, command.type) : [];
    const refused: Refused = { reads, userId, workspace, command, error };
    const reading = [...new Set(needed.map(fact => replyReads[fact]))].map(read => read(refused));
    const found = await Promise.all(reading).catch((unread: unknown) => {
      throw unreadRefusal(needed, unread);
    });
    return adminErrorOf(error, outcome, Object.assign({ command: command.type }, ...found) as TeamReplyFacts);
  }
}
