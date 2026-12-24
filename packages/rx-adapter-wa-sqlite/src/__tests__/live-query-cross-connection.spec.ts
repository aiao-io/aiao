import {
  AiaoRx,
  ENTITY_LOCAL_UPDATE_EVENT,
  getEntityMetadata,
  SyncType,
  uuid,
  WorktreeTableSet,
  type AiaoRxEntityLocalUpdatedEventData,
  type RuleGroup,
  type TransactionExecutor
} from '@aiao/rx';
import { get_table_name_by_metadata } from '@aiao/rx-adapter-sqlite-core';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const opened: AiaoRx[] = [];
const cleanups: Array<() => void> = [];
const POLL = { timeout: 5_000 };
const where: RuleGroup<ConformanceNote> = {
  combinator: 'and',
  rules: [
    { field: 'title', operator: '=', value: 'ready' },
    { field: 'body', operator: '=', value: 'shared' }
  ]
};

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const database of opened.splice(0)) await database.disconnectAll();
});

const openConnection = async (dbName: string): Promise<AiaoRx> => {
  const database = new AiaoRx({
    dbName,
    context: { userId: 'cross-tab-query' },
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
  opened.push(database);
  await database.connect('wa-sqlite');
  return database;
};

const openPair = async (): Promise<{ a: AiaoRx; b: AiaoRx; id: ConformanceNote['id'] }> => {
  const dbName = `lq-${uuid()}`;
  const a = await openConnection(dbName);
  const id = uuid();
  const adapter = await a.getAdapter('wa-sqlite');
  await adapter.transaction(async (executor: TransactionExecutor) => {
    const note = a.entityManager.createEntityRef(ConformanceNote, { id, title: 'draft', body: 'shared' });
    await executor.getRepository(ConformanceNote).create(note);
  });
  const b = await openConnection(dbName);
  expect(b.entityManager.hasEntityRef(ConformanceNote, id)).toBe(false);
  return { a, b, id };
};

const updateNote = async (
  database: AiaoRx,
  id: ConformanceNote['id'],
  patch: Partial<Pick<ConformanceNote, 'title' | 'body'>>
): Promise<void> => {
  const adapter = await database.getAdapter('wa-sqlite');
  await adapter.transaction(async (executor: TransactionExecutor) => {
    const repository = executor.getRepository(ConformanceNote);
    const [note] = await repository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
    });
    await repository.update(note, patch);
  });
};

const renameNote = (database: AiaoRx, id: ConformanceNote['id'], title: string): Promise<void> =>
  updateNote(database, id, { title });

const receivedUpdates = (database: AiaoRx, id: ConformanceNote['id']): AiaoRxEntityLocalUpdatedEventData[] => {
  const received: AiaoRxEntityLocalUpdatedEventData[] = [];
  const listener = (event: { entities: AiaoRxEntityLocalUpdatedEventData[] }): void => {
    for (const entity of event.entities) {
      if (entity.id === id && entity.origin === 'cross-tab') received.push(structuredClone(entity));
    }
  };
  database.addEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener);
  cleanups.push(() => database.removeEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener));
  return received;
};

const expectIncrementalUpdate = (event: AiaoRxEntityLocalUpdatedEventData, title: string): void => {
  expect(event.patch).toMatchObject({ title });
  expect(event.patch).not.toHaveProperty('body');
  expect(event.inversePatch).not.toHaveProperty('body');
};

/** 超过 3 秒还没读完就算在等写锁。 */
const beforeDeadline = async <T>(reading: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('读等在写锁后面')), 3_000);
  });
  try {
    return await Promise.race([reading, deadline]);
  } finally {
    clearTimeout(timer);
  }
};

describe('真实双连接的跨 Tab 增量 UPDATE 与未缓存实体的活查询', () => {
  it.each([false, true])('接收端只有 count，复合筛选跨界后自动重数（先收到未匹配更新：%s）', async primeCache => {
    const { a, b, id } = await openPair();
    const counts: number[] = [];
    const subscription = b.entityManager
      .getRepository(ConformanceNote)
      .count({ where })
      .subscribe(count => {
        counts.push(count);
      });
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => counts.at(-1), POLL).toBe(0);
    expect(b.entityManager.hasEntityRef(ConformanceNote, id)).toBe(false);
    const updates = receivedUpdates(b, id);
    // 身份缓存按 WeakRef 存，count 不强引用实体：残缺实体要从建出起一直持有到最后一次 poll。
    // 建出到被 poll 读到之间撞上一次 GC，它就再也读不回来（CI 负载下复现过）；读到后不持有，
    // 第二条更新又可能落到冷缓存分支，两条路径都刷到 1，分不出验的是哪一条
    let sparse: ConformanceNote | undefined;

    if (primeCache) {
      // 合并在空闲回调里经 createEntityRef 建出残缺实体，spy 的 mock.results 从那一刻起就强持有它
      const created = vi.spyOn(b.entityManager, 'createEntityRef');
      cleanups.push(() => created.mockRestore());
      await renameNote(a, id, 'queued');
      await expect.poll(() => updates.length, POLL).toBe(1);
      expectIncrementalUpdate(updates[0], 'queued');
      await expect.poll(() => b.entityManager.getEntityRef(ConformanceNote, id), POLL).toBeDefined();
      sparse = b.entityManager.getEntityRef(ConformanceNote, id);
      expect(Object.hasOwn(sparse!, 'body')).toBe(false);
    }
    await renameNote(a, id, 'ready');
    await expect.poll(() => updates.length, POLL).toBe(primeCache ? 2 : 1);
    expectIncrementalUpdate(updates.at(-1)!, 'ready');
    await expect.poll(() => counts.at(-1), POLL).toBe(1);
    if (primeCache) expect(b.entityManager.getEntityRef(ConformanceNote, id)).toBe(sparse);
  });

  it('接收端只有 count，另一个连接只改了条件不读的列时不重数', async () => {
    const { a, b, id } = await openPair();
    const counts: number[] = [];
    const subscription = b.entityManager
      .getRepository(ConformanceNote)
      .count({ where: { combinator: 'and', rules: [{ field: 'body', operator: '=', value: 'shared' }] } })
      .subscribe(count => {
        counts.push(count);
      });
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => counts.at(-1), POLL).toBe(1);
    expect(b.entityManager.hasEntityRef(ConformanceNote, id)).toBe(false);
    const adapter = await b.getAdapter('wa-sqlite');
    const queries = vi.spyOn(adapter, 'runInReadTransaction');
    cleanups.push(() => queries.mockRestore());
    const updates = receivedUpdates(b, id);

    await renameNote(a, id, 'ready');
    await expect.poll(() => updates.length, POLL).toBe(1);
    expectIncrementalUpdate(updates[0], 'ready');
    // 第二条改了条件读的 body：它的重数是唯一一次查询，第一条若也重数，这里会是两次
    await updateNote(a, id, { body: 'x' });
    await expect.poll(() => counts.at(-1), POLL).toBe(0);
    expect(queries).toHaveBeenCalledTimes(1);
  });

  it.each(['findAll', 'find', 'findByCursor'] as const)(
    '接收端 %s 结果为空，另一个连接的增量 UPDATE 让实体首次满足复合筛选',
    async queryType => {
      const { a, b, id } = await openPair();
      const repository = b.entityManager.getRepository(ConformanceNote);
      const options = { where, orderBy: [{ field: 'id', sort: 'asc' as const }], limit: 10 };
      const results: string[][] = [];
      const subscription = repository[queryType](options).subscribe(notes => {
        results.push(notes.map(note => note.id));
      });
      cleanups.push(() => subscription.unsubscribe());
      await expect.poll(() => results.at(-1), POLL).toEqual([]);
      expect(b.entityManager.hasEntityRef(ConformanceNote, id)).toBe(false);
      const updates = receivedUpdates(b, id);

      await renameNote(a, id, 'ready');
      await expect.poll(() => updates.length, POLL).toBe(1);
      expectIncrementalUpdate(updates[0], 'ready');
      await expect.poll(() => results.at(-1), POLL).toEqual([id]);
    }
  );

  it('findAll 单字段筛选已知新匹配时，新增结果仍包含未改的完整字段', async () => {
    const { a, b, id } = await openPair();
    const results: Array<Array<{ id: string; title: string; body: string | null }>> = [];
    const subscription = b.entityManager
      .getRepository(ConformanceNote)
      .findAll({ where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'ready' }] } })
      .subscribe(notes => {
        results.push(notes.map(note => ({ id: note.id, title: note.title, body: note.body })));
      });
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => results.at(-1), POLL).toEqual([]);
    expect(b.entityManager.hasEntityRef(ConformanceNote, id)).toBe(false);
    const updates = receivedUpdates(b, id);

    await renameNote(a, id, 'ready');
    await expect.poll(() => updates.length, POLL).toBe(1);
    expectIncrementalUpdate(updates[0], 'ready');
    await expect.poll(() => results.at(-1), POLL).toEqual([{ id, title: 'ready', body: 'shared' }]);
  });

  it('findAll 使用空筛选时，已缓存完整实体的跨 Tab 更新继续走增量合并', async () => {
    const { a, b, id } = await openPair();
    const results: Array<Array<{ id: string; title: string; body: string | null }>> = [];
    const subscription = b.entityManager
      .getRepository(ConformanceNote)
      .findAll({ where: { combinator: 'and', rules: [] } })
      .subscribe(notes => {
        results.push(notes.map(note => ({ id: note.id, title: note.title, body: note.body })));
      });
    cleanups.push(() => subscription.unsubscribe());
    await expect.poll(() => results.at(-1), POLL).toEqual([{ id, title: 'draft', body: 'shared' }]);
    const adapter = await b.getAdapter('wa-sqlite');
    const queries = vi.spyOn(adapter, 'runInReadTransaction');
    cleanups.push(() => queries.mockRestore());
    const updates = receivedUpdates(b, id);

    await renameNote(a, id, 'ready');
    await expect.poll(() => updates.length, POLL).toBe(1);
    expectIncrementalUpdate(updates[0], 'ready');
    await expect.poll(() => results.at(-1), POLL).toEqual([{ id, title: 'ready', body: 'shared' }]);
    expect(queries).not.toHaveBeenCalled();
  });
});

describe('另一条连接的写事务进行中', () => {
  it('仓库读不等它，读到已提交的数据；它提交之后读到新值', async () => {
    const { a, b, id } = await openPair();
    const writer = await a.getAdapter('wa-sqlite');
    const reader = await b.getAdapter('wa-sqlite');
    const table = get_table_name_by_metadata(getEntityMetadata(ConformanceNote), WorktreeTableSet.MAIN);
    const readTitles = async (): Promise<string[]> => {
      const { results } = await reader.readQuery(`SELECT title FROM "${table}"`);
      return results[0].rows.map(row => String(row[0]));
    };
    const written = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const writing = writer.transaction(async (executor: TransactionExecutor) => {
      const repository = executor.getRepository(ConformanceNote);
      const [note] = await repository.find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
      });
      await repository.update(note, { title: 'ready' });
      written.resolve();
      await release.promise;
    });
    await written.promise;

    try {
      // 两种读都在对方提交之前返回；还要等写锁的话，这里等到超时
      expect(await beforeDeadline(readTitles())).toEqual(['draft']);
      expect(await beforeDeadline(reader.getRepository(ConformanceNote).count({ where }))).toBe(0);
    } finally {
      release.resolve();
      await writing;
    }
    expect(await readTitles()).toEqual(['ready']);
  });
});
