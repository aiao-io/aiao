/**
 * @fileoverview 按库读本机存储占用（US-242 AC#1～AC#3）：与 SQLite 系共享套件 `storageUsageSuite` 同一组用例，跑在 PGlite 上。
 *
 * @remarks
 * 读数是 `pg_database_size(current_database())`：关系文件按 8 KiB 的页分配，误差口径与 SQLite 系相同——
 * 一批写入的增长不低于写入的字节数，也不超过它的 4 倍（业务表与变更日志各一份，加上页的填充率与 TOAST）。
 */

import { AiaoRx, AiaoRxBranch, cloneEntityClasses, SyncType, WorktreeTableSet, type EntityType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { generateDbName } from './test-utils.js';

const BATCH_ROWS = 256;
const TITLE_BYTES = 1024;
const GROWTH_CEILING = 4;

const opened: AiaoRx[] = [];

afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
});

const open = async (): Promise<{ rx: AiaoRx; adapter: AiaoRxAdapterPGlite; Note: EntityType }> => {
  const [Note] = cloneEntityClasses([Todo]);
  const rx = new AiaoRx({
    dbName: generateDbName(),
    multiInstance: false,
    entities: [Note],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.use(aiaoRxPluginHistory);
  opened.push(rx);
  const adapter = (await rx.connect('pglite')) as AiaoRxAdapterPGlite;
  return { rx, adapter, Note };
};

const writeBatch = async (adapter: AiaoRxAdapterPGlite, start: number): Promise<void> => {
  await adapter.transaction(async executor => {
    for (let index = start; index < start + BATCH_ROWS; index++) {
      const now = new Date().toISOString();
      await executor.query(
        'INSERT INTO "public"."todos" ("id", "title", "completed", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5)',
        [crypto.randomUUID(), `${index}`.padEnd(TITLE_BYTES, 'x'), false, now, now]
      );
    }
  });
};

describe('AiaoRxAdapterPGlite.storageUsage（US-242）', () => {
  it('AC#1：返回字节数；写入一批之后增长，量级与写入量相符', async () => {
    const { adapter } = await open();
    const before = await adapter.storageUsage();
    expect(before).toBeGreaterThan(0);

    await writeBatch(adapter, 0);
    const growth = (await adapter.storageUsage()) - before;

    const written = BATCH_ROWS * TITLE_BYTES;
    expect(growth).toBeGreaterThanOrEqual(written);
    expect(growth).toBeLessThanOrEqual(written * GROWTH_CEILING);
  });

  it('AC#2：读数包含可写检出位的影子表集与全文索引；移除之后下降', async () => {
    const { rx, adapter, Note } = await open();
    await writeBatch(adapter, 0);
    const tableSet = WorktreeTableSet.of('wt_usage', [Note]);
    const without = await adapter.storageUsage();

    await rx.versionManager.createBranch('usage-held');
    await adapter.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxBranch);
      const [held] = await repository.find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: 'usage-held' }] }
      });
      await repository.update(held, { activeKey: tableSet.holderKey });
      await adapter.createWorktreeTableSet(executor, tableSet, {
        branchId: 'usage-held',
        actions: { inserts: new Map(), updates: new Map(), deletes: new Map() }
      });
    }, false);
    const withSet = await adapter.storageUsage();
    expect(withSet).toBeGreaterThan(without);

    await adapter.internalQuery(
      `CREATE INDEX "usage_fts" ON "public"."todos" USING gin (to_tsvector('simple', "title"))`
    );
    const withIndex = await adapter.storageUsage();
    expect(withIndex).toBeGreaterThan(withSet);

    await adapter.internalQuery('DROP INDEX "public"."usage_fts"');
    await adapter.transaction(executor => adapter.dropWorktreeTableSet(executor, tableSet), false);
    expect(await adapter.storageUsage()).toBeLessThan(withSet);
  });

  it('AC#3：两个库各算各的，写进一个库不改变另一个的读数', async () => {
    const mine = await open();
    const other = await open();
    const otherBefore = await other.adapter.storageUsage();

    await writeBatch(mine.adapter, 0);

    expect(await other.adapter.storageUsage()).toBe(otherBefore);
  });

  it('没连着：本机没有的库读 0、有的库读出与连着时同一个数，都不连接实例；别的数据目录明确拒绝', async () => {
    const dbName = generateDbName();
    const idb = (): AiaoRx => {
      const rx = new AiaoRx({
        dbName,
        multiInstance: false,
        entities: cloneEntityClasses([Todo]),
        sync: { local: { adapter: 'pglite' }, type: SyncType.None }
      });
      rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb' }));
      opened.push(rx);
      return rx;
    };
    const writer = idb();
    const reader = idb();
    const detached = (await reader.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    expect(await detached.storageUsage()).toBe(0);

    const connected = (await writer.connect('pglite')) as AiaoRxAdapterPGlite;
    await writeBatch(connected, 0);
    const usage = await connected.storageUsage();
    await writer.disconnectAll();

    expect(await detached.storageUsage()).toBe(usage);
    await connected.dropStorage();

    const elsewhere = new AiaoRxAdapterPGlite(reader, { dataDir: 'opfs-ahp://usage-elsewhere' });
    await expect(elsewhere.storageUsage()).rejects.toThrow(/不支持判断存储/);
  });
});
