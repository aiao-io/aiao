/**
 * 旧名升级共享套件（`rx` 改名、系统 schema 10）在 wa-sqlite 上跑：旧库落在 `IDBBatchAtomicVFS`。
 *
 * @remarks
 * 同步插件与工作树插件只交给套件去读它们贡献的系统实体，与旧名清单逐张核对，不装进被测的库。
 */
import { legacyUpgradeSuite } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { waSqliteBackupHarness } from './wa-sqlite-backup-harness.js';

legacyUpgradeSuite(waSqliteBackupHarness, { systemPlugins: [aiaoRxPluginSync, aiaoRxPluginWorkingTree] });
