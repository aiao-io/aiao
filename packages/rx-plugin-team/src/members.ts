import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  TeamInvitation,
  TeamInvitationPreview,
  TeamInvitationState,
  TeamMember,
  TeamPermission
} from './types.js';

/**
 * 成员与邀请命令的错误码（参考 SQL 抛出的异常消息就是它）：
 * - `forbidden`：调用者没有这项权限、授予超出自己的权限、调整权限比自己多的成员；邀请的身份不满足（不区分原因，不消耗邀请）；
 * - `invalid`：参数不合规（未知权限、有效成员缺 read、有效期超限、邮箱格式），或邀请的权限不在团队允许的组合里（US-341，
 *   细节列出允许的组合）；
 * - `exists`：对方已是有效成员；
 * - `conflict`：预期的代次或版本号已过期；
 * - `state`：会让团队失去最后一名持有「最后一名管理员」权限集合的有效成员（集合按团队配置，默认只有 manage，US-341；
 *   细节写明这个集合），或已接受的邀请不能重发、撤销；
 * - `not_found`：成员或邀请不存在；
 * - `declined` / `voided` / `expired`：邀请已被拒绝、已失效（撤销、邀请人失权、已被使用）、已过期；
 * - `unknown`：其余错误（网络、服务端没有部署参考 SQL、函数没有执行权等），原始消息在 `detail` 里，`status` 与 `sqlState`
 *   分清是没有收到响应（0 与空串）还是服务端明确拒绝（见 {@link TeamCommandError}）。
 */
export type TeamErrorCode =
  | 'forbidden'
  | 'invalid'
  | 'exists'
  | 'conflict'
  | 'state'
  | 'not_found'
  | 'declined'
  | 'voided'
  | 'expired'
  | 'unknown';

const knownCodes: readonly TeamErrorCode[] = [
  'forbidden',
  'invalid',
  'exists',
  'conflict',
  'state',
  'not_found',
  'declined',
  'voided',
  'expired'
];

/**
 * 成员或邀请命令被拒：{@link TeamCommandError.code} 是固定的错误码，`detail` 是服务端给的说明；`status` 与 `sqlState` 是这次调用的
 * HTTP 状态与 SQLSTATE（ADMIN-US-290 M10），调用方据此分清「一定没有执行」与「不知道有没有执行」，不必从消息文字里猜。
 */
export class TeamCommandError extends Error {
  /**
   * @param code - 错误码
   * @param detail - 服务端的说明
   * @param status - HTTP 状态（PostgREST 响应的 `status`）；0 表示没有收到响应（网络中断、请求被中止），这时不知道服务端有没有执行
   * @param sqlState - PostgREST 交出的 SQLSTATE（错误体的 `code`，例如参考 SQL 的 `42501`、`22023`、`P0001`，函数没有执行权时的
   *   `42501`，语句超时的 `57014`）；错误体里没有这一项时（没有收到响应、网关返回的不是 PostgREST 的错误体）为空串
   */
  constructor(
    readonly code: TeamErrorCode,
    readonly detail: string,
    readonly status: number,
    readonly sqlState: string
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'TeamCommandError';
  }
}

interface RpcError {
  message: string;
  details?: string | null;
  code?: string;
}

/**
 * 把 PostgREST 的错误换成 {@link TeamCommandError}：参考 SQL 的异常消息是错误码，细节在 details；HTTP 状态与 SQLSTATE 原样带上。
 * 错误体里没有 SQLSTATE 时记成空串（见 {@link TeamCommandError.sqlState}）。
 */
function commandError(error: RpcError, status: number): TeamCommandError {
  const code = knownCodes.find(known => known === error.message) ?? 'unknown';
  return new TeamCommandError(
    code,
    code === 'unknown' ? error.message : (error.details ?? ''),
    status,
    typeof error.code === 'string' ? error.code : ''
  );
}

/** 邀请命令的结果：创建与重发带上一次性的令牌（只出现这一次，拼进邀请链接）。 */
export interface TeamInvitationIssued {
  readonly invitationId: string;
  readonly version: number;
  readonly token: string;
}

/**
 * 成员与邀请命令的客户端：调用参考 SQL 的定义者函数（PostgREST RPC），失败抛 {@link TeamCommandError}。
 *
 * @remarks
 * 规则都在服务端：授予不能超出授予者自己的权限、团队里至少留一名持有「最后一名管理员」权限集合的成员（默认只有 manage）、
 * 邀请只能授予团队允许的权限组合（默认不限）、邀请只给已验证的目标邮箱且只能消费一次。两项团队配置由部署方经
 * `rx_team.set_member_rules()` 设置，客户端没有写它的入口（US-341）。客户端不做本地判定，任何一项都以服务端的结果为准。
 *
 * @example
 * ```ts
 * const members = new TeamMembersClient(supabase);
 * const list = await members.list('acme');
 * await members.setPermissions('acme', list[1].userId, ['read', 'edit'], list[1].generation);
 * ```
 */
export class TeamMembersClient {
  readonly #client: SupabaseClient;

  /** @param client - 以当前用户身份连接的 Supabase 客户端 */
  constructor(client: SupabaseClient) {
    this.#client = client;
  }

  /**
   * 团队的有效成员（调用者要是该团队的可读成员）。
   *
   * @param teamId - 团队标识
   * @returns 按加入顺序的成员
   */
  async list(teamId: string): Promise<TeamMember[]> {
    const rows = await this.#call<
      { user_id: string; email: string; permissions: TeamPermission[]; generation: number }[]
    >('rx_team_members', { p_team_id: teamId });
    return rows.map(row => ({
      userId: row.user_id,
      email: row.email,
      permissions: row.permissions,
      generation: row.generation
    }));
  }

  /**
   * 改一名成员的权限；给空数组即移出团队。
   *
   * @param teamId - 团队标识
   * @param userId - 成员的用户标识
   * @param permissions - 新的权限（有效成员必须含 read）
   * @param expectedGeneration - 读到的权限代次
   * @returns 新的代次与改动前的权限
   */
  setPermissions(
    teamId: string,
    userId: string,
    permissions: readonly TeamPermission[],
    expectedGeneration: number
  ): Promise<{ generation: number; previousPermissions: TeamPermission[] }> {
    return this.#call('rx_team_set_permissions', {
      p_team_id: teamId,
      p_user_id: userId,
      p_permissions: permissions,
      p_expected_generation: expectedGeneration
    });
  }

  /**
   * 退出团队（最后一名持有「最后一名管理员」权限集合的成员不能退出）。
   *
   * @param teamId - 团队标识
   * @returns 停用后的代次
   */
  leave(teamId: string): Promise<{ generation: number }> {
    return this.#call('rx_team_leave', { p_team_id: teamId });
  }

  /**
   * 创建邀请，或以同一个邀请标识重发（换新令牌、旧链接失效）。
   *
   * @param teamId - 团队标识
   * @param invitation - 邀请标识、目标邮箱、权限、到期时刻（毫秒）与读到的版本号（新邀请为 0）
   * @returns 邀请标识、新版本号与一次性的令牌
   */
  invite(
    teamId: string,
    invitation: {
      id: string;
      email: string;
      permissions: readonly TeamPermission[];
      expiresAt: number;
      expectedVersion?: number;
    }
  ): Promise<TeamInvitationIssued> {
    return this.#call('rx_team_invite', {
      p_team_id: teamId,
      p_invitation_id: invitation.id,
      p_email: invitation.email,
      p_permissions: invitation.permissions,
      p_expires_at: invitation.expiresAt,
      p_expected_version: invitation.expectedVersion ?? 0
    });
  }

  /**
   * 团队的邀请（US-341）：只有持有 manage 的成员读得到，其余调用者（只读成员、非成员）得到空表。不含令牌与令牌摘要；
   * 待接受且已过有效期的邀请状态是 `expired`。
   *
   * @param teamId - 团队标识
   * @returns 按创建顺序的邀请
   */
  async listInvitations(teamId: string): Promise<TeamInvitation[]> {
    const rows = await this.#call<
      {
        invitation_id: string;
        email: string;
        permissions: TeamPermission[];
        state: TeamInvitationState;
        inviter_id: string;
        expires_at: number;
        version: number;
        accepted_by: string | null;
      }[]
    >('rx_team_invitations', { p_team_id: teamId });
    return rows.map(row => ({
      id: row.invitation_id,
      email: row.email,
      permissions: row.permissions,
      state: row.state,
      inviterId: row.inviter_id,
      expiresAt: row.expires_at,
      version: row.version,
      acceptedBy: row.accepted_by
    }));
  }

  /**
   * 撤销邀请（已接受的不能撤销）。
   *
   * @param teamId - 团队标识
   * @param invitationId - 邀请标识
   * @param expectedVersion - 读到的版本号
   */
  revokeInvitation(teamId: string, invitationId: string, expectedVersion: number): Promise<{ version: number }> {
    return this.#call('rx_team_invitation_revoke', {
      p_team_id: teamId,
      p_invitation_id: invitationId,
      p_expected_version: expectedVersion
    });
  }

  /**
   * 预览邀请：身份不满足（未登录、邮箱未验证、不是目标邮箱、令牌不对）时为 null。
   *
   * @param teamId - 团队标识
   * @param invitationId - 邀请标识
   * @param token - 邀请链接里的令牌
   */
  previewInvitation(teamId: string, invitationId: string, token: string): Promise<TeamInvitationPreview | null> {
    return this.#call('rx_team_invitation_preview', {
      p_team_id: teamId,
      p_invitation_id: invitationId,
      p_token: token
    });
  }

  /**
   * 接受邀请：只有服务端确认的已验证邮箱与邀请目标一致的登录用户能接受，一次性消费；同一人重复接受返回原结果。
   *
   * @param teamId - 团队标识
   * @param invitationId - 邀请标识
   * @param token - 邀请链接里的令牌
   */
  acceptInvitation(teamId: string, invitationId: string, token: string): Promise<{ teamId: string; userId: string }> {
    return this.#call('rx_team_invitation_accept', {
      p_team_id: teamId,
      p_invitation_id: invitationId,
      p_token: token
    });
  }

  /**
   * 拒绝邀请（管理员之后可以重发）。
   *
   * @param teamId - 团队标识
   * @param invitationId - 邀请标识
   * @param token - 邀请链接里的令牌
   */
  declineInvitation(teamId: string, invitationId: string, token: string): Promise<{ invitationId: string }> {
    return this.#call('rx_team_invitation_decline', {
      p_team_id: teamId,
      p_invitation_id: invitationId,
      p_token: token
    });
  }

  async #call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error, status } = await this.#client.rpc(fn, args);
    if (error) throw commandError(error, status);
    return data as T;
  }
}
