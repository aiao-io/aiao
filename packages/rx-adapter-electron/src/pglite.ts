/**
 * `@aiao/rx-adapter-electron` 的 **PGlite renderer 侧**入口。
 *
 * @remarks
 * 与默认入口分开而不是并进去，理由是依赖：默认入口只要共享层，本入口却要
 * `@aiao/rx-adapter-pglite` 这个可选 peer。合并的话，任何一个只用 SQLite 的应用
 * 都会在 import 适配器时撞上「找不到 `@aiao/rx-adapter-pglite`」——而它压根没打算用 PGlite。
 *
 * 本入口**不引用 PostgreSQL 运行时**：WASM 实例活在主进程，renderer 这边只有一层协议
 * 代理，从 `@electric-sql/pglite` 拿的只有类型和 `/template` 那个约 2 KB 的模板编译子路径，
 * 因此 bundle 里不会多出几十兆的 PostgreSQL。特权侧请用
 * `@aiao/rx-adapter-electron/pglite-host`。
 *
 * @module @aiao/rx-adapter-electron/pglite
 */

export {
  DEFAULT_DATA_DIRECTORY_SUFFIX as DESKTOP_DEFAULT_DATA_DIRECTORY_SUFFIX,
  ADAPTER_NAME as ELECTRON_PGLITE_ADAPTER_NAME,
  type ElectronPGliteOptions
} from './pglite/pglite-adapter.interface.js';

export { AiaoRxAdapterElectronPGlite } from './pglite/AiaoRxAdapterElectronPGlite.js';

export { DesktopPGliteClient, type DesktopPGliteClientOptions } from './pglite/desktop-pglite-client.js';

// 备份在 adapter 上；恢复的目标还没连接、没有 adapter 可调，只能是自由函数。
// 选项与阶段沿用浏览器 PGlite 的类型，一并转出，调用方不必为签名再去 import 那个 peer。
export type { PGliteRestoreOptions, PGliteRestoreStage } from '@aiao/rx-adapter-pglite';
export {
  cleanupIncompleteElectronPGliteRestore,
  restoreElectronPGliteDatabase,
  type ElectronPGliteRestoreTarget
} from './pglite/restore-electron-pglite-database.js';

// 协议常量与错误类型原样转出，理由与默认入口一致：下游按名字 import，
// 实现搬到哪个共享包不该让用户改行。
export {
  AiaoRxAdapterDesktopError,
  DESKTOP_HOST_TRANSPORT_KEY,
  DESKTOP_PGLITE_DEFAULT_BEGIN_TIMEOUT_MS,
  DESKTOP_PGLITE_MAX_BEGIN_TIMEOUT_MS,
  DESKTOP_PGLITE_PROTOCOL_VERSION,
  resolveDesktopHostTransport,
  type AiaoRxAdapterDesktopErrorCode,
  type DesktopHostTransport,
  type DesktopPgliteNotifyMessage,
  type DesktopPgliteQueryResult,
  type DesktopPgliteRequest,
  type DesktopPgliteResponse
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
