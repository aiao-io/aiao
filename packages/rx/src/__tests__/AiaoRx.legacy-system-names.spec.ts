/**
 * @fileoverview 旧名系统对象升级钩子在 `connect()` 里的位置。
 *
 * @remarks
 * `@aiao/rxdb` 时代的库里系统表叫 `rxdb_*`、迁移表行名带 `__rxdb_` 前缀。新版本用现名问「迁移表存在吗」
 * 得到「不存在」就会走建新库的分支，旧库里的数据于是看不见——所以适配器的
 * `upgradeLegacySystemNames()` 必须排在 `isTableExisted(AiaoRxMigration)` **之前**。
 * 这里只测接缝（顺序与失败传播）；各后端怎么改名由各适配器自己的 spec 与共享套件负责。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../AiaoRx.js';
import { SyncType } from '../entity/metadata-options.interface.js';
import { AiaoRxMigration } from '../system/migration.js';
import { createMockAdapter, type MockLocalAdapter } from './fixtures/test-db-setup.js';

const databases = new Set<AiaoRx>();
let databaseSequence = 0;

const createDatabase = (): { database: AiaoRx; adapter: MockLocalAdapter } => {
  databaseSequence += 1;
  const database = new AiaoRx({
    dbName: `rx-legacy-names-${databaseSequence}`,
    entities: [],
    sync: { local: { adapter: 'local' }, type: SyncType.None }
  });
  const adapter = createMockAdapter(database);
  database.adapter('local', () => adapter);
  databases.add(database);
  return { database, adapter };
};

afterEach(async () => {
  const pending = Array.from(databases);
  databases.clear();
  try {
    await Promise.all(pending.map(database => database.disconnectAll()));
  } finally {
    vi.restoreAllMocks();
  }
});

describe('旧名系统对象升级钩子', () => {
  it('排在读迁移表之前，每次本地连接恰好调用一次', async () => {
    const { database, adapter } = createDatabase();
    const order: string[] = [];
    vi.spyOn(adapter, 'upgradeLegacySystemNames').mockImplementation(async () => {
      order.push('upgradeLegacySystemNames');
    });
    adapter.isTableExisted.mockImplementation(async entityType => {
      if (entityType === AiaoRxMigration) order.push('isTableExisted(AiaoRxMigration)');
      return false;
    });
    database.init();

    await database.connect('local');

    expect(order.slice(0, 2)).toEqual(['upgradeLegacySystemNames', 'isTableExisted(AiaoRxMigration)']);
    expect(order.filter(name => name === 'upgradeLegacySystemNames')).toHaveLength(1);
  });

  it('钩子失败时 connect 拒绝，且既不读迁移表也不建表', async () => {
    const { database, adapter } = createDatabase();
    const failure = new Error('legacy upgrade conflict');
    vi.spyOn(adapter, 'upgradeLegacySystemNames').mockRejectedValue(failure);
    database.init();

    await expect(database.connect('local')).rejects.toBe(failure);

    expect(adapter.isTableExisted).not.toHaveBeenCalled();
    expect(adapter.createTables).not.toHaveBeenCalled();
  });
});
