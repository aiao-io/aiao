/**
 * @fileoverview 工作树状态流推送的那一份（US-330）：`status()` 的摘要加上按实体的未提交条数。
 */

import type { TransactionExecutor } from '@aiao/rx';
import { getEntityMetadata, sqlStringLiteral } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { createColumnOf } from '../entity-column.js';
import { readWorkingTreeStatus, type WorkingTreeStatus } from './status.js';
import { WorkingTreeEntry } from './working-tree-entry.entity.js';

/**
 * 一个实体上的未提交条数。
 *
 * @public
 */
export interface WorkingTreeEntityCount {
  /** 实体命名空间 */
  readonly namespace: string;
  /** 实体名 */
  readonly entity: string;
  /** 这个实体上的未提交条目数 */
  readonly count: number;
}

/**
 * `workingTree.status$` 推送的工作树状态：`status()` 的全部字段，加按实体的分布。
 *
 * @public
 */
export interface WorkingTreeLiveStatus extends WorkingTreeStatus {
  /** 按实体的未提交条数，按命名空间、实体名升序；干净工作树为空数组 */
  readonly byEntity: readonly WorkingTreeEntityCount[];
}

const columnOf = createColumnOf<'branchId' | 'namespace' | 'entity'>('WorkingTreeEntry');

/**
 * 按实体数一条分支的未提交条目。
 *
 * @param tableRef - 工作树条目表的物理表引用
 * @param branchId - 分支
 * @returns SQL；三列依次是命名空间、实体名、条数
 */
export const buildWorkingTreeEntityCountsSql = (tableRef: string, branchId: string): string => {
  const metadata = getEntityMetadata(WorkingTreeEntry);
  const namespace = columnOf(metadata, 'namespace');
  const entity = columnOf(metadata, 'entity');
  return (
    `SELECT ${namespace}, ${entity}, COUNT(*) FROM ${tableRef} ` +
    `WHERE ${columnOf(metadata, 'branchId')} = ${sqlStringLiteral(branchId)} ` +
    `GROUP BY ${namespace}, ${entity} ORDER BY ${namespace}, ${entity}`
  );
};

/**
 * 读当前分支的工作树状态与按实体的分布，在调用方那一个事务里。
 *
 * @param executor - 事务执行器
 * @returns 见 {@link WorkingTreeLiveStatus}
 */
export const readWorkingTreeLiveStatus = async (executor: TransactionExecutor): Promise<WorkingTreeLiveStatus> => {
  const status = await readWorkingTreeStatus(executor);
  if (status.entryCount === 0) return { ...status, byEntity: [] };
  const { rows } = await executor.query(
    buildWorkingTreeEntityCountsSql(executor.tableRef(WorkingTreeEntry), status.branchId)
  );
  const byEntity = rows.map(([namespace, entity, count]) => ({
    namespace: String(namespace),
    entity: String(entity),
    count: Number(count)
  }));
  return { ...status, byEntity };
};

/**
 * 两份状态是不是同一份；状态流据此不重复推送。
 *
 * @param left - 上一份
 * @param right - 这一份
 * @returns 每个字段都相等为 `true`
 */
export const isSameWorkingTreeLiveStatus = (left: WorkingTreeLiveStatus, right: WorkingTreeLiveStatus): boolean =>
  isEqual(left, right);
