/**
 * 权限变化（ADMIN-US-233）：降权但仍有查看权的成员留在工作台与当前分支；失去编辑权且此设备还有未推送修改时，需要处理里现算一条
 * `permission` 条目，写明调整人（读到这次的角色变更通知时）、新角色、保留的项数与下一步。
 *
 * @remarks
 * 条目是派生状态，不是事件：判定在设备上做（只有本机知道有没有未推送修改），每次重算都读当前的授权快照与 ↑N（含上次未完成上传
 * 的版本，口径同 ADMIN-US-229）。至多一条、不落盘，多个标签页各自算出的是同一条。没有编辑权的成员本地写入被平台拒绝，产生不了新的
 * 未推送修改，所以这个状态只在失去编辑权之后出现；恢复编辑权或修改清零即消失。
 */
import type { Notice } from '../model.js';
import { roleLabel, type Role } from '../roles.js';
import { attentionActions, type AttentionItem } from './attention.js';
import type { SpaceScope } from './task-ledger.js';

/** 判定条目所需的现状。 */
export interface PermissionState {
  /** 授权快照是否已取到；没取到时不判定 */
  readonly grants: 'known' | 'unknown';
  /** 按功能权限表能不能推送（有没有编辑权） */
  readonly canEdit: boolean;
  /** 当前角色（权限组合不等于预设时为 `custom`） */
  readonly role: Role;
  /** 当前分支的 ↑N */
  readonly pushable: number;
  /** 当前分支；不在分支上（主干位置之外没有打开的分支）时为 null */
  readonly branch: { readonly id: string; readonly name: string } | null;
  /** 本页第一次算出这条条目的时间（毫秒），作为条目的产生时间 */
  readonly since: number;
  /** 这次降权的角色变更通知（标识与调整人）：条目写明调整人并承接它；还没读到时不写 */
  readonly notice?: { readonly id: string; readonly actor: string } | null;
}

/** 条目标识：至多一条。 */
const permissionId = 'permission';

/**
 * 现算权限变化条目：授权已取到、没有编辑权、当前分支还有未推送修改时才有。条目不带分支、不拦任何命令（推送本来就按 `no-edit`
 * 停用）；动作是「导出修改清单」（ADMIN-US-234 的导出）与「放弃修改」（放弃当前分支的全部未推送修改，含已存成、云端未确认的
 * 版本），都不需要联网。
 *
 * @param state - 现状
 * @returns 条目；条件任一不成立时为 null
 */
export function permissionItem(state: PermissionState): AttentionItem | null {
  if (state.grants !== 'known' || state.canEdit || state.pushable <= 0 || !state.branch) return null;
  const notice = state.notice ?? null;
  return {
    id: permissionId,
    kind: 'permission',
    branchId: null,
    branchName: null,
    createdAt: state.since,
    reason:
      notice ?
        '{v2} 把你改为{v0}：{v1} 项未推送的修改仍保留在此设备，恢复编辑权后即可推送；不再需要时可以放弃这些修改'
      : '你现在是{v0}：{v1} 项未推送的修改仍保留在此设备，恢复编辑权后即可推送；不再需要时可以放弃这些修改',
    values: notice ? { v1: state.pushable, v2: notice.actor } : { v1: state.pushable },
    terms: { v0: roleLabel(state.role) },
    actions: [attentionActions.export, attentionActions.discard],
    details: [],
    blocks: false,
    relatesTo: notice?.id ?? null
  };
}

/**
 * 权限变化条目覆盖的角色变更通知（同一事件只进一个入口，C07）：未读、变更后没有编辑权的那些。连续两次降权有两条，都被这一个条目
 * 覆盖；恢复编辑权的那条（变更后有编辑权）不在其列，照常出现。条目在的期间这些通知不进本设备的通知列表与未读数。
 *
 * @param notices - 本设备读到的通知窗口
 * @returns 通知标识
 */
export function coveredNotices(notices: readonly Notice[]): string[] {
  return notices
    .filter(notice => notice.kind === 'role-changed' && !notice.read && !notice.details.permissions.includes('edit'))
    .map(notice => notice.id);
}

/** 待标已读的角色变更通知在本机记录里的键：身份 × 工作台。 */
export const noticeReadsKey = (scope: SpaceScope) =>
  `admin-collaboration-notice-reads:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;

/**
 * 条目消失时还没标为已读的角色变更通知（离线时消失、或请求没有完成）：联网后补发，补发之前继续扣除，不会以未读重新出现。
 *
 * @remarks
 * 存储里的值不可信（同源扩展改写、旧版本写下别的形状）：不是 JSON、不是数组时按没有待补发的处理，数组里不是字符串的项丢弃，都不抛出
 * ——每次发布快照都经这里读，抛出会让协作面板从此不再重绘。坏值不在读时清掉，下一次写入（{@link writePendingReads}）即覆盖。
 *
 * @param storage - 本机存储
 * @param scope - 身份 × 工作台
 * @returns 通知标识
 */
export function pendingReads(storage: Pick<Storage, 'getItem'>, scope: SpaceScope): string[] {
  const raw = storage.getItem(noticeReadsKey(scope));
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 记下待标已读的通知；为空时删掉这一项。
 *
 * @param storage - 本机存储
 * @param scope - 身份 × 工作台
 * @param ids - 通知标识
 */
export function writePendingReads(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  scope: SpaceScope,
  ids: readonly string[]
): void {
  if (ids.length) storage.setItem(noticeReadsKey(scope), JSON.stringify(ids));
  else storage.removeItem(noticeReadsKey(scope));
}
