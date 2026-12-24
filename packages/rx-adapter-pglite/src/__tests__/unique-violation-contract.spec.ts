import { AiaoRx, SyncType } from '@aiao/rx';
import { runUniqueViolationSuite, type UniqueViolationSuiteFactory } from '@aiao/rx-test/unique-violation';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

/**
 * 唯一冲突归一（US-105 AC#3 / #4 / #6 / #16）的 PGlite runner。
 *
 * @remarks
 * PG 按约束名报错、SQLite 按列名或索引名报错，同一份套件保证应用拿到的错误类、实体与字段相同。
 */
const factory: UniqueViolationSuiteFactory = {
  name: 'pglite',
  createDatabase: async ({ dbName, entities }) => {
    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities: [...entities],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async database => new AiaoRxAdapterPGlite(database, { store: 'memory' }));
    await rx.connect('pglite');
    return {
      rx,
      dispose: async () => {
        await rx.disconnectAll();
      }
    };
  }
};

runUniqueViolationSuite({ factory });
