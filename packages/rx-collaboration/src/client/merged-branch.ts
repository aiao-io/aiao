/**
 * 已合并分支的需要处理条目（ADMIN-US-235 步骤三）：作者的分支被合并、此设备在上面还有未推送的修改时，从得知合并起就有一条 `merged`
 * 条目写明这些修改的去向——拉取时搬到一条以最新主干为起点的新分支；搬完写明搬到哪条分支，可查看、可关闭；与主干新版本不一致搬不动时
 * 写明哪几项，给出逐项选择后搬到新分支（ADMIN-US-256 AC#7）、导出与放弃。条目由本机记录（{@link MergedMove}）与团队页现算，各标签页
 * 各自算出。
 *
 * @remarks
 * 同一事件只进一个入口（契约 C07）：条目在的期间，这条变更请求名下、不带讨论标识的未读通知从本设备的通知列表与未读数里扣除
 * （{@link mergedNotices}），条目关闭时标为已读。
 */
import type { Conflict, Notice, PullRequest, Records } from '../model.js';
import { attentionActions, type AttentionItem } from './attention.js';
import type { UpdateSignature } from './branch-update.js';
import { problemParts } from './carry.js';
import type { ThreeWay } from './conflict-plan.js';
import type { MergedMove, TaskEntry } from './task-ledger.js';
import { tx } from './translate.js';

/** 一条已合并的本机分支：本机记录与使它成为已合并的那条变更请求。 */
export interface MergedBranch {
  readonly entry: TaskEntry;
  readonly pr: PullRequest;
}

/**
 * 逐项选择后搬到新分支的计划（ADMIN-US-256 AC#7，技术笔记「ADMIN-US-235 的新出路」）：三方与 ADMIN-US-235 的搬迁相同，只取此设备上改过的
 * 记录——共同起点 B 是已合并分支在本机记下的云端已确认头（`remoteHead`）时的取值（由此设备的未推送改动从此刻的取值上撤回得到），S 是这条
 * 分支此刻的取值，T 是本机主干头的取值。区别只是同字段不一致的交给冲突处理逐项选择，而不是整批不搬。整个计划只在内存里，确认时原样交回
 * 第二段。
 */
export interface MergedMovePlan {
  /** 已合并的分支 */
  readonly taskId: string;
  /** 它的名称（用户内容；新分支名是「原分支名（合并后的修改）」） */
  readonly name: string;
  /** 三方内容（只含此设备改过的记录，取值已归一） */
  readonly records: ThreeWay;
  /** 已合并分支一侧此刻读出的原值（写入新分支用它） */
  readonly current: Records;
  /** 三方涉及的记录标识 */
  readonly touched: readonly string[];
  /** 不带选择时的冲突（冲突处理面板据它列出） */
  readonly conflicts: readonly Conflict[];
  /** 要搬的修改项数（与 ↑N 同口径） */
  readonly count: number;
  /** 核对用的签名：这条分支的本机头、工作树修订号与本机主干头；第二段开始时任何一项变了就重算（`changed`） */
  readonly signature: UpdateSignature;
}

/**
 * 已合并分支的条目：还没处理、有未推送修改的写明拉取时搬走（动作「搬到新分支」）；已搬走、还没关闭的写明搬到哪条分支（查看、关闭）；
 * 搬不动的写明不一致的那几项（导出、放弃）；已放弃、已关闭与没有未推送修改的没有条目。
 *
 * @param branches - 我在这个工作台里已合并的本机分支
 * @param current - 当前分支与它此刻的 ↑N（当前分支的未推送数由内核现算，其余取本机记录）
 * @returns 条目，每条分支至多一条
 */
export function mergedItems(
  branches: readonly MergedBranch[],
  current: { readonly id: string; readonly pushable: number } | null
): AttentionItem[] {
  return branches.flatMap(({ entry, pr }) => {
    const unpushed = entry.context.taskId === current?.id ? current.pushable : entry.unpushed;
    const shown = describe(entry.mergedMove, unpushed);
    if (!shown) return [];
    return [
      {
        id: `merged:${entry.context.taskId}`,
        kind: 'merged' as const,
        subkind: entry.mergedMove?.state ?? 'pending',
        branchId: entry.context.taskId,
        branchName: entry.name,
        createdAt: entry.createdAt,
        ...shown,
        details: [{ label: '变更请求', value: pr.id }],
        blocks: false,
        relatesTo: pr.id
      }
    ];
  });
}

/** 条目的原因、参数与动作；不需要条目时为 null。 */
function describe(
  move: MergedMove | undefined,
  unpushed: number
): Pick<AttentionItem, 'reason' | 'values' | 'actions'> | null {
  if (!move)
    return unpushed ?
        {
          reason: '这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支',
          values: { v0: unpushed },
          actions: [attentionActions.move]
        }
      : null;
  if (move.state === 'moved')
    return move.dismissed ? null : (
        {
          reason: '这条分支已合并，{v0} 项修改已搬到分支「{v1}」',
          values: { v0: move.count, v1: move.name },
          actions: [attentionActions['open-branch'], attentionActions.dismiss]
        }
      );
  // 搬不动（ADMIN-US-256 AC#7）：逐项选择后搬到新分支排在导出与放弃之前；逐项选择后搬完记为已搬走且已关闭，条目随之消失
  if (move.state === 'blocked')
    return {
      reason:
        '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。可以逐项选择后搬到新分支；或先导出清单，回到主干后重新录入需要保留的修改，再放弃这些修改',
      values: {
        v0: move.problems.map(problem => tx(problemParts(problem).template, problemParts(problem).values)).join('；')
      },
      actions: [attentionActions['move-resolve'], attentionActions.export, attentionActions.discard]
    };
  return null;
}

/**
 * 条目承接的通知（同一事件只进一个入口）：条目对应的变更请求名下、不带讨论标识的未读通知。
 *
 * @param items - 需要处理里的 `merged` 条目
 * @param notices - 通知
 * @returns 通知标识
 */
export function mergedNotices(items: readonly AttentionItem[], notices: readonly Notice[]): string[] {
  const prs = new Set(items.filter(item => item.kind === 'merged').map(item => item.relatesTo));
  return notices
    .filter(notice => !notice.read && notice.threadId === null && notice.prId !== null && prs.has(notice.prId))
    .map(notice => notice.id);
}
