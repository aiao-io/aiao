/**
 * @fileoverview 会话层（US-237）的错误。
 */

/**
 * 会话层错误的分类。
 *
 * - `not_started`：{@link SupabaseSession.start} 之前就要客户端、登录或退出
 * - `no_identity`：没有身份（未登录且没启用访客）时要库名
 * - `no_session`：登录方式没交回会话（例如项目要求先确认邮箱的注册）
 * - `email_not_confirmed`：要求邮箱已验证，而这个账号没验证
 * - `rejected`：Auth 拒绝了这份会话（令牌无效、用户不在了）
 * - `unreachable`：登录交回了会话，但确认身份时连不上 Auth
 * - `superseded`：确认途中身份又变了（别的登录或退出抢先完成）
 */
export type SupabaseSessionErrorCode =
  'not_started' | 'no_identity' | 'no_session' | 'email_not_confirmed' | 'rejected' | 'unreachable' | 'superseded';

/** 会话层报的错，按 {@link SupabaseSessionError.code} 分支。 */
export class SupabaseSessionError extends Error {
  /**
   * @param code - 错误分类
   * @param message - 给人读的说明
   */
  constructor(
    readonly code: SupabaseSessionErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'SupabaseSessionError';
  }
}
