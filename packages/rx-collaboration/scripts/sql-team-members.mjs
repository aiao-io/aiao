/**
 * 平台成员与邀请 RPC 的调用方（发邀请与接受两个）：以 `actor` 本人的身份调用。
 * @typedef {object} TeamMembersPort
 * @property {(actor: { id: string, email: string }, teamId: string, invitation: { id: string, email: string, permissions: string[], expiresAt: number, expectedVersion: number }) => Promise<{ token: string }>} invite
 *   发邀请，交回服务端生成的令牌
 * @property {(actor: { id: string, email: string }, teamId: string, invitationId: string, token: string) => Promise<unknown>} accept 接受邀请
 */
/**
 * {@link sqlTeamMembers} 另带的调整权限（基准脚本测平台的调整权限命令用）。
 * @typedef {TeamMembersPort & { setPermissions(actor: { id: string, email: string }, teamId: string, userId: string, permissions: string[], expectedGeneration: number): Promise<{ generation: number, previousPermissions: string[] }> }} SqlTeamMembers
 */

/**
 * 以迁移所有者的连接、按账号本人的身份调平台的成员与邀请 RPC：一个事务里切到 `authenticated`、写入本人的 JWT 声明（PostgREST 的做法），
 * 按参数名调用，成功提交、失败回滚并原样抛出数据库的错误。本地开发的种子用它：不必为每个账号签令牌，规则照样在平台的事务里裁决。
 *
 * @param {{ connect(): Promise<{ query(sql: string, values?: unknown[]): Promise<{ rows: any[] }>, release(): void }> }} pool 迁移所有者的连接池
 * @returns {SqlTeamMembers}
 */
export function sqlTeamMembers(pool) {
  // PostgREST 写进声明的角色与受众（登录用户）
  const signedIn = 'authenticated';
  async function call(actor, fn, args) {
    const names = Object.keys(args);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: actor.id, role: signedIn, aud: signedIn }), actor.id]
      );
      const parameters = names.map((name, index) => `${name} => $${index + 1}`).join(', ');
      const { rows } = await client.query(
        `SELECT public.${fn}(${parameters}) AS result`,
        names.map(name => args[name])
      );
      await client.query('COMMIT');
      return rows[0].result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  return {
    invite: (actor, teamId, invitation) =>
      call(actor, 'rx_team_invite', {
        p_team_id: teamId,
        p_invitation_id: invitation.id,
        p_email: invitation.email,
        p_permissions: invitation.permissions,
        p_expires_at: invitation.expiresAt,
        p_expected_version: invitation.expectedVersion
      }),
    accept: (actor, teamId, invitationId, token) =>
      call(actor, 'rx_team_invitation_accept', { p_team_id: teamId, p_invitation_id: invitationId, p_token: token }),
    setPermissions: (actor, teamId, userId, permissions, expectedGeneration) =>
      call(actor, 'rx_team_set_permissions', {
        p_team_id: teamId,
        p_user_id: userId,
        p_permissions: permissions,
        p_expected_generation: expectedGeneration
      })
  };
}
