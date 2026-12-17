import { AiaoRx, getEntityMetadata, SyncType, WorktreeTableSet } from '@aiao/rx';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { runTreeSiblingUniqueSuite, type TreeUniqueSuiteFactory } from '@aiao/rx-test/tree-unique';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

/**
 * 树形实体「同级唯一」契约（RXT-010 / RXT-016）的 PGlite runner。
 *
 * @remarks
 * 与 sqlite 侧的 runner 同一口径 —— 唯一约束由建表 DDL 承担，
 * 两处 DDL 生成实现（sqlite-core 与 PGlite）必须给出同样的行为。
 */
const ADAPTER_NAME = 'pglite';

const factory: TreeUniqueSuiteFactory = {
  name: ADAPTER_NAME,
  createDatabase: async ({ dbName, entities }) => {
    let adapter: AiaoRxAdapterPGlite | undefined;
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
    });
    // 树实体的 `TreeRepository` 由 `@aiao/rx-plugin-tree` 注册，不装插件 `init()` 直接抛。
    rx.use(aiaoRxPluginTree);
    rx.adapter(ADAPTER_NAME, async database => {
      adapter = new AiaoRxAdapterPGlite(database, { store: 'memory' });
      return adapter;
    });
    await rx.connect(ADAPTER_NAME);

    return {
      rx,
      countRows: async entity => {
        if (!adapter) throw new Error('adapter is not created yet');
        const table = getTableNameByMetadata(getEntityMetadata(entity), WorktreeTableSet.MAIN);
        const result = (await adapter.query(`SELECT COUNT(*)::int AS count FROM ${table}`)) as {
          rows: ReadonlyArray<{ count: number }>;
        };
        return result.rows[0].count;
      },
      dispose: async () => {
        await rx.disconnectAll().catch(() => undefined);
      }
    };
  }
};

runTreeSiblingUniqueSuite({ factory });
