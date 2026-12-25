import { approvableBy, approversNow, concludedReviewers, reviewExclusion, stageAssignment } from '../approval.js';
import {
  demand,
  type AutoMergeLapse,
  type AutoMergeLapsedNoticeDetails,
  type CandidateSummary,
  type Command,
  type Environment,
  type Identity,
  type MentionedNoticeDetails,
  type MergedNoticeDetails,
  type NoticeKind,
  type PrNoticeKind,
  type PullRequest,
  type RequestNoticeKind,
  type ReturnedNoticeDetails,
  type StageProgress,
  type StageReadyNoticeDetails,
  type Thread,
  type Workspace
} from '../model.js';
import { protectionOf } from '../protection.js';
import { authorize, expected, openPr, prFor, taskFor, unmergedPr } from './access.js';
import { preloaded, type Facts, type Plan, type Run } from './plan.js';

/** 能收通知的成员：仍是有效成员、持有查看权，且不是操作者本人（契约 C07「操作者本人不收到自己这一步的通知」）。 */
const reachable = (state: Workspace, actorId: string, id: string) => {
  const member = Object.hasOwn(state.members, id) ? state.members[id] : undefined;
  return id !== actorId && !!member?.active && member.permissions.includes('read');
};

/**
 * 给变更请求的订阅者写通用的变更请求通知（`change-request`，「有新动态」）。被提及人另写「被提及」（ADMIN-US-263 AC#8，见
 * {@link notifyMembers}），不在这里。`except` 是同一事件里已经按类别收到通知的成员（ADMIN-US-262、ADMIN-US-263：同一事件对同一人只写
 * 一条，具体类别优先），他们不再收这一条。
 */
export function notify(
  state: Workspace,
  userId: string,
  prId: string,
  threadId: string | null,
  env: Environment,
  except: ReadonlySet<string> = new Set()
): void {
  const pr = prFor(state, prId);
  for (const id of new Set(pr.subscribers)) {
    if (except.has(id) || !reachable(state, userId, id)) continue;
    state.notifications.push({
      id: env.id(),
      userId: id,
      prId,
      threadId,
      candidateId: pr.candidateId,
      read: false,
      at: env.now,
      kind: 'change-request',
      details: {}
    });
  }
}
/**
 * 按类别写给指定成员的通知的类别与详情（{@link notifyMembers}）：一步送审的三类（ADMIN-US-262）详情为空；后续阶段可以审核了
 * （ADMIN-US-263）带批准人与阶段；被提及、被退回修改带操作者，已合并带合并人（ADMIN-US-263 AC#8），被提及另带所在的讨论。详情只有标识，
 * 不含标题、记录值、评论正文与退回原因。
 */
export type PrNoticeContent =
  | { readonly kind: RequestNoticeKind; readonly details: Record<string, never> }
  | { readonly kind: Extract<PrNoticeKind, 'stage-ready'>; readonly details: StageReadyNoticeDetails }
  | {
      readonly kind: Extract<NoticeKind, 'mentioned'>;
      readonly details: MentionedNoticeDetails;
      readonly threadId: string;
    }
  | { readonly kind: Extract<NoticeKind, 'returned'>; readonly details: ReturnedNoticeDetails }
  | { readonly kind: Extract<NoticeKind, 'merged'>; readonly details: MergedNoticeDetails }
  | { readonly kind: Extract<NoticeKind, 'auto-merge-lapsed'>; readonly details: AutoMergeLapsedNoticeDetails };
/**
 * 按类别给指定的成员写变更请求通知（ADMIN-US-262：被请求审核、被请求合并、有新版本；ADMIN-US-263：后续阶段可以审核了、被提及、被退回修改、
 * 已合并）：每人至多一条，带变更请求标识与它此刻的合并预览，详情见 {@link PrNoticeContent}（通知不含记录内容）；操作者本人、已不是有效
 * 成员或没有查看权的不写（不是成员的标识、已移除或停用的成员都收不到）。被提及的通知指向所在的讨论（`content.threadId`），其余为 null。
 *
 * @param state - 局部状态（引擎的副本）
 * @param actorId - 操作者
 * @param pr - 变更请求
 * @param content - 通知类别与详情
 * @param recipients - 收件人
 * @param env - 当前时间与标识生成器
 */
export function notifyMembers(
  state: Workspace,
  actorId: string,
  pr: PullRequest,
  content: PrNoticeContent,
  recipients: Iterable<string>,
  env: Environment
): void {
  for (const id of new Set(recipients)) {
    if (!reachable(state, actorId, id)) continue;
    state.notifications.push({
      id: env.id(),
      userId: id,
      prId: pr.id,
      threadId: null,
      candidateId: pr.candidateId,
      read: false,
      at: env.now,
      ...content
    });
  }
}
/**
 * 前置阶段完成时的通知（ADMIN-US-263 AC#4，契约 C07）：一次批准写入之后，凡是因此由「前置未完成」变为「前置已完成」、而自身还没完成的
 * 后续阶段，给其中还能批准的成员（`approval.ts` 的 `approvableBy()`：有效、持有审核权、不在排除名单上、在该阶段合格、还没有有效批准——
 * 作者、已计入的人与已接受而暂不计入的人都不在其中）各写一条「后续阶段可以审核了」，详情带批准人与那个阶段；同时打开几个阶段时每人只写
 * 一条，取策略里靠前的那个阶段。操作者本人不写（{@link notifyMembers}）。成员与审核记录随批准的加载已在局部状态里，不多读。
 *
 * @param state - 局部状态（引擎的副本，批准已写入）
 * @param actorId - 批准人
 * @param pr - 变更请求
 * @param candidate - 批准的那份当前预览
 * @param before - 批准写入之前的阶段进度
 * @param env - 当前时间与标识生成器
 */
export function notifyStageReady(
  state: Workspace,
  actorId: string,
  pr: PullRequest,
  candidate: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'>,
  before: readonly StageProgress[],
  env: Environment
): void {
  const excluded = reviewExclusion(pr, candidate, taskFor(state, pr.taskId));
  const after = stageAssignment(
    state.policy,
    state.members,
    state.reviews,
    pr,
    candidate,
    excluded,
    state.approvalBases ?? state.candidates
  );
  const opened = (progress: readonly StageProgress[]) => {
    const complete = new Set(progress.filter(stage => stage.complete).map(stage => stage.id));
    return new Set(
      state.policy.stages.filter(stage => stage.after.every(id => complete.has(id))).map(stage => stage.id)
    );
  };
  const wasOpen = opened(before);
  const isOpen = opened(after.stages);
  const ready = approvableBy(state.policy, state.members, after, excluded);
  const notified = new Set<string>();
  for (const { id: stageId } of state.policy.stages) {
    if (!Object.hasOwn(ready, stageId) || wasOpen.has(stageId) || !isOpen.has(stageId)) continue;
    const fresh = ready[stageId].filter(id => !notified.has(id));
    for (const id of fresh) notified.add(id);
    notifyMembers(state, actorId, pr, { kind: 'stage-ready', details: { actorId, stageId } }, fresh, env);
  }
}
/**
 * 变更请求进入审核中之后（送审、请求合并、重新打开）的通知（ADMIN-US-262，契约 C07）：主干保护有审批阶段时给此刻能批准的成员写
 * 「被请求审核」（`approval.ts` 的 {@link approversNow}，排除名单上的人——作者、在这份预览上手动填写过取值的人——不在其中）；无需审核时给
 * 有效且持有合并权的成员写「被请求合并」，
 * 作者（请求合并的人）不收。
 *
 * @param state - 局部状态（引擎的副本）
 * @param actorId - 操作者：送审人或重新打开的人
 * @param pr - 变更请求（已指向 `candidate`）
 * @param candidate - 这一刻生成的合并预览：前置阶段是否完成按它算
 * @param env - 当前时间与标识生成器
 */
export function notifyRequested(
  state: Workspace,
  actorId: string,
  pr: PullRequest,
  candidate: Pick<CandidateSummary, 'id' | 'resolutions' | 'actorId'>,
  env: Environment
): void {
  if (protectionOf(state.policy.stages) !== 'none') {
    const approvers = approversNow(
      state.policy,
      state.members,
      state.reviews,
      pr,
      candidate,
      taskFor(state, pr.taskId)
    );
    notifyMembers(state, actorId, pr, { kind: 'review-requested', details: {} }, approvers, env);
    return;
  }
  const mergers = Object.values(state.members)
    .filter(member => member.active && member.permissions.includes('merge') && member.id !== pr.authorId)
    .map(member => member.id);
  notifyMembers(state, actorId, pr, { kind: 'merge-requested', details: {} }, mergers, env);
}
/**
 * 审核中的变更请求有了新版本（再次推送，ADMIN-US-262）：给在它上面批准或退回修改过、此刻仍能审核的成员各写一条「有新版本」，
 * 推送者本人除外；不再给他们写「被请求审核」。
 *
 * @param state - 局部状态（引擎的副本）
 * @param actorId - 推送者
 * @param pr - 变更请求（已指向这次推送里重新生成的合并预览）
 * @param env - 当前时间与标识生成器
 */
export function notifyNewVersion(state: Workspace, actorId: string, pr: PullRequest, env: Environment): void {
  notifyMembers(
    state,
    actorId,
    pr,
    { kind: 'new-version', details: {} },
    concludedReviewers(state.members, state.reviews, pr.id),
    env
  );
}
/**
 * 审核结论与合并的结果（ADMIN-US-263 AC#8，契约 C07「需要处理与通知」），由引擎在命令执行之后、写订阅者的通用通知之前调用：
 * - 审核（批准或退回修改）：审核者加进这条变更请求的订阅者（已在其中的不重复），此后收「有新动态」；退回修改另给变更请求作者与来源分支的
 *   当前所有者各写一条「被退回修改」，详情只有退回人。
 * - 合并、批准并合并，以及批准时触发的自动合并（结果的 `autoMerged`）：给同一组人各写一条「已合并」，详情只有合并人（命令结果的
 *   `mergedBy`，自动合并的合并人是开启者）。批准并合并的调用者同样加进订阅者。
 * - 自动合并失效、被清掉或被他人关闭：给开启者（批准时复核不过另给作者）写「自动合并已失效」（ADMIN-US-263 AC#6）。
 *
 * 收件人经 {@link notifyMembers} 过滤：操作者本人、已不是有效成员或没有查看权的不写；作者就是所有者时只写一条。引擎随后按「已收到
 * 具体类别的人不再收通用通知」写订阅者的「有新动态」，同一事件对同一人只写一条。其余命令什么都不做。作者与来源分支在审核与合并的加载里
 * 都已读到（`taskFor()`）。
 *
 * @param state - 局部状态（引擎的副本，命令已执行）
 * @param actorId - 操作者
 * @param command - 命令
 * @param result - 命令结果：合并的带合并人
 * @param env - 当前时间与标识生成器
 */
export function notifyOutcome(
  state: Workspace,
  actorId: string,
  command: Command,
  result: Record<string, unknown>,
  env: Environment
): void {
  notifyAutoMergeCleared(state, actorId, result, env);
  if (command.type === 'review' || command.type === 'approve_merge') {
    const pr = prFor(state, command.prId);
    if (!pr.subscribers.includes(actorId)) pr.subscribers.push(actorId);
    if (command.type === 'review' && command.decision === 'request_changes')
      notifyMembers(state, actorId, pr, { kind: 'returned', details: { actorId } }, concerned(state, pr), env);
  }
  if (command.type === 'auto_merge' && !command.enabled) {
    const pr = prFor(state, command.prId);
    const content = lapsedNotice('disabled', actorId);
    notifyMembers(state, actorId, pr, content, [String(result['by'])], env);
  }
  if (command.type !== 'review' && command.type !== 'merge' && command.type !== 'approve_merge') return;
  const merged = command.type === 'review' ? result['autoMerged'] : result;
  if (merged === undefined) return;
  const pr = prFor(state, command.prId);
  notifyMembers(
    state,
    actorId,
    pr,
    { kind: 'merged', details: { mergedBy: mergerOf(merged) } },
    concerned(state, pr),
    env
  );
}
/** 合并结果里的合并人（合并人不一定是调用者：自动合并的是开启者）；结果没写合并人说明引擎与通知不同步，按内部错误处理。 */
function mergerOf(merged: unknown): string {
  const mergedBy =
    typeof merged === 'object' && merged !== null ? (merged as Record<string, unknown>)['mergedBy'] : null;
  if (typeof mergedBy !== 'string') throw new Error('The merge result does not name the merger');
  return mergedBy;
}
/** 「自动合并已失效」的类别与详情。 */
const lapsedNotice = (reason: AutoMergeLapse, actorId: string): PrNoticeContent => ({
  kind: 'auto-merge-lapsed',
  details: { reason, actorId }
});
/**
 * 自动合并失效与被清掉时的通知（ADMIN-US-263 AC#6）：批准时复核不过（结果的 `autoMergeLapsed`）写给开启者与作者；来源有新版本、被撤回或被
 * 关闭（结果的 `autoMergeCleared`）写给开启者。详情是原因与引起它的操作者；操作者本人不收（{@link notifyMembers}）。
 */
function notifyAutoMergeCleared(
  state: Workspace,
  actorId: string,
  result: Record<string, unknown>,
  env: Environment
): void {
  const lapsed = autoMergeChange(result['autoMergeLapsed']);
  if (lapsed !== null) {
    const pr = prFor(state, lapsed.prId);
    notifyMembers(state, actorId, pr, lapsedNotice(lapsed.reason, actorId), [lapsed.by, pr.authorId], env);
  }
  const cleared = autoMergeChange(result['autoMergeCleared']);
  if (cleared !== null)
    notifyMembers(state, actorId, prFor(state, cleared.prId), lapsedNotice(cleared.reason, actorId), [cleared.by], env);
}
/** 命令结果里的自动合并失效或清除：变更请求、开启者与原因；没有时为 null。 */
function autoMergeChange(value: unknown): { prId: string; by: string; reason: AutoMergeLapse } | null {
  if (typeof value !== 'object' || value === null) return null;
  return value as { prId: string; by: string; reason: AutoMergeLapse };
}
/**
 * 接替改指之后的通知（ADMIN-US-257 AC#1）：变更请求的订阅者与在这条变更请求上给过结论（批准或退回修改）的审核者各一条通用的变更请求通知，
 * 操作者本人与已不是有效成员的人除外。不新增通知类别（ADMIN-US-262 的「有新版本」交付后由它改写入点）。
 *
 * @param state - 局部状态（含这条变更请求的审核记录）
 * @param actorId - 执行更新的所有者
 * @param pr - 改指之后的变更请求
 * @param env - 当前时间与标识生成器
 */
export function notifySucceeded(state: Workspace, actorId: string, pr: PullRequest, env: Environment): void {
  const recipients = new Set([...pr.subscribers, ...concludedReviewers(state.members, state.reviews, pr.id)]);
  for (const id of recipients) {
    if (!reachable(state, actorId, id)) continue;
    state.notifications.push({
      id: env.id(),
      userId: id,
      prId: pr.id,
      threadId: null,
      candidateId: null,
      read: false,
      at: env.now,
      kind: 'change-request',
      details: {}
    });
  }
}
/** 被退回修改与已合并的收件人：变更请求作者与来源分支的当前所有者（ADMIN-US-254 移交之后两者可能不同）。 */
const concerned = (state: Workspace, pr: PullRequest) => [pr.authorId, taskFor(state, pr.taskId).ownerId];
/** 评论锚点需要预加载的数据：锚定的那条记录在候选结果、来源与目标三处的取值；其余讨论命令不需要。 */
export function discussionPlan(state: Workspace, user: Identity, command: Command): Plan | undefined {
  if (command.type === 'thread') {
    threadGuards(state, user, command);
    return command.recordId ?
        {
          type: 'anchor',
          shared: { head: state.head, root: state.root },
          candidate: state.candidates[command.candidateId!],
          recordId: command.recordId
        }
      : undefined;
  }
  return undefined;
}
export function discussionCommand(
  state: Workspace,
  user: Identity,
  command: Command,
  env: Environment,
  run: Run
): Record<string, unknown> | undefined {
  if (command.type === 'thread') return startThread(state, user, command, env, run.facts);
  if (command.type === 'reply') {
    authorize(state, user, 'comment');
    const thread = threadFor(state, command.threadId);
    openPr(state, thread.prId);
    demand(command.body.trim(), 'invalid', '评论不能为空');
    const id = env.id();
    thread.comments.push({ id, authorId: user.id, body: command.body, deleted: false, revision: 0, at: env.now });
    thread.revision++;
    discussed(state, user.id, prFor(state, thread.prId), thread.id, command.mentions, env);
    return { commentId: id };
  }
  if (command.type === 'edit_comment') {
    authorize(state, user, 'comment');
    const thread = threadFor(state, command.threadId);
    openPr(state, thread.prId);
    const comment = thread.comments.find(c => c.id === command.commentId);
    demand(comment && comment.authorId === user.id, 'forbidden', '只能修改自己的评论');
    expected(comment.revision, command.expectedRevision);
    demand(!comment.deleted && (command.deleted || command.body.trim()), 'invalid', '评论已删除或内容为空');
    comment.body = command.deleted ? '' : command.body;
    comment.deleted = command.deleted;
    comment.revision++;
    return { commentId: comment.id, revision: comment.revision };
  }
  if (command.type === 'resolve_thread') {
    authorize(state, user, 'comment');
    const thread = threadFor(state, command.threadId);
    // 处理讨论放宽到分支还没合并的已关闭变更请求（ADMIN-US-262 AC#13）：必须处理的讨论按分支拦着合并，撤回之后也要能解决；回复与编辑照旧
    const pr = unmergedPr(state, thread.prId);
    demand(
      thread.comments[0].authorId === user.id ||
        state.members[user.id].permissions.includes('review') ||
        state.members[user.id].permissions.includes('merge'),
      'forbidden',
      '只有线程发起者、审核者或合并者能处理线程'
    );
    expected(thread.revision, command.expectedRevision);
    thread.resolved = command.resolved;
    thread.resolvedCandidateId = command.resolved ? (pr.candidateId ?? thread.candidateId) : null;
    thread.revision++;
    return { threadId: thread.id, prId: pr.id };
  }
  if (command.type === 'subscribe') {
    authorize(state, user, 'read');
    const pr = prFor(state, command.prId);
    pr.subscribers = pr.subscribers.filter(id => id !== user.id);
    if (command.subscribed) pr.subscribers.push(user.id);
    return { subscribed: command.subscribed };
  }
  if (command.type === 'read_notice') {
    authorize(state, user, 'read');
    const notice = state.notifications.find(n => n.id === command.id && n.userId === user.id);
    demand(notice, 'not_found', '通知不存在');
    notice.read = true;
    return { noticeId: notice.id };
  }
  return undefined;
}
function threadFor(state: Workspace, id: string): Thread {
  const thread = state.threads[id];
  demand(thread, 'not_found', '讨论不存在');
  return thread;
}
/** 开始讨论前的授权与锚点校验（不含需要预加载数据才能判断的记录与字段是否属于所选版本）。 */
function threadGuards(state: Workspace, user: Identity, command: Extract<Command, { type: 'thread' }>) {
  authorize(state, user, 'comment');
  const pr = openPr(state, command.prId);
  if (command.required)
    demand(
      state.members[user.id].permissions.includes('review') || state.members[user.id].permissions.includes('merge'),
      'forbidden',
      '标记必须处理需要审核或合并权限'
    );
  if (command.candidateId)
    demand(state.candidates[command.candidateId]?.prId === pr.id, 'not_found', '合并预览不属于此变更请求');
  demand(!command.recordId || command.candidateId, 'invalid', '记录讨论必须绑定合并预览');
  demand(!command.field || command.recordId, 'invalid', '字段讨论必须绑定记录');
  demand(!state.threads[command.id] && command.body.trim(), 'invalid', '讨论已存在或内容为空');
  return pr;
}
function startThread(
  state: Workspace,
  user: Identity,
  command: Extract<Command, { type: 'thread' }>,
  env: Environment,
  facts: Facts
) {
  const pr = threadGuards(state, user, command);
  if (command.recordId) validateAnchor(command, facts);
  state.threads[command.id] = {
    id: command.id,
    prId: pr.id,
    candidateId: command.candidateId,
    recordId: command.recordId,
    field: command.field,
    required: command.required,
    resolved: false,
    resolvedCandidateId: null,
    revision: 0,
    comments: [{ id: env.id(), authorId: user.id, body: command.body, deleted: false, revision: 0, at: env.now }]
  };
  discussed(state, user.id, pr, command.id, command.mentions, env);
  return { threadId: command.id };
}
/**
 * 发起讨论与回复的通知（ADMIN-US-263 AC#8）：被提及人各写一条「被提及」（带讨论标识，详情只有发言人）；其余订阅者写「有新动态」，已收到
 * 「被提及」的订阅者不再另收（同一事件对同一人只写一条）。被提及的标识不必是成员（命令只核对形状，至多 100 个），不是有效成员、没有查看权
 * 的与发言人自己都不写（{@link notifyMembers}）。
 */
function discussed(
  state: Workspace,
  actorId: string,
  pr: PullRequest,
  threadId: string,
  mentions: readonly string[],
  env: Environment
): void {
  const from = state.notifications.length;
  notifyMembers(state, actorId, pr, { kind: 'mentioned', details: { actorId }, threadId }, mentions, env);
  const mentioned = new Set(state.notifications.slice(from).map(notice => notice.userId));
  notify(state, actorId, pr.id, threadId, env, mentioned);
}
/** 锚定的记录必须存在于候选结果、来源或目标之一，字段锚点还要存在于其中某一份的这条记录里。 */
function validateAnchor(command: Extract<Command, { type: 'thread' }>, facts: Facts): void {
  const anchor = preloaded(facts.anchor, 'discussion anchor');
  const rows = [anchor.candidate, anchor.source, anchor.target];
  demand(rows.some(Boolean), 'not_found', '记录不属于所选版本');
  demand(
    !command.field || rows.some(row => row && Object.hasOwn(row.fields, command.field!)),
    'not_found',
    '字段不属于所选版本'
  );
}
