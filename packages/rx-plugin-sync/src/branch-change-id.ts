/**
 * @fileoverview 分支分叉点（`rx_branch.fromChangeId`）的本地 / 远端 id 空间翻译
 *
 * `AiaoRxChange.id` 是**每端各自**的自增主键：同一条变更在本地是 17、在远端可能是 9042。
 * 两者的对应关系只由 `AiaoRxChange.remoteId` 记录（push 成功后回填，pull 落库时写入）——
 * `lastPushedChangeId` / `lastPullRemoteChangeId` 分列两个字段也正是因为这一点。
 *
 * `fromChangeId` 是一个 change id，因此跨端传输时**必须翻译**。原样透传的后果是静默的：
 * 落到对端后被 `switch-branch-actions` / `find-switch-branch-step` / `merge-branch`
 * 当本端 id 消费，分叉点变成一个碰巧存在的无关变更，切换与合并应用错误的变更区间。
 */

import { type IRepository, AiaoRxChange, AiaoRxError, LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';

/** 本模块只依赖 change 仓库的 `find`，用最小接口收窄，便于在事务 executor 上复用。 */
type ChangeFinder = Pick<IRepository<typeof AiaoRxChange>, 'find'>;

const findOneChange = async (
  repository: ChangeFinder,
  field: 'id' | 'remoteId',
  value: number
): Promise<InstanceType<typeof AiaoRxChange> | undefined> => {
  const rows = await repository.find({
    where: { combinator: 'and', rules: [{ field, operator: '=', value }] },
    limit: 1
  });
  return rows[0];
};

/**
 * 本地分叉点 → 远端 change id。
 *
 * @param repository - 本地 `AiaoRxChange` 仓库
 * @param localFromChangeId - 本地分支的 `fromChangeId`
 * @returns 远端 id；分叉点或它之前还有没推的，或者这条父分支上远端一条都没收下过，返回 `null`
 * @throws AiaoRxError 本地压根不存在这条变更 —— 这是分支表与变更表已经不一致，不能猜
 *
 * @remarks
 * 返回 `null` 表示「远端此刻确实不知道这个分叉点」，而不是「分叉点在根」。调用方要据此
 * 决定是否在实体变更推送完成后重推一次分支，见 {@link pushBranch}。
 *
 * 被拒的变更、本机自己退回的那一步（{@link LOCAL_ONLY_REMOTE_ID}）远端永远不会有：在远端看来，从那里分出去
 * 就是从它前面收下的那一条分出去。发空的话，别的设备会当成从根上分出去的，父分支上收下的改动一条都看不到。
 */
export const toRemoteFromChangeId = async (
  repository: ChangeFinder,
  localFromChangeId: number
): Promise<number | null> => {
  const change = await findOneChange(repository, 'id', localFromChangeId);
  if (!change) {
    throw new AiaoRxError(
      `分支分叉点翻译失败：本地不存在 AiaoRxChange id=${localFromChangeId}，分支表与变更表已不一致`
    );
  }
  if (!isAbsentOnRemote(change)) return change.remoteId ?? null;
  const accepted = await findLastBefore(repository, change, [
    { field: 'remoteId', operator: '>', value: LOCAL_ONLY_REMOTE_ID }
  ]);
  const pending = await findLastBefore(repository, change, [
    { field: 'remoteId', operator: '=', value: null },
    { field: 'rejectedAt', operator: '=', value: null },
    { field: 'revertChangeId', operator: '=', value: null }
  ]);
  return accepted && accepted.id > (pending?.id ?? 0) ? accepted.remoteId! : null;
};

/** 远端没有、以后也不会有的变更 */
const isAbsentOnRemote = ({ remoteId, rejectedAt }: AiaoRxChange): boolean =>
  remoteId === LOCAL_ONLY_REMOTE_ID || rejectedAt != null;

/** 同一条分支上，在它之前、符合条件的最后一条 */
const findLastBefore = async (
  repository: ChangeFinder,
  { id, branchId }: AiaoRxChange,
  rules: readonly object[]
): Promise<AiaoRxChange | undefined> => {
  const [last] = await repository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'id', operator: '<', value: id },
        ...rules
      ]
    },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  } as never);
  return last;
};

/**
 * 远端分叉点 → 本地 change id。
 *
 * @param repository - 本地 `AiaoRxChange` 仓库（事务内请传 executor 作用域的那一份）
 * @param remoteFromChangeId - 远端分支行上的 `fromChangeId`
 * @returns 本地 id；对应的变更尚未拉到本地，或给的是 {@link LOCAL_ONLY_REMOTE_ID}（远端没有这样的变更）时返回 `null`
 *
 * @remarks
 * 返回 `null` 时**不可**退化成 `null`/`0` 写进本地分支行：`find-switch-branch-step` 会把它
 * 当「分叉于根」处理，切换分支时应用的区间从第一条变更起算。调用方应跳过该分支，
 * 等分叉点变更拉到本地后的下一轮再建。
 */
export const toLocalFromChangeId = async (
  repository: ChangeFinder,
  remoteFromChangeId: number
): Promise<number | null> => {
  if (remoteFromChangeId === LOCAL_ONLY_REMOTE_ID) return null;
  const change = await findOneChange(repository, 'remoteId', remoteFromChangeId);
  return change?.id ?? null;
};
