/**
 * 分支移交的判定（ADMIN-US-254，契约 C09「移交」）：服务端的三条移交命令与浏览器的分支页、移交对话框、通知行共用同一份。
 */
import type { Member, Notice, Task, TaskTransfer, TransferNoticeKind } from './model.js';

const transferKinds: readonly string[] = ['branch-transfer-offered', 'branch-transferred', 'branch-transfer-declined'];
/**
 * 是不是三类移交通知之一（ADMIN-US-254）。
 *
 * @param notice - 通知
 * @returns 是移交通知时为 true
 */
export const isTransferNotice = (notice: Notice): notice is Extract<Notice, { kind: TransferNoticeKind }> =>
  transferKinds.includes(notice.kind);

/**
 * 成员能否接收移交：有效，同时持有查看权与编辑权。
 *
 * @param member - 成员；不是成员时为 undefined
 * @returns 能接收时为 true
 */
export function canReceive(member: Pick<Member, 'active' | 'permissions'> | undefined): boolean {
  return !!member?.active && member.permissions.includes('read') && member.permissions.includes('edit');
}

/** 分支此刻的移交状态：没有、待接收，或已作废（接收方失去编辑权或离开、分支已合并、删除或被接替）。 */
export type TransferState =
  | { readonly state: 'none' }
  | { readonly state: 'pending'; readonly transfer: TaskTransfer }
  | { readonly state: 'void'; readonly transfer: TaskTransfer };

/**
 * 分支此刻的移交状态。作废不另写一次变化：按此刻的成员与分支状态判定，接收被拒、新的发起照常放行，通知行据它写明已失效。
 *
 * @param task - 分支（带状态行与被谁接替）
 * @param members - 成员，以成员标识为键
 * @param merged - 分支是否已合并
 * @returns 移交状态
 */
export function transferState(
  task: Pick<Task, 'transfer' | 'deletedAt' | 'succeededBy'>,
  members: Readonly<Record<string, Member>>,
  merged: boolean
): TransferState {
  const transfer = task.transfer;
  if (transfer === null) return { state: 'none' };
  const recipient = Object.hasOwn(members, transfer.toId) ? members[transfer.toId] : undefined;
  const open = task.deletedAt === null && !task.succeededBy && !merged;
  return open && canReceive(recipient) ? { state: 'pending', transfer } : { state: 'void', transfer };
}

/**
 * 移交对话框里可选的接收方：有编辑权的有效成员，不含分支的当前所有者。
 *
 * @param members - 成员，按加入顺序
 * @param ownerId - 分支的当前所有者
 * @returns 可选的成员，按加入顺序
 */
export function transferRecipients<T extends Pick<Member, 'id' | 'active' | 'permissions'>>(
  members: readonly T[],
  ownerId: string
): T[] {
  return members.filter(member => member.id !== ownerId && canReceive(member));
}

/**
 * 是不是这条分支的当前或历任所有者：分支移交走之后，原所有者要能把本机未推送的修改另存出去（ADMIN-US-254）。服务端接受另存与浏览器在本机
 * 落地共用。
 *
 * @param task - 分支
 * @param userId - 成员
 * @returns 现在或曾经是它的所有者时为 true
 */
export function everOwned(task: Pick<Task, 'ownerId' | 'pastOwners'>, userId: string): boolean {
  return task.ownerId === userId || task.pastOwners.includes(userId);
}

/**
 * 我接收移交得到的分支的上一任所有者（ADMIN-US-254 AC#4）：历任所有者名单按追加顺序，取我最后一次出现之前的那一位；分支页的行与分支菜单
 * 共用。
 *
 * @param task - 分支（只读历任所有者名单）
 * @param userId - 我
 * @returns 上一任所有者；不是移交来的为 undefined
 */
export function previousOwnerOf(task: Pick<Task, 'pastOwners'>, userId: string): string | undefined {
  const at = task.pastOwners.lastIndexOf(userId);
  return at > 0 ? task.pastOwners[at - 1] : undefined;
}
