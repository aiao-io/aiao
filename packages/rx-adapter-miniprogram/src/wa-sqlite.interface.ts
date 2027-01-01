import type { LoadedWaSqliteClientRuntime } from '@aiao/rx-adapter-wa-sqlite/client';

/** wa-sqlite 工厂创建的 SQLite API。 */
export type SQLiteAPI = LoadedWaSqliteClientRuntime['sqlite3'];

/** wa-sqlite 可注册的 VFS。 */
export type SQLiteVFS = LoadedWaSqliteClientRuntime['vfs'];
