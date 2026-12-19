/** epic-015 采用的六项权限，按授予顺序排列：查看、编辑、评论、审核、合并、成员管理。 */
export const teamPermissions = Object.freeze(['read', 'edit', 'comment', 'review', 'merge', 'manage'] as const);

/** 六项权限之一。 */
export type TeamPermission = (typeof teamPermissions)[number];

/** 团队频道上的一名在线会话（Presence）：成员自己上报，只是协作提示，不授予任何权限。 */
export interface TeamPresence {
  /** 会话标识，也是 Presence 的键；同一成员开两个标签页是两个会话。 */
  readonly sessionId: string;
  /** 成员的用户标识（自报的，只用于显示）。 */
  readonly userId: string;
  /** 正在看的记录；没有为 null。 */
  readonly recordId: string | null;
  /**
   * 应用登记的在线字段（US-343，频道或插件选项的 `presenceFields`）：登记过的每个字段一项，没上报的为 null；
   * 没登记字段时不出现。
   */
  readonly fields?: Readonly<Record<string, string | null>>;
}

/** 服务端发的变更通知：只含团队修订号、类别与标识，客户端据此决定重读什么。 */
export interface TeamChangeEvent {
  /**
   * 团队修订号。上传之后的通知（`refs`，US-343）不带它、为 null：上传不锁团队行，拿不到修订号，收到时按「去读一下」处理，
   * 不靠修订号去重。
   */
  readonly revision: number | null;
  /** 变了什么，例如 `members`（成员变动）；应用的服务端可以发自己的类别。 */
  readonly kinds: readonly string[];
  /** 相关的标识，例如成员变动时是成员的用户标识。 */
  readonly ids: readonly string[];
}

/** 服务端发的撤权事件：这些成员少了权限或被移出团队。 */
export interface TeamRevokeEvent {
  readonly revision: number;
  readonly userIds: readonly string[];
  /**
   * 其中仍持有 read 的成员（只被降级，US-343）。成员变动的触发器总是写明（都失去了 read 时为空数组）；不带它的事件
   * （服务端经 `teamEventStatement` 发的、US-343 之前的参考 SQL 发的）按都失去了 read 算。
   */
  readonly keepsRead?: readonly string[];
}

/**
 * 团队频道的状态：
 * - `idle`：还没加入或已离开；
 * - `joining`：正在加入（含断线后客户端自己重试）；
 * - `joined`：已订阅；
 * - `denied`：加入被拒或被服务端关闭（不是该团队的可读成员，或撤权后令牌刷新时重新鉴权失败）；
 * - `timed-out`：加入超时。
 */
export type TeamChannelStatus = 'idle' | 'joining' | 'joined' | 'denied' | 'timed-out';

/** 团队频道的快照：状态、在线会话的全集、最近一次变更通知与撤权事件，以及本会话的成员是否已被撤权。 */
export interface TeamChannelState {
  readonly status: TeamChannelStatus;
  readonly presence: readonly TeamPresence[];
  readonly lastChange: TeamChangeEvent | null;
  readonly lastRevocation: TeamRevokeEvent | null;
  /** 收到过点名本会话成员、且他失去了 read 的撤权事件（只被降级不算，US-343）。 */
  readonly revoked: boolean;
}

/** 加入团队频道的会话：当前用户与本页面的会话标识（Presence 的键）。 */
export interface TeamSession {
  readonly userId: string;
  readonly sessionId: string;
}

/** 本会话上报的位置：正在看的记录，没有为 null；以及应用登记的在线字段。 */
export interface TeamViewContext {
  readonly recordId: string | null;
  /**
   * 应用登记的在线字段（US-343）：只能是登记过的字段，值是 1～256 个字符的字符串或 null；没给的字段按 null 上报。
   */
  readonly fields?: Readonly<Record<string, string | null>>;
}

/** 团队的一名有效成员（`rx_team_members()` 的一行）。 */
export interface TeamMember {
  readonly userId: string;
  readonly email: string;
  readonly permissions: readonly TeamPermission[];
  /** 权限代次：每次改权限加一，改权限时作为预期值传回。 */
  readonly generation: number;
}

/**
 * 邀请在列表里的状态（`rx_team_invitations()`）：待接受、已接受、已拒绝、已撤销，以及服务端按有效期算出的已过期
 * （待接受且已过有效期）。
 */
export type TeamInvitationState = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';

/** 团队的一条邀请（`rx_team_invitations()` 的一行，US-341）：只给持有 manage 的成员，不含令牌与令牌摘要。 */
export interface TeamInvitation {
  /** 邀请标识，重发、撤销时传回。 */
  readonly id: string;
  /** 受邀邮箱（小写）。 */
  readonly email: string;
  /** 邀请授予的权限。 */
  readonly permissions: readonly TeamPermission[];
  /** 邀请现在的状态；已过期由服务端按有效期算出（待接受且已过有效期）。 */
  readonly state: TeamInvitationState;
  /** 邀请人（最近一次发出或重发的成员）的用户标识。 */
  readonly inviterId: string;
  /** 有效期截止时刻（毫秒）。 */
  readonly expiresAt: number;
  /** 版本号：每次重发、撤销加一，重发与撤销时作为预期值传回。 */
  readonly version: number;
  /** 接受者的用户标识；没被接受为 null。 */
  readonly acceptedBy: string | null;
}

/** 邀请预览（`rx_team_invitation_preview()`）：身份不满足时为 null。 */
export type TeamInvitationPreview =
  | {
      readonly status: 'joinable';
      readonly team: string;
      readonly inviter: string;
      readonly permissions: readonly TeamPermission[];
      readonly expiresAt: number;
    }
  | {
      readonly status: 'member';
      readonly team: string;
      readonly currentPermissions: readonly TeamPermission[];
      readonly permissions: readonly TeamPermission[];
    }
  | { readonly status: 'expired' | 'declined' | 'voided' };
