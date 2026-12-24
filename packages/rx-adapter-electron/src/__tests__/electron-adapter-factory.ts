/**
 * 共享适配器套件的桌面工厂。
 *
 * @remarks
 * 传输层用进程内直连而非真的 Electron IPC。协议本身是结构化克隆安全的，换成 `ipcRenderer.invoke`
 * 只是在中间多一次序列化，链路形状不变——因此共享套件跑的仍是生产同款的
 * 「客户端 → 协议校验 → host → `node:sqlite`」全程，被替掉的只有最外层那根管子。
 *
 * 所有库文件落在一个临时工作区里，用完由 {@link stopElectronTestHost} 整个删掉。
 *
 * @module __tests__/electron-adapter-factory
 */

import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import type { TransactionFun } from '@aiao/rx-adapter-sqlite-core';
import {
  DEFAULT_DATABASE_SUFFIX,
  DesktopSqliteClient,
  type DesktopHostTransport
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
import type { AdapterFactory, DeviceStorageHarness } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { queryCountOf, registerQueryCount, type EncryptedAdapterFactory } from '@aiao/rx-test/encrypted';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { ADAPTER_NAME } from '../electron-adapter.interface.js';
import { createElectronSqliteHost, type ElectronSqliteHost } from '../electron-sqlite-host.js';

interface DesktopTestHost {
  readonly workspace: string;
  readonly host: ElectronSqliteHost;
  readonly transport: DesktopHostTransport;
}

let running: DesktopTestHost | undefined;

const deliveryErrors: unknown[] = [];

const startHost = (): DesktopTestHost => {
  const workspace = mkdtempSync(join(tmpdir(), 'rx-desktop-suite-'));
  const listeners = new Set<(message: unknown) => void>();
  const host = createElectronSqliteHost({
    resolveDatabasePath: databaseName => join(workspace, databaseName),
    postChange: message => {
      for (const listener of listeners) listener(message);
    },
    // 送达失败是 best-effort，host 不会因此让写入失败；但测试里它一定是缺陷，攒起来在收尾时断言。
    onDeliveryError: error => deliveryErrors.push(error)
  });
  return {
    workspace,
    host,
    transport: {
      request: payload => host.handle(payload),
      subscribe: listener => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }
    }
  };
};

const ensureHost = (): DesktopTestHost => (running ??= startHost());

/**
 * 关掉共享 host 并删除临时工作区。
 *
 * @remarks
 * 由 setup spec 在 `afterAll` 里调用；不调用会在 `os.tmpdir()` 里留下整个库目录。
 */
export function stopElectronTestHost(): void {
  if (!running) return;
  const { host, workspace } = running;
  running = undefined;
  host.closeAll();
  rmSync(workspace, { recursive: true, force: true });
}

/**
 * 共享 host 迄今为止吞掉的变更事件送达失败。
 *
 * @returns 送达失败列表，正常情况下为空
 */
export function electronHostDeliveryErrors(): readonly unknown[] {
  return deliveryErrors;
}

const uniqueDbName = (): string => `desktop-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * 记录真实 repository 路径发出的 SQL 条数。
 *
 * @remarks
 * 加密套件用它断言「解锁后重复读走的是缓存而不是又一次往返」这类性质，
 * 计数必须落在**适配器**层而不是 host 层：host 还会看到系统 schema 初始化
 * 这类与被测行为无关的往返。
 */
class QueryCountingElectronAdapter extends AiaoRxAdapterElectron {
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

async function createDesktopAdapter(options?: Record<string, unknown>): Promise<QueryCountingElectronAdapter> {
  const rawOptions = (options ?? {}) as {
    entities?: EntityType[];
    /** 本库所属的作用域（US-039） */
    access?: { readonly scope: string };
    plugins?: readonly Plugin[];
    remoteAdapter?: string;
  };
  const entities = rawOptions.entities?.slice() ?? [];
  const plugins = rawOptions.plugins ?? [];
  const rx = new AiaoRx({
    dbName: uniqueDbName(),
    context: { userId: 'userId' },
    entities,
    ...(rawOptions.access === undefined ? {} : { access: rawOptions.access }),
    sync: {
      local: { adapter: ADAPTER_NAME },
      // 捕获侧一致性调用点要传 remote：清单里的 QueryCache 实体要求**库级** sync 两侧齐全，
      // 缺一侧 `EntityManager.init()` 直接抛。不传就整个不出现这个键，既有调用方零变化。
      ...(rawOptions.remoteAdapter === undefined ? {} : { remote: { adapter: rawOptions.remoteAdapter } }),
      type: SyncType.None
    }
  });

  let adapter: QueryCountingElectronAdapter | undefined;
  // 重连的套件会再次调用本工厂函数：`dbName` 不变 ⇒ 落到同一个物理文件，
  // 桌面适配器没有「非持久化」档位，`persistent` 选项因此不需要分支。
  rx.adapter(ADAPTER_NAME, async db => {
    adapter = new QueryCountingElectronAdapter(db, { transport: ensureHost().transport });
    return adapter;
  });

  // 共享套件（undo/redo、版本分支、系统表迁移）直接读 `adapter.rx.versionManager`，
  // 而历史子系统自 US-025 阶段 C 起住在插件里。`AdapterFactory` 的契约把「装好插件」
  // 算成工厂的职责（见 `@aiao/rx-adapter-sqlite-core/testing`），所以登记在这里。
  rx.use(aiaoRxPluginHistory);

  // 其余插件**由调用点传进来**，不在这里无条件装：本工厂被共享套件反复复用，
  // 无条件装上工作树插件等于给每一个都多建 10 张系统表。默认空数组 ⇒ 既有调用方零变化。
  //
  // 两者都必须排在 `connect()` 之前：贡献系统能力的插件晚于 `init()` 注册会被核心当场拒绝
  // （系统表随建表一次建出，那时已经来不及），而 `connect()` 的第一步就是 `init()`。
  for (const plugin of plugins) rx.use(plugin);
  await rx.getAdapter(ADAPTER_NAME);
  await rx.connect(ADAPTER_NAME);
  if (!adapter) throw new Error('desktop adapter factory did not create an adapter');
  return adapter;
}

/** 驱动 `@aiao/rx-adapter-sqlite-core/testing` 共享套件的桌面适配器工厂。 */
/**
 * 给只读检出位的快照实例造适配器（US-313）：与本工厂同一个测试宿主，宿主按库名各开一个文件。
 *
 * @param db - 快照实例
 * @returns 快照库的适配器
 */
export const createElectronWorktreeAdapter = (db: AiaoRx): AiaoRxAdapterElectron =>
  new AiaoRxAdapterElectron(db, { transport: ensureHost().transport });

/**
 * 本机存储共享套件的持久档（US-042 / US-243）：与快照库同一个测试宿主，宿主按库名各开一个文件。
 *
 * @remarks
 * 库文件在宿主的工作区里，直接看工作区有没有这个文件。不建库判断存储要宿主提供请求，现在没有（`inspectStorage()` 缺席）。
 */
const deviceStorage: DeviceStorageHarness = {
  adapterName: ADAPTER_NAME,
  createAdapter: createElectronWorktreeAdapter,
  storagePresent: async db => existsSync(join(ensureHost().workspace, `${db.config.dbName}${DEFAULT_DATABASE_SUFFIX}`)),
  inspectionUnsupported: '库文件在宿主进程里，宿主还没有不建库判断存储的请求'
};

export const electronAdapterFactory: AdapterFactory = {
  name: ADAPTER_NAME,
  deviceStorage,

  async createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T> {
    return (await createDesktopAdapter(options)) as T;
  },

  async createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T> {
    return (await DesktopSqliteClient.connect(
      ensureHost().transport,
      { engine: 'sqlite', databaseName: `${dbName}.sqlite3` },
      { batchTimeout: (options as { batchTimeout?: number } | undefined)?.batchTimeout }
    )) as T;
  }
};

/** 驱动 `@aiao/rx-test/encrypted` 五套加密契约套件的桌面适配器工厂。 */
export const electronEncryptedAdapterFactory: EncryptedAdapterFactory = {
  name: ADAPTER_NAME,
  getQueryCount: queryCountOf,
  createAdapter: async options => {
    const adapter = await createDesktopAdapter(options);
    return registerQueryCount(adapter, () => adapter.queryCount);
  }
};

/**
 * 读取桌面适配器落盘的**全部**字节，供加密套件扫描明文哨兵。
 *
 * @remarks
 * 必须把 `-wal` 一起读进来。桌面引擎按持久化档位跑 `journal_mode=WAL`
 * （见 `node-sqlite-engine.ts` 「单文件数据库始终按持久化档位配置」），
 * 刚写入的行在 checkpoint 之前只存在于 `-wal` 里 —— 只读主库文件的话，
 * 扫描会在一段**还没有业务数据**的字节上通过，绿得毫无意义。
 *
 * 这里不主动 checkpoint 而是把两个文件拼起来：checkpoint 要经过 host 发 PRAGMA，
 * 等于让被测对象参与准备自己的检材；拼接则是纯旁路读取，且覆盖面严格更大。
 * `-shm` 不读 —— 它是 WAL 的共享索引，不含行数据。
 *
 * @param adapter - 被测适配器，取其 `databaseName` 定位物理文件
 * @returns 主库文件与 `-wal`（若存在）拼接后的字节
 */
export async function readElectronDatabaseFile(adapter: unknown): Promise<Uint8Array> {
  const { databaseName } = adapter as AiaoRxAdapterElectron;
  const filePath = join(ensureHost().workspace, databaseName);
  const chunks = [filePath, `${filePath}-wal`].filter(existsSync).map(path => readFileSync(path));
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * 测试宿主工作区里属于这个适配器的库文件：主库与它的日志旁文件。
 *
 * @param adapter - 被测适配器，取其 `databaseName` 定位文件
 * @returns 文件名，按字典序
 */
export function electronDatabaseFilesOf(adapter: AiaoRxAdapterElectron): string[] {
  const { databaseName } = adapter;
  return readdirSync(ensureHost().workspace)
    .filter(name => name.startsWith(databaseName))
    .sort();
}
