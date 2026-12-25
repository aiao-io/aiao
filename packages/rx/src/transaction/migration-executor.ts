import { AiaoRxError } from '../AiaoRxError.js';
import type { MigrationExecutor, TransactionExecutor } from './transaction-executor.interface.js';

/**
 * 给用不了 `ensureSchema` 的场合：类型上仍是迁移的执行器，调用时报错说明原因。
 *
 * @param executor - 本次事务的执行器；返回的是同一个对象，按对象标识判断是不是同一个事务的代码不受影响
 * @param reason - 为什么用不了
 *
 * @internal
 */
export const withoutEnsureSchema = (executor: TransactionExecutor, reason: string): MigrationExecutor =>
  Object.assign(executor, { ensureSchema: () => Promise.reject(new AiaoRxError(reason)) });
