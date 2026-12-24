import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import type { TransactionFun } from '@aiao/rx-adapter-sqlite-core';
import type { AdapterFactory, DeviceStorageHarness } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { queryCountOf, registerQueryCount, type EncryptedAdapterFactory } from '@aiao/rx-test/encrypted';
import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { createSqliteClient } from '../create_sqlite_client.js';
import type { WaSqliteOptions } from '../sqlite.interface.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

class QueryCountingWaSqliteAdapter extends AiaoRxAdapterWaSqlite {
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

/** 非持久档的连法：内存 VFS、主线程。 */
const memoryAdapterOptions = (): WaSqliteOptions => ({
  vfs: 'MemoryAsyncVFS',
  async: true,
  worker: false,
  wasmPath: asyncWasmPath,
  batchTimeout: 1
});

/**
 * 给只读检出位的快照实例造适配器（US-313）：与本工厂持久档同一份连法（`IDBBatchAtomicVFS`），
 * 按快照实例的库名在 VFS 的共用库里各占一组记录。
 *
 * @param db - 快照实例
 * @returns 快照库的适配器
 *
 * @remarks
 * 持久档而不是内存：持久归属的检出位放开之后要能原样再打开，`close()` / `prune()` 删的也要是真存储。
 */
export const createWaSqliteWorktreeAdapter = (db: AiaoRx): AiaoRxAdapterWaSqlite =>
  new AiaoRxAdapterWaSqlite(db, { ...memoryAdapterOptions(), vfs: 'IDBBatchAtomicVFS' });

/**
 * 直接读 `IDBBatchAtomicVFS` 的共用库：metadata 里有没有这个库文件的路径（不经适配器，库不在时也不建）。
 *
 * @param db - 实例
 * @returns 有这个路径的记录时为 `true`
 */
const idbBatchAtomicPathStored = async (db: AiaoRx): Promise<boolean> => {
  const databases = await indexedDB.databases();
  if (!databases.some(info => info.name === 'IDBBatchAtomicVFS')) return false;
  const path = new URL(`${db.config.dbName}.sqlite`, 'file://').pathname;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('IDBBatchAtomicVFS');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const keys = request.result.transaction('metadata').objectStore('metadata').getAllKeys();
      keys.onsuccess = () => {
        request.result.close();
        resolve(keys.result.map(String).includes(path));
      };
      keys.onerror = () => reject(keys.error);
    };
  });
};

/** 本机存储共享套件的持久档（US-042 / US-243）：与快照库同一份连法，`IDBBatchAtomicVFS` 的共用库里各占一组记录 */
const deviceStorage: DeviceStorageHarness = {
  adapterName: 'wa-sqlite',
  createAdapter: createWaSqliteWorktreeAdapter,
  storagePresent: idbBatchAtomicPathStored
};

export const waSqliteFactory: AdapterFactory = {
  name: 'wa-sqlite',
  deviceStorage,

  async createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T> {
    return (await createWaSqliteAdapter(options)) as T;
  },

  async createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T> {
    return (await createSqliteClient(dbName, {
      vfs: 'MemoryAsyncVFS',
      async: true,
      worker: false,
      wasmPath: asyncWasmPath,
      ...(options as WaSqliteOptions)
    })) as T;
  }
};

/**
 * 建一个已连上的 wa-sqlite adapter，**返回真实类型**。
 *
 * 刻意不写成泛型：加密契约套件的 {@link EncryptedAdapterFactory} 要求返回
 * `EncryptedTestAdapter`，由这里的返回类型去做结构匹配 —— adapter 少实现一项能力
 * 会在**类型检查**时炸，而不是等某条用例跑到那一行（RXT-024）。
 */
async function createWaSqliteAdapter(options?: Record<string, unknown>) {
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
  const dbName = `wa-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities,
    ...(rawOptions.access === undefined ? {} : { access: rawOptions.access }),
    sync: {
      local: { adapter: 'wa-sqlite' },
      // 捕获侧一致性调用点要传 remote：清单里的 QueryCache 实体要求**库级** sync 两侧齐全，
      // 缺一侧 `EntityManager.init()` 直接抛。不传就整个不出现这个键，既有调用方零变化。
      ...(rawOptions.remoteAdapter === undefined ? {} : { remote: { adapter: rawOptions.remoteAdapter } }),
      type: SyncType.None
    }
  });

  let countingAdapter: QueryCountingWaSqliteAdapter | undefined;
  rx.adapter('wa-sqlite', async db => {
    countingAdapter = new QueryCountingWaSqliteAdapter(db, {
      ...memoryAdapterOptions(),
      vfs: persistent ? 'IDBBatchAtomicVFS' : 'MemoryAsyncVFS'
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
  await rx.getAdapter('wa-sqlite');
  await rx.connect('wa-sqlite');
  if (!countingAdapter) throw new Error('wa-sqlite adapter factory did not create an adapter');
  return countingAdapter;
}

/**
 * 加密契约套件专用的 factory。与 {@link waSqliteFactory} 分开声明，
 * 因为后者的 `createAdapter<T>` 泛型会把返回类型让给调用方，等于绕开能力检查。
 */
function createEncryptedFactory(name: string, persistent: boolean): EncryptedAdapterFactory {
  return {
    name,
    getQueryCount: queryCountOf,
    createAdapter: async options => {
      const adapter = await createWaSqliteAdapter({ ...options, persistent });
      return registerQueryCount(adapter, () => adapter.queryCount);
    }
  };
}

export const waSqliteEncryptedFactory = createEncryptedFactory('wa-sqlite', false);

/** 物理文件安全门禁专用：强制使用 IDBBatchAtomicVFS，禁止逻辑结果伪装落盘字节。 */
export const waSqlitePersistentEncryptedFactory = createEncryptedFactory('wa-sqlite-idb', true);
