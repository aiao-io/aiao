import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxSync,
  declareTrustedWrite,
  getAiaoRxChangeKey,
  isDurabilityLostError,
  MergeBranchOptions,
  MergeBranchResult,
  settleCommitted,
  SwitchVersionActions,
  TrustedWriteIntent,
  type TransactionExecutor
} from '@aiao/rx';
import { logs_every_cascade } from './logged-cascades.js';
import { remove_branch } from './remove-branch.js';
import { get_switch_version_actions, type BranchChangeReader } from './switch-branch-actions.js';
import type { ChangeInTableSet } from './table-set-scope.js';
import { VersionManager } from './VersionManager.js';

/**
 * 「合并进自己」的报错；合并与合并预览说同一句。
 *
 * @param branchId - 源分支
 * @returns 要抛的错误
 *
 * @internal
 */
export const merge_into_itself_error = (branchId: string): AiaoRxError =>
  new AiaoRxError(`Cannot merge branch '${branchId}' into itself`);

/**
 * 「分支不存在」的报错；合并、合并预览与分支对比说同一句。
 *
 * @param branchId - 分支
 * @returns 要抛的错误
 *
 * @internal
 */
export const branch_not_found_error = (branchId: string): AiaoRxError =>
  new AiaoRxError(`Branch '${branchId}' not found`);

/**
 * 读源分支分叉以来的有效变更：自有、未回滚、`id > fromChangeId`，按 id 升序。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param sourceBranch - 源分支行
 * @param inTableSet - 只留落在目标那套表里的变更，缺省全留；见 `table_set_scope`
 * @returns 合并要搬的那一批变更
 *
 * @remarks
 * 合并与合并预览取的必须是同一批：预览多算或少算一条，`merged` 就对不上真实合并。
 *
 * 挂在可写检出位上合并时，源分支里不进影子表集的实体（QueryCache 同步的实体）落不进这套表：照写会改主检出位的表、
 * 记在主检出位的分支名下（US-314 B2.1），所以在这里一并滤掉，`merged` 也只数真正落下的。
 *
 * @internal
 */
export const find_source_changes = async (
  changeRepository: BranchChangeReader,
  sourceBranch: AiaoRxBranch,
  inTableSet: ChangeInTableSet = () => true
): Promise<AiaoRxChange[]> => {
  const changes = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: sourceBranch.id },
        { field: 'revertChangeId', operator: '=', value: null },
        ...(sourceBranch.fromChangeId != null ?
          [{ field: 'id' as const, operator: '>' as const, value: sourceBranch.fromChangeId }]
        : [])
      ]
    },
    orderBy: [{ field: 'id', sort: 'asc' }]
  });
  return changes.filter(change => inTableSet(change.namespace, change.entity));
};

/**
 * 把源分支的变更压缩成合并要落的最小操作集：折叠后滤掉源分支里先建后删的实体。
 *
 * @param sourceChanges - {@link find_source_changes} 的结果
 * @returns 压缩合并写进目标分支的操作
 *
 * @remarks
 * 幽灵删除（在源分支内创建后又删除的实体）对目标分支无净贡献：留着它会在目标分支上删一行本不存在的数据。
 * 判据是该实体本批（按 change id）的第一条操作是 INSERT，即本批开始时它不存在；第一条是 DELETE / UPDATE
 * 的实体在批前就存在，批内删掉重建再删，终态仍是对它的删除，必须保留。删后重建、终态存在的，
 * 由同批的 INSERT（upsert）覆盖成新行，不另删。
 * 合并与合并预览共用这一份，预览的条目因此就是压缩合并真正落的那些。
 *
 * @internal
 */
export const squash_source_changes = (sourceChanges: AiaoRxChange[]): SwitchVersionActions => {
  const actions = get_switch_version_actions(sourceChanges, true);
  const created = createdInSource(sourceChanges);
  for (const key of [...actions.deletes.keys()]) {
    if (created.has(key) || actions.inserts.has(key)) actions.deletes.delete(key);
  }
  return actions;
};

/** 本批第一条操作是 INSERT 的实体键：它们在本批开始时不存在 */
const createdInSource = (sourceChanges: readonly AiaoRxChange[]): Set<string> => {
  const firstTypes = new Map<string, AiaoRxChange['type']>();
  for (const change of [...sourceChanges].sort((a, b) => a.id - b.id)) {
    const key = getAiaoRxChangeKey(change);
    if (!firstTypes.has(key)) firstTypes.set(key, change.type);
  }
  return new Set([...firstTypes].filter(([, type]) => type === 'INSERT').map(([key]) => key));
};

/**
 * 压缩合并的这一批，级联改动记齐了没有。
 *
 * @param executor - 合并的事务
 * @param sourceBranch - 源分支行
 * @param targetBranchId - 目标分支
 * @param changes - 要合进去的变更
 * @returns 目标还停在分叉的那一刻、源分支上也没有不记日志的改动时才为 `true`
 *
 * @remarks
 * 源分支的日志说的是分叉那一刻的数据怎么变。目标在分叉之后自己改过的，下级可能已经挂到别处，
 * 源分支里没写的列不能照分叉时的值算。撤销掉的也算改过：它带动的下级可能还留着。
 */
const logsEveryCascadeInto = async (
  executor: TransactionExecutor,
  sourceBranch: AiaoRxBranch,
  targetBranchId: string,
  changes: readonly AiaoRxChange[]
): Promise<boolean> => {
  if (changes.length < 2 || sourceBranch.parentId !== targetBranchId) return false;
  const forkedAt = sourceBranch.fromChangeId ?? 0;
  const changeRepository = executor.getRepository(AiaoRxChange);
  const diverged = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: targetBranchId },
        { field: 'id', operator: '>', value: forkedAt }
      ]
    },
    limit: 1
  });
  if (diverged.length > 0) return false;
  return logs_every_cascade(
    { changeRepository, syncRepository: executor.getRepository(AiaoRxSync) },
    { changes, ranges: [{ branchId: sourceBranch.id, fromId: forkedAt + 1, stray: 'undone' }] }
  );
};

/**
 * 合并分支
 *
 * 将源分支的变更合并到当前激活分支（目标分支）。
 *
 * 支持两种策略：
 * - `squash`（默认）：将源分支所有变更压缩为最小操作集后应用，过滤幽灵操作（源分支内
 *   INSERT 后又 DELETE 的实体不会影响目标分支）
 * - `normal`：逐条应用源分支变更，每条变更在目标分支产生独立的变更记录，不过滤幽灵操作
 *
 * 合并后可选删除源分支。
 *
 * @param version - VersionManager 实例
 * @param sourceBranchId - 源分支 ID
 * @param currentBranchId - 当前激活分支 ID（由调用方提供，避免重复查询）
 * @param options - 合并选项
 * @param inTableSet - 只合落在目标那套表里的变更，缺省全合；见 {@link find_source_changes}
 * @param onApplied - 变更合进目标分支之后跑一次。合进去了但没落盘时也跑，随后才抛错；没有变更要合时不跑
 * @returns 合并结果
 */
export const merge_branch = async (
  version: VersionManager,
  sourceBranchId: string,
  currentBranchId: string,
  options?: MergeBranchOptions,
  inTableSet?: ChangeInTableSet,
  onApplied: () => void = () => undefined
): Promise<MergeBranchResult> => {
  const strategy = options?.strategy ?? 'squash';
  const deleteSource = options?.deleteSource ?? false;

  const { branchRepository, changeRepository, adapter } = await version.getLocalRepositories();
  const expectedTableSetSuffix = adapter.tableSet.suffix;

  /**
   * 合并计划是在事务外读出的；真正写入前必须确认实例仍落在同一套表、同一条持有分支。
   * 否则换挂窗口会把源分支的变更写进另一套表，并把历史记到错误分支。
   */
  const assertMergeTarget = async (executor: TransactionExecutor): Promise<void> => {
    if (executor.tableSet.suffix !== expectedTableSetSuffix) {
      throw new AiaoRxError('计算合并增量期间表集已改变，请重新发起合并');
    }
    const [heldBranch] = await executor.getRepository(AiaoRxBranch).find({
      where: executor.tableSet.heldBranchWhere,
      limit: 1
    });
    if ((heldBranch?.id ?? null) !== currentBranchId) {
      throw new AiaoRxError('计算合并增量期间当前分支已改变，请重新发起合并');
    }
  };

  // 验证：源分支不能是目标分支
  if (sourceBranchId === currentBranchId) {
    throw merge_into_itself_error(sourceBranchId);
  }

  // 验证：源分支必须存在
  const sourceBranch = (
    await branchRepository.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'id', operator: '=', value: sourceBranchId }]
      },
      limit: 1
    })
  )[0];

  if (!sourceBranch) {
    throw branch_not_found_error(sourceBranchId);
  }

  // 查询源分支从 fromChangeId 之后的所有有效变更
  const sourceChanges = await find_source_changes(changeRepository, sourceBranch, inTableSet);

  /**
   * 删源分支：合并落库之后的收尾动作。
   *
   * 失败不上抛 —— 合并已经落库且触发器已生成目标分支的变更记录，把它判成整体失败会让
   * 调用方重试，normal 策略下就是二次合并。这里只如实返回删没删成与错误：没落盘的那一种是删成了的。
   */
  const doDeleteSource = async (): Promise<{ deleted: boolean; error?: Error }> => {
    if (!deleteSource) return { deleted: false };
    try {
      await remove_branch(version, sourceBranchId);
      return { deleted: true };
    } catch (error) {
      return {
        deleted: isDurabilityLostError(error),
        error: error instanceof Error ? error : new Error(String(error))
      };
    }
  };

  const toResult = (mergedCount: number, deleteResult: { deleted: boolean; error?: Error }): MergeBranchResult => ({
    merged: mergedCount,
    strategy,
    sourceDeleted: deleteResult.deleted,
    ...(deleteResult.error ? { sourceDeleteError: deleteResult.error } : {})
  });

  // 空分支：无变更需要合并
  if (sourceChanges.length === 0) {
    return toResult(0, await doDeleteSource());
  }

  let merged: number;

  if (strategy === 'normal') {
    // normal 策略：逐条应用源分支变更，每条变更在目标分支产生独立的变更记录。
    //
    // 整个循环必须在**一个**事务里：单次 mergeChanges 在适配器内部虽已是事务，
    // 但 N 次就是 N 个独立事务 —— 第 k 条失败时前 k-1 条已落库、触发器也已在目标分支
    // 生成对应 AiaoRxChange，留下「合了一半」的状态。
    //
    // 循环内必须调 `executor.mergeChanges` 而非 `adapter.mergeChanges`：持有 executor 才算
    // 在本事务内。旧写法靠适配器的环境态推断「已在事务中就复用」，那正是 C2 要拆掉的东西 ——
    // 翻转后它会从「复用当前事务」变成「重新排队」，排在自己身后直接自锁。
    const applying = adapter.transaction(async executor => {
      await assertMergeTarget(executor);
      for (const change of sourceChanges) {
        const singleActions: SwitchVersionActions = {
          deletes: new Map(),
          updates: new Map(),
          inserts: new Map()
        };
        const key = getAiaoRxChangeKey(change);
        if (change.type === 'INSERT') {
          singleActions.inserts.set(key, { patch: change.patch!, inversePatch: null });
        } else if (change.type === 'UPDATE') {
          singleActions.updates.set(key, { patch: change.patch!, inversePatch: change.inversePatch! });
        } else if (change.type === 'DELETE') {
          singleActions.deletes.set(key, { patch: null, inversePatch: change.inversePatch! });
        }
        // 声明写在循环体内：声明是取用即清除的，提到循环外只有第一条变更带得上身份。
        declareTrustedWrite(executor, {
          file: 'merge-branch.ts',
          symbol: 'merge_branch',
          intent: TrustedWriteIntent.merge_per_change
        });
        await executor.mergeChanges(singleActions, undefined, false);
      }
    });
    await settleCommitted(applying, onApplied);
    merged = sourceChanges.length;
  } else {
    // squash 策略：压缩为目标分支最终状态的最小操作集（已滤掉幽灵删除）
    const actions = squash_source_changes(sourceChanges);

    merged = actions.inserts.size + actions.updates.size + actions.deletes.size;

    if (merged === 0) {
      return toResult(0, await doDeleteSource());
    }

    // 应用变更到当前分支的实体表
    // disableTriggers=false：让数据库触发器自动生成目标分支的 AiaoRxChange 记录
    //
    // 压缩只有一次写，本来不需要事务。开事务是为了**拿到一个执行器当声明的作用域**：
    // 声明存在一个 WeakMap 里，每个作用域只存一条（`trusted-write-scope.ts`），而工作树的
    // `interceptMergeChanges()` 是排队拿到事务之后才取声明的（`capture-hook.ts`）。绑在
    // 适配器实例上时，两个并发的适配器级写会互相覆盖：先执行的取到后声明者的意图，
    // 后执行的取不到声明被当作未知入口拒绝（`__tests__/trusted-write-concurrency.spec.ts`）。
    // 执行器是「这一次写」独有的对象，于是并发与否都不会串台。
    //
    // 与逐条出口同一个符号、不同意图：登记表把它们分成两行，因为压缩与逐条的判定不同，
    // 合成一行会让其中一条策略失去登记。
    //
    // 第二个参数（transactionLog）显式传 false：这一层只借执行器当声明作用域，不该把合并记成
    // 一次事务化的历史条目。默认 true 会为本次事务启用一个 transactionId（SQLite 系后端按分支
    // 重建全部触发器，PGlite 设一个事务局部变量），写出的每条 change 行都盖上它，
    // `history-item-builder.ts` 的 `type = transactionId ? 'TRANSACTION' : first_change.type`
    // 随即把 squash 产生的多条 change 折叠成一条 `'TRANSACTION'`——undo 粒度从「按实体」
    // 变成「整次合并一起撤销」。传 false，历史记账与不包这层事务时一致（调用契约锁在
    // `__tests__/merge-branch.spec.ts`，分组结果锁在 pglite 的 `version/merge_branch.spec.ts`）。
    const applying = adapter.transaction(async executor => {
      await assertMergeTarget(executor);
      const includesCascades = await logsEveryCascadeInto(executor, sourceBranch, currentBranchId, sourceChanges);
      declareTrustedWrite(executor, {
        file: 'merge-branch.ts',
        symbol: 'merge_branch',
        intent: TrustedWriteIntent.merge_squash
      });
      await executor.mergeChanges({ ...actions, includesCascades }, undefined, false);
    }, false);
    await settleCommitted(applying, onApplied);
  }

  return toResult(merged, await doDeleteSource());
};
