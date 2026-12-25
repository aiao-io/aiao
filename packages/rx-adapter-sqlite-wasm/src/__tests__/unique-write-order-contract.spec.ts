import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { runUniqueWriteOrderSuite, type CheckConstraintSuiteFactory } from '@aiao/rx-test/check-constraint';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

const ADAPTER_NAME = 'sqlite-wasm';

/**
 * 唯一约束重放次序的 sqlite-wasm runner。
 *
 * @remarks
 * 换手、拆索引与重建都在 sqlite-core 共享层，wa-sqlite 已经跑过同一套；三端应用用的是 sqlite-wasm 这个引擎，
 * 保存点里拆建索引与报错原文都随引擎走，所以这里再跑一遍。
 */
const factory: CheckConstraintSuiteFactory = {
  name: ADAPTER_NAME,
  createDatabase: async ({ dbName, entities, history }) => {
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
    });
    if (history) rx.use(aiaoRxPluginHistory);
    rx.adapter(
      ADAPTER_NAME,
      async database => new AiaoRxAdapterSqlite(database, { vfs: 'memory', batchTimeout: 1, wasmUrl: sqliteWasmUrl })
    );
    await rx.connect(ADAPTER_NAME);
    return {
      rx,
      versionManager: history ? rx.versionManager : undefined,
      dispose: async () => {
        await rx.disconnectAll();
      }
    };
  }
};

runUniqueWriteOrderSuite({ factory });
