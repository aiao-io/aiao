/**
 * 共享适配器套件的 **Rust 宿主**工厂（US-210 AC#2/#3/#5/#7/#8）。
 *
 * @remarks
 * 结构与 `packages/rx-adapter-electron/src/__tests__/electron-adapter-factory.ts` 一致，
 * 只把进程内的 `node:sqlite` host 换成 stdio 子进程里的 `rusqlite` 引擎。断言一个字都不改——
 * 「Tauri 路径的行为与 Electron / 浏览器路径一致」这句话因此有机械保证，而不是靠人肉比对。
 *
 * 所有库文件落在一个临时工作区里，用完由 {@link stopRustTestHost} 整个删掉。
 *
 * 本目录一律从 `../src/index.js` 取符号，而不是像 electron 那边直接深入具体模块：套件搬进本包后
 * `@aiao/rx-adapter-tauri` 变成自引用（`@nx/enforce-module-boundaries` 会直接报错），而这些
 * 用例要验的恰好是**桶文件转出的那一份**——`DESKTOP_HOST_PROTOCOL_VERSION` 绕过桶去
 * sqlite-core 取，验的就成了另一个包的常量，US-210 AC#10 那条机械链接会当场失效。
 *
 * @module conformance/rust-adapter-factory
 */

import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import type { TransactionFun } from '@aiao/rx-adapter-sqlite-core';
import type { AdapterFactory, DeviceStorageHarness } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { queryCountOf, registerQueryCount, type EncryptedAdapterFactory } from '@aiao/rx-test/encrypted';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  AiaoRxAdapterTauri,
  DESKTOP_DEFAULT_DATABASE_SUFFIX,
  DesktopSqliteClient,
  TAURI_ADAPTER_NAME,
  type DesktopHostTransport
} from '../src/index.js';
import { createRustHostTransport, rustDatabasePath, type RustHostProcess } from './rust-host-transport.js';

interface RustTestHost {
  readonly workspace: string;
  readonly process: RustHostProcess;
  readonly transport: DesktopHostTransport;
  readonly deliveryErrors: () => readonly unknown[];
}

let running: RustTestHost | undefined;

const startHost = (): RustTestHost => {
  const workspace = mkdtempSync(join(tmpdir(), 'rx-tauri-suite-'));
  return { workspace, ...createRustHostTransport(workspace) };
};

const ensureHost = (): RustTestHost => (running ??= startHost());

/**
 * 关掉共享宿主进程并删除临时工作区。
 *
 * @remarks
 * 由各 spec 在 `afterAll` 里调用；不调用会留下一个孤儿进程和整个库目录。
 */
export function stopRustTestHost(): void {
  if (!running) return;
  const { process, workspace } = running;
  running = undefined;
  process.stop();
  rmSync(workspace, { recursive: true, force: true });
}

/**
 * 宿主进程迄今写到 stderr 的内容。
 *
 * @remarks
 * Rust 侧的契约是「`handle()` 永不 panic，错误一律作为返回值」，因此 stderr 上任何一个字
 * 都是缺陷。它对应 Electron 工厂里的 `electronHostDeliveryErrors()`：一个平时为空、
 * 一旦不空就说明宿主内部出事了的旁路信号。
 *
 * @returns stderr 全文，正常情况下为空串
 */
export function rustHostStderr(): string {
  return running?.process.stderr() ?? '';
}

/**
 * 变更事件通道迄今出过的错。
 *
 * @remarks
 * 与 {@link rustHostStderr} 互补：那条看的是宿主进程内部，这条看的是**推送到达之后**的
 * 解码与分发。变更事件通道断了不会让任何一次 `execute` 失败，只会让响应式查询悄悄停更——
 * 没有这个旁路信号的话，套件对这类故障是全盲的。
 *
 * @returns 错误列表，正常情况下为空
 */
export function rustHostDeliveryErrors(): readonly unknown[] {
  return running?.deliveryErrors() ?? [];
}

const uniqueDbName = (): string => `tauri-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * 记录真实 repository 路径发出的 SQL 条数。
 *
 * @remarks
 * 加密套件用它断言「解锁后重复读走的是缓存而不是又一次往返」这类性质，计数必须落在
 * **适配器**层而不是宿主层：宿主还会看到系统 schema 初始化这些
 * 与被测行为无关的往返。
 */
class QueryCountingRustAdapter extends AiaoRxAdapterTauri {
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

async function createRustAdapter(options?: Record<string, unknown>): Promise<QueryCountingRustAdapter> {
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
      local: { adapter: TAURI_ADAPTER_NAME },
      ...(rawOptions.remoteAdapter === undefined ? {} : { remote: { adapter: rawOptions.remoteAdapter } }),
      type: SyncType.None
    }
  });

  let adapter: QueryCountingRustAdapter | undefined;
  // 重连的套件会再次调用本工厂函数：`dbName` 不变 ⇒ 落到同一个物理文件，
  // 桌面适配器没有「非持久化」档位，`persistent` 选项因此不需要分支。
  rx.adapter(TAURI_ADAPTER_NAME, async db => {
    adapter = new QueryCountingRustAdapter(db, { transport: ensureHost().transport });
    return adapter;
  });

  // 加密契约套件（历史 / 撤销重做 / 分支）直接读 `adapter.rx.versionManager`，
  // 而历史子系统自 US-025 阶段 C 起住在插件里。`EncryptedAdapterFactory` 的契约把
  // 「装好插件」算成工厂的职责，所以登记在这里，且必须早于下面的 `connect()`
  // —— `connect()` 内部就会调 `init()`，届时插件才装上。
  rx.use(aiaoRxPluginHistory);

  // 其余插件**由调用点传进来**，不在这里无条件装：本工厂被共享套件反复复用，
  // 无条件装上树 / 工作树插件等于给每一个都多建一堆系统表。默认空数组 ⇒ 既有调用方零变化。
  //
  // 两者都必须排在 `connect()` 之前：贡献系统能力的插件晚于 `init()` 注册会被核心当场拒绝
  // （系统表随建表一次建出，那时已经来不及），而 `connect()` 的第一步就是 `init()`。
  for (const plugin of plugins) rx.use(plugin);

  await rx.getAdapter(TAURI_ADAPTER_NAME);
  await rx.connect(TAURI_ADAPTER_NAME);
  if (!adapter) throw new Error('rust adapter factory did not create an adapter');
  return adapter;
}

/**
 * 给套件自己建的实例造一个连共享 Rust 宿主的适配器（US-042 / US-243）：宿主按库名各开一个文件。
 *
 * @param db - 套件建的实例
 * @returns 尚未连接的适配器
 */
export const createRustStorageAdapter = (db: AiaoRx): AiaoRxAdapterTauri =>
  new AiaoRxAdapterTauri(db, { transport: ensureHost().transport });

/**
 * 本机存储共享套件的持久档（US-042 / US-243）。
 *
 * @remarks
 * 库文件在宿主的工作区里，直接看工作区有没有这个文件。不建库判断存储要宿主提供请求，与 Electron 一样没有
 * （`inspectStorage()` 缺席）。
 */
const deviceStorage: DeviceStorageHarness = {
  adapterName: TAURI_ADAPTER_NAME,
  createAdapter: createRustStorageAdapter,
  storagePresent: async db =>
    existsSync(rustDatabasePath(ensureHost().workspace, `${db.config.dbName}${DESKTOP_DEFAULT_DATABASE_SUFFIX}`)),
  inspectionUnsupported: '库文件在 Rust 宿主进程里，宿主没有不建库判断存储的请求'
};

/** 驱动 `@aiao/rx-adapter-sqlite-core/testing` 共享套件的 Rust 宿主适配器工厂。 */
export const rustAdapterFactory: AdapterFactory = {
  name: TAURI_ADAPTER_NAME,
  deviceStorage,

  async createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T> {
    return (await createRustAdapter(options)) as T;
  },

  async createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T> {
    return (await DesktopSqliteClient.connect(
      ensureHost().transport,
      { engine: 'sqlite', databaseName: `${dbName}.sqlite3` },
      { batchTimeout: (options as { batchTimeout?: number } | undefined)?.batchTimeout }
    )) as T;
  }
};

/** 驱动 `@aiao/rx-test/encrypted` 五套加密契约套件的 Rust 宿主适配器工厂。 */
export const rustEncryptedAdapterFactory: EncryptedAdapterFactory = {
  name: TAURI_ADAPTER_NAME,
  getQueryCount: queryCountOf,
  createAdapter: async options => {
    const adapter = await createRustAdapter(options);
    return registerQueryCount(adapter, () => adapter.queryCount);
  }
};

/**
 * 读取 Rust 宿主落盘的**全部**字节，供加密套件扫描明文哨兵。
 *
 * @remarks
 * 必须把 `-wal` 一起读进来。引擎跑 `journal_mode=WAL`，刚写入的行在 checkpoint 之前
 * 只存在于 `-wal` 里——只读主库文件的话，扫描会在一段**还没有业务数据**的字节上通过，
 * 绿得毫无意义。
 *
 * 这里不主动 checkpoint 而是把两个文件拼起来：checkpoint 要经过宿主发 PRAGMA，
 * 等于让被测对象参与准备自己的检材；拼接则是纯旁路读取，且覆盖面严格更大。
 * `-shm` 不读——它是 WAL 的共享索引，不含行数据。
 *
 * @param adapter - 被测适配器，取其 `databaseName` 定位物理文件
 * @returns 主库文件与 `-wal`（若存在）拼接后的字节
 */
export async function readRustDatabaseFile(adapter: unknown): Promise<Uint8Array> {
  const { databaseName } = adapter as AiaoRxAdapterTauri;
  const filePath = rustDatabasePath(ensureHost().workspace, databaseName);
  const chunks = [filePath, `${filePath}-wal`].filter(existsSync).map(path => readFileSync(path));
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Rust 宿主工作区里属于这个适配器的库文件：主库与它的日志旁文件。
 *
 * @param adapter - 被测适配器，取其 `databaseName` 定位文件
 * @returns 文件名，按字典序；`rx-data/` 还没建出来时为空
 */
export function rustDatabaseFilesOf(adapter: AiaoRxAdapterTauri): string[] {
  const { databaseName } = adapter;
  const directory = dirname(rustDatabasePath(ensureHost().workspace, databaseName));
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter(name => name.startsWith(databaseName))
    .sort();
}
