import type { Permission } from '../model.js';
import { roleIds, rolePresets } from '../roles.js';

/**
 * 集成用例、基准与夹具以登录用户身份调用平台成员与邀请 RPC 的助手（ADMIN-US-290 阶段 M，构建计划 T3）。
 *
 * 阶段 M 起成员与邀请只经平台的 `rx_team_*` RPC 写（客户端直接调用，经 PostgREST）。PostgREST 在一个事务里切到 `authenticated`、写入
 * JWT 声明再调用函数，这里照同样的写法（与 `pg-read.ts` 一致）在借出的连接上调用，成功提交、失败回滚，连接都归还；数据库的错误原样
 * 抛出（`code` 是 SQLSTATE，`message` 是平台的错误码，`detail` 是平台的说明）。
 */

/** 借得到连接的连接池（`pg.Pool` 或测试的假连接池）。 */
export interface MemberPool {
  connect(): Promise<{
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
    release(error?: Error | boolean): void;
  }>;
}

/** 调用者：登录用户的标识；null 是没有登录（anon）。 */
export type Caller = { readonly id: string } | null;

/** 函数名与参数名拼进语句，只能是普通标识符。 */
function identifier(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe identifier ${name}`);
  return name;
}

/** 在一个事务里以 `caller` 的身份执行一条调用语句，成功提交、失败回滚。 */
async function call(
  pool: MemberPool,
  caller: Caller,
  sql: (args: string) => string,
  args: Readonly<Record<string, unknown>>
): Promise<Record<string, unknown>[]> {
  const names = Object.keys(args).map(identifier);
  const statement = sql(names.map((name, index) => `${name} => $${index + 1}`).join(', '));
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    if (caller === null) await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: caller.id, role: 'authenticated', aud: 'authenticated' }), caller.id]
      );
    }
    const { rows } = await client.query(
      statement,
      names.map(name => args[name])
    );
    await client.query('COMMIT');
    return rows;
  } catch (error) {
    await client.query('ROLLBACK').catch((failure: unknown) => {
      broken = failure instanceof Error ? failure : new Error(String(failure));
    });
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * 以 `caller` 的身份调用返回一个值的 RPC（`public.<fn>`，按参数名传参），返回这个值。
 *
 * @param pool - 连接池
 * @param caller - 登录用户；null 时以 anon 调用
 * @param fn - `public` 里的函数名
 * @param args - 参数名到取值
 * @returns 函数的返回值
 */
export async function asMember<T = unknown>(
  pool: MemberPool,
  caller: Caller,
  fn: string,
  args: Readonly<Record<string, unknown>>
): Promise<T> {
  const name = identifier(fn);
  const rows = await call(pool, caller, list => `SELECT public.${name}(${list}) AS result`, args);
  return rows[0]?.['result'] as T;
}

/**
 * 以 `caller` 的身份调用表函数（`SELECT * FROM public.<fn>(…)`），返回全部行。
 *
 * @param pool - 连接池
 * @param caller - 登录用户；null 时以 anon 调用
 * @param fn - `public` 里的函数名
 * @param args - 参数名到取值
 * @returns 函数返回的行
 */
export function rowsAsMember<T extends object = Record<string, unknown>>(
  pool: MemberPool,
  caller: Caller,
  fn: string,
  args: Readonly<Record<string, unknown>>
): Promise<T[]> {
  const name = identifier(fn);
  return call(pool, caller, list => `SELECT * FROM public.${name}(${list})`, args) as Promise<T[]>;
}

/** 平台 RPC 的失败：平台的错误码（异常消息）、SQLSTATE 与说明。 */
export interface RpcFailure {
  readonly code: string;
  readonly sqlState: string;
  readonly detail: string;
}

/**
 * 等一个 RPC 失败并读出它的错误码、SQLSTATE 与说明；成功时抛错（用例期望它失败）。
 *
 * @param work - 调用
 * @returns 失败的内容
 */
export async function rpcFailure(work: Promise<unknown>): Promise<RpcFailure> {
  const outcome = await work.then(
    () => null,
    (error: unknown) => error
  );
  if (!(outcome instanceof Error)) throw new Error('The RPC was expected to fail but succeeded');
  const { code, detail } = outcome as Error & { code?: unknown; detail?: unknown };
  return {
    code: outcome.message,
    sqlState: typeof code === 'string' ? code : '',
    detail: typeof detail === 'string' ? detail : ''
  };
}

/** 邀请的有效期：七天减一小时（客户端的写法，服务端上限是七天）。 */
export const inviteLifetime = 7 * 86_400_000 - 3_600_000;

/** 权限组合对应的角色预设；不是任何预设时为 undefined。 */
const presetOf = (permissions: readonly Permission[]) =>
  roleIds.find(id => {
    const preset = rolePresets[id];
    return preset.length === permissions.length && preset.every(item => permissions.includes(item));
  });

/**
 * 经平台 RPC 让 `user` 加入团队（夹具）：管理者 `inviter` 发邀请、`user` 接受。邀请只能授予五个角色预设之一（Admin 的成员规则）：
 * `permissions` 是预设时直接按它邀请；不是时先以「查看者」加入，再由邀请人改成 `permissions`。
 *
 * @param pool - 连接池
 * @param teamId - 团队
 * @param inviter - 发邀请的管理者
 * @param user - 加入的人（认证服务里已登记、邮箱已验证）
 * @param permissions - 加入之后的权限
 * @returns 加入之后的权限代次
 */
export async function joinTeam(
  pool: MemberPool,
  teamId: string,
  inviter: { readonly id: string },
  user: { readonly id: string; readonly email: string },
  permissions: readonly Permission[]
): Promise<number> {
  const preset = presetOf(permissions);
  const id = `join-${user.id}`;
  const issued = await asMember<{ token: string }>(pool, inviter, 'rx_team_invite', {
    p_team_id: teamId,
    p_invitation_id: id,
    p_email: user.email,
    p_permissions: [...rolePresets[preset ?? 'viewer']],
    p_expires_at: Date.now() + inviteLifetime,
    p_expected_version: 0
  });
  await asMember(pool, user, 'rx_team_invitation_accept', {
    p_team_id: teamId,
    p_invitation_id: id,
    p_token: issued.token
  });
  if (preset) return memberGeneration(pool, teamId, user.id);
  return setTeamMember(pool, teamId, inviter, user.id, permissions);
}

/**
 * 经平台 RPC 改一名成员的权限（给空数组即移出），预期的代次现读。
 *
 * @returns 改动之后的权限代次
 */
export async function setTeamMember(
  pool: MemberPool,
  teamId: string,
  actor: { readonly id: string },
  userId: string,
  permissions: readonly Permission[]
): Promise<number> {
  const result = await asMember<{ generation: number }>(pool, actor, 'rx_team_set_permissions', {
    p_team_id: teamId,
    p_user_id: userId,
    p_permissions: [...permissions],
    p_expected_generation: await memberGeneration(pool, teamId, userId)
  });
  return result.generation;
}

/** 成员当前的权限代次（以迁移所有者读平台的成员表）；不是成员时抛错。 */
export async function memberGeneration(pool: MemberPool, teamId: string, userId: string): Promise<number> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT generation FROM rx_team.members WHERE team_id = $1 AND user_id = $2', [
      teamId,
      userId
    ]);
    const row = rows[0];
    if (!row) throw new Error(`${userId} is not a member of team ${teamId}`);
    return Number(row['generation']);
  } finally {
    client.release();
  }
}

/** 平台的成员与邀请 RPC，以 `actor` 本人的身份调用；见 {@link sqlTeamMembers}。 */
export interface SqlTeamMembers {
  /** 发邀请，交回服务端生成的令牌。 */
  invite(
    actor: { readonly id: string },
    teamId: string,
    invitation: {
      readonly id: string;
      readonly email: string;
      readonly permissions: readonly Permission[];
      readonly expiresAt: number;
      readonly expectedVersion: number;
    }
  ): Promise<{ token: string }>;
  /** 接受邀请。 */
  accept(actor: { readonly id: string }, teamId: string, invitationId: string, token: string): Promise<unknown>;
  /** 调整一名成员的权限；`expectedGeneration` 与库里的代次不同时平台拒绝。 */
  setPermissions(
    actor: { readonly id: string },
    teamId: string,
    userId: string,
    permissions: readonly Permission[],
    expectedGeneration: number
  ): Promise<{ generation: number; previousPermissions: Permission[] }>;
}

/**
 * 以迁移所有者的连接、按账号本人的身份调平台的成员与邀请 RPC。本地开发的种子数据用它：不必为每个账号签令牌，规则照样在平台的事务里裁决；
 * 数据库的错误原样抛出。
 *
 * @param pool - 迁移所有者的连接池
 */
export function sqlTeamMembers(pool: MemberPool): SqlTeamMembers {
  return {
    invite: (actor, teamId, invitation) =>
      asMember(pool, actor, 'rx_team_invite', {
        p_team_id: teamId,
        p_invitation_id: invitation.id,
        p_email: invitation.email,
        p_permissions: invitation.permissions,
        p_expires_at: invitation.expiresAt,
        p_expected_version: invitation.expectedVersion
      }),
    accept: (actor, teamId, invitationId, token) =>
      asMember(pool, actor, 'rx_team_invitation_accept', {
        p_team_id: teamId,
        p_invitation_id: invitationId,
        p_token: token
      }),
    setPermissions: (actor, teamId, userId, permissions, expectedGeneration) =>
      asMember(pool, actor, 'rx_team_set_permissions', {
        p_team_id: teamId,
        p_user_id: userId,
        p_permissions: permissions,
        p_expected_generation: expectedGeneration
      })
  };
}
