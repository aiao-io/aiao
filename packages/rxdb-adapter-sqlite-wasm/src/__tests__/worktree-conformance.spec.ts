/**
 * @fileoverview sqlite-wasm 后端的只读检出位一致性调用点（US-313）。
 *
 * @remarks
 * 套件本体在 `@aiao/rxdb-plugin-working-tree/testing`，六个 v1 后端各有一个这样的文件，断言一律不写在这里。
 * 主库由本包的 {@link sqliteWasmFactory} 建（内存档），快照库由 {@link createSqliteWasmWorktreeAdapter} 建（持久档）：
 * 持久归属的检出位放开之后要能原样再打开，`close()` / `prune()` 删的也要是真存储。
 */

import type { RxDB } from '@aiao/rxdb';
import type { AdapterCleanupTarget } from '@aiao/rxdb-adapter-sqlite-core/testing';
import { rxDBPluginHistory } from '@aiao/rxdb-plugin-history';
import { rxDBPluginWorkingTree } from '@aiao/rxdb-plugin-working-tree';
import {
  WORKTREE_CONFORMANCE_ENTITIES,
  workingTreeCommitBatchesConformanceSuite,
  worktreeConformanceSuite
} from '@aiao/rxdb-plugin-working-tree/testing';
import { afterEach } from 'vitest';

import { createSqliteWasmWorktreeAdapter, sqliteWasmFactory } from './sqlite-wasm-factory.js';

const opened: AdapterCleanupTarget[] = [];

afterEach(async () => {
  for (const adapter of opened.splice(0)) {
    await adapter.rxdb.disconnectAll();
    await sqliteWasmFactory.cleanupAdapter?.(adapter);
  }
});

const context = {
  name: 'sqlite-wasm',
  createDatabase: async (): Promise<RxDB> => {
    const adapter = await sqliteWasmFactory.createAdapter<AdapterCleanupTarget>({
      entities: [...WORKTREE_CONFORMANCE_ENTITIES],
      plugins: [
        rxDBPluginHistory,
        (db: RxDB) => rxDBPluginWorkingTree(db, { worktrees: { adapter: createSqliteWasmWorktreeAdapter } })
      ]
    });
    opened.push(adapter);
    await adapter.rxdb.workingTree.enable();
    return adapter.rxdb;
  }
};

worktreeConformanceSuite(context);
// 同一个库再问：工作树超过单个提交的上限时按序拆成连续提交，每个中间提交单独成立（US-324）
workingTreeCommitBatchesConformanceSuite(context);
