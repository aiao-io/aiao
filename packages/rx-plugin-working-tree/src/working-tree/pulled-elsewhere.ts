/**
 * @fileoverview 哪些仓库是别的分支拉得更靠前的：它们的行里可能已经有这条分支还没拉的内容。
 *
 * @remarks
 * 拉来的内容不进变更日志，切分支时撤不掉，会跟着带到另一条分支（epic-006「拉来的内容切分支后带过去」）。带过来的行不在
 * 这条分支的 HEAD 与条目里，所以「写之前的本地行就是 HEAD 加条目」在这里不成立：行里已经是新值，拿它当旧值，`discard()` 就退不回去。
 * 这条分支自己再拉到那些变更时，只有远端日志还记着旧值。
 */

import type { TransactionExecutor } from '@aiao/rx';
import { AiaoRxSync, repositoryKey } from '@aiao/rx';

/**
 * 别的分支拉得比 `branchId` 更靠前的仓库
 *
 * @param executor - 业务写所在的事务；拉取进度在业务写之后才推进，这里读到的是这一页之前的
 * @param branchId - 当前分支
 * @returns 仓库键，见 `repositoryKey`
 */
export const repositoriesPulledFurtherElsewhere = async (
  executor: TransactionExecutor,
  branchId: string
): Promise<ReadonlySet<string>> => {
  const records = await executor.getRepository(AiaoRxSync).find({
    where: { combinator: 'and', rules: [{ field: 'lastPullRemoteChangeId', operator: '>', value: 0 }] }
  });
  const own = new Map(
    records.filter(record => record.branchId === branchId).map(record => [repositoryKey(record), record])
  );
  const further = records.filter(
    record => (record.lastPullRemoteChangeId ?? 0) > (own.get(repositoryKey(record))?.lastPullRemoteChangeId ?? 0)
  );
  return new Set(further.map(record => repositoryKey(record)));
};
