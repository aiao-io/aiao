import { AiaoRx, SyncType } from '@aiao/rx';
import {
  runBootstrapAtomicitySuite,
  runReadinessSuite,
  runTransactionIsolationSuite,
  type TransactionAdapterLike,
  type TransactionSuiteFactory
} from '@aiao/rx-test/transaction';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

/**
 * 事务契约套件（C1 就绪门 / C2 事务作用域 / C3 引导事务）的 PGlite runner。
 *
 * @remarks
 * 与 sqlite-wasm 的 runner 保持同一口径 —— 两个包覆盖仅有的两处 `transaction()` 实现。
 */
const ADAPTER_NAME = 'pglite';

const factory: TransactionSuiteFactory = {
  name: ADAPTER_NAME,
  noopSql: 'SELECT 1;',
  createDatabase: async ({ dbName, entities, migrations }) => {
    let adapter: AiaoRxAdapterPGlite | undefined;
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None },
      ...(migrations ? { migrations: [...migrations] } : {})
    });
    rx.adapter(ADAPTER_NAME, async database => {
      adapter = new AiaoRxAdapterPGlite(database, { store: 'memory' });
      return adapter;
    });

    return {
      rx,
      adapterName: ADAPTER_NAME,
      // 套件只消费 executor 的公共最小结构，不依赖 PGlite 扩展方法。
      adapter: () => {
        if (!adapter) throw new Error('adapter is not created yet; call rx.connect() first');
        return adapter as unknown as TransactionAdapterLike;
      },
      dispose: async () => {
        await rx.disconnectAll().catch(() => undefined);
      }
    };
  },
  createBootstrapProbe: async ({ dbName, entities }) => {
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
    });
    const adapter = new AiaoRxAdapterPGlite(rx, { store: 'memory' });
    await adapter.connect();
    return {
      createTables: (EntityTypes, initialEntities) => adapter.createTables(EntityTypes, initialEntities),
      tableExists: EntityType => adapter.isTableExisted(EntityType),
      dispose: () => adapter.disconnect()
    };
  }
};

runReadinessSuite({ factory });
runBootstrapAtomicitySuite({ factory });
runTransactionIsolationSuite({ factory });
