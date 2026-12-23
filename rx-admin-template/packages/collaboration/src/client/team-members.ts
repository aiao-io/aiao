/**
 * 成员与邀请命令的客户端适配层（ADMIN-US-290 阶段 M，构建计划 M1、M11）。
 *
 * @remarks
 * 阶段 M 起邀请或重发、撤销邀请、接受、拒绝、调整权限或移出、退出工作台六个动作由浏览器经 Supabase 直接调用平台的 `rx_team_*` RPC
 * （`@aiao/rx-plugin-team` 的 `TeamMembersClient`，以当前用户的会话连库），规则在平台的事务里裁决，Admin 的补充规则、审计、通知、修订号与
 * 广播由平台成员表与邀请表上的触发器在同一个事务里写。它们不进命令入口，也不进本机的待确认记录：没有客户端幂等键，「不重复生效」由版本、
 * 代次的比较交换与状态守着（邀请、撤销按版本，调整按代次，接受、拒绝、退出按状态幂等）。
 *
 * 这一层只做三件事：离线不发出；失败按 `member-errors.ts` 换成协作错误；没有收到响应与网关 503、504 按命令入口的 {@link retryPolicy}
 * 用同样的参数自动重发，单次等待超过时限按没有收到响应处理（之前那次可能仍会生效，重发由比较交换或状态守着）。自动重发之后平台以
 * `conflict` 拒绝（邀请、撤销按版本，调整按代次）时，被拒的可能正是之前那次已经生效的结果，不能当成「别人先改了」的 `stale`：按结果不确定
 * （`unavailable`）交回，由调用方照常读回核对。成功之后的刷新与结果不确定时的读回核对由调用方（控制器与各个页面）做。
 */
import { TeamCommandError, type TeamInvitationIssued } from '@aiao/rx-plugin-team';
import { CollaborationError, demand, type Permission } from '../model.js';
import { retryPolicy } from './api.js';
import { memberError, memberRetryable } from './member-errors.js';

/**
 * 平台成员与邀请命令的客户端：`TeamMembersClient` 的六个写方法（同签名），测试里换成内存替身（`team-members.testing.ts`）。
 */
export interface TeamMembersApi {
  /** 创建邀请，或以同一个邀请标识重发（换新令牌、旧链接失效）；结果带一次性的令牌。 */
  invite(
    teamId: string,
    invitation: {
      id: string;
      email: string;
      permissions: readonly Permission[];
      expiresAt: number;
      expectedVersion?: number;
    }
  ): Promise<TeamInvitationIssued>;
  /** 撤销邀请（已接受的不能撤销）。 */
  revokeInvitation(teamId: string, invitationId: string, expectedVersion: number): Promise<{ version: number }>;
  /** 接受邀请（令牌只进请求体）。 */
  acceptInvitation(teamId: string, invitationId: string, token: string): Promise<{ teamId: string; userId: string }>;
  /** 拒绝邀请（令牌只进请求体）。 */
  declineInvitation(teamId: string, invitationId: string, token: string): Promise<{ invitationId: string }>;
  /** 改一名成员的权限；给空数组即移出。 */
  setPermissions(
    teamId: string,
    userId: string,
    permissions: readonly Permission[],
    expectedGeneration: number
  ): Promise<{ generation: number; previousPermissions: Permission[] }>;
  /** 退出团队。 */
  leave(teamId: string): Promise<{ generation: number }>;
}

/** 适配层的装配项。 */
export interface TeamMembersOptions {
  /** 取平台客户端：每次调用时现取（会话随登录切换）；没有登录时由它抛出。 */
  readonly api: () => TeamMembersApi;
  /** 此刻是否在线（控制器的在线状态，以云端确认为准）。 */
  readonly online: () => boolean;
  /** 重发之前的等待，默认按毫秒计时；测试可注入。 */
  readonly wait?: (ms: number) => Promise<void>;
  /** 单次调用等待应答的上限（毫秒），默认是命令入口读配置的上限（请求体很小）。 */
  readonly timeoutMs?: number;
}

/** 离线时的说法：与云端命令被拦下时同一句。 */
const offlineBlocked = '当前离线：联网后再试，离线时不会发出请求';
/** 结果不确定时的说法：与 `member-errors.ts` 的 `unavailable` 同一句（调用方读回核对，核对不出再给「结果未确认」）。 */
const unavailableMessage = '服务暂时不可用，请稍后按原请求重试';
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** 单次调用超过时限：与没有收到响应同样处理（可以重发，结果不确定）。 */
class TimedOut extends Error {
  constructor() {
    super('The member command did not answer in time');
    this.name = 'TimedOut';
  }
}

/** 重发之后可能是之前那次已生效造成的拒绝：比较交换落空与操作者失去权限（见 {@link finalError}）。 */
const settledByEarlierAttempt: ReadonlySet<string> = new Set(['conflict', 'forbidden']);

/**
 * 一次调用最后的失败换成协作错误。重发过时，平台的 `conflict` 可能拒的正是之前那次没有应答、却已经生效的写入：按结果不确定交回，
 * 调用方按版本、代次或成员关系读回核对，不当成别人先改了的 `stale`。`forbidden` 同理：管理员去掉自己的成员管理，第一次已生效，
 * 重发时平台先核对操作者、回 `forbidden`；读回核对时没生效的照样以没生效告终。
 *
 * @param error - 最后一次调用的失败
 * @param retried - 这次调用之前是否已经发出过（之前那次没有应答、超时或网关 503、504）
 * @returns 协作错误
 */
function finalError(error: unknown, retried: boolean): CollaborationError {
  if (retried && error instanceof TeamCommandError && settledByEarlierAttempt.has(error.code))
    return new CollaborationError('unavailable', unavailableMessage);
  return memberError(error);
}

/**
 * 成员与邀请命令的适配层（分工见文件开头）。
 *
 * @example
 * ```ts
 * const members = new TeamMembers({ api: () => new TeamMembersClient(supabase), online: () => navigator.onLine });
 * const issued = await members.invite(teamId, { id, email, permissions: rolePresets.editor, expiresAt, expectedVersion: 0 });
 * ```
 */
export class TeamMembers implements TeamMembersApi {
  private readonly wait: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  /** @param options - 平台客户端、在线状态与（测试用的）等待与时限 */
  constructor(private readonly options: TeamMembersOptions) {
    this.wait = options.wait ?? sleep;
    this.timeoutMs = options.timeoutMs ?? retryPolicy.configTimeoutMs;
  }

  invite(teamId: string, invitation: Parameters<TeamMembersApi['invite']>[1]): Promise<TeamInvitationIssued> {
    return this.run(api => api.invite(teamId, invitation));
  }
  revokeInvitation(teamId: string, invitationId: string, expectedVersion: number): Promise<{ version: number }> {
    return this.run(api => api.revokeInvitation(teamId, invitationId, expectedVersion));
  }
  acceptInvitation(teamId: string, invitationId: string, token: string): Promise<{ teamId: string; userId: string }> {
    return this.run(api => api.acceptInvitation(teamId, invitationId, token));
  }
  declineInvitation(teamId: string, invitationId: string, token: string): Promise<{ invitationId: string }> {
    return this.run(api => api.declineInvitation(teamId, invitationId, token));
  }
  setPermissions(
    teamId: string,
    userId: string,
    permissions: readonly Permission[],
    expectedGeneration: number
  ): Promise<{ generation: number; previousPermissions: Permission[] }> {
    return this.run(api => api.setPermissions(teamId, userId, permissions, expectedGeneration));
  }
  leave(teamId: string): Promise<{ generation: number }> {
    return this.run(api => api.leave(teamId));
  }

  /**
   * 离线不发出；能重发的失败按 {@link retryPolicy} 重发；最后的失败换成协作错误。重发过（之前那次没有应答、可能已生效）之后收到的
   * `conflict` 按结果不确定交回（见文件开头）。
   */
  private async run<T>(work: (api: TeamMembersApi) => Promise<T>): Promise<T> {
    demand(this.options.online(), 'offline', offlineBlocked);
    const api = this.options.api();
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.answered(work(api));
      } catch (error) {
        const again = error instanceof TimedOut || memberRetryable(error);
        if (!again) throw finalError(error, attempt > 1);
        if (attempt >= retryPolicy.attempts) throw new CollaborationError('unavailable', unavailableMessage);
        await this.wait(Math.min(retryPolicy.baseDelayMs * 2 ** (attempt - 1), retryPolicy.maxDelayMs));
      }
    }
  }
  /** 等一次调用的应答，最多 {@link TeamMembersOptions.timeoutMs}；超时不再等它（它的结果由重发的比较交换或状态吸收）。 */
  private answered<T>(pending: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimedOut()), this.timeoutMs);
    });
    return Promise.race([pending, limit]).finally(() => clearTimeout(timer));
  }
}
