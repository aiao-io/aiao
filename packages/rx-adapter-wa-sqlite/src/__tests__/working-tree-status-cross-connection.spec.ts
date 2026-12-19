/**
 * @fileoverview US-330 AC#2：两条真实连接开同一个库（IndexedDB），一边保存，另一边的工作树状态流在时限内推送新状态。
 *
 * @remarks
 * 两条连接各开一个实例，跨实例只有网关转发的实体事件；另一边的状态流据它重读，读到的是共享库里的同一份工作树。
 * 时限口径：从保存的事务提交（`create()` 返回）到另一边推出未提交条数 1 的那一份，不超过 {@link DEADLINE_MS}。
 */

import { AiaoRx, SyncType, uuid, type TransactionExecutor } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree, type WorkingTreeLiveStatus } from '@aiao/rx-plugin-working-tree';
import { ConformanceNote, WORKING_TREE_CONFORMANCE_USER_ID } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

/** 另一边推送新状态的时限 */
const DEADLINE_MS = 2_000;
const POLL = { timeout: 5_000 };

const opened: AiaoRx[] = [];
const cleanups: Array<() => void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const database of opened.splice(0)) await database.disconnectAll();
});

const openConnection = async (dbName: string): Promise<AiaoRx> => {
  const database = new AiaoRx({
    dbName,
    context: { userId: WORKING_TREE_CONFORMANCE_USER_ID },
    entities: [ConformanceNote],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  database.adapter(
    'wa-sqlite',
    async db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs: 'IDBBatchAtomicVFS',
        async: true,
        worker: false,
        wasmPath: asyncWasmPath,
        batchTimeout: 1
      })
  );
  database.use(aiaoRxPluginWorkingTree);
  database.use(aiaoRxPluginHistory);
  opened.push(database);
  await database.connect('wa-sqlite');
  return database;
};

const createNote = async (database: AiaoRx, title: string): Promise<void> => {
  const adapter = await database.getAdapter('wa-sqlite');
  await adapter.transaction(async (executor: TransactionExecutor) => {
    const entity = database.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title, body: null });
    await executor.getRepository(ConformanceNote).create(entity);
  });
};

describe('两条连接开同一个库的工作树状态流（US-330 AC#2）', () => {
  it('一边保存，另一边的状态流在时限内推送未提交条数，与它自己读回的 status() 一致', async () => {
    const dbName = `wts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const a = await openConnection(dbName);
    const b = await openConnection(dbName);
    await a.workingTree.enable();
    const bAdapter = await b.getAdapter('wa-sqlite');
    await expect.poll(() => bAdapter.workingTreeCaptureHook !== undefined, POLL).toBe(true);

    const pushed: { status: WorkingTreeLiveStatus; at: number }[] = [];
    const subscription = b.workingTree.status$.subscribe(status => pushed.push({ status, at: performance.now() }));
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => pushed.at(-1)?.status.entryCount, POLL).toBe(0);

    await createNote(a, '另一个标签页写的');
    const savedAt = performance.now();
    await expect.poll(() => pushed.at(-1)?.status.entryCount, POLL).toBe(1);

    const arrived = pushed.find(item => item.status.entryCount === 1)!;
    expect(arrived.at - savedAt).toBeLessThan(DEADLINE_MS);
    expect(arrived.status).toEqual({ ...(await b.workingTree.status()), byEntity: arrived.status.byEntity });
    expect(arrived.status.byEntity.map(item => item.count)).toEqual([1]);
  });
});
