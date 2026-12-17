/**
 * @fileoverview IndexedDB 上两个 VFS（idb / idb-memory）的库名上限（US-237；根 roadmap「零散收尾项」第 6 条）。
 *
 * @remarks
 * 超限时 `sqlite3_open_v2` 只报打不开，看不出是库名太长。连接时先按上限校验，报错写明上限与实际长度；
 * 上限本身在真实浏览器里量过：`rx.config.dbName`（含 `@0_1`）46 字节能打开，47 字节打不开。
 * idb-memory 把库存成同一个 `<库名>.sqlite.db`，VFS 的路径上限同为 64 字节，SQLite 打开时按 `-journal` 预留的余量
 * 与日志模式无关，所以上限相同。
 */
import { AiaoRx, SyncType } from '@aiao/rx';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import { SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES } from '../index.js';

const opened: { database: AiaoRx; adapter: () => AiaoRxAdapterSqlite | undefined }[] = [];

afterEach(async () => {
  for (const { database, adapter } of opened.splice(0)) {
    await database.disconnectAll();
    await adapter()?.dropStorage();
  }
});

/** 一个 `rx.config.dbName` 正好 `bytes` 字节的实例（`@0_1` 后缀算在里面）。 */
const databaseOf = (bytes: number, vfs: 'idb' | 'idb-memory' | 'memory' = 'idb') => {
  const prefix = `name-limit-${Math.random().toString(36).slice(2, 8)}-`;
  const database = new AiaoRx({
    dbName: prefix + 'a'.repeat(bytes - '@0_1'.length - prefix.length),
    entities: [],
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  let adapter: AiaoRxAdapterSqlite | undefined;
  database.adapter(
    'sqlite-wasm',
    async db =>
      (adapter = new AiaoRxAdapterSqlite(db, {
        vfs,
        batchTimeout: 1,
        wasmUrl: vfs === 'memory' ? sqliteWasmUrl : sqliteWasmAsyncUrl
      }))
  );
  opened.push({ database, adapter: () => adapter });
  return database;
};

const idbNames = async (): Promise<string[]> => (await indexedDB.databases()).map(info => info.name ?? '');

describe('idb VFS 的库名上限', () => {
  it('上限是 46 字节：正好 46 字节的库名能打开', async () => {
    expect(SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES).toBe(46);
    const database = databaseOf(SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES);
    expect(database.config.dbName).toHaveLength(46);
    await expect(database.connect('sqlite-wasm')).resolves.toBeDefined();
  }, 30_000);

  it('超一个字节：打开之前就报明确的错误，写明上限与实际长度，也不建 IndexedDB 库', async () => {
    const database = databaseOf(SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES + 1);
    await expect(database.connect('sqlite-wasm')).rejects.toThrow(/actual=47 bytes.*maximum=46 bytes/);
    expect(await idbNames()).not.toContain(`${database.config.dbName}.sqlite.db`);
  }, 30_000);

  it('只管 IndexedDB 上的 VFS：内存库的长库名照常打开', async () => {
    const database = databaseOf(60, 'memory');
    await expect(database.connect('sqlite-wasm')).resolves.toBeDefined();
  }, 30_000);
});

describe('idb-memory VFS 与 idb 同一个上限', () => {
  it('正好 46 字节的库名能打开', async () => {
    const database = databaseOf(SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES, 'idb-memory');
    await expect(database.connect('sqlite-wasm')).resolves.toBeDefined();
  }, 30_000);

  it('超一个字节：打开之前就报明确的错误，写明 VFS、上限与实际长度', async () => {
    const database = databaseOf(SQLITE_WASM_IDB_MAX_DATABASE_NAME_BYTES + 1, 'idb-memory');
    await expect(database.connect('sqlite-wasm')).rejects.toThrow(/idb-memory VFS.*actual=47 bytes.*maximum=46 bytes/);
  }, 30_000);
});
