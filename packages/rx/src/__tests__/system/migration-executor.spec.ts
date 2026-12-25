/**
 * @fileoverview 迁移的执行器（US-045）：`ensureSchema` 只在打开旧库、跑应用迁移时可用，别处调用当场报错。
 */
import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from '../../entity/entity-manager.js';
import { AiaoRxAdapterLocalBase } from '../../rx-adapter.js';
import type { MigrationType } from '../../rx.interface.js';
import { runMigrations } from '../../system/migration-runner.js';
import type { MigrationExecutor, TransactionExecutor } from '../../transaction/transaction-executor.interface.js';

const executorOf = () => {
  const repository = { find: vi.fn(async () => []), create: vi.fn(async () => undefined) };
  return { id: 'tx', getRepository: () => repository } as unknown as TransactionExecutor;
};

const adapterOf = (executor: TransactionExecutor) =>
  ({
    bootstrapTransaction: (run: (executor: TransactionExecutor) => Promise<unknown>) => run(executor),
    isTableExisted: vi.fn(async () => true),
    createTables: vi.fn()
  }) as unknown as AiaoRxAdapterLocalBase;

const entityManager = { instantiate: () => ({}) } as unknown as EntityManager;

describe('迁移的执行器（US-045）', () => {
  it('没有覆写 upgradeEntityTables 的适配器：迁移照跑，调 ensureSchema 报不支持', async () => {
    const executor = executorOf();
    const adapter = adapterOf(executor);
    const upgrade = (migrate: (executor: MigrationExecutor) => Promise<void>) =>
      AiaoRxAdapterLocalBase.prototype.upgradeEntityTables.call(adapter, [], migrate);
    const received: TransactionExecutor[] = [];

    await upgrade(async given => void received.push(given));
    await expect(upgrade(given => given.ensureSchema([]))).rejects.toThrow('不支持 ensureSchema');

    // 同一个对象：按对象标识判断「是不是在本事务内」的代码不受影响
    expect(received).toEqual([executor]);
    expect(received[0]).toBe(executor);
  });

  it('系统迁移里没有 ensureSchema', async () => {
    const migration: MigrationType = {
      name: '__system__',
      up: executor => executor.ensureSchema([]),
      down: async () => undefined
    };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(runMigrations([migration], adapterOf(executorOf()), entityManager)).rejects.toThrow(
      'ensureSchema 只能在应用的 migrations 里用'
    );

    logged.mockRestore();
  });
});
