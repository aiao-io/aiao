/**
 * 旧名升级共享套件（`rx` 改名、系统 schema 10）在 Electron SQLite host 上跑：旧库落在应用数据目录的库文件里。
 *
 * @remarks
 * 与其他 SQLite 后端跑的是同一份套件、同一批断言，只换了 harness。桌面 host 不注册 CJK bigram 函数（搜索插件也
 * 不放行桌面后端），所以带 FTS 触发器的那一条用例跳过，理由写在 `ftsBigramUnsupported` 里。
 */
import { legacyUpgradeSuite } from '@aiao/rx-adapter-sqlite-core/testing';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { afterAll, expect } from 'vitest';
import { electronSqliteBackupHarness, stopElectronBackupHost } from './electron-sqlite-backup-harness.js';

afterAll(async () => {
  // host 的契约是「`handle()` 永不 reject，错误一律作为协议应答」，子进程输出上任何一个字都是缺陷。
  expect(await stopElectronBackupHost()).toEqual({ output: '', deliveryErrors: [] });
});

legacyUpgradeSuite(electronSqliteBackupHarness, {
  systemPlugins: [aiaoRxPluginSync, aiaoRxPluginWorkingTree],
  ftsBigramUnsupported: '桌面 host 不注册 bigram 函数，搜索插件也不放行桌面后端'
});
