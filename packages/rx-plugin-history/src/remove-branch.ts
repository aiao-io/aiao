import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  type LocalAiaoRxBranchRepository,
  type LocalAiaoRxChangeRepository,
  MAIN_BRANCH_ID,
  WorktreeBranchHeldError
} from '@aiao/rx';
import { VersionManager } from './VersionManager.js';

/**
 * 移除一个分支
 * @param version
 * @param branchId
 *
 * @remarks
 * 「查子分支 → 查 change → 删」整段必须在一个事务窗口内完成。
 * 拆开之后，检查与删除之间新建的子分支会漏判，留下 `parentId` 指向不存在分支的孤儿，
 * 而孤儿又会被切分支时的「父节点缺失即当作到根」静默吞掉，损坏无声。
 *
 * 事务体内一律用 `executor.getRepository(...)`：绑在适配器上的仓库会重新入队，
 * 排在自己这个事务后面（队列并发度 1），永久挂起。
 */
export const remove_branch = async (version: VersionManager, branchId: string) => {
  const { adapter } = await version.getLocalRepositories();
  // 检查是否为主分支
  if (branchId === MAIN_BRANCH_ID) {
    throw new AiaoRxError(`Cannot remove main branch`);
  }

  // 校验失败**返回**而不是就地抛出：抛出会被适配器的事务包装层裹成适配器错误类型
  // （`AiaoRxAdapterSqliteError` 等），调用方拿到的异常身份就跟着实现细节变了。
  // 校验失败时本事务一行都没写，回不回滚无所谓，留到事务外抛更稳。
  const rejection = await adapter.transaction(async executor => {
    const branchRepository = executor.getRepository(AiaoRxBranch) as unknown as LocalAiaoRxBranchRepository;
    const changeRepository = executor.getRepository(AiaoRxChange) as unknown as LocalAiaoRxChangeRepository;

    // 检查分支是否存在
    const branch = (
      await branchRepository.find({
        where: {
          combinator: 'and',
          rules: [{ field: 'id', operator: '=', value: branchId }]
        },
        limit: 1
      })
    )[0];

    if (!branch) {
      return `Branch '${branchId}' not found`;
    }

    // 检查分支是否为激活状态
    if (branch.activated) {
      return `Cannot remove active branch '${branchId}'. Switch to another branch first.`;
    }

    // 被可写检出位持有的分支不能删（git：`Cannot delete branch … checked out at …`）：它的 `activated` 为假，
    // 但检出位里没提交的改动就是这条分支的变更行，删了就一起没了，挂在那套表上的实例也读不出当前分支（US-314 B2.1）
    const held = WorktreeBranchHeldError.heldBy(branchId, branch.activeKey);
    if (held) {
      return held;
    }

    // 检查是否有子分支依赖于该分支
    //
    // 必须直接查 `parentId`：拿「父分支有哪些 change、子分支的 fromChangeId 是否落在其中」
    // 反推拓扑有两个漏洞 —— 父分支一条 change 都没有时整段检查被跳过；子分支的 fromChangeId
    // 指向的 change 若已被清理也会漏判。两者都留下 `parentId` 指向不存在分支的孤儿。
    const childBranches = await branchRepository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'parentId', operator: '=', value: branchId },
          { field: 'id', operator: '!=', value: branchId }
        ]
      },
      limit: 1
    });
    if (childBranches?.length) {
      return `Cannot remove branch '${branchId}' because it has child branches`;
    }

    const branchChanges = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'branchId', operator: '=', value: branchId }]
      }
    });
    // 贡献方挂在这条分支名下的行清在**这一个**事务里，且排在分支行自己被删之前：
    // 分处两个事务的话，中间失败留下的是一条「分支没了、贡献行还在」的残留，而那些行按 id
    // 挂靠——同名重建出来的新分支会逐字命中它们，带着上一条分支的 HEAD 与未提交条目出生。
    //
    // 串行而非 `Promise.all`，与 `create_branch` 同理：`executor` 是一条并发度为 1 的队列，
    // 并行发起只会让删除顺序取决于各贡献方内部 await 的排布，出问题时复现不出来。
    for (const contribution of version.rx.systemContributions) {
      await contribution.removeBranchRows({ executor, branchId });
    }

    await executor.removeMany([...branchChanges, branch]);
    return undefined;
  });

  if (rejection) {
    throw typeof rejection === 'string' ? new AiaoRxError(rejection) : rejection;
  }
};
