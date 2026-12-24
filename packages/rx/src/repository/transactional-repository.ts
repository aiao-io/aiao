import type { EntityType } from '../entity/entity.interface.js';
import { assertMountedTableSet } from '../entity/worktree-table-set-guard.js';
import type { AiaoRxAdapterLocalBase } from '../rx-adapter.js';
import { getEntityStatus } from '../rx-utils.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';

const OPERATIONS = [
  'get',
  'findOne',
  'find',
  'findAll',
  'findByRowIds',
  'count',
  'create',
  'update',
  'remove',
  'findDescendants',
  'countDescendants',
  'findAncestors',
  'countAncestors'
] as const;
const WRITES = new Set<string>(['create', 'update', 'remove']);
const checkpoints = new WeakMap<TransactionExecutor, Map<object, (committed: boolean) => void>>();

/** 在适配器仍占着事务队列时结算公开仓库改过的实体状态。 */
export function settleRepositoryTransaction(executor: TransactionExecutor, committed: boolean): void {
  const states = checkpoints.get(executor);
  checkpoints.delete(executor);
  for (const settle of states?.values() ?? []) settle(committed);
}

const checkpointEntity = (executor: TransactionExecutor, entity: object): void => {
  const states = checkpoints.get(executor) ?? new Map<object, (committed: boolean) => void>();
  checkpoints.set(executor, states);
  if (!states.has(entity)) states.set(entity, getEntityStatus(entity).checkpoint());
};

/**
 * 让公开仓库的 SQL 生成、来源校验和实体回填共用一个事务；执行器仓库保持原样。
 *
 * @remarks
 * 操作是读是写在这里就定了，不看它最后发出什么语句：写操作开写事务，其余开只读事务，不去抢写锁。
 *
 * @param adapter - 公开仓库所属的适配器
 * @param EntityType - 仓库的实体类型
 * @param repository - 尚未包装的公开仓库
 * @returns 包装后的原仓库
 */
export function transactionalRepository<T extends EntityType, R extends object>(
  adapter: Pick<AiaoRxAdapterLocalBase, 'rx' | 'runInTransaction' | 'runInReadTransaction'>,
  EntityType: T,
  repository: R
): R {
  for (const operation of OPERATIONS) {
    if (typeof Reflect.get(repository, operation) !== 'function') continue;
    const call = (executor: TransactionExecutor, args: unknown[]): Promise<unknown> => {
      const scoped = executor.getRepository(EntityType);
      const method = Reflect.get(scoped, operation) as (...params: unknown[]) => Promise<unknown>;
      return method.apply(scoped, args);
    };
    const read = (...args: unknown[]) => adapter.runInReadTransaction(async executor => call(executor, args));
    const write = (...args: unknown[]) =>
      adapter.runInTransaction(async executor => {
        assertMountedTableSet(adapter.rx, [args[0] as object]);
        checkpointEntity(executor, args[0] as object);
        return call(executor, args);
      }, false);
    Reflect.set(repository, operation, WRITES.has(operation) ? write : read);
  }
  return repository;
}
