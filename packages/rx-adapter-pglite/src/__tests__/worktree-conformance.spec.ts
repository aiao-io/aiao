/**
 * @fileoverview PGlite 后端的只读检出位一致性调用点（US-313）。
 *
 * @remarks
 * 套件本体在 `@aiao/rx-plugin-working-tree/testing`，六个 v1 后端各有一个这样的文件，断言一律不写在这里。
 * 这里只造库：注册套件的实体，装历史插件与带快照库工厂的工作树插件，`enable()` 之后交回。
 * 主库用内存。快照库平时也用内存；「持久归属的检出位放开之后原样再打开」那条用例要真存储，经
 * `createDatabaseWithPersistentSnapshots` 换成 IndexedDB（与 sqlite / sqliteai 的调用点同一个做法）。
 * 其余用例只看快照里的数据，开在 IndexedDB 上只是多一份落盘与同步；真实存储的删除由 `drop-storage.spec.ts` 验。
 */

import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import {
  WORKING_TREE_CONFORMANCE_USER_ID,
  WORKTREE_CONFORMANCE_ENTITIES,
  workingTreeCommitBatchesConformanceSuite,
  worktreeConformanceSuite
} from '@aiao/rx-plugin-working-tree/testing';
import { afterEach } from 'vitest';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

const opened: AiaoRx[] = [];

afterEach(async () => {
  for (const database of opened.splice(0)) await database.disconnectAll();
});

/**
 * 建一个已启用提交能力的库，快照库开在 `snapshotStore` 上。
 *
 * @param snapshotStore - 快照库的存储：`memory` 或 `idb`
 */
const createDatabase = async (snapshotStore: 'memory' | 'idb'): Promise<AiaoRx> => {
  const database = new AiaoRx({
    dbName: `worktree-conformance-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    context: { userId: WORKING_TREE_CONFORMANCE_USER_ID },
    entities: [...WORKTREE_CONFORMANCE_ENTITIES],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  database.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  database.use(aiaoRxPluginHistory);
  database.use(aiaoRxPluginWorkingTree, {
    worktrees: { adapter: db => new AiaoRxAdapterPGlite(db, { store: snapshotStore }) }
  });
  opened.push(database);
  await database.connect('pglite');
  await database.workingTree.enable();
  return database;
};

const context = {
  name: 'PGlite',
  createDatabase: () => createDatabase('memory'),
  createDatabaseWithPersistentSnapshots: () => createDatabase('idb')
};

worktreeConformanceSuite(context);
// 同一个库再问：工作树超过单个提交的上限时按序拆成连续提交，每个中间提交单独成立（US-324）
workingTreeCommitBatchesConformanceSuite(context);
