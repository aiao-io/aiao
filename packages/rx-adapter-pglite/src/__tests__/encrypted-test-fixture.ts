/**
 * PGlite 共享测试夹具：加密套件用的适配器工厂与内存库转储器。
 *
 * @remarks
 * 方言改写、查询形状包装与整库转储三件事已经上移到发布入口 `../testing.js`——
 * Electron 那份桌面 PGlite 工厂要跑的是同一批套件，helper 留在 `__tests__` 里它就够不着，
 * 只能复制一份；复制出来的两份一旦漂移，「桌面与浏览器行为一致」这句话就失去机械保证。
 * 本文件因此只剩下 PGlite 浏览器档位**独有**的那部分：怎么造适配器。
 */
import { AiaoRx, SyncType, type EntityType, type TransactionFun } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import {
  queryCountOf,
  registerQueryCount,
  type EncryptedAdapterFactory,
  type EncryptedTestAdapter
} from '@aiao/rx-test/encrypted';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { dumpPGliteUserTables, wrapEncryptedQueryShape } from '../testing.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';

class QueryCountingPGliteAdapter extends AiaoRxAdapterPGlite {
  queryCount = 0;

  override transaction<T extends TransactionFun>(fun: T, transactionLog = true): Promise<Awaited<ReturnType<T>>> {
    return super.transaction<TransactionFun>(async executor => {
      const scoped = executor as PGliteTransactionExecutor;
      const query = scoped.queryRaw.bind(scoped);
      scoped.queryRaw = <R = Record<string, unknown>>(sql: string, bindings?: unknown[]) => {
        this.queryCount++;
        return query<R>(sql, bindings);
      };
      return fun(executor);
    }, transactionLog) as Promise<Awaited<ReturnType<T>>>;
  }
}

export const pgliteFactory: EncryptedAdapterFactory = {
  name: 'pglite',
  getQueryCount: queryCountOf,

  async createAdapter(options?: Record<string, unknown>): Promise<EncryptedTestAdapter> {
    const entities = ((options?.['entities'] as EntityType[]) ?? []).slice();
    const dbName = `pg-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const rx = new AiaoRx({
      dbName,
      context: { userId: 'userId' },
      entities,
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });

    let countingAdapter: QueryCountingPGliteAdapter | undefined;
    rx.adapter('pglite', async db => {
      countingAdapter = new QueryCountingPGliteAdapter(db, { store: 'memory' });
      return countingAdapter;
    }).init();

    // 加密契约套件（历史 / 撤销重做 / 分支）直接读 `adapter.rx.versionManager`，
    // 而历史子系统自 US-025 阶段 C 起住在插件里。`EncryptedAdapterFactory` 的契约把
    // 「装好插件」算成工厂的职责，所以登记在这里，且必须早于下面的 `connect()`
    // —— `connect()` 内部就会调 `init()`，届时插件才装上。
    rx.use(aiaoRxPluginHistory);

    await rx.getAdapter('pglite');
    await rx.connect('pglite');
    if (!countingAdapter) throw new Error('pglite adapter factory did not create an adapter');
    const adapter = countingAdapter;
    // 登记键必须是**交给套件的那个对象**（代理），读数函数闭包捕获内层带计数器的实例。
    const wrapped = wrapEncryptedQueryShape(adapter) as unknown as EncryptedTestAdapter;
    return registerQueryCount(wrapped, () => adapter.queryCount);
  }
};

/**
 * 测试中的 PGlite 使用内存存储。转储非系统 schema 中的所有用户表，
 * 覆盖实体行、`rx_change` 日志、缓存快照和 keyring。
 */
export async function readPGliteDatabaseFile(adapter: unknown): Promise<Uint8Array> {
  return dumpPGliteUserTables(adapter);
}
