import { AiaoRx, SyncType, WorktreeTableSet, cloneEntityClasses, getEntityMetadata } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { AdapterFactory } from './adapter-factory.js';
import { Todo } from './fixtures/Todo.js';
import { create_worktree_table_set, drop_worktree_table_set } from './test-utils.js';

/** 每批写入的行数与每行标题的字节数：一批约 256 KiB，远大于一页（4 KiB）的量级误差 */
const BATCH_ROWS = 256;
const TITLE_BYTES = 1024;

/**
 * 误差口径：读数是在用的页（`(page_count - freelist_count) × page_size`）。一批写入的增长不低于写入的字节数
 * （行头与页内空隙只会多不会少），也不超过它的 4 倍：标题在业务表里一份、在变更日志的 patch 里又一份，
 * 每份再按 B 树页至少半满、跨页的行另占溢出页算。IndexedDB 系 VFS 每块另有键与记录开销，不在读数里。
 */
const GROWTH_CEILING = 4;

/**
 * 按库读本机存储占用（US-242 AC#1～AC#4）：读数随写入增长且量级相符，包含影子表集与全文索引、删掉之后下降，
 * 同一站点下两个库各算各的；没连着时不连接实例也能读，认不出存储的后端明确拒绝，不拿估算顶替。
 */
export function storageUsageSuite(factory: AdapterFactory): void {
  describe(`Storage usage [${factory.name}]`, { concurrent: false }, () => {
    let adapter: AiaoRxAdapterSqliteBase;
    let fts5 = false;
    const title = (index: number): string => `${index}`.padEnd(TITLE_BYTES, 'x');
    const todoTable = quote_sql_identifier(get_table_name_by_metadata(getEntityMetadata(Todo), WorktreeTableSet.MAIN));

    const writeBatch = async (target: AiaoRxAdapterSqliteBase, start: number): Promise<void> => {
      const values = Array.from({ length: BATCH_ROWS }, (_, offset) => {
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        return [id, title(start + offset), 0, now, now];
      });
      await target.transaction(async executor => {
        for (const row of values) {
          await executor.query(
            `INSERT INTO ${todoTable} ("id", "title", "completed", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)`,
            row
          );
        }
      });
    };

    beforeAll(async () => {
      adapter = await factory.createAdapter<AiaoRxAdapterSqliteBase>({ entities: [Todo] });
      const options = await adapter.internalQuery('PRAGMA compile_options');
      fts5 = options.results.flatMap(result => result.rows).some(row => String(row[0]) === 'ENABLE_FTS5');
    });

    afterAll(async () => {
      if (adapter) await adapter.rx.disconnectAll();
    });

    it('AC#1：返回字节数；写入一批之后增长，量级与写入量相符', async () => {
      const before = await adapter.storageUsage();
      expect(before).toBeGreaterThan(0);

      await writeBatch(adapter, 0);
      const growth = (await adapter.storageUsage()) - before;

      const written = BATCH_ROWS * TITLE_BYTES;
      expect(growth).toBeGreaterThanOrEqual(written);
      expect(growth).toBeLessThanOrEqual(written * GROWTH_CEILING);
    });

    it('AC#2：读数包含可写检出位的影子表集；移除检出位之后下降', async () => {
      const tableSet = WorktreeTableSet.of('wt_usage', [Todo]);
      const without = await adapter.storageUsage();

      await adapter.rx.versionManager.createBranch('usage-held');
      await create_worktree_table_set(adapter, tableSet, 'usage-held');
      const withSet = await adapter.storageUsage();
      expect(withSet).toBeGreaterThan(without);

      await drop_worktree_table_set(adapter, tableSet);
      expect(await adapter.storageUsage()).toBeLessThan(withSet);
    });

    it('AC#2：读数包含全文索引；删掉之后下降（引擎没编进 FTS5 时只核对引擎确实没有）', async () => {
      if (!fts5) {
        await expect(adapter.internalQuery('CREATE VIRTUAL TABLE usage_fts USING fts5(body)')).rejects.toThrow(/fts5/);
        return;
      }
      const without = await adapter.storageUsage();
      await adapter.internalQuery('CREATE VIRTUAL TABLE usage_fts USING fts5(body)');
      await adapter.internalQuery(`INSERT INTO usage_fts (body) SELECT "title" FROM ${todoTable}`);
      const withIndex = await adapter.storageUsage();
      expect(withIndex).toBeGreaterThan(without);

      await adapter.internalQuery('DROP TABLE usage_fts');
      expect(await adapter.storageUsage()).toBeLessThan(withIndex);
    });

    it('AC#3：同一站点下两个库各算各的，写进一个库不改变另一个的读数', async () => {
      const other = await factory.createAdapter<AiaoRxAdapterSqliteBase>({ entities: [] });
      try {
        const otherBefore = await other.storageUsage();
        const mineBefore = await adapter.storageUsage();

        await writeBatch(adapter, BATCH_ROWS * 10);

        expect(await adapter.storageUsage()).toBeGreaterThan(mineBefore);
        expect(await other.storageUsage()).toBe(otherBefore);
        expect(otherBefore).toBeLessThan(mineBefore);
      } finally {
        await other.rx.disconnectAll();
        await factory.cleanupAdapter?.(other);
      }
    });

    it('没连着：本机没有的库读 0、有的库读出与连着时同一个数，都不连接实例；认不出存储的后端明确拒绝', async () => {
      const harness = factory.deviceStorage;
      if (!harness || harness.inspectionUnsupported !== undefined) {
        const detached = await factory.createAdapter<AiaoRxAdapterSqliteBase>({ entities: [] });
        await detached.rx.disconnectAll();
        await factory.cleanupAdapter?.(detached);
        await expect(detached.storageUsage()).rejects.toThrow(/判断不了本库的存储在不在/);
        return;
      }
      const dbName = `usage-${crypto.randomUUID().slice(0, 8)}`;
      const open = (): AiaoRx => {
        const rx = new AiaoRx({
          dbName,
          entities: cloneEntityClasses([Todo]),
          sync: { local: { adapter: harness.adapterName }, type: SyncType.None }
        });
        rx.adapter(harness.adapterName, db => harness.createAdapter(db));
        return rx;
      };
      const writer = open();
      const reader = open();
      try {
        const absent = (await reader.getAdapter(harness.adapterName)) as AiaoRxAdapterSqliteBase;
        expect(await absent.storageUsage()).toBe(0);

        const connected = (await writer.connect(harness.adapterName)) as AiaoRxAdapterSqliteBase;
        await writeBatch(connected, 0);
        const usage = await connected.storageUsage();
        await writer.disconnectAll();

        expect(await absent.storageUsage()).toBe(usage);
        expect(await firstValueFrom(reader.connected$)).toBe(false);
      } finally {
        await writer.disconnectAll();
        await ((await writer.getAdapter(harness.adapterName)) as AiaoRxAdapterSqliteBase).dropStorage?.();
        await harness.release?.();
      }
    });
  });
}
