/**
 * @fileoverview 改绑水位：这个库的拉取进度清零过，远端日志从头重拉，早就有的行会以新建的样子再来一遍。
 *
 * @remarks
 * 平常一条新建只会拉到一次，工作树据此判断：拉到新建、本地却已经有，只能是别的分支带过来的，对当前分支是新的。
 * `rebindRemoteBackend()` 之后不再成立，而重拉的几页与平常拉取长得一样，中间还可能隔着重启，所以要在库里留下一行。
 *
 * 借 `rx_migration` 的一行记录，不另开表、不升系统 schema，与身份绑定、能力认领同一类「这个库上发生过什么」。
 * 写下就不删：重拉到哪里算完只有拉取知道，而留着它只是让工作树多要一份证据，不会把早就有的行当成新增。
 */

import type { EntityManager } from '../entity/entity-manager.js';
import type { TransactionExecutor } from '../transaction/transaction-executor.interface.js';
import { AiaoRxMigration } from './migration.js';

/**
 * 改绑水位行的名字
 *
 * @remarks
 * 双下划线包裹是为了不与用户迁移名相撞。**一旦发布就不能改**：改了等于既有库忘记自己改绑过。
 */
export const RX_REMOTE_REBIND_NAME = '__rx_remote_rebind__' as const;

/**
 * 这个库的拉取进度有没有因为改绑清零过
 *
 * @param executor - 当前事务的执行器
 * @returns 改绑过为 `true`
 */
export const hasRemoteRebind = async (executor: TransactionExecutor): Promise<boolean> => {
  const [record] = await executor.getRepository(AiaoRxMigration).find({
    where: { combinator: 'and', rules: [{ field: 'name', operator: '=', value: RX_REMOTE_REBIND_NAME }] },
    limit: 1
  });
  return record !== undefined;
};

/**
 * 记下这个库改绑过；已经记过就不再写
 *
 * @param executor - 清零拉取进度的那笔事务的执行器，两者同生共死
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 */
export const recordRemoteRebind = async (
  executor: TransactionExecutor,
  entityManager: EntityManager
): Promise<void> => {
  if (await hasRemoteRebind(executor)) return;
  const record = entityManager.instantiate(AiaoRxMigration);
  record.name = RX_REMOTE_REBIND_NAME;
  record.executedAt = new Date();
  await executor.getRepository(AiaoRxMigration).create(record);
};
