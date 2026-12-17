/**
 * 旧名升级共享套件（`rx` 改名、系统 schema 10）在官方 sqlite（oo1）上跑。
 *
 * @remarks
 * 同步插件与工作树插件只交给套件去读它们贡献的系统实体，与旧名清单逐张核对，不装进被测的库。
 * 本包的共享套件取自 sqlite-core 的 `dist/testing.js`：改了套件要先重建 sqlite-core。
 */
import { legacyUpgradeSuite } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { sqliteOfficialBackupHarness } from './sqlite-official-backup-harness.js';

legacyUpgradeSuite(sqliteOfficialBackupHarness, { systemPlugins: [aiaoRxPluginSync, aiaoRxPluginWorkingTree] });
