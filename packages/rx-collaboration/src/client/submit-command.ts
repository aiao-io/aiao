/**
 * 送审命令的发送与结果（ADMIN-US-262「客户端」）：「我的修改」页与分支菜单里的主动作（同步工作台内核的 `submit()`）与变更请求页上
 * 升级前未送审那一条的「送审」共用同一段——发 `submit`、按结果提示；收到 `stale`（分支在确认之前有了新的版本）与 `exists`（另一个
 * 标签页先送审了）先重读工作台，前者要求再确认一次，后者交回已有的那一条。一键合并到主干（`merge_branch`，步骤四）按同样的口径
 * 发送与提示（{@link sendMergeBranch}）。
 */
import { CollaborationError, type SchemaManifest } from '../model.js';
import type { CollaborationController } from './controller.js';
import { readableError } from './error-text.js';
import { fieldText } from './labels.js';
import { tx } from './translate.js';

/** 送审命令的内容。 */
export interface SubmitRequest {
  /** 变更请求标识：新建时本机生成；送审升级前未送审的那一条时是它的标识 */
  readonly id: string;
  /** 分支 */
  readonly taskId: string;
  readonly title: string;
  readonly description: string;
  /** 云端分支头（对话框写明的截至版本）：分支在确认之后有了新的版本时服务端以 `stale` 拒绝 */
  readonly expectedSource: string;
  /** 主干保护为无需审核：提示用「请求合并」的说法 */
  readonly merge: boolean;
}

/**
 * 送审的去向：送出去了（新建，或原地送审升级前未送审的那一条；带合并预览的冲突数与检查数）、分支已有审核中的那一条（另一个标签页先
 * 送审了，界面直接打开它）、已合并到主干（一键合并到主干，ADMIN-US-262 步骤四；带服务端生成的变更请求标识，界面停在原地），
 * 或没有送出（取消、被停用原因或未保存的输入拦下、推送、送审或合并失败，原因已经提示）。
 */
export type SubmitOutcome =
  | { readonly kind: 'submitted'; readonly prId: string; readonly conflictCount: number; readonly checkCount: number }
  | { readonly kind: 'exists'; readonly prId: string }
  | { readonly kind: 'merged'; readonly prId: string }
  | { readonly kind: 'stopped' };

/** 要重读之后再确认一次：清单在确认之后有变化，或分支有了新的版本；`notice` 写进下一次对话框。 */
export interface SubmitAgain {
  readonly kind: 'again';
  readonly notice: string;
}

/** 没有送出（原因已提示）。 */
export const submitStopped: SubmitOutcome = Object.freeze({ kind: 'stopped' });

/**
 * 发送送审命令：成功时提示进入审核中（合并预览有冲突或检查不通过时写明数量）；`stale` 重读之后交回 `again`，`exists` 重读之后交回
 * 已有的那一条；其余写明送审没有完成或结果未确认。是否「结果未确认」看控制器有没有按这次的幂等键记下待确认记录（发出之后没收到
 * 明确结果，或已被接受、之后的重读失败），这条分支的推送与主动作随之停用；不按错误码猜。
 *
 * @param controller - 协作控制器
 * @param request - 送审命令的内容
 * @returns 去向，或要再确认一次
 */
export async function sendSubmit(
  controller: CollaborationController,
  request: SubmitRequest
): Promise<SubmitOutcome | SubmitAgain> {
  const operationId = crypto.randomUUID();
  try {
    const result = await controller.run(
      {
        type: 'submit',
        id: request.id,
        taskId: request.taskId,
        title: request.title,
        description: request.description,
        expectedSource: request.expectedSource
      },
      operationId
    );
    const counts = { conflictCount: Number(result['conflictCount']), checkCount: Number(result['checkCount']) };
    controller.notify(
      submittedMessage(request.merge, counts),
      counts.conflictCount || counts.checkCount ? 'warning' : 'success',
      'toast'
    );
    controller.changed();
    return { kind: 'submitted', prId: request.id, ...counts };
  } catch (error) {
    return submitFailed(controller, request.taskId, operationId, error);
  }
}

/**
 * 送审被拒或没有结果：`stale` 与 `exists` 先重读工作台——前者交回 `again` 再确认，后者交回这条分支上审核中的那一条；其余写明原因。
 */
async function submitFailed(
  controller: CollaborationController,
  taskId: string,
  operationId: string,
  error: unknown
): Promise<SubmitOutcome | SubmitAgain> {
  const code = error instanceof CollaborationError ? error.code : '';
  if (code !== 'stale' && code !== 'exists') {
    await reportSubmit(controller, operationId, error);
    return submitStopped;
  }
  try {
    await controller.refresh(true);
  } catch (reread) {
    await reportSubmit(controller, operationId, reread);
    return submitStopped;
  }
  if (code === 'stale')
    return { kind: 'again', notice: tx('分支在确认之前有了新的版本，已按云端重读，请核对后再确认') };
  const live = controller.snapshot?.prs.find(pr => pr.taskId === taskId && pr.status === 'review');
  if (!live) {
    await reportSubmit(controller, operationId, error);
    return submitStopped;
  }
  controller.notify(tx('这条分支已有审核中的变更请求，已为你打开它'), 'info');
  controller.changed();
  return { kind: 'exists', prId: live.id };
}

/** 送审成功的说法：进入审核中；合并预览有冲突或检查不通过时写明数量，可以先讨论（AC#3）。 */
function submittedMessage(merge: boolean, counts: { conflictCount: number; checkCount: number }): string {
  const lead = merge ? tx('已请求合并，变更请求进入审核中') : tx('已送审，变更请求进入审核中');
  if (!counts.conflictCount && !counts.checkCount) return lead;
  return tx('{v0}。合并预览有 {v1} 处冲突、{v2} 项检查不通过：可以先讨论，处理完才能批准与合并', {
    v0: lead,
    v1: counts.conflictCount,
    v2: counts.checkCount
  });
}

/**
 * 写明送审没有完成（AC#2）：控制器按这次的幂等键记下了待确认记录时，结果不确定（可能已被接受），指向需要处理里确认结果或重试；
 * 其余写明原因，已推送的版本留在分支上。会话失效、无权与上下文切换交给控制器的统一失败处理（锁定或静默）。
 */
async function reportSubmit(controller: CollaborationController, operationId: string, error: unknown): Promise<void> {
  const { code, message } = readableError(error);
  if (['unauthenticated', 'forbidden', 'locked', 'revoked', 'cancelled'].includes(code)) {
    await controller.failure(error);
    return;
  }
  const reason = tx(message);
  const uncertain = controller.pendingRequests().some(request => request.operationId === operationId);
  controller.notify(
    uncertain ?
      tx('送审结果未确认：{v0}。在「我的修改」页的需要处理里确认结果或重试', { v0: reason })
    : tx('送审没有完成：{v0}。已推送的版本留在分支上，可以再送审一次', { v0: reason }),
    'error'
  );
  controller.changed();
}

/** 一键合并到主干的命令内容（ADMIN-US-262 步骤四）。 */
export interface MergeBranchRequest {
  /** 分支 */
  readonly taskId: string;
  /** 分支名（结果提示用，用户内容） */
  readonly branchName: string;
  readonly title: string;
  readonly description: string;
  /** 云端分支头（对话框写明的截至版本）：分支在确认之后有了新的版本时服务端以 `stale` 拒绝 */
  readonly expectedSource: string;
  /** 数据模式清单：被拒时写明冲突与检查在哪用到的字段标签；没有时写字段名 */
  readonly schema: SchemaManifest | undefined;
}

/**
 * 被拒的合并里的一处冲突或检查：一键合并取服务端 `details` 里的一项（由 `team-commands/errors.ts` 从平台的回答换成），记录标识与字段
 * 加上服务端读到的实体与记录显示名；变更请求页上的合并由页面按读到的记录补上这两样。检查另带说明。
 */
export interface MergeIssue {
  readonly recordId: string;
  /** 字段；整条记录的冲突为 null，整条记录的检查为 `$record` */
  readonly field: string | null;
  /** 检查的说明；冲突没有 */
  readonly message?: string;
  /** 记录所属的实体；服务端读不到这条记录时为 null */
  readonly entity: string | null;
  /** 记录显示名；实体没有标题字段或取值不是文本时为 null */
  readonly title: string | null;
}

/** 提示里逐处写明的冲突或检查个数，其余只计入总数。 */
const shownIssues = 3;

/** 服务端按事务内读到的状态拒绝、要先重读工作台再提示的错误码：分支有了新的版本、改档、改角色、已有变更请求、没有可合并的修改。 */
const rereadCodes = ['stale', 'state', 'forbidden', 'exists', 'empty', 'missing'];

/**
 * 发送一键合并到主干（`merge_branch`，ADMIN-US-262 步骤四）：带调用方这次生成的幂等键；成功时控制器把本机主干落地到这次合并
 * （ADMIN-US-235），结果提示是同步组里的落地提示；没有落地（有未保存的输入、落地没有完成）时提示已合并、拉取之后在本机看到。交回服务端
 * 建出的变更请求。失败的口径同 {@link sendSubmit}：是否「结果未确认」看控制器有没有按这次
 * 的幂等键记下待确认记录；同字段冲突与检查不通过写明在哪并指向更新分支（AC#11）；退回修改与必须处理的讨论按分支拦下时写明拦在哪条
 * 变更请求的哪几项上（步骤五，AC#13）；服务端按事务内读到的状态拒绝时先重读工作台，
 * `stale` 交回 `again` 再确认，其余写明原因——改档、改角色之后主动作随判定表变为送审或请求合并（AC#11）。
 *
 * @param controller - 协作控制器
 * @param request - 一键合并的命令内容
 * @returns 去向，或要再确认一次
 */
export async function sendMergeBranch(
  controller: CollaborationController,
  request: MergeBranchRequest
): Promise<SubmitOutcome | SubmitAgain> {
  const operationId = crypto.randomUUID();
  try {
    const result = await controller.run(
      {
        type: 'merge_branch',
        taskId: request.taskId,
        title: request.title,
        description: request.description,
        expectedSource: request.expectedSource
      },
      operationId
    );
    // 本机已落地到这次合并（ADMIN-US-235）：结果提示是同步组里的 `merge-landing-result`；没有落地时写明拉取之后看到
    if (controller.landing?.head !== result['head'])
      controller.notify(
        tx('已将分支「{v0}」合并到主干。拉取之后在本机主干看到这个版本', { v0: request.branchName }),
        'success'
      );
    controller.changed();
    return { kind: 'merged', prId: String(result['prId']) };
  } catch (error) {
    return mergeFailed(controller, request, operationId, error);
  }
}

/**
 * 一键合并没有完成：会话失效、已无权进入工作台与上下文切换交给控制器的统一失败处理；控制器按这次的幂等键记下了待确认记录时写明结果
 * 未确认；冲突与检查写明在哪；退回修改与必须处理的讨论写明拦在哪条分支的哪一条上；服务端按事务内读到的状态拒绝时先重读（重读失败交给统一
 * 失败处理），其余直接写明原因。
 */
async function mergeFailed(
  controller: CollaborationController,
  { schema, taskId }: MergeBranchRequest,
  operationId: string,
  error: unknown
): Promise<SubmitOutcome | SubmitAgain> {
  const { code, message } = readableError(error);
  if (['unauthenticated', 'locked', 'revoked', 'cancelled'].includes(code)) {
    await controller.failure(error);
    return submitStopped;
  }
  if (controller.pendingRequests().some(request => request.operationId === operationId))
    return refused(
      controller,
      tx('合并到主干的结果未确认：{v0}。在「我的修改」页的需要处理里确认结果或重试', { v0: tx(message) })
    );
  if (error instanceof CollaborationError && (code === 'conflict' || code === 'checks'))
    return refused(controller, issuesText(error, schema));
  if (error instanceof CollaborationError && (code === 'review' || code === 'thread'))
    return refused(controller, blockedText(error, taskId));
  if (!rereadCodes.includes(code)) return refused(controller, tx('合并到主干没有完成：{v0}', { v0: tx(message) }));
  try {
    await controller.refresh(true);
  } catch (reread) {
    await controller.failure(reread);
    return submitStopped;
  }
  if (code === 'stale')
    return { kind: 'again', notice: tx('分支在确认之前有了新的版本，已按云端重读，请核对后再确认') };
  return refused(controller, tx('合并到主干没有完成：{v0}', { v0: tx(message) }));
}

/** 写明没有合并（已翻译的一句），交回没有送出。 */
function refused(controller: CollaborationController, text: string): SubmitOutcome {
  controller.notify(text, 'error');
  controller.changed();
  return submitStopped;
}

/**
 * 同字段冲突或检查不通过（AC#11）：写明有几处、前 {@link shownIssues} 处在哪，并指向更新分支。
 *
 * @param error - `conflict` 或 `checks`；详情里有总数与至多 100 处的位置
 * @param schema - 数据模式清单
 * @returns 已翻译的提示
 */
function issuesText(error: CollaborationError, schema: SchemaManifest | undefined): string {
  const { details } = error;
  if (error.code === 'checks')
    return failedChecksText(Number(details['checkCount']), details['checks'] as readonly MergeIssue[], schema);
  const count = Number(details['conflictCount']);
  return tx('合并到主干没有完成：与主干有 {v0} 处同字段冲突（{v1}）。先更新分支，再合并到主干', {
    v0: count,
    v1: placesText(count, details['conflicts'] as readonly MergeIssue[], schema)
  });
}

/**
 * 合并被检查拦下时的提示（已翻译）：几项不通过，前几处在哪、为什么。一键合并与变更请求页上的合并共用。
 *
 * @param count - 全部几项
 * @param checks - 逐处写明的几项，可以少于 `count`
 * @param schema - 数据模式清单；没有时字段写字段名
 * @returns 已翻译的提示
 */
export function failedChecksText(
  count: number,
  checks: readonly MergeIssue[],
  schema: SchemaManifest | undefined
): string {
  return tx('合并到主干没有完成：合并之后有 {v0} 项检查不通过（{v1}）。修改后再推送，或先更新分支', {
    v0: count,
    v1: placesText(count, checks, schema)
  });
}

/** 前 {@link shownIssues} 处的位置，还有别的时以「等」结尾（已翻译）。 */
function placesText(count: number, issues: readonly MergeIssue[], schema: SchemaManifest | undefined): string {
  const places = issues
    .slice(0, shownIssues)
    .map(issue => issuePlace(issue, schema))
    .join('、');
  return count > shownIssues ? tx('{v0} 等', { v0: places }) : places;
}

/**
 * 被拒的一键合并拦在哪：服务端 `details` 里 `reviews`、`threads` 的一项（`server/team-rules.ts` 的 `blockingDetails()`），拦截项所在的
 * 变更请求的标识与标题、所在分支的标识与名称（另有审核者或线程，提示里不用）。
 */
interface BlockingItem {
  readonly prId: string;
  readonly title: string;
  readonly taskId: string;
  readonly branch: string;
}

/** 一条变更请求上拦着的是哪几项。 */
type BlockedItems = 'both' | 'sent-back' | 'discussed';
/** 提示里一处拦截的写法：同一条分支上的只写变更请求（`v0` 是标题），别的分支上的连分支名一起写（`v0` 是分支名、`v1` 是标题）。 */
const blockedPlaces: Readonly<Record<BlockedItems, { same: string; other: string }>> = {
  both: {
    same: '变更请求「{v0}」的退回修改与必须处理的讨论',
    other: '分支「{v0}」的变更请求「{v1}」的退回修改与必须处理的讨论'
  },
  'sent-back': { same: '变更请求「{v0}」的退回修改', other: '分支「{v0}」的变更请求「{v1}」的退回修改' },
  discussed: { same: '变更请求「{v0}」的必须处理的讨论', other: '分支「{v0}」的变更请求「{v1}」的必须处理的讨论' }
};

/**
 * 退回修改与必须处理的讨论按分支拦下一键合并（ADMIN-US-262 步骤五，AC#13、AC#14，契约 C12）：撤回与另存都不清除它们，按变更请求写明拦在
 * 哪一条（标题；在另存前的原分支上时连分支名）的哪几项上，处理之后再合并——在新的变更请求或原来那一条上批准、由管理员撤销，或在那一条上
 * 解决讨论。判定要读审核记录，主动作因此不预先停用，被拒时才写明。
 *
 * @param error - `review` 或 `thread`；详情里两类都列出
 * @param taskId - 这次一键合并的分支
 * @returns 已翻译的提示
 */
function blockedText(error: CollaborationError, taskId: string): string {
  const reviews = error.details['reviews'] as readonly BlockingItem[];
  const threads = error.details['threads'] as readonly BlockingItem[];
  const requests = new Map([...reviews, ...threads].map(item => [item.prId, item]));
  const places = [...requests.values()].map(item => {
    const sentBack = reviews.some(review => review.prId === item.prId);
    const discussed = threads.some(thread => thread.prId === item.prId);
    const place =
      blockedPlaces[
        sentBack && discussed ? 'both'
        : sentBack ? 'sent-back'
        : 'discussed'
      ];
    return item.taskId === taskId ?
        tx(place.same, { v0: item.title })
      : tx(place.other, { v0: item.branch, v1: item.title });
  });
  return tx('合并到主干没有完成：拦在{v0}上。处理之后再合并', { v0: places.join('、') });
}

/**
 * 一处冲突或检查在提示里的位置：「记录显示名 · 字段标签」（同变更请求页），检查再带上说明。没有显示名时写记录标识，整条记录写
 * 「整条记录」，没有数据模式清单或读不到实体时写字段名。
 */
function issuePlace(issue: MergeIssue, schema: SchemaManifest | undefined): string {
  const field =
    issue.field === null || issue.field === '$record' ? tx('整条记录')
    : schema && issue.entity ? tx(fieldText(schema, issue.entity, issue.field))
    : issue.field;
  const place = [issue.title ?? issue.recordId, field].join(' · ');
  return issue.message === undefined ? place : tx('{v0}：{v1}', { v0: place, v1: tx(issue.message) });
}
