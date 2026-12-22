/**
 * @fileoverview 十三种走平台的命令在内存命令入口上走一遍的驾驶（ADMIN-US-290 阶段 E2）：入口就是平台的命令入口，挂着真正的常设扩展
 * （`adminTeamExtension()`），请求由共用的翻译层（`team-commands/request.ts`）翻出来，与浏览器发的逐字节相同；Admin 的存储在内存里。
 * 阶段 E2 的前端用例（内存命令入口换成平台的入口）与服务端的用例都从 {@link adminEntry} 开始。
 */
import type { TeamMergePolicy, TeamPullView, TeamWithExtension, TeamWorkbench } from '@aiao/rx-plugin-team';
import type { TeamServerExtension } from '@aiao/rx-plugin-team/server';
import type { RecordCheck } from '../checks.js';
import type { QuotaSettings } from '../model.js';
import { taskRef, teamRequestOf, type TeamCommandRequest, type TeamRequestFacts } from '../team-commands/request.js';
import { adminDesk, reviewPolicy, type AdminDesk } from './admin-desk.testing.js';
import { defaultQuota } from './quota.js';
import { adminKey, type AdminAppState, type AdminCommandStore } from './team-app-store.js';
import { adminTeamExtension, type AdminTeamExtension } from './team-extension.js';
import type { FinishedCommand } from './team-finish.js';
import { deskPartition } from './team-server.testing.js';

/** 平台交回的结果或回执，带着 Admin 的那一份。 */
export type Answer = TeamWithExtension<Record<string, unknown>>;

/** {@link adminEntry} 的选项。 */
export interface AdminEntryOptions {
  /** 主干保护，缺省为一个阶段一人批准 */
  readonly policy?: TeamMergePolicy;
  readonly quota?: QuotaSettings;
  /** 部署注入的特殊业务检查 */
  readonly checks?: RecordCheck;
  /** 挂在入口上的扩展由常设扩展变来（记下调用、铺垫时只写附表）；不给时就是常设扩展 */
  readonly mount?: (permanent: AdminTeamExtension) => TeamServerExtension<AdminCommandStore>;
}

/** 装了常设扩展的命令入口。 */
export interface AdminEntry {
  readonly desk: AdminDesk;
  /** 主干的根 */
  readonly root: string;
  /** Admin 此刻的状态 */
  readonly state: () => AdminAppState;
  /** 照客户端的写法先读平台的状态，再把一条命令翻成请求（不发） */
  readonly translate: (userId: string, command: FinishedCommand) => Promise<TeamCommandRequest>;
  /** 原样发一条翻好的请求；同一条再发一次就是重发 */
  readonly deliver: (userId: string, request: TeamCommandRequest) => Promise<Answer>;
  /** 按幂等键查回执 */
  readonly receipt: (userId: string, request: TeamCommandRequest) => Promise<Answer>;
}

/**
 * 建一个初始化好的工作台，命令入口上挂着真正的常设扩展。
 *
 * @param options - 见 {@link AdminEntryOptions}
 * @returns 命令入口、Admin 的状态与几个发请求的动作
 *
 * @example
 * ```ts
 * const { translate, deliver, state } = await adminEntry();
 * const answer = await deliver(owner, await translate(owner, command));
 * adminResultOf(command.type, answer); // Admin 的结果
 * ```
 */
export async function adminEntry(options: AdminEntryOptions = {}): Promise<AdminEntry> {
  const { policy = reviewPolicy, quota = defaultQuota, checks, mount } = options;
  const permanent = adminTeamExtension({ quota, ...(checks === undefined ? {} : { checks }) });
  const { desk, root, admin: state } = await adminDesk(mount === undefined ? permanent : mount(permanent), policy);

  const factsOf = async (userId: string, command: FinishedCommand): Promise<TeamRequestFacts> => {
    const pullId =
      'prId' in command ? command.prId
      : command.type === 'submit' ? command.id
      : null;
    const meta = pullId === null ? undefined : state().pullMeta[adminKey(deskPartition, pullId)];
    return {
      refHead: command.type === 'upload' ? desk.head(taskRef(command.taskId)) : null,
      draft: meta === undefined ? null : { revision: meta.revision },
      ...(meta === undefined ? {} : { view: await desk.get<TeamPullView>(userId, `pulls/${String(pullId)}`) }),
      workbench: await desk.get<TeamWorkbench>(userId, 'workbench')
    };
  };
  return {
    desk,
    root,
    state,
    translate: async (userId, command) => teamRequestOf(command, await factsOf(userId, command)),
    deliver: (userId, { path, body }) => desk.post<Answer>(userId, path, { ...body }),
    receipt: (userId, { client, body }) => desk.get<Answer>(userId, `receipts/${client}/${String(body['operationId'])}`)
  };
}
