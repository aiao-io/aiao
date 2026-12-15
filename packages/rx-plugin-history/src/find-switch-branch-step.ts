import { AiaoRxBranch, AiaoRxError } from '@aiao/rx';
/**
 * 分支切换步骤
 *
 * @internal
 */
export interface SwitchBranchStep {
  /**
   * 分支对象
   */
  branch: AiaoRxBranch;
  /**
   * 开始变更 ID
   */
  fromChangeId: number;

  /**
   * 目标变更 ID
   */
  toChangeId: number;
}

/**
 * 查找分支切换路径的参数
 */
export interface FindBranchPathOptions {
  /**
   * 所需分支列表
   */
  branches: AiaoRxBranch[];

  /**
   * 当前分支
   */
  currentBranch: AiaoRxBranch;

  /**
   * 当前分支的变更 ID
   */
  currentChangeId: number | null;

  /**
   * 目标分支
   */
  nextBranch: AiaoRxBranch;

  /**
   * 目标分支的变更 ID
   */
  nextChangeId: number | null;
}

/**
 * 读取分支的分叉点变更 id。
 *
 * `fromChangeId === null` 的含义是**分叉于根**（这条分支不是从某条变更上长出来的）。
 * 变更 id 从 1 开始递增，所以用 0 表示「根」既不会和任何真实变更撞上，又能让它
 * 直接参与后面的区间运算。
 *
 * 抽成具名函数是为了让这个约定只存在一处：从前它以 `branch.fromChangeId ?? 0` 的形式
 * 在本文件出现十余次，读的人无法判断哪一处是「表达根」、哪一处只是随手兜底。
 * 合并预览找两条线的公共祖先点（`branch-compare.ts`）用的也是它，所以导出。
 *
 * @param branch - 分支行
 * @returns 分叉点变更 id，分叉于根时为 0
 *
 * @internal
 */
export const forkPointOf = (branch: AiaoRxBranch): number => branch.fromChangeId ?? 0;

/**
 * 沿 `parentId` 从一条分支走到它所在树的根，返回途经的全部分支（含自己，根在最后）。
 *
 * 断链（`parentId` 指不到分支）与成环都是**持久化完整性错误**：调用方传进来的分支集合
 * 是全量无过滤查询的结果，不存在「父分支被过滤掉了」这种正常情况。
 * 曾经这两种情况都是 `break` —— 相当于把坏数据当成「已经到根」，继续算出一条通往
 * 并不存在的根的完整 action 序列，调用方照单全收地写库，半条路径被应用而没有任何报错。
 * 切分支失败远好过静默切错，因此这里必须终止且不产生任何 action。
 *
 * 从 {@link find_switch_branch_step} 的闭包里提出来成为模块级导出，是因为
 * 「父链自不自洽」这一问的答案必须**全局只有一个**：`enable-migration.ts` 的
 * 「分支可否完整物化」判定用的就是它（research.md R11）。留在闭包里够不着，
 * 调用方只能另写一套遍历，于是迁移期与运行期会对同一个库给出两种答案。
 *
 * 它**够不到** {@link find_switch_branch_step} 的两处提前返回：变更 id 相同（含两边
 * 都没有变更、都落在根上）时那个函数直接返回空步骤，根本走不到这里。所以要检查父链
 * 完整性的调用方必须**自己**调它一次，不能指望 `find_switch_branch_step` 顺带检查。
 *
 * @param branch - 起点分支
 * @param branchMap - 分支 id → 分支；必须是全量集合
 * @returns 从 `branch` 到根的路径，`branch` 在第 0 位
 * @throws {@link AiaoRxError} 父链成环或指向不存在的分支时
 *
 * @internal
 */
export const find_branch_path_to_root = (
  branch: AiaoRxBranch,
  branchMap: ReadonlyMap<string, AiaoRxBranch>
): AiaoRxBranch[] => {
  const path: AiaoRxBranch[] = [branch];
  const visited = new Set<string>([branch.id]);
  let current = branch;
  while (current.parentId) {
    if (visited.has(current.parentId)) {
      throw new AiaoRxError(
        `Branch history is corrupt: cycle detected at branch '${current.id}' (parentId '${current.parentId}' already visited)`
      );
    }
    const parent = branchMap.get(current.parentId);
    if (!parent) {
      throw new AiaoRxError(
        `Branch history is corrupt: branch '${current.id}' references missing parent '${current.parentId}'`
      );
    }
    visited.add(parent.id);
    path.push(parent);
    current = parent;
  }
  return path;
};

/**
 * 算出树上两个节点之间的切换路径
 *
 * @param options - 起点分支、目标分支、两侧当前变更 id，以及**全量**分支集合
 * @returns 按执行顺序排好的步骤；两侧停在同一个变更 id 时为空数组
 * @throws {@link AiaoRxError} 父链成环或指向不存在的分支时（经 {@link find_branch_path_to_root}）
 *
 * @remarks
 * 规则四条：
 *
 * 1. 两个节点有共同祖先时，路径是「当前节点 → 共同祖先 → 目标节点」
 * 2. 没有共同祖先时，路径是「当前节点 → 根 → 目标节点」
 * 3. 路径里每个节点都要算出自己那一段的变更区间，即 `fromChangeId → toChangeId`
 * 4. `changeId` 在每条分支上都递增，所以**逆向还原**的那些步骤 `fromChangeId > toChangeId`，
 *    正向应用的则相反——方向由这两个数的大小关系表达，步骤上没有第二个方向字段
 *
 * 有两处**提前返回**会跳过父链遍历——变更 id 相同时返回空步骤，同分支不同变更 id 时返回
 * 单步——因此本函数不是父链完整性的检查点，理由见 {@link find_branch_path_to_root}。
 *
 * @internal
 */
export const find_switch_branch_step = (options: FindBranchPathOptions): SwitchBranchStep[] => {
  const { branches, currentBranch, nextBranch } = options;

  // 如果分支没有自己的变更记录，使用 fromChangeId 作为当前状态
  // 否则使用该分支的最大 changeId
  const currentChangeId = options.currentChangeId ?? forkPointOf(currentBranch);
  const nextChangeId = options.nextChangeId ?? forkPointOf(nextBranch);

  // 任意分支只要变更 id 相同，都无需切换数据
  if (currentChangeId === nextChangeId) {
    return [];
  }

  // 如果是同一个分支但变更 id 不同，直接在当前分支上移动
  if (currentBranch.id === nextBranch.id) {
    return [
      {
        branch: currentBranch,
        fromChangeId: currentChangeId,
        toChangeId: nextChangeId
      }
    ];
  }

  // 构建分支映射表
  const branchMap = new Map<string, AiaoRxBranch>();
  for (const branch of branches) {
    branchMap.set(branch.id, branch);
  }

  // 获取当前分支和目标分支到根的路径
  const currentPath = find_branch_path_to_root(currentBranch, branchMap);
  const nextPath = find_branch_path_to_root(nextBranch, branchMap);

  // 找到最近的共同祖先
  let commonAncestor: AiaoRxBranch | null = null;
  let commonAncestorIndex = -1;

  for (let i = 0; i < currentPath.length; i++) {
    const idx = nextPath.findIndex(b => b.id === currentPath[i].id);
    if (idx !== -1) {
      commonAncestor = currentPath[i];
      commonAncestorIndex = i;
      break;
    }
  }

  const steps: SwitchBranchStep[] = [];

  if (commonAncestor) {
    // 从当前分支回退到共同祖先
    for (let i = 0; i < commonAncestorIndex; i++) {
      const branch = currentPath[i];
      const fromId = i === 0 ? currentChangeId : forkPointOf(currentPath[i - 1]);
      const toId = forkPointOf(branch);

      // 只有当需要实际变更时才添加步骤
      if (fromId !== toId) {
        steps.push({
          branch,
          fromChangeId: fromId,
          toChangeId: toId
        });
      }
    }

    // 在共同祖先上可能也需要移动
    const ancestorIndexInNext = nextPath.findIndex(b => b.id === commonAncestor!.id);

    if (ancestorIndexInNext === 0) {
      // 共同祖先就是目标分支，需要移动到目标 changeId
      const ancestorFromId =
        commonAncestorIndex === 0 ? currentChangeId : forkPointOf(currentPath[commonAncestorIndex - 1]);
      const ancestorToId = nextChangeId;

      if (ancestorFromId !== ancestorToId) {
        steps.push({
          branch: commonAncestor,
          fromChangeId: ancestorFromId,
          toChangeId: ancestorToId
        });
      }
    } else if (ancestorIndexInNext > 0) {
      // 需要从当前位置移动到目标分支的 fromChangeId
      const ancestorFromId =
        commonAncestorIndex === 0 ? currentChangeId : forkPointOf(currentPath[commonAncestorIndex - 1]);
      const ancestorToId = forkPointOf(nextPath[ancestorIndexInNext - 1]);

      if (ancestorFromId !== ancestorToId) {
        steps.push({
          branch: commonAncestor,
          fromChangeId: ancestorFromId,
          toChangeId: ancestorToId
        });
      }
    }

    // 从共同祖先前进到目标分支
    const forwardPath = nextPath.slice(0, ancestorIndexInNext).reverse();

    for (let i = 0; i < forwardPath.length; i++) {
      const branch = forwardPath[i];
      const fromId = forkPointOf(branch);
      const toId = i === forwardPath.length - 1 ? nextChangeId : forkPointOf(forwardPath[i + 1]);

      // 只有当需要实际变更时才添加步骤
      if (fromId !== toId) {
        steps.push({
          branch,
          fromChangeId: fromId,
          toChangeId: toId
        });
      }
    }
  } else {
    // 没有共同祖先，回退到当前分支的根，然后前进到目标分支
    // 1. 回退当前分支的所有节点到根
    for (let i = 0; i < currentPath.length; i++) {
      const branch = currentPath[i];
      const fromId = i === 0 ? currentChangeId : forkPointOf(currentPath[i - 1]);
      const toId = forkPointOf(branch);

      if (fromId !== toId) {
        steps.push({
          branch,
          fromChangeId: fromId,
          toChangeId: toId
        });
      }
    }

    // 2. 将当前树的根节点回退到 0
    const currentRoot = currentPath[currentPath.length - 1];
    const currentRootFromId = forkPointOf(currentRoot);

    if (currentRootFromId !== 0) {
      steps.push({
        branch: currentRoot,
        fromChangeId: currentRootFromId,
        toChangeId: 0
      });
    }

    // 3. 从目标树的根节点开始前进到目标分支
    const nextRoot = nextPath[nextPath.length - 1];
    const nextRootTargetId = nextPath.length > 1 ? forkPointOf(nextPath[nextPath.length - 2]) : nextChangeId;

    if (nextRootTargetId !== 0) {
      steps.push({
        branch: nextRoot,
        fromChangeId: 0,
        toChangeId: nextRootTargetId
      });
    }

    // 4. 前进目标树的所有子节点
    const forwardPath = nextPath.slice(0, nextPath.length - 1).reverse();
    for (let i = 0; i < forwardPath.length; i++) {
      const branch = forwardPath[i];
      const fromId = forkPointOf(branch);
      const toId = i === forwardPath.length - 1 ? nextChangeId : forkPointOf(forwardPath[i + 1]);

      if (fromId !== toId) {
        steps.push({
          branch,
          fromChangeId: fromId,
          toChangeId: toId
        });
      }
    }
  }

  return steps;
};
