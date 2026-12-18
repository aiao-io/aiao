import type { AiaoRx, IAiaoRxAdapter } from '@aiao/rx';

/** 适配器工厂的清理目标：暴露 AiaoRx 实例供工厂释放资源。 */
export interface AdapterCleanupTarget {
  readonly rx: AiaoRx;
}

/**
 * 测试参数化接口：由共享测试套件使用，为 wa-sqlite 和 sqliteai 后端创建适配器实例。
 *
 * @remarks
 * 与 `testing.ts` 里的同名契约一致：`createAdapter()` 交出的实例必须已装
 * `@aiao/rx-plugin-history`，共享套件会直接读 `adapter.rx.versionManager`。
 */
export interface AdapterFactory {
  /** 工厂显示名称（例如 'wa-sqlite'、'sqliteai'）。 */
  readonly name: string;

  createAdapter<T = unknown>(options?: Record<string, unknown>): Promise<T>;

  /** 创建用于底层测试的原始 SQLite 客户端。 */
  createClient<T = unknown>(dbName: string, options?: Record<string, unknown>): Promise<T>;

  cleanupAdapter?(adapter: AdapterCleanupTarget): void | Promise<void>;

  /** 本机存储共享套件的持久档（US-042 / US-243）；不给时那两个套件整组报错，提醒登记 */
  readonly deviceStorage?: DeviceStorageHarness;
}

/**
 * 本机存储共享套件（US-042 按身份移除、US-243 不建库判断存在）用的持久档。
 *
 * @remarks
 * 套件自己建实例（库名、身份、实体都由套件定），交给 {@link DeviceStorageHarness.createAdapter} 配上持久档适配器：
 * 同一个库名的两个实例必须落到同一份持久存储，就像两个标签页。
 */
export interface DeviceStorageHarness {
  /** 本地适配器的注册名，即 `sync.local.adapter` */
  readonly adapterName: string;
  /**
   * 给一个实例造持久档适配器。
   *
   * @param rx - 套件建的实例
   * @returns 尚未连接的适配器；按 `IAiaoRxAdapter` 交回，具体类不必经 `unknown` 上转（基类 `repository_map` 以 `this` 为泛型参数，
   *   Map 不变让子类不能直接当基类用）
   */
  createAdapter(rx: AiaoRx): IAiaoRxAdapter;
  /**
   * 不经适配器、直接看站点存储里有没有这个库（IndexedDB 库或记录、OPFS 文件）；后端的库不在本进程里时给出原因。
   *
   * @param rx - 实例
   * @returns 存储在时为 `true`
   */
  readonly storagePresent: ((rx: AiaoRx) => Promise<boolean>) | { readonly unsupported: string };
  /** 后端不支持不建库判断存储（没有 `inspectStorage()`）时写明原因；支持时省略 */
  readonly inspectionUnsupported?: string;
  /** 释放 {@link DeviceStorageHarness.createAdapter} 造过的 Worker 等外部资源；在实例都断开之后调用 */
  release?(): void | Promise<void>;
}
