import { uuid } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import { sqliteWasmFactory } from './sqlite-wasm-factory.js';

const databases: AiaoRxAdapterSqlite[] = [];
const all = { where: { combinator: 'and' as const, rules: [] } };

async function open(dbName: string): Promise<AiaoRxAdapterSqlite> {
  const adapter = await sqliteWasmFactory.createAdapter<AiaoRxAdapterSqlite>({
    dbName,
    entities: [ConformanceNote],
    persistent: true
  });
  databases.push(adapter);
  return adapter;
}

const insert = (adapter: AiaoRxAdapterSqlite, title: string) =>
  adapter.transaction(async executor => {
    const entity = adapter.rx.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title, body: null });
    await executor.getRepository(ConformanceNote).create(entity);
  });

const titles = (adapter: AiaoRxAdapterSqlite) =>
  adapter.transaction(async executor => {
    const rows = await executor.getRepository(ConformanceNote).find(all);
    return rows.map(row => row.title).sort();
  }, false);

afterEach(async () => {
  const adapters = databases.splice(0);
  for (const adapter of adapters) await adapter.rx.disconnectAll();
  await adapters[0]?.dropStorage();
});

describe('主线程 IndexedDB 上的独立连接（US-241）', () => {
  it('同库的两条连接同时写时排队，每条记录都写进主检出位', async () => {
    const dbName = `idb-${uuid().slice(0, 16)}`;
    const first = await open(dbName);
    const second = await open(dbName);
    await Promise.all([insert(first, '甲'), insert(second, '乙')]);
    expect(await titles(first)).toEqual(['乙', '甲']);
    expect(await titles(second)).toEqual(['乙', '甲']);
  });

  it('一条连接的写事务进行中，另一条的仓库读不等它、读到已提交的数据', async () => {
    const dbName = `idb-${uuid().slice(0, 16)}`;
    const writer = await open(dbName);
    const reader = await open(dbName);
    await insert(writer, '已提交');
    const written = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const writing = writer.transaction(async executor => {
      const entity = writer.rx.entityManager.createEntityRef(ConformanceNote, {
        id: uuid(),
        title: '未提交',
        body: null
      });
      await executor.getRepository(ConformanceNote).create(entity);
      written.resolve();
      await release.promise;
    });
    await written.promise;

    const repository = reader.getRepository(ConformanceNote);
    try {
      // 等写锁的读要退避到用尽才以 lock_timeout 失败，这里直接就有结果
      expect((await repository.find(all)).map(row => row.title)).toEqual(['已提交']);
      expect(await repository.count(all)).toBe(1);
    } finally {
      release.resolve();
      await writing;
    }
    expect(await repository.count(all)).toBe(2);
  });
});
