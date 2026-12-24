import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import { get_persistent_db_file_name, type TransactionFun } from '@aiao/rx-adapter-sqlite-core';
import type { AdapterFactory, DeviceStorageHarness } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { queryCountOf, registerQueryCount, type EncryptedAdapterFactory } from '@aiao/rx-test/encrypted';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqliteOfficial.js';
import { createSqliteClient } from '../create_sqlite_client.js';
import type { SqliteOptions } from '../sqlite-official.interface.js';

class QueryCountingSqliteOfficialAdapter extends AiaoRxAdapterSqlite {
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

const workers = new WeakMap<AiaoRx, Worker>();

const terminateWorker = (rx: AiaoRx): void => {
  const worker = workers.get(rx);
  if (!worker) return;
  workers.delete(rx);
  worker.terminate();
};

/** 非持久档的连法：主线程内存库。 */
const memoryAdapterOptions = (): SqliteOptions => ({ batchTimeout: 1 });

/** 快照库用的 Worker：断开不会替调用方终止它们，测试文件在用例之间统一收掉。 */
const worktreeWorkers = new Set<Worker>();

/**
 * 给只读检出位的快照实例造适配器（US-313）：与本工厂非持久档同一份连法，每个实例一个独立的内存库。
 *
 * @param db - 快照实例
 * @returns 快照库的适配器
 *
 * @remarks
 * 内存档：快照的读写与封印跟存储档位无关。持久档要一个快照库一个专用 Worker（OPFS 只在 Worker 里开），
 * 整套检出位用例都那么建的话，浏览器内存涨到约四倍，见 {@link createSqliteOfficialPersistentWorktreeAdapter}。
 */
export const createSqliteOfficialWorktreeAdapter = (db: AiaoRx): AiaoRxAdapterSqlite =>
  new AiaoRxAdapterSqlite(db, memoryAdapterOptions());

/**
 * 给只读检出位的快照实例造持久档适配器（US-313）：与本工厂持久档同一份连法（专用 Worker 里的 OPFS），
 * 每个快照实例一个 Worker、一个库文件。
 *
 * @param db - 快照实例
 * @returns 快照库的适配器
 *
 * @remarks
 * 只给「持久归属的检出位放开之后原样再打开」那条用例用（`createDatabaseWithPersistentSnapshots`）。
 * Worker 由 {@link terminateSqliteOfficialWorktreeWorkers} 收掉。
 */
export const createSqliteOfficialPersistentWorktreeAdapter = (db: AiaoRx): AiaoRxAdapterSqlite => {
  const worker = new Worker(new URL('./sqlite-official-test.worker', import.meta.url), {
    type: 'module',
    name: `${db.config.dbName}-worktree-worker`
  });
  worktreeWorkers.add(worker);
  return new AiaoRxAdapterSqlite(db, {
    batchTimeout: 1,
    opfs: true,
    opfsFallback: 'throw',
    worker: true,
    workerInstance: worker
  });
};

/** 终止 {@link createSqliteOfficialPersistentWorktreeAdapter} 建过的全部 Worker；在快照实例都断开之后调用。 */
export const terminateSqliteOfficialWorktreeWorkers = (): void => {
  for (const worker of worktreeWorkers) worker.terminate();
  worktreeWorkers.clear();
};

/**
 * 直接看 OPFS 根目录下有没有这个库的库文件（不经适配器，不建文件）。
 *
 * @param db - 实例
 * @returns 库文件在时为 `true`
 */
const opfsDatabaseFilePresent = async (db: AiaoRx): Promise<boolean> => {
  const root = await navigator.storage.getDirectory();
  const file = get_persistent_db_file_name(db.config.dbName).slice(1);
  return root.getFileHandle(file).then(
    () => true,
    (error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotFoundError') return false;
      throw error;
    }
  );
};

/** 本机存储共享套件的持久档（US-042 / US-243）：与持久快照库同一份连法，一个实例一个专用 Worker 里的 OPFS 库文件 */
const deviceStorage: DeviceStorageHarness = {
  adapterName: 'sqlite',
  createAdapter: createSqliteOfficialPersistentWorktreeAdapter,
  storagePresent: opfsDatabaseFilePresent,
  release: terminateSqliteOfficialWorktreeWorkers
};

export const sqliteOfficialFactory: AdapterFactory = {
  name: 'sqlite',
  deviceStorage,

  async createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T> {
    return (await createSqliteOfficialAdapter(options)) as T;
  },

  async createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T> {
    return (await createSqliteClient(dbName, { ...(options as SqliteOptions) })) as T;
  },

  cleanupAdapter(adapter): void {
    terminateWorker(adapter.rx);
  }
};

async function createSqliteOfficialAdapter(
  options?: Record<string, unknown>
): Promise<QueryCountingSqliteOfficialAdapter> {
  const rawOptions = (options ?? {}) as {
    entities?: EntityType[];
    /** 本库所属的作用域（US-039） */
    access?: { readonly scope: string };
    persistent?: boolean;
    plugins?: readonly Plugin[];
    remoteAdapter?: string;
  };
  const entities = (rawOptions.entities ?? []).slice();
  const persistent = rawOptions.persistent === true;
  const plugins = rawOptions.plugins ?? [];
  const dbName = `sqlite-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities,
    ...(rawOptions.access === undefined ? {} : { access: rawOptions.access }),
    sync: {
      local: { adapter: 'sqlite' },
      // 捕获侧一致性调用点要传 remote：清单里的 QueryCache 实体要求**库级** sync 两侧齐全，
      // 缺一侧 `EntityManager.init()` 直接抛。不传就整个不出现这个键，既有调用方零变化。
      ...(rawOptions.remoteAdapter === undefined ? {} : { remote: { adapter: rawOptions.remoteAdapter } }),
      type: SyncType.None
    }
  });
  try {
    let countingAdapter: QueryCountingSqliteOfficialAdapter | undefined;
    rx.adapter('sqlite', async db => {
      terminateWorker(db);
      const worker =
        persistent ?
          new Worker(new URL('./sqlite-official-test.worker', import.meta.url), {
            type: 'module',
            name: `${dbName}-worker`
          })
        : undefined;
      if (worker) workers.set(db, worker);
      countingAdapter = new QueryCountingSqliteOfficialAdapter(db, {
        ...memoryAdapterOptions(),
        ...(worker ? { opfs: true, opfsFallback: 'throw' as const, worker: true, workerInstance: worker } : {})
      });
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
    await rx.getAdapter('sqlite');
    await rx.connect('sqlite');
    return countingAdapter!;
  } catch (error) {
    terminateWorker(rx);
    throw error;
  }
}

export const sqliteOfficialEncryptedFactory: EncryptedAdapterFactory = {
  name: 'sqlite',
  getQueryCount: queryCountOf,
  createAdapter: async options => {
    const adapter = await createSqliteOfficialAdapter(options);
    return registerQueryCount(adapter, () => adapter.queryCount);
  }
};
