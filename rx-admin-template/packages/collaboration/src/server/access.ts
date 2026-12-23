import { demand, type Identity, type Permission, type PullRequest, type Task, type Workspace } from '../model.js';
export function authorize(state: Pick<Workspace, 'members'>, user: Identity, permission: Permission) {
  const member = state.members[user.id];
  demand(
    user.verified && member?.active && member.permissions.includes('read') && member.permissions.includes(permission),
    'forbidden',
    '当前用户没有操作权限'
  );
  return member;
}
export function taskFor(state: Pick<Workspace, 'tasks'>, id: string): Task {
  const task = state.tasks[id];
  demand(task, 'not_found', '分支不存在');
  return task;
}
export function editTask(state: Pick<Workspace, 'members'>, user: Identity, task: Pick<Task, 'ownerId'>): void {
  authorize(state, user, 'edit');
  demand(task.ownerId === user.id, 'forbidden', '只有分支所有者可以编辑这条分支');
}
/**
 * 另存为新分支的资格（ADMIN-US-254）：有编辑权，且是原分支的当前或历任所有者——分支移交走之后，原所有者要能把本机未推送的修改另存出去。
 *
 * @param state - 局部状态
 * @param user - 调用者
 * @param task - 原分支
 */
export function forkTask(
  state: Pick<Workspace, 'members'>,
  user: Identity,
  task: Pick<Task, 'ownerId' | 'pastOwners'>
): void {
  authorize(state, user, 'edit');
  demand(
    task.ownerId === user.id || task.pastOwners.includes(user.id),
    'forbidden',
    '只有分支的当前或历任所有者可以另存这条分支'
  );
}
export function prFor(state: Pick<Workspace, 'prs'>, id: string): PullRequest {
  const pr = state.prs[id];
  demand(pr, 'not_found', '变更请求不存在');
  return pr;
}
export function openPr(state: Pick<Workspace, 'prs'>, id: string): PullRequest {
  const pr = prFor(state, id);
  demand(pr.status !== 'closed' && pr.status !== 'merged', 'state', '变更请求已关闭或合并');
  return pr;
}
/**
 * 分支是否已合并（名下有一条已合并的变更请求）：合并之后来源分支是终态（C09、C12），不能再推送、送审或重开变更请求。
 * 局部状态要含这条分支名下的变更请求。
 *
 * @param state - 局部状态
 * @param taskId - 分支
 * @returns 已合并时为 true
 */
export function branchMerged(state: Pick<Workspace, 'prs'>, taskId: string): boolean {
  return Object.values(state.prs).some(pr => pr.taskId === taskId && pr.status === 'merged');
}
/**
 * 还能撤销阻塞意见与处理讨论的变更请求（ADMIN-US-262 AC#13，契约 C12「退回修改与必须处理的讨论按分支延续」）：进行中的，或已关闭而分支
 * 还没合并的——撤回或关闭不清除退回修改与必须处理的讨论，它们照样拦着这条分支，已关闭的那条上同样要能解除。已合并的、已合并分支上
 * 已关闭的以 state 拒绝。局部状态要含这条分支名下的变更请求（判断分支是否已合并）。
 *
 * @param state - 局部状态
 * @param id - 变更请求标识
 * @returns 变更请求
 */
export function unmergedPr(state: Pick<Workspace, 'prs'>, id: string): PullRequest {
  const pr = prFor(state, id);
  demand(
    pr.status !== 'merged' && (pr.status !== 'closed' || !branchMerged(state, pr.taskId)),
    'state',
    '变更请求已关闭或合并'
  );
  return pr;
}
/**
 * 能否管理这条变更请求（生成合并预览并选择冲突取值、改状态）：来源分支的当前所有者且持有 edit，或持有 merge（ADMIN-US-254：分支移交之后
 * 由新所有者管理，变更请求的作者字段不变）。不是成员时为否。
 *
 * @param state - 局部状态（含全部成员与来源分支）
 * @param user - 调用者
 * @param pr - 变更请求
 * @returns 能管理时为 true
 */
export function mayManagePr(
  state: Pick<Workspace, 'members' | 'tasks'>,
  user: Pick<Identity, 'id'>,
  pr: PullRequest
): boolean {
  const permissions = Object.hasOwn(state.members, user.id) ? state.members[user.id].permissions : [];
  return (
    (taskFor(state, pr.taskId).ownerId === user.id && permissions.includes('edit')) || permissions.includes('merge')
  );
}
export function managePr(state: Pick<Workspace, 'members' | 'tasks'>, user: Identity, pr: PullRequest): void {
  authorize(state, user, 'read');
  demand(mayManagePr(state, user, pr), 'forbidden', '没有管理此变更请求的权限');
}
export function expected(actual: number | string | null, wanted: number | string | null): void {
  demand(actual === wanted, 'stale', '版本已变化，请刷新后重试', { current: actual });
}
