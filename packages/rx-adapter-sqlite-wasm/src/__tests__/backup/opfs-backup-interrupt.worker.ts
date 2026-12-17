/// <reference lib="webworker" />

import type { AiaoRxAdapterSqliteBase } from '@aiao/rx-adapter-sqlite-core';
import { serveInterruptedRestore } from '@aiao/rx-adapter-sqlite-core/testing';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../../AiaoRxAdapterSqlite.js';
import { sqliteWasmOpfsBackupHarness } from './sqlite-wasm-opfs-backup-harness.js';

// 恢复执行者已经是专用 Worker，直接持有 OPFS 连接；强杀不依赖嵌套 Worker 的打包。
serveInterruptedRestore({
  ...sqliteWasmOpfsBackupHarness,
  createAdapter: (rx, kind) =>
    kind === 'persistent' ?
      (new AiaoRxAdapterSqlite(rx, {
        vfs: 'opfs',
        wasmUrl: sqliteWasmUrl,
        batchTimeout: 1
      }) as unknown as AiaoRxAdapterSqliteBase)
    : sqliteWasmOpfsBackupHarness.createAdapter(rx, kind)
});
