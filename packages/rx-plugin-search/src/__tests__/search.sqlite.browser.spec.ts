/**
 * sqlite（官方 sqlite-wasm / OPFS worker）搜索套件入口（US-703 AC#8）。
 *
 * 用 `@aiao/rx-adapter-sqlite` 的 `sqliteOfficialFactory` 装载并执行
 * 与 sqlite-wasm 完全相同的搜索行为套件 + FTS5 安装套件 + 可写检出位的全文索引套件。
 */
import { sqliteOfficialFactory } from '@aiao/rx-adapter-sqlite/testing';

import { createFts5InstallerHarnessFactory, fts5InstallerSuite } from './fts5-installer.suite.js';
import { createSearchBehaviorHarnessFactory, searchBehaviorSuite } from './search-behavior.suite.js';
import { createSqliteWorktreeSearchFactory, worktreeSearchSuite } from './worktree-search.suite.js';

searchBehaviorSuite(createSearchBehaviorHarnessFactory(sqliteOfficialFactory));
fts5InstallerSuite(createFts5InstallerHarnessFactory(sqliteOfficialFactory));
worktreeSearchSuite(createSqliteWorktreeSearchFactory(sqliteOfficialFactory));
