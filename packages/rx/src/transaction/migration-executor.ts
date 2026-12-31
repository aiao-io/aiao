import { AiaoRxError } from '../AiaoRxError.js';
import type { MigrationExecutor, TransactionExecutor } from './transaction-executor.interface.js';

/**
 * 给改不了表结构的场合：类型上仍是迁移的执行器，调用 `addColumn`、`dropColumn`、`ensureSchema` 时报错说明原因。
 *
 * @param executor - 本次事务的执行器；返回的是同一个对象，按对象标识判断是不是同一个事务的代码不受影响
 * @param reason - 为什么用不了；接在方法名后面
 *
 * @internal
 */
export const withoutSchemaChanges = (executor: TransactionExecutor, reason: string): MigrationExecutor => {
  const refuse = (method: string) => () => Promise.reject(new AiaoRxError(`${method} ${reason}`));
  return Object.assign(executor, {
    addColumn: refuse('addColumn'),
    dropColumn: refuse('dropColumn'),
    ensureSchema: refuse('ensureSchema')
  });
};
