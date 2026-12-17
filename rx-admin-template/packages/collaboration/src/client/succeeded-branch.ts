/**
 * 已被接替分支的需要处理条目（ADMIN-US-256 步骤三，AC#4）：同一账号在另一台设备上更新了这条分支（云端登记了接替分支），此设备上它还有
 * 未推送的内容时，从得知接替起就有一条 `succeeded` 条目写明这些修改的两条出路——搬到更新后的分支（`move-successor`），或另存为新分支
 * （`fork`，沿用 ADMIN-US-232 的动作，服务端不拒绝对已被接替分支的另存）。没有内容时拉取之后直接跟到更新后的分支，不产生条目。
 *
 * @remarks
 * 条目由本机记录与团队页现算（派生来源，各标签页各自算出、不落盘），同一条分支的标识固定为 `succeeded:<原分支>`，重复拉取、多个标签页都
 * 只有一条。不拦命令：已被接替的分支本来就不能推送（停用原因 `branch-closed`），另存与搬过去都由这一条发起。
 */
import type { Conflict, Records, Task } from '../model.js';
import { attentionActions, type AttentionItem } from './attention.js';
import type { ThreeWay } from './conflict-plan.js';
import type { TaskEntry } from './task-ledger.js';

/** 一条已被接替的本机分支：本机记录、云端沿接替关系走到头的那条接替分支，以及它是否已合并。 */
export interface SucceededBranch {
  readonly entry: TaskEntry;
  readonly successor: Task;
  /** 那条接替分支名下有已合并的变更请求：修改搬不过去（服务端不接受向已合并的分支推送），只能另存为新分支 */
  readonly merged: boolean;
}

/** 接替分支在团队页里的那几项（搬过去、跟过去用）：标识、名称、起点、云端头、接替自与原起点。 */
export type SuccessorTask = Pick<Task, 'id' | 'name' | 'base' | 'head' | 'succeededFrom' | 'originBase'>;

/**
 * 把修改搬到更新后的分支的计划（ADMIN-US-256 AC#4，技术笔记「搬到更新后的分支」）：三方只取此设备上改过的记录——共同起点 B 是原分支在本机
 * 记下的云端已确认头（`remoteHead`）时的取值（由此设备的未推送改动从此刻的取值上撤回得到），S 是原分支此刻的取值，T 是接替分支云端头的
 * 取值。不取原分支的云端头：别的设备在它上面又推送过、此设备没取回时，那些版本已随接替进了接替分支，同字段的判为冲突。整个计划只在内存里，
 * 确认时原样交回第二段。
 */
export interface SuccessorMovePlan {
  /** 被接替的原分支（此设备上的） */
  readonly taskId: string;
  /** 名称（用户内容，接替分支继承同一个名称） */
  readonly name: string;
  /** 沿接替关系走到头的接替分支：团队页里的那几项，云端头是准备时导入到的那个 */
  readonly successor: SuccessorTask;
  /** 三方内容（只含此设备改过的记录，取值已归一） */
  readonly records: ThreeWay;
  /** 原分支一侧此刻读出的原值（写入接替分支用它） */
  readonly current: Records;
  /** 三方涉及的记录标识 */
  readonly touched: readonly string[];
  /** 不带选择时的冲突（冲突处理面板据它列出） */
  readonly conflicts: readonly Conflict[];
  /** 要搬的修改项数（与 ↑N 同口径） */
  readonly count: number;
  /** 核对用的签名：原分支的本机头、工作树修订号与接替分支准备时的云端头；第二段开始时任何一项变了就重算（`changed`） */
  readonly signature: { readonly branchHead: string; readonly workingTree: number; readonly successorHead: string };
}

/**
 * 沿接替关系找到最后一条接替分支（ADMIN-US-256 技术笔记「另一台设备」）：从 `taskId` 起沿团队页里的「被谁接替」往下走，走到没有再被接替的
 * 那条为止；下一条还没读进团队页时停在已知的最后一条。有环（数据损坏）时不再往下走。
 *
 * @param tasks - 团队页里的分支
 * @param taskId - 起点（被接替的分支）
 * @returns 最后一条接替分支；这条分支没有被接替、不在团队页里，或第一条接替分支还没读进团队页时为 null
 */
export function finalSuccessor(tasks: readonly Task[], taskId: string): Task | null {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const seen = new Set([taskId]);
  let next = byId.get(taskId)?.succeededBy ?? null;
  let found: Task | null = null;
  while (next !== null && !seen.has(next)) {
    const task = byId.get(next);
    if (!task) break;
    seen.add(next);
    found = task;
    next = task.succeededBy ?? null;
  }
  return found;
}

/**
 * 团队页要钉住的接替分支（ADMIN-US-256 步骤三）：从 `taskId` 起沿「被谁接替」列出接替分支的标识，含还没读进团队页的下一条——下次读团队页
 * 时带上它，团队页窗口之外的接替分支也读得到，沿接替关系一次次往下走到头。有环（数据损坏）时不重复。
 *
 * @param tasks - 团队页里的分支
 * @param taskId - 起点（打开着的分支）
 * @returns 接替分支的标识，先接替的在前；没有被接替时为空
 */
export function successorIds(tasks: readonly Task[], taskId: string): string[] {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const ids: string[] = [];
  const seen = new Set([taskId]);
  let next = byId.get(taskId)?.succeededBy ?? null;
  while (next !== null && !seen.has(next)) {
    seen.add(next);
    ids.push(next);
    next = byId.get(next)?.succeededBy ?? null;
  }
  return ids;
}

/**
 * 已被接替分支的条目：此设备上还有未推送的修改或没传完的一批版本时一条，写明修改项数与两条出路；没有内容时没有条目。最后那条接替分支已
 * 合并时只留另存为新分支（搬过去必被拒），说明随之写明。
 *
 * @param branches - 我在这个工作台里已被接替的本机分支（此设备自己结果待确认的接替登记不在其中）
 * @param current - 当前分支与它此刻的 ↑N（当前分支的未推送数由内核现算，其余取本机记录）
 * @returns 条目，每条分支至多一条
 */
export function succeededItems(
  branches: readonly SucceededBranch[],
  current: { readonly id: string; readonly pushable: number } | null
): AttentionItem[] {
  return branches.flatMap(({ entry, successor, merged }) => {
    const taskId = entry.context.taskId;
    const unpushed = taskId === current?.id ? current.pushable : entry.unpushed;
    if (!unpushed && !entry.uploads.length) return [];
    return [
      {
        id: `succeeded:${taskId}`,
        kind: 'succeeded' as const,
        branchId: taskId,
        branchName: entry.name,
        createdAt: entry.createdAt,
        reason:
          merged ?
            '这条分支已在另一台设备更新，更新后的分支也已合并，此设备还有 {v0} 项未推送的修改：另存为新分支'
          : '这条分支已在另一台设备更新，此设备还有 {v0} 项未推送的修改：可以搬到更新后的分支，或另存为新分支',
        values: { v0: unpushed },
        actions: merged ? [attentionActions.fork] : [attentionActions['move-successor'], attentionActions.fork],
        details: [{ label: '更新后的分支', value: successor.id }],
        blocks: false,
        relatesTo: null
      }
    ];
  });
}
