/**
 * @fileoverview 公开写入口怎么把写入前置条件交给能力插件（US-333）。
 *
 * @remarks
 * 形状见 `capture/write-preconditions.ts`。本文件只负责三件事：判断调用方到底有没有表态、在开事务之前把这次要写的行
 * 算成 {@link WorkingTreePreconditionedWrite}、在业务写所在的事务里转交给捕获钩子。判据一个字都不在这里。
 */

import type { AiaoRx } from '../AiaoRx.js';
import { AiaoRxError } from '../AiaoRxError.js';
import type {
  WorkingTreePreconditionedWrite,
  WorkingTreeWriteOperation,
  WorkingTreeWritePreconditionCheck,
  WorkingTreeWritePreconditions
} from '../capture/write-preconditions.js';
import type { AiaoRxMutationsMap } from '../rx-adapter.js';
import { getEntityStatus } from '../rx-utils.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import type { EntityType } from './entity.interface.js';

/**
 * 调用方有没有提出任何前置条件
 *
 * @param preconditions - 写入口收到的前置条件
 * @returns 给了预期分支或至少一条基线时为 `true`；`undefined` 与 `{}` 同为不表态
 */
export const hasWritePreconditions = (
  preconditions: WorkingTreeWritePreconditions | undefined
): preconditions is WorkingTreeWritePreconditions =>
  preconditions !== undefined &&
  (preconditions.expectedBranch !== undefined || (preconditions.baselines?.size ?? 0) > 0);

/**
 * 一条写 → 交给插件核对的形状
 *
 * @param operation - 操作种类
 * @param entity - 被写的实体
 * @param values - 这次要写下去的字段
 * @param preconditions - 调用方的前置条件
 */
export const preconditionedWriteOf = (
  operation: WorkingTreeWriteOperation,
  entity: object,
  values: Readonly<Record<string, unknown>>,
  preconditions: WorkingTreeWritePreconditions
): WorkingTreePreconditionedWrite => ({
  operation,
  EntityType: entity.constructor as EntityType,
  entity,
  id: (entity as { id: WorkingTreePreconditionedWrite['id'] }).id,
  values,
  baseline: preconditions.baselines?.get(entity)
});

/** 批量写里某一桶的全部实体 */
const entitiesOf = (bucket: AiaoRxMutationsMap['create']): object[] => [...bucket.values()].flatMap(set => [...set]);

/**
 * 批量写 → 交给插件核对的行，按创建、更新、删除的顺序
 *
 * @param options - `mutations()` 的入参
 * @param preconditions - 调用方的前置条件
 *
 * @remarks
 * 更新的 `values` 取此刻的 patch：事务里的读会把落库值并进实体，到那时再取，与落库值相同的修改已经不在 patch 里。
 */
export const preconditionedWritesOfMutations = (
  options: AiaoRxMutationsMap,
  preconditions: WorkingTreeWritePreconditions
): WorkingTreePreconditionedWrite[] => [
  ...entitiesOf(options.create).map(entity => preconditionedWriteOf('create', entity, { ...entity }, preconditions)),
  ...entitiesOf(options.update).map(entity =>
    preconditionedWriteOf('update', entity, { ...getEntityStatus(entity).patch }, preconditions)
  ),
  ...entitiesOf(options.remove).map(entity => preconditionedWriteOf('delete', entity, {}, preconditions))
];

/**
 * 在开事务之前把前置条件与要写的行定格成一次核对
 *
 * @param preconditions - 调用方的前置条件
 * @param writesOf - 按前置条件算出这次要写的行；只在调用方表了态时调用
 * @returns 不表态时为 `undefined`，写路径随之与没有本功能时一致
 *
 * @remarks
 * 必须在开事务之前调：排队等事务的那段时间里，别处的写可能把落库值并进实体，到那时再算，`values` 就不是调用方提交的那一份。
 */
export const planWritePreconditions = (
  preconditions: WorkingTreeWritePreconditions | undefined,
  writesOf: (preconditions: WorkingTreeWritePreconditions) => readonly WorkingTreePreconditionedWrite[]
): WorkingTreeWritePreconditionCheck | undefined =>
  hasWritePreconditions(preconditions) ?
    { expectedBranch: preconditions.expectedBranch, writes: writesOf(preconditions) }
  : undefined;

/**
 * 在业务写所在的事务里核对前置条件
 *
 * @param rx - 发起写入的实例
 * @param executor - 业务写所在的事务
 * @param check - {@link planWritePreconditions} 定格的核对；`undefined` 时什么都不做
 * @throws {@link AiaoRxError} 提出了前置条件但这个库没有启用提交能力
 * @throws 能力插件的预期分支不符 / 记录基线已变错误；抛出即整笔回滚
 *
 * @remarks
 * 没启用提交能力时抛，不静默放行：调用方明确要求「只落在预期分支上」，放行等于假装核对过。
 */
export const assertWritePreconditionsIn = async (
  rx: AiaoRx,
  executor: TransactionExecutor,
  check: WorkingTreeWritePreconditionCheck | undefined
): Promise<void> => {
  if (!check) return;
  const hook = rx.workingTreeCaptureHook;
  if (!hook) {
    throw new AiaoRxError('写入前置条件需要启用提交能力：这个库没有工作树，预期分支与记录基线无从核对。');
  }
  await hook.assertWritePreconditions(executor, check);
};
