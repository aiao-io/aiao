/// <reference lib="webworker" />

/**
 * US-217 AC#11 的恢复 Worker：在 IndexedDB 上恢复，走到主线程指定的位置后停住等 terminate。
 */
import { serveInterruptedRestore } from '@aiao/rx-adapter-sqlite-core/testing';
import { waSqliteBackupHarness } from './wa-sqlite-backup-harness.js';

serveInterruptedRestore(waSqliteBackupHarness);
