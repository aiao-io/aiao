/**
 * @fileoverview 脚本发命令的驱动（ADMIN-US-290 阶段 E2，构建计划 §8、§9.1、T55）：验收、演练与基准手里是一条 Admin 命令，这里决定它发到
 * 哪个接口、怎么读回应。走平台的十三种经与浏览器同一份翻译（`team-commands/`）发到平台的团队路由，其余照旧发到命令入口。生产环境不用。
 *
 * 只说「发什么」与「怎么读」，不发请求：请求走哪里由调用方定——部署的函数、测量用的 Edge 通道，或进程内的引擎（`local-commands.ts`）。
 * 翻译之前要读的平台状态（平台的修订号，X7）也分开读，测量因此能把它放在计时之外。
 */
import type { TeamPullView, TeamWithExtension, TeamWorkbench } from '@aiao/rx-plugin-team';
import { TeamCommitError, type TeamCommitErrorBody, type TeamCommitPartition } from '@aiao/rx-plugin-team/server';
import { CollaborationError, errorStatus, type Command } from '../model.js';
import { adminErrorOf, replyFactsNeeded, teamCodeTable } from '../team-commands/errors.js';
import { isTeamCommandType, type TeamCommand, type TeamCommandType } from '../team-commands/families.js';
import { teamRequestOf, type TeamRequestFacts } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';

/** 发给入口的一次 `POST`。 */
export interface EntryRequest {
  /** 接在入口地址（函数地址，末尾不带斜杠）之后的路径，以 `/` 开头 */
  readonly path: string;
  /** 请求体，原样序列化成 JSON */
  readonly body: object;
}
/** 入口的回应：状态与解析过的 JSON。 */
export interface EntryReply {
  readonly status: number;
  readonly body: unknown;
}

/** 翻译一条命令之前从平台读的；平台拒绝时抛出它的 `TeamCommitError`。 */
export interface TeamStateReads {
  /**
   * 平台此刻的变更请求。
   *
   * @param pullId - 变更请求标识
   */
  pull(pullId: string): Promise<TeamPullView>;
  /** 平台此刻的工作台。 */
  workbench(): Promise<TeamWorkbench>;
}

/** 走平台的命令。 */
export const isTeamCommand = (command: Command): command is TeamCommand => isTeamCommandType(command.type);

// ———————————————————————————————————————————— 请求 ————————————————————————————————————————————

/** 工作台在平台上的路由。 */
const teamScope = ({ teamId, appId }: TeamCommitPartition) =>
  `/teams/${encodeURIComponent(teamId)}/apps/${encodeURIComponent(appId)}`;

/** 平台的拒绝；不是平台的回应（网关、函数平台自己的）为 null。 */
function refusalIn(body: unknown): TeamCommitError | null {
  const { error, message, details } = (body ?? {}) as Partial<TeamCommitErrorBody>;
  if (typeof error !== 'string' || !Object.hasOwn(teamCodeTable, error)) return null;
  return new TeamCommitError(error, String(message), details);
}

/**
 * 经入口读平台的状态：变更请求与工作台各是一个 `GET`。
 *
 * @param workspace - 工作台
 * @param get - 以调用者的令牌向入口发 `GET`，`path` 接在入口地址之后
 * @returns 见 {@link TeamStateReads}；不是平台的回应、工作台没有登记时按内部错误抛出
 */
export function entryReads(workspace: TeamCommitPartition, get: (path: string) => Promise<EntryReply>): TeamStateReads {
  const read = async (path: string): Promise<unknown> => {
    const { status, body } = await get(`${teamScope(workspace)}/${path}`);
    if (status === 200) return body;
    throw refusalIn(body) ?? new Error(`GET ${path} answered ${status} ${JSON.stringify(body)}`);
  };
  return {
    pull: async pullId => (await read(`pulls/${encodeURIComponent(pullId)}`)) as TeamPullView,
    workbench: async () => registered(workspace, (await read('workbench')) as TeamWorkbench | null)
  };
}

/**
 * 读到的工作台；Admin 的工作台建出来时就在平台上登记，没有说明部署不完整，按内部错误抛出。
 *
 * @param workspace - 工作台
 * @param workbench - 平台交回的，没有登记为 null
 */
export function registered(workspace: TeamCommitPartition, workbench: TeamWorkbench | null): TeamWorkbench {
  if (workbench === null) throw new Error(`workbench ${workspace.teamId}/${workspace.appId} is not registered`);
  return workbench;
}

/**
 * 翻译一条命令之前要有的平台状态：调用方知道的照它的，其余只读这种命令用到的。
 *
 * @param command - 命令
 * @param reads - 从哪里读
 * @param known - 调用方已经知道的，见 {@link entryRequestOf}
 * @returns 交给 `teamRequestOf()` 的状态
 */
export async function factsOf(
  command: TeamCommand,
  reads: TeamStateReads,
  known: TeamRequestFacts
): Promise<TeamRequestFacts> {
  const view = async (pullId: string) => ({ ...known, view: known.view ?? (await reads.pull(pullId)) });
  if (command.type === 'pr_state' || command.type === 'candidate' || command.type === 'auto_merge')
    return view(command.prId);
  // 送审：脚本都是新建；标识已被占用由平台拒绝。送审已有的草稿时调用方给出草稿的 Admin 修订号，平台上读不到它
  if (command.type === 'submit') return known.draft ? view(command.id) : { ...known, draft: null };
  if (command.type === 'policy' && command.stages.length > 0 && command.keepApprovals === undefined)
    return { ...known, workbench: known.workbench ?? (await reads.workbench()) };
  return known;
}

/**
 * 一条 Admin 命令要发给入口的请求：走平台的十三种翻成平台的请求（需要时先读平台的状态），其余照旧发到命令入口，命令原样。
 *
 * @param workspace - 工作台
 * @param command - 命令，带幂等键
 * @param reads - 翻译之前从哪里读平台的状态
 * @param known - 调用方已经知道的平台状态，不再读。带登记信息的推送要给出分支在平台上的头（`refHead`），送审一条已有的草稿要给出草稿的
 *   Admin 修订号（`draft`）：这两样平台的接口读不到
 * @returns 请求
 * @throws CollaborationError 没有请求可发：会话里登记数据模式（`forbidden`）、冲突位置已变化（`stale`），或读平台的状态被拒
 * @throws Error 缺了调用方要给的一项，或读到的不是平台的回应
 *
 * @example
 * ```ts
 * const { path, body } = await entryRequestOf(workspace, command, entryReads(workspace, get));
 * const reply = adminReplyOf(command, await post(path, body)); // { status, body }：body 是 Admin 的结果或错误
 * ```
 */
export async function entryRequestOf(
  workspace: TeamCommitPartition,
  command: Command,
  reads: TeamStateReads,
  known: TeamRequestFacts = {}
): Promise<EntryRequest> {
  if (!isTeamCommand(command)) {
    const { teamId, appId } = workspace;
    return { path: `/workspaces/${encodeURIComponent(teamId)}/${encodeURIComponent(appId)}/commands`, body: command };
  }
  const { path, body } = await teamRequestOf(command, await factsOf(command, reads, known).catch(refusing(command)));
  return { path: `${teamScope(workspace)}/${path}`, body };
}

// ———————————————————————————————————————————— 回应 ————————————————————————————————————————————

/** Admin 写法的拒绝。 */
interface Refusal {
  readonly code: string;
  readonly message: string;
  readonly details: Record<string, unknown>;
}

/**
 * 平台的拒绝换成 Admin 的写法（{@link adminErrorOf}）。详情要另读 Admin 的只读投影才写得出的几种（{@link replyFactsNeeded}），脚本不读：
 * 平台的原话原样，`details.unread` 写明缺哪几项。
 */
function refusalOf(type: TeamCommandType, error: TeamCommitError): Refusal {
  const unread = replyFactsNeeded(error, type);
  if (unread.length > 0) return { code: error.code, message: error.message, details: { ...error.details, unread } };
  return adminErrorOf(error, 'answered', { command: type });
}

/**
 * 接住平台的拒绝，换成 `CollaborationError` 再抛出（写法见 {@link adminReplyOf}）；其余错误原样抛出。
 *
 * @param command - 被拒的命令
 * @returns 交给 `catch` 的处理
 */
export const refusing =
  (command: TeamCommand) =>
  (error: unknown): never => {
    if (!(error instanceof TeamCommitError)) throw error;
    const { code, message, details } = refusalOf(command.type, error);
    throw new CollaborationError(code, message, details);
  };

/**
 * 入口对一条命令的回应换成命令入口的写法：成功时 `body` 是 Admin 的结果，被拒时是 `{ error, message, details }`，状态同命令入口。Admin 自己
 * 的命令，以及不是平台写的回应（网关、函数平台自己的）原样交回。
 *
 * 平台的拒绝里有几种要另读 Admin 的只读投影才写得出详情（现在的 Admin 修订号、冲突与检查所在的记录、哪一类回避），脚本不读：交回平台自己的
 * 错误码与说明，`details.unread` 写明缺哪几项。
 *
 * @param command - 发出的命令
 * @param reply - 入口的回应；调用方自己的几项（耗时等）原样留着
 * @returns 换好的回应
 * @throws CollaborationError 平台说成功却没有 Admin 的结果（`internal`）：装的不是 Admin 的扩展
 */
export function adminReplyOf<T extends EntryReply>(command: Command, reply: T): T {
  if (!isTeamCommand(command)) return reply;
  if (reply.status === 200)
    return { ...reply, body: adminResultOf(command.type, reply.body as TeamWithExtension<object>) };
  const refused = refusalIn(reply.body);
  if (refused === null) return reply;
  const { code, message, details } = refusalOf(command.type, refused);
  const status = reply.status >= 500 ? reply.status : errorStatus(code);
  return { ...reply, status, body: { error: code, message, details } };
}
