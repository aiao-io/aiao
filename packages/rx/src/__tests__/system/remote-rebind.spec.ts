import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from '../../entity/entity-manager.js';
import { AiaoRxMigration } from '../../system/migration.js';
import { hasRemoteRebind, recordRemoteRebind, RX_REMOTE_REBIND_NAME } from '../../system/remote-rebind.js';
import type { TransactionExecutor } from '../../transaction/transaction-executor.interface.js';

/** 只有一张 `rx_migration` 的库，只认按名字找 */
const database = (...names: string[]) => {
  const rows = names.map(name => ({ name }));
  const create = vi.fn(async (record: AiaoRxMigration) => void rows.push(record));
  const find = async ({ where }: { where: { rules: { value: string }[] } }) =>
    rows.filter(({ name }) => name === where.rules[0].value);
  const executor = { getRepository: () => ({ find, create }) } as unknown as TransactionExecutor;
  const entityManager = {
    instantiate: () => Object.create(AiaoRxMigration.prototype) as AiaoRxMigration
  } as unknown as EntityManager;
  return { executor, entityManager, create, names: () => rows.map(({ name }) => name) };
};

describe('改绑水位', () => {
  // 落盘的名字：改一个字符，既有库就忘了自己改绑过
  it('名字是冻结的常量', () => {
    expect(RX_REMOTE_REBIND_NAME).toBe('__rx_remote_rebind__');
  });

  it('没改绑过的库读不到；同表的迁移与身份绑定不算', async () => {
    expect(await hasRemoteRebind(database('0001-init', '__rx_identity_claim__').executor)).toBe(false);
  });

  it('记一次就读得到，再记不多写', async () => {
    const { executor, entityManager, create, names } = database('0001-init');
    await recordRemoteRebind(executor, entityManager);
    await recordRemoteRebind(executor, entityManager);
    expect(await hasRemoteRebind(executor)).toBe(true);
    expect(names()).toEqual(['0001-init', RX_REMOTE_REBIND_NAME]);
    expect(create.mock.calls[0][0].executedAt).toBeInstanceOf(Date);
  });
});
