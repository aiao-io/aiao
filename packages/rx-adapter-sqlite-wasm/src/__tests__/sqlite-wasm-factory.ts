import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import type { TransactionFun } from '@aiao/rx-adapter-sqlite-core';
import type { AdapterFactory, DeviceStorageHarness } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { queryCountOf, registerQueryCount, type EncryptedAdapterFactory } from '@aiao/rx-test/encrypted';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import { createSqliteClient } from '../create_sqlite_client.js';
import type { SqliteOptions } from '../sqlite.interface.js';

class QueryCountingSqliteWasmAdapter extends AiaoRxAdapterSqlite {
  queryCount = 0;

  override transaction<T extends TransactionFun>(fun: T, transactionLog = true): Promise<Awaited<ReturnType<T>>> {
    return super.transaction(this.#counted(fun), transactionLog) as Promise<Awaited<ReturnType<T>>>;
  }

  override runInReadTransaction<T extends TransactionFun>(fun: T): Promise<Awaited<ReturnType<T>>> {
    return super.runInReadTransaction(this.#counted(fun)) as Promise<Awaited<ReturnType<T>>>;
  }

  #counted(fun: TransactionFun): TransactionFun {
    return async executor => {
      const execute = executor.execute.bind(executor);
      executor.execute = (...args) => {
        this.queryCount++;
        return execute(...args);
      };
      return fun(executor);
    };
  }
}

/** 非持久档的连法：内存库。 */
const memoryAdapterOptions = (): SqliteOptions => ({ vfs: 'memory', batchTimeout: 1, wasmUrl: sqliteWasmUrl });

/** 持久档的连法：主线程 IndexedDB。 */
const persistentAdapterOptions = (): SqliteOptions => ({ vfs: 'idb', batchTimeout: 1, wasmUrl: sqliteWasmAsyncUrl });

/**
 * 给只读检出位的快照实例造适配器（US-313）：与本工厂持久档同一份连法，按快照实例的库名各占一个 IndexedDB 库。
 *
 * @param db - 快照实例
 * @returns 快照库的适配器
 *
 * @remarks
 * 持久档而不是内存：持久归属的检出位放开之后要能原样再打开，`close()` / `prune()` 删的也要是真存储。
 */
export const createSqliteWasmWorktreeAdapter = (db: AiaoRx): AiaoRxAdapterSqlite =>
  new AiaoRxAdapterSqlite(db, persistentAdapterOptions());

/** 本机存储共享套件的持久档（US-042 / US-243）：与快照库同一份连法，每个库一个 IndexedDB 库 `<库名>.sqlite.db` */
const deviceStorage: DeviceStorageHarness = {
  adapterName: 'sqlite-wasm',
  createAdapter: createSqliteWasmWorktreeAdapter,
  storagePresent: async db => (await indexedDB.databases()).some(info => info.name === `${db.config.dbName}.sqlite.db`)
};

export const sqliteWasmFactory: AdapterFactory = {
  name: 'sqlite-wasm',
  deviceStorage,

  async createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T> {
    return (await createSqliteWasmAdapter(options)) as T;
  },

  async createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T> {
    return (await createSqliteClient(dbName, {
      vfs: 'memory',
      wasmUrl: sqliteWasmUrl,
      ...(options as SqliteOptions)
    })) as T;
  }
};

async function createSqliteWasmAdapter(options?: Record<string, unknown>) {
  const rawOptions = (options ?? {}) as {
    entities?: EntityType[];
    /** 本库所属的作用域（US-039） */
    access?: { readonly scope: string };
    persistent?: boolean;
    plugins?: readonly Plugin[];
    remoteAdapter?: string;
    dbName?: string;
  };
  const entities = (rawOptions.entities ?? []).slice();
  const persistent = rawOptions.persistent === true;
  const plugins = rawOptions.plugins ?? [];
  // 跨断开重开的验收（既有库升级）需要同一库名重连；默认仍是随机名，既有调用方零变化
  const dbName =
    typeof rawOptions.dbName === 'string' ?
      rawOptions.dbName
    : `sw-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities,
    ...(rawOptions.access === undefined ? {} : { access: rawOptions.access }),
    sync: {
      local: { adapter: 'sqlite-wasm' },
      // 捕获侧一致性调用点要传 remote：清单里的 QueryCache 实体要求**库级** sync 两侧齐全，
      // 缺一侧 `EntityManager.init()` 直接抛。不传就整个不出现这个键，既有调用方零变化。
      ...(rawOptions.remoteAdapter === undefined ? {} : { remote: { adapter: rawOptions.remoteAdapter } }),
      type: SyncType.None
    }
  });

  let countingAdapter: QueryCountingSqliteWasmAdapter | undefined;
  rx.adapter('sqlite-wasm', async db => {
    countingAdapter = new QueryCountingSqliteWasmAdapter(
      db,
      persistent ? persistentAdapterOptions() : memoryAdapterOptions()
    );
    return countingAdapter;
  });

  // 共享套件（undo/redo、版本分支、系统表迁移）直接读 `adapter.rx.versionManager`，
  // 而历史子系统自 US-025 阶段 C 起住在插件里。`AdapterFactory` 的契约把「装好插件」
  // 算成工厂的职责（见 `@aiao/rx-adapter-sqlite-core/testing`），所以登记在这里。
  rx.use(aiaoRxPluginHistory);

  // 其余插件**由调用点传进来**，不在这里无条件装：本工厂被二十来个共享套件复用，
  // 无条件装上工作树插件等于给每一个都多建 10 张系统表。默认空数组 ⇒ 既有调用方零变化。
  //
  // 工作树插件也刻意不静态 import：`src/testing.ts` 用 `import.meta.glob` 把本文件挂在已发布的
  // `./testing` 子路径上，静态 import 一个只在 spec 里用的 devDependency
  // （`@aiao/rx-plugin-working-tree`）就等于把它塞进那条发布链。收函数则只有 spec 认识它，
  // 而 spec 不进发布物。
  //
  // 两者都必须排在 `connect()` 之前：贡献系统能力的插件晚于 `init()` 注册会被核心当场拒绝
  // （系统表随建表一次建出，那时已经来不及），而 `connect()` 的第一步就是 `init()`。
  for (const plugin of plugins) rx.use(plugin);
  await rx.getAdapter('sqlite-wasm');
  await rx.connect('sqlite-wasm');
  if (!countingAdapter) throw new Error('sqlite-wasm adapter factory did not create an adapter');
  return countingAdapter;
}

export const sqliteWasmEncryptedFactory: EncryptedAdapterFactory = {
  name: 'sqlite-wasm',
  getQueryCount: queryCountOf,
  createAdapter: async options => {
    const adapter = await createSqliteWasmAdapter(options);
    return registerQueryCount(adapter, () => adapter.queryCount);
  }
};
