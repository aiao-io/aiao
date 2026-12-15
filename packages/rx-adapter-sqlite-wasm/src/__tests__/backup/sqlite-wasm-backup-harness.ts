/**
 * sqlite-wasm 接入备份共享套件：内存库走 `memory` VFS，持久化走 `idb` VFS（异步 wasm）。
 */
import type { AiaoRx } from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '@aiao/rx-adapter-sqlite-core';
import type { SqliteBackupHarness, SqliteBackupStorageKind } from '@aiao/rx-adapter-sqlite-core/testing';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../../AiaoRxAdapterSqlite.js';
import type { SqliteOptions } from '../../sqlite.interface.js';

const create = (rx: AiaoRx, vfs: NonNullable<SqliteOptions['vfs']>, wasmUrl: string): AiaoRxAdapterSqliteBase =>
  // 基类的 `repository_map` 以 `this` 为泛型参数，Map 不变让任何子类都不能直接当基类用，只能经 unknown 上转。
  new AiaoRxAdapterSqlite(rx, { vfs, wasmUrl, batchTimeout: 1 }) as unknown as AiaoRxAdapterSqliteBase;

/** sqlite-wasm 的备份后端契约。 */
export const sqliteWasmBackupHarness: SqliteBackupHarness = {
  adapterName: 'sqlite-wasm',
  persistentLabel: 'idb',
  storageKinds: ['memory', 'persistent'],
  createAdapter: (rx: AiaoRx, kind: SqliteBackupStorageKind) =>
    kind === 'persistent' ? create(rx, 'idb', sqliteWasmAsyncUrl) : create(rx, 'memory', sqliteWasmUrl),
  unsupportedConfiguration: { createAdapter: (rx: AiaoRx) => create(rx, 'opfs', sqliteWasmUrl), field: 'vfs' },
  fts5: true,
  // idb VFS 不提供 WAL 需要的共享内存，连接初始化请求的 WAL 被静默保留为默认的 delete。
  persistentJournalMode: 'delete',
  engineObjects: null,
  interruptWorker: () => new Worker(new URL('./backup-interrupt.worker.ts', import.meta.url), { type: 'module' }),
  foreignHost: { unsupported: '浏览器后端同属一个 origin、共享 Web Locks，同页第二个实例已覆盖并发' },
  channelHost: { unsupported: '浏览器后端没有桌面 renderer / host 协议通道，Worker 被强杀的断开由强杀用例覆盖' }
};
