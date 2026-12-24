import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxUniqueViolationError,
  type EntityType,
  getEntityMetadata,
  SyncType,
  WorktreeTableSet
} from '@aiao/rx';
import { get_table_name_by_metadata, quote_sql_identifier } from '@aiao/rx-adapter-sqlite-core';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import {
  runUniqueViolationSuite,
  uniqueViolationFixtures,
  UniqueViolationItem,
  type UniqueViolationSuiteFactory
} from '@aiao/rx-test/unique-violation';
import sqliteWasmUrl from '@subframe7536/sqlite-wasm/wasm?url&inline';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

const ADAPTER_NAME = 'sqlite-wasm';

const connect = async (dbName: string, entities: readonly EntityType[], history = false) => {
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities: [...entities],
    sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
  });
  if (history) rx.use(aiaoRxPluginHistory);
  rx.adapter(
    ADAPTER_NAME,
    async database => new AiaoRxAdapterSqlite(database, { vfs: 'memory', batchTimeout: 1, wasmUrl: sqliteWasmUrl })
  );
  const adapter = (await rx.connect(ADAPTER_NAME)) as unknown as AiaoRxAdapterSqlite;
  return { rx, adapter };
};

/**
 * 唯一冲突归一（US-105 AC#3 / #4 / #6 / #16）的 SQLite runner。
 *
 * @remarks
 * 行为来自 sqlite-core 共享层，这里用 sqlite-wasm 的真实引擎钉住报错原文的两种写法：
 * 普通索引报 `表.列`，表达式（`normalized`）索引报 `index '名'`。
 */
const factory: UniqueViolationSuiteFactory = {
  name: ADAPTER_NAME,
  createDatabase: async ({ dbName, entities }) => {
    const { rx } = await connect(dbName, entities);
    return {
      rx,
      dispose: async () => {
        await rx.disconnectAll();
      }
    };
  }
};

runUniqueViolationSuite({ factory });

/** 影子表的表名带后缀、条件唯一的索引名换了哈希，报错里出现的都是影子表那一套名字。 */
describe('唯一冲突归一：可写检出位的影子表', () => {
  const tableSet = WorktreeTableSet.of('wt_unique', uniqueViolationFixtures);
  const heldBranch = 'held';
  let rx: AiaoRx;

  beforeEach(async () => {
    const connection = await connect(`unique-violation-worktree-${crypto.randomUUID()}`, uniqueViolationFixtures, true);
    const { adapter } = connection;
    rx = connection.rx;
    await rx.versionManager.createBranch(heldBranch);
    const branchTable = quote_sql_identifier(
      get_table_name_by_metadata(getEntityMetadata(AiaoRxBranch), WorktreeTableSet.MAIN)
    );
    await adapter.internalQuery(`UPDATE ${branchTable} SET "activeKey" = ? WHERE "id" = ?`, [
      tableSet.holderKey,
      heldBranch
    ]);
    await adapter.transaction(
      executor =>
        adapter.createWorktreeTableSet(executor, tableSet, {
          branchId: heldBranch,
          actions: { inserts: new Map(), updates: new Map(), deletes: new Map() }
        }),
      false
    );
    await rx.mountWorktreeTableSet(tableSet);
  });

  afterEach(async () => {
    await rx.disconnectAll();
  });

  it.each([
    { name: '唯一属性', fields: ['label'], values: { label: '办公设备' } },
    { name: '联合唯一索引', fields: ['category', 'code'], values: { category: 'A', code: '01' } },
    { name: '条件唯一索引', fields: ['batch'], values: { batch: 'B-1', state: 'released' } },
    { name: 'normalized 唯一索引', fields: ['title', 'variant'], values: { title: 'ReadMe', variant: '1' } },
    { name: 'normalized 的条件唯一索引', fields: ['alias'], values: { alias: 'Main', state: 'released' } }
  ])('$name：单条与批量写入都归一到字段', async ({ fields, values }) => {
    let sequence = 0;
    const item = () => {
      sequence += 1;
      return new UniqueViolationItem({
        label: `label-${sequence}`,
        title: `title-${sequence}`,
        alias: `alias-${sequence}`,
        ...values
      });
    };
    const expected = { namespace: 'unique-violation-fixtures', entity: 'UniqueViolationItem', fields };
    await rx.entityManager.save(item());

    const single = rx.entityManager.save(item());
    await expect(single).rejects.toBeInstanceOf(AiaoRxUniqueViolationError);
    await expect(single).rejects.toMatchObject(expected);
    const batch = rx.entityManager.saveMany([item(), item()]);
    await expect(batch).rejects.toBeInstanceOf(AiaoRxUniqueViolationError);
    await expect(batch).rejects.toMatchObject(expected);
  });
});
