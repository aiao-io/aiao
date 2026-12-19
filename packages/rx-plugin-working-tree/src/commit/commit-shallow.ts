/**
 * @fileoverview 浅边界的读写（US-329）。
 */

import type { EntityManager, TransactionExecutor } from '@aiao/rx';
import { CommitShallow } from './commit-shallow.entity.js';

/**
 * 读出全部浅边界提交的 id。
 *
 * @param executor - 事务执行器
 * @returns 浅边界提交的 id 集合；不是浅库时为空集合
 *
 * @remarks
 * 一次整表读：表里只有导入时登记的那几个边界提交，行数不随历史长度增长。
 */
export const readShallowCommitIds = async (executor: TransactionExecutor): Promise<ReadonlySet<string>> => {
  const rows = await executor
    .getRepository(CommitShallow)
    .find({ where: { combinator: 'and', rules: [] }, limit: Number.MAX_SAFE_INTEGER });
  return new Set(rows.map(row => row.id));
};

/**
 * 登记一批浅边界提交；已登记的跳过。
 *
 * @param executor - 写事务
 * @param entityManager - 造行用
 * @param commitIds - 父没有下载的提交
 * @param existing - 此刻已登记的集合
 */
export const addShallowCommits = async (
  executor: TransactionExecutor,
  entityManager: EntityManager,
  commitIds: readonly string[],
  existing: ReadonlySet<string>
): Promise<void> => {
  const rows = [...new Set(commitIds)]
    .filter(id => !existing.has(id))
    .map(id => {
      const row = entityManager.instantiate(CommitShallow);
      row.id = id;
      return row;
    });
  if (rows.length > 0) await executor.saveMany(rows);
};

/**
 * 删掉一批浅边界提交：它们的父已经补齐。
 *
 * @param executor - 写事务
 * @param commitIds - 要删的提交 id
 */
export const removeShallowCommits = async (
  executor: TransactionExecutor,
  commitIds: readonly string[]
): Promise<void> => {
  if (commitIds.length === 0) return;
  const rows = await executor.getRepository(CommitShallow).find({
    where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...commitIds] }] },
    limit: Number.MAX_SAFE_INTEGER
  });
  if (rows.length > 0) await executor.removeMany(rows);
};
