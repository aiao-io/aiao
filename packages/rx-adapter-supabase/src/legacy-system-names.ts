/**
 * @fileoverview 改名前（0.0.29 及更早）参考 SQL 里的旧名，只给改名探测用
 *
 * @remarks
 * 0.0.30 把参考 SQL 的表、函数、频道从 `rxdb_*` 改成了 `rx_*`（`docker/sql/production/rx-rename-upgrade.sql`），
 * 服务端不留兼容别名。适配器里旧名只在这里出现：连接时用它认出「服务端仍停在 0.0.29 及更早」，给出升级指引，
 * 不拿它当新名的替身去调。本模块不从包入口导出，不进公开 API。
 */

/** 0.0.29 及更早的参考 SQL 里的版本函数；新服务端上它已改名为 `rx_server_version()` */
export const LEGACY_SERVER_VERSION_RPC = 'rxdb_server_version';
