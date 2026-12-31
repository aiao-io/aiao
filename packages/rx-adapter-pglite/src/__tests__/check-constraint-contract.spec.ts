import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import {
  runCheckConstraintWriteBehaviorSuite,
  runConditionalUniqueWriteBehaviorSuite,
  runExclusionWriteBehaviorSuite,
  runUniqueWriteOrderSuite,
  type CheckConstraintSuiteFactory
} from '@aiao/rx-test/check-constraint';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

/**
 * 声明式存储约束（US-030：CHECK AC#1 / #2 / #8、条件唯一 AC#3、区间排他 AC#4 / #12 / #13 / #14）的 PGlite runner。
 *
 * @remarks
 * 与 sqlite 侧的 runner 同一口径——约束由建表 DDL 承担（区间排他在 PG 是 `EXCLUDE USING gist`），
 * 两处 DDL 生成实现（sqlite-core 与 PGlite）必须给出同样的行为与归一后的错误类。
 */
const factory: CheckConstraintSuiteFactory = {
  name: 'pglite',
  createDatabase: async ({ dbName, entities, history }) => {
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async database => {
      return new AiaoRxAdapterPGlite(database, { store: 'memory' });
    });
    // 区间排他的 AC#14 要走 undo / redo 与切分支重放
    if (history) rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
    return {
      rx,
      versionManager: history ? rx.versionManager : undefined,
      dispose: async () => {
        await rx.disconnectAll().catch(() => undefined);
      }
    };
  }
};

runCheckConstraintWriteBehaviorSuite({ factory });
runConditionalUniqueWriteBehaviorSuite({ factory });
runExclusionWriteBehaviorSuite({ factory });
runUniqueWriteOrderSuite({ factory });
