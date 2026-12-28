import { AiaoRxAdapterSqliteError } from '@aiao/rx-adapter-sqlite-core';
import { SQLITE_OK } from '@subframe7536/sqlite-wasm/constant';
import type { SQLiteAPI } from './sqlite-api.type.js';

/** 驱动的 Emscripten 模块里绑定零长度 BLOB 要用的导出。 */
interface ZeroblobModule {
  _sqlite3_bind_zeroblob(statement: number, index: number, length: number): number;
}

/**
 * 让零长度的二进制参数绑定成空 BLOB，而不是 NULL。
 *
 * @remarks
 * `@subframe7536/sqlite-wasm` 沿用 wa-sqlite 的 `bind_blob`：按字节数申请内存，长度为 0 时 `sqlite3_malloc(0)` 返回空指针，
 * 而 SQLite 把空指针的 BLOB 当成 NULL：可空列悄悄变成没有值，非空列报约束错误。
 * 驱动的 `bind` 与 `bind_collection` 都经 `sqlite3.bind_blob` 绑定，这里原地改写它，零长度改走 `bind_zeroblob`。
 *
 * @param sqlite3 - 驱动创建的 SQLite API
 * @param module - 创建该 API 的 Emscripten 模块
 * @throws {@link AiaoRxAdapterSqliteError} 绑定零长度 BLOB 时 SQLite 返回非 `SQLITE_OK` 的结果码
 */
export function bindEmptyBlobs(sqlite3: SQLiteAPI, module: unknown): void {
  const bindBlob = sqlite3.bind_blob;
  sqlite3.bind_blob = (statement, index, value) => {
    if (value.length > 0) return bindBlob(statement, index, value);
    const code = (module as ZeroblobModule)._sqlite3_bind_zeroblob(statement, index, 0);
    if (code !== SQLITE_OK) {
      throw new AiaoRxAdapterSqliteError(
        `sqlite-wasm cannot bind an empty blob (parameter ${index}): SQLite result ${code}`
      );
    }
    return code;
  };
}
