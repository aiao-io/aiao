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
});
