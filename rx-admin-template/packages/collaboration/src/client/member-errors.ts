/**
 * 平台成员与邀请命令的错误换成协作错误（ADMIN-US-290 阶段 M，构建计划 M11）。
 *
 * @remarks
 * 阶段 M 起六个成员与邀请动作由浏览器直接调用平台的 `rx_team_*` RPC（`team-members.ts`），失败时拿到的是平台的
 * `TeamCommandError`：错误码、英文说明、HTTP 状态与 SQLSTATE。会话失效（HTTP 401 或 PostgREST 的 JWT 错误）与读取来源一样是
 * `unauthenticated`（控制器退出登录、锁定，提示重新登录）；其余按三类换成协作错误：
 * - 平台明确拒绝（已知错误码，说明在 {@link memberDetailMessage} 的表里）：错误码保留，`conflict` 换成命令入口同一个 `stale`；说明换成词条，
 *   与阶段 M 之前命令入口给出的中文相同；
 * - 结果不确定或确定回滚、可以按原参数再发：没有收到响应（状态 0）、网关的 5xx（没有 SQLSTATE）、语句超时 57014、死锁 40P01、串行化失败
 *   40001、连接数用尽 53300，一律是 `unavailable`，调用方按读回核对结果（成员与邀请动作都由版本、代次比较交换或状态守着，重发不会重复生效）；
 * - 其余（函数没有执行权 42501、函数不存在 42883、不认识的 P0001，以及已知错误码配上表里没有的说明）是确定失败的 `failed`：照实显示、原文进
 *   技术详情，不当成「可能已生效」去核对，也不按错误码套一句别的说法——说明表与平台 SQL 的对照由单元测试逐条核对，平台加了新说明测试即失败。
 */
import { TeamCommandError } from '@aiao/rx-plugin-team';
import { CollaborationError, errorStatus } from '../model.js';
import { sessionExpired, sessionExpiredMessage } from '../read-source.js';

/** 平台的说明（`TeamCommandError.detail`）到词条：与阶段 M 之前命令入口给出的中文同一句。 */
const detailMessages: Readonly<Record<string, string>> = Object.freeze({
  'an accepted invitation cannot be resent': '已接受的邀请不能重发',
  'an active member needs read': '有效成员必须有查看权限',
  'cannot adjust a member who holds more than you': '不能调整权限比自己多的成员',
  'cannot grant a permission you do not hold': '不能授予自己没有的权限',
  'no such invitation': '邀请不存在',
  'no such member': '成员不存在',
  'no such team': '工作台不存在',
  'not a member of this team': '当前用户没有操作权限',
  'only a verified member with manage can change permissions': '当前用户没有操作权限',
  'only a verified member with manage can invite': '当前用户没有操作权限',
  'only a verified member with manage can revoke': '当前用户没有操作权限',
  // 比较交换的预期值为空（平台拒绝，不再悄悄跳过核对）：客户端总是带读到的版本或代次，只有绕过界面才会遇到
  'p_expected_generation must not be null': '请求字段不合法',
  'p_expected_version must not be null': '请求字段不合法',
  // Admin 补在平台退出命令上的规则（迁移 202612190290_team_member_events.sql）
  'only a member with a verified email can leave': '需要已验证的用户身份',
  'remove the member instead of revoking an accepted invitation': '已接受的邀请不能撤回成员关系，请使用移除成员',
  'the email address is malformed': '邮箱格式无效',
  // 宿主应用不放行这个账号（`admin_private.host_admits_caller()`）：六个成员与邀请命令都先过它
  'the host application does not admit this account': '此账号不能使用管理后台',
  'the invitation changed since it was read': '版本已变化，请刷新后重试',
  'the member changed since it was read': '版本已变化，请刷新后重试',
  'the invitation grants more than the inviter holds': '邀请权限超出可授予范围',
  'the invitation has expired': '邀请已过期，请管理员重发邀请',
  'the invitation is invalid or the signed-in email does not match': '邀请无效或登录邮箱不匹配，请切换账号',
  'the invitation is no longer valid': '邀请已失效，请管理员重新邀请',
  'the invitation must expire within the allowed lifetime': '邀请有效期必须在七天内',
  'the invitation was declined': '邀请已被拒绝，如需加入请管理员重发邀请',
  'the invitee is already a member': '对方已是工作台成员，要改角色请在「成员与权限」页调整',
  'unknown permission': '请求字段不合法'
});
/** 末尾拼了动态内容（权限集合）的说明：按前缀认。 */
const detailPrefixes: readonly (readonly [prefix: string, message: string])[] = Object.freeze([
  ['the invitation must grant one of the allowed permission sets: ', '邀请只能授予五个预设角色之一'],
  ['the last member holding ', '退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员'],
  ['the team needs at least one member holding ', '工作台里至少要保留一名管理员（六项权限俱全）'],
  ['no active member holds ', '工作台里至少要保留一名管理员（六项权限俱全）']
]);
/** 确定回滚、可以按原参数再发的 SQLSTATE：语句超时、死锁、串行化失败、连接数用尽。 */
const rolledBack: readonly string[] = Object.freeze(['57014', '40P01', '40001', '53300']);
/** 平台适配层自动重发的 HTTP 状态：与命令入口的 `retryPolicy` 同一组（没有收到响应、503、504）。 */
const retriedStatuses: readonly number[] = Object.freeze([0, 503, 504]);
const unavailableMessage = '服务暂时不可用，请稍后按原请求重试';
const failedMessage = '操作没有完成：服务端拒绝了这次请求，原因不明，请联系管理员';

/**
 * 平台说明对应的词条。
 *
 * @param detail - 平台的说明（`TeamCommandError.detail`）
 * @returns 词条原文；表里没有时为 undefined
 */
export function memberDetailMessage(detail: string): string | undefined {
  if (Object.hasOwn(detailMessages, detail)) return detailMessages[detail];
  return detailPrefixes.find(([prefix]) => detail.startsWith(prefix))?.[1];
}

/** 结果不确定或确定回滚：没有收到响应、网关的 5xx（没有 SQLSTATE），或确定回滚的 SQLSTATE。 */
const transient = (error: TeamCommandError) =>
  error.code === 'unknown' &&
  (error.status === 0 || (error.status >= 500 && error.sqlState === '') || rolledBack.includes(error.sqlState));

/**
 * 这次失败能不能由适配层按原参数自动重发：没有收到响应、网关 503 与 504（命令入口 `retryPolicy` 的同一组状态）。
 *
 * @param error - 平台客户端抛出的错误
 * @returns 能自动重发时为 true
 */
export function memberRetryable(error: unknown): boolean {
  return (
    error instanceof TeamCommandError &&
    error.code === 'unknown' &&
    error.sqlState === '' &&
    retriedStatuses.includes(error.status)
  );
}

/**
 * 把平台成员与邀请命令的失败换成协作错误（会话失效与三类分法见文件开头）。已经是协作错误的原样交回。
 *
 * @param error - 平台客户端抛出的错误
 * @returns 协作错误
 */
export function memberError(error: unknown): CollaborationError {
  if (error instanceof CollaborationError) return error;
  if (!(error instanceof TeamCommandError)) {
    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return new CollaborationError('failed', failedMessage, { detail: raw });
  }
  if (sessionExpired(error.status, error.sqlState))
    return new CollaborationError('unauthenticated', sessionExpiredMessage);
  if (transient(error)) return new CollaborationError('unavailable', unavailableMessage);
  const message = error.code === 'unknown' ? undefined : memberDetailMessage(error.detail);
  if (message === undefined)
    return new CollaborationError('failed', failedMessage, {
      status: error.status,
      sqlState: error.sqlState,
      detail: error.detail
    });
  return new CollaborationError(error.code === 'conflict' ? 'stale' : error.code, message);
}

/** 命令入口的错误响应体（{@link memberWireError} 的结果）。 */
export interface MemberWireError {
  readonly status: number;
  readonly error: string;
  readonly message: string;
}

/**
 * 平台成员与邀请命令的失败写成命令入口的错误形状（HTTP 状态、错误码与词条）：e2e 的支持层把平台 RPC 的响应改写成阶段 M 之前的形状，
 * 用例的断言不变。
 *
 * @param error - 平台客户端抛出的错误
 * @returns 状态、错误码与消息
 */
export function memberWireError(error: unknown): MemberWireError {
  const mapped = memberError(error);
  return { status: errorStatus(mapped.code), error: mapped.code, message: mapped.message };
}
