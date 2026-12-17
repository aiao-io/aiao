import { AiaoRx, getEntityMetadata, SyncType, WorktreeTableSet } from '@aiao/rx';
import { get_table_name_by_metadata, quote_sql_identifier } from '@aiao/rx-adapter-sqlite-core';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { runTreeSiblingUniqueSuite, type TreeUniqueSuiteFactory } from '@aiao/rx-test/tree-unique';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

/**
 * 树形实体「同级唯一」契约（RXT-010 / RXT-016）的 SQLite runner。
 *
 * @remarks
 * sqlite / wa-sqlite / sqliteai / sqlite-wasm 共用 `AiaoRxAdapterSqliteBase` 与
 * sqlite-core 的建表 SQL，这里覆盖共享实现；PGlite 侧另有同名 runner，
 * 两套 DDL 生成实现必须给出同样的行为。
 */
const ADAPTER_NAME = 'sqlite-wasm';

const factory: TreeUniqueSuiteFactory = {
  name: ADAPTER_NAME,
  createDatabase: async ({ dbName, entities }) => {
    let adapter: AiaoRxAdapterSqlite | undefined;
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
    });
    // 树实体的 `TreeRepository` 由 `@aiao/rx-plugin-tree` 注册，不装插件 `init()` 直接抛。
    rx.use(aiaoRxPluginTree);
    rx.adapter(ADAPTER_NAME, async database => {
      adapter = new AiaoRxAdapterSqlite(database, { vfs: 'memory', batchTimeout: 1, wasmUrl: sqliteWasmUrl });
      return adapter;
    });
    await rx.connect(ADAPTER_NAME);

    return {
      rx,
      countRows: async entity => {
        if (!adapter) throw new Error('adapter is not created yet');
        const table = quote_sql_identifier(
          get_table_name_by_metadata(getEntityMetadata(entity), WorktreeTableSet.MAIN)
        );
        const result = await adapter.query(`SELECT COUNT(*) AS count FROM ${table};`);
        return Number(result.results[0].rows[0][0]);
      },
      dispose: async () => {
        await rx.disconnectAll().catch(() => undefined);
      }
    };
  }
};

runTreeSiblingUniqueSuite({ factory });
