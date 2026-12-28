import type { IAiaoRxChange } from '../system/system.interface.js';

/**
 * 冲突信息
 *
 * 当本地未同步的变更与远程变更针对同一实体时产生冲突
 */
export interface Conflict {
  /**
   * 实体键：`${namespace}:${entity}:${entityId}`
   */
  entityKey: string;

  /**
   * 本地变更；{@link Conflict.removedWith} 给出时，可能是别的行的
   */
  local: IAiaoRxChange;

  /**
   * 远程变更；{@link Conflict.removedWith} 给出时，可能是别的行的
   */
  remote: IAiaoRxChange;

  /**
   * 共同祖先数据（用于三方合并，可选）
   */
  base?: Record<string, unknown>;

  /**
   * 给出时，这一行已经删掉了；值是留不住的那个父行的实体键，写法同 {@link Conflict.entityKey}
   *
   * @remarks
   * 一边删了父行、另一边往里面放了东西，父行本来会留下。它的唯一值已经给了别的记录时留不住，外键又是 `CASCADE` 的，
   * 里面的也跟着删掉。留不住的父行报一条，值就是它自己的 `entityKey`；被带走的每行各报一条，本机没推送的、别人新放进去的都有。
   *
   * 撞在一起的是父行的删除与放进去的那条变更：谁删的父行，`local` 或 `remote` 就是那条删除，另一侧是放进去的。
   * 父行自己两边都改过的，照旧是它自己的两条。所以两侧记的不一定是 `entityKey` 这一行，是哪一行读变更上的
   * `entity` 与 `entityId`。
   */
  removedWith?: string;
}

/**
 * 冲突解决结果
 *
 * @remarks
 * **运行时能自动应用的只有 `KEEP_LOCAL` 与 `KEEP_REMOTE`。**
 *
 * 返回 `MERGE` 或 `DEFER` 时，`pull` 会派发 {@link ConflictPendingEvent} 交出待处理的
 * 冲突清单，然后**整轮抛错回滚** —— 本地不落库、水位线不推进。这不是缺陷兜底而是刻意的
 * fail-closed：水位线是单调游标，跳过一条变更去推进它，那条变更就永久丢失，
 * 而引擎没有逐实体的挂起冲突存储来接住它。
 *
 * 因此 `PullResult.conflictsDeferred` 在成功返回的结果里恒为 `0`。
 *
 * 想做三方合并或交互式选择，正确的用法是：拿到 {@link ConflictPendingEvent} 后在应用侧
 * 完成合并、把结果作为一次普通的本地写入，再重新 `pull()`，此时解决器返回
 * `KEEP_LOCAL` / `KEEP_REMOTE` 即可收敛。
 */
export type ConflictResolution =
  | { type: 'KEEP_LOCAL' } // 保留本地版本
  | { type: 'KEEP_REMOTE' } // 保留远程版本
  | { type: 'MERGE'; merged: Record<string, unknown> } // 合并后的数据；运行时不自动应用，见上
  | { type: 'DEFER' }; // 延迟处理（交给用户）；运行时不自动应用，见上

/**
 * 冲突解决器接口
 *
 * 可自定义实现。注意运行时能自动应用的解决结果只有 `KEEP_LOCAL` 与 `KEEP_REMOTE`，
 * 返回 `MERGE` / `DEFER` 会让本轮拉取整体回滚，详见 {@link ConflictResolution}。
 *
 * 通过 {@link PullOptions.conflictResolver} 或 {@link PullRepositoryOptions.conflictResolver}
 * 传入，传了就整行按它的结果取舍；不传时逐个字段合并，两边都改过的字段才比谁后改。
 *
 * @example 交互式选择（返回值仍须落在两种可应用结果上）
 * ```typescript
 * class MyResolver implements ConflictResolver {
 *   async resolve(conflict: Conflict): Promise<ConflictResolution> {
 *     const keepLocal = await showConflictDialog(conflict);
 *     return { type: keepLocal ? 'KEEP_LOCAL' : 'KEEP_REMOTE' };
 *   }
 * }
 * ```
 */
export interface ConflictResolver {
  /**
   * 解决单个冲突
   *
   * @param conflict - 冲突信息
   * @returns 冲突解决结果
   */
  resolve(conflict: Conflict): Promise<ConflictResolution>;

  /**
   * 批量解决冲突（可选优化）
   *
   * 默认实现会逐个调用 resolve()
   *
   * @param conflicts - 冲突列表
   * @returns 解决结果列表
   */
  resolveAll?(conflicts: Conflict[]): Promise<ConflictResolution[]>;
}
