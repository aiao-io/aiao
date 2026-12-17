import { ACTIVE_BRANCH_KEY, type AiaoRx } from '@aiao/rx';
import { quote_sql_identifier } from '@aiao/rx-adapter-sqlite-core';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { SqliteGraphRepository } from '../sqlite/SqliteGraphRepository.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

export const create_graph_test_adapter = (rx: AiaoRx): AiaoRxAdapterWaSqlite =>
  new AiaoRxAdapterWaSqlite(rx, {
    vfs: 'MemoryAsyncVFS',
    async: true,
    worker: false,
    wasmPath: asyncWasmPath,
    batchTimeout: 1,
    repositories: {
      GraphRepository: SqliteGraphRepository
    }
  });

export const cleanup_db = async (adapter: AiaoRxAdapterWaSqlite) => {
  adapter.rx.entityManager.cleanAllCache();
  adapter.cleanAllCache();

  await adapter.transaction(async tx => {
    await tx.execute('PRAGMA defer_foreign_keys = ON;');

    const tableNameResult = await tx.execute(`SELECT name FROM sqlite_master WHERE type='table';`);
    for (let i = 0; i < tableNameResult.results[0].rows.length; i++) {
      const tableName = tableNameResult.results[0].rows[i][0] as string;
      if (tableName.startsWith('sqlite_')) {
        continue;
      }
      // 物理表名可以含双引号（如 `order"line`），必须按标识符转义后再拼
      await tx.execute(`DELETE FROM ${quote_sql_identifier(tableName)};`);
    }

    try {
      // 两列同进同出：写 `activated` 就必须写 `activeKey`，否则这一行退出
      // 「至多一个 active」的唯一约束管辖，而且不报任何错。
      await tx.execute(
        `INSERT INTO "rx$rx_branch" (id,activated,activeKey,fromChangeId,local,remote) VALUES ('main',1,'${ACTIVE_BRANCH_KEY}',NULL,1,0);`
      );
    } catch {
      //
    }
  }, false);

  adapter.rx.entityManager.cleanAllCache();
  adapter.cleanAllCache();
};
