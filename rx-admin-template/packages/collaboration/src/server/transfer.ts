import {
  demand,
  type Command,
  type Environment,
  type Identity,
  type Task,
  type TransferNoticeKind,
  type Workspace
} from '../model.js';
import { canReceive, transferState } from '../transfer.js';
import { authorize, branchMerged, expected, taskFor } from './access.js';

/** 三条移交命令（ADMIN-US-254）。 */
type TransferCommand = Extract<Command, { type: 'transfer_task' | 'answer_transfer' | 'cancel_transfer' }>;
const transferCommands: readonly Command['type'][] = ['transfer_task', 'answer_transfer', 'cancel_transfer'];
/**
 * 是不是三条移交命令之一。
 *
 * @param command - 命令
 * @returns 是移交命令时为 true
 */
export const isTransferCommand = (command: Command): command is TransferCommand =>
  transferCommands.includes(command.type);

const holds = (state: Workspace, user: Identity, permission: 'edit' | 'manage') =>
  state.members[user.id].permissions.includes(permission);
const transferOf = (state: Workspace, task: Task) => transferState(task, state.members, branchMerged(state, task.id));

/**
 * 三条移交命令（ADMIN-US-254，契约 C09「移交」）。判定顺序固定：分支存在（not_found）→ 调用者的资格（forbidden）→ 分支与移交的状态
 * （state、exists）→ 状态修订号（stale）。通过后写回状态行，修订号加一并记下操作者与时间；结果带原所有者、接收方与发起人，审计因此自足。
 *
 * @param state - 局部状态（三条命令的加载：分支与它名下的变更请求、全部成员）
 * @param user - 调用者
 * @param command - 移交命令
 * @param env - 执行环境
 * @returns 结果
 */
export function transferCommand(state: Workspace, user: Identity, command: TransferCommand, env: Environment) {
  const task = taskFor(state, command.taskId);
  authorize(state, user, 'read');
  if (command.type === 'transfer_task') return offer(state, user, task, command, env);
  if (command.type === 'answer_transfer') return answer(state, user, task, command, env);
  return cancel(state, user, task, command, env);
}
/**
 * 发起：调用者是当前所有者且有编辑权，或持有 manage；接收方是有编辑权的其他有效成员；分支未删除、未合并、未被接替（已归档的可以移交，
 * 状态不变）；没有待接收的移交（已作废的不算）。接收方就是调用者本人（管理员移交给自己）时不进入待接收，立即生效。
 */
function offer(
  state: Workspace,
  user: Identity,
  task: Task,
  command: Extract<TransferCommand, { type: 'transfer_task' }>,
  env: Environment
) {
  const owner = task.ownerId === user.id && holds(state, user, 'edit');
  demand(owner || holds(state, user, 'manage'), 'forbidden', '只有分支所有者或管理员可以移交这条分支');
  const recipient = Object.hasOwn(state.members, command.toId) ? state.members[command.toId] : undefined;
  demand(command.toId !== task.ownerId && canReceive(recipient), 'forbidden', '只能移交给有编辑权的其他成员');
  assertTransferable(state, task);
  demand(transferOf(state, task).state !== 'pending', 'exists', '这条分支已有待接收的移交');
  expected(task.stateRevision, command.expectedRevision);
  const fromId = task.ownerId;
  const transfer = { toId: command.toId, byId: user.id, at: env.now };
  if (command.toId === user.id) {
    handOver(state, task, command.toId);
    changed(task, user, env);
    notice(state, user, 'branch-transferred', [fromId], { taskId: task.id, fromId, ...transferIds(transfer) }, env);
    return { taskId: task.id, revision: task.stateRevision, fromId, toId: command.toId, byId: user.id, accepted: true };
  }
  task.transfer = transfer;
  changed(task, user, env);
  notice(
    state,
    user,
    'branch-transfer-offered',
    [command.toId],
    { taskId: task.id, fromId, ...transferIds(transfer) },
    env
  );
  return { taskId: task.id, revision: task.stateRevision, fromId, toId: command.toId, byId: user.id, accepted: false };
}
/**
 * 答复：只有待接收的接收方本人能答复，答复时仍须有编辑权（没有编辑权的先于移交状态以 forbidden 拒绝，绕过界面的负例因此稳定）。接收即换所有者、追加历任所有者，并把新所有者加进名下进行中变更请求的订阅者；
 * 拒绝只清掉待接收。
 */
function answer(
  state: Workspace,
  user: Identity,
  task: Task,
  command: Extract<TransferCommand, { type: 'answer_transfer' }>,
  env: Environment
) {
  const transfer = task.transfer;
  demand(canReceive(state.members[user.id]), 'forbidden', '你没有编辑权，不能接收移交');
  demand(transfer, 'state', '这条移交已撤回或已失效');
  demand(transfer.toId === user.id, 'forbidden', '只有接收方本人可以答复这条移交');
  demand(transferOf(state, task).state === 'pending', 'state', '这条移交已撤回或已失效');
  expected(task.stateRevision, command.expectedRevision);
  const fromId = task.ownerId;
  const details = { taskId: task.id, fromId, ...transferIds(transfer) };
  if (command.accept) handOver(state, task, user.id);
  task.transfer = null;
  changed(task, user, env);
  const kind = command.accept ? 'branch-transferred' : 'branch-transfer-declined';
  notice(state, user, kind, command.accept ? [transfer.byId, fromId] : [transfer.byId], details, env);
  return {
    taskId: task.id,
    revision: task.stateRevision,
    fromId,
    toId: transfer.toId,
    byId: transfer.byId,
    accepted: command.accept
  };
}
/** 撤回：发起人或当前所有者（有编辑权），或持有 manage 的成员，撤回尚未答复的移交。 */
function cancel(
  state: Workspace,
  user: Identity,
  task: Task,
  command: Extract<TransferCommand, { type: 'cancel_transfer' }>,
  env: Environment
) {
  const transfer = task.transfer;
  const involved = (transfer?.byId === user.id || task.ownerId === user.id) && holds(state, user, 'edit');
  demand(involved || holds(state, user, 'manage'), 'forbidden', '只有发起人、分支所有者或管理员可以撤回这条移交');
  demand(transfer, 'state', '这条移交已撤回或已失效');
  expected(task.stateRevision, command.expectedRevision);
  task.transfer = null;
  changed(task, user, env);
  return {
    taskId: task.id,
    revision: task.stateRevision,
    fromId: task.ownerId,
    toId: transfer.toId,
    byId: transfer.byId
  };
}
/** 已删除、已合并、已被接替的分支不能移交（state）；已归档的可以。 */
function assertTransferable(state: Workspace, task: Task): void {
  demand(task.deletedAt === null, 'state', '此分支已删除');
  demand(!branchMerged(state, task.id), 'state', '已合并的分支只读留档，不能移交');
  demand(!task.succeededBy, 'state', '此分支已被接替，请在更新后的分支上继续', { successorId: task.succeededBy });
}
/** 换所有者：追加历任所有者，新所有者订阅名下进行中的变更请求（审核与评论通知才送得到他）。 */
function handOver(state: Workspace, task: Task, toId: string): void {
  task.ownerId = toId;
  if (!task.pastOwners.includes(toId)) task.pastOwners.push(toId);
  for (const pr of Object.values(state.prs)) {
    const ongoing = pr.taskId === task.id && (pr.status === 'draft' || pr.status === 'review');
    if (ongoing && !pr.subscribers.includes(toId)) pr.subscribers.push(toId);
  }
}
function changed(task: Task, user: Identity, env: Environment): void {
  task.stateRevision++;
  task.stateChangedAt = env.now;
  task.stateChangedBy = user.id;
}
const transferIds = (transfer: { toId: string; byId: string; at: number }) => ({
  toId: transfer.toId,
  byId: transfer.byId,
  offeredAt: transfer.at
});
/** 写移交通知：每名收件人一条，不写给操作者自己与已不是有效成员的人。 */
function notice(
  state: Workspace,
  user: Identity,
  kind: TransferNoticeKind,
  recipients: readonly string[],
  details: { taskId: string; fromId: string; toId: string; byId: string; offeredAt: number },
  env: Environment
): void {
  for (const userId of new Set(recipients)) {
    const member = Object.hasOwn(state.members, userId) ? state.members[userId] : undefined;
    if (userId === user.id || !member?.active) continue;
    state.notifications.push({
      id: env.id(),
      userId,
      prId: null,
      threadId: null,
      candidateId: null,
      read: false,
      at: env.now,
      kind,
      details
    });
  }
}
