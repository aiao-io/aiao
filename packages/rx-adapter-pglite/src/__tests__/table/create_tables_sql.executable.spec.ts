/**
 * @fileoverview PGL-014：公开 SQL helper 的返回值必须真的能执行
 *
 * `create_tables_sql` 的 TSDoc 示例写着 `await adapter.query(sql)`，
 * 但返回串里保留着 `---STATEMENT_SEPARATOR---` 哨兵，送进 PG 必 42601。
 * 既有 20 条用例全是 `toContain` 字符串快照，一条都没执行过。
 */
import { AiaoRx, SyncType, WorktreeTableSet } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { ENTITIES, User } from '@aiao/rx-test/shop';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { PGliteClient } from '../../PGliteClient.js';
import { create_tables_sql } from '../../table/create_tables_sql.js';

const STATEMENT_SEPARATOR = '---STATEMENT_SEPARATOR---';

describe('PGL-014 create_tables_sql 可执行性', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    rx = new AiaoRx({
      dbName: `create-tables-executable-${Date.now()}`,
      context: { userId: 'test-user' },
      entities: [...ENTITIES, Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async db => {
      adapter = new AiaoRxAdapterPGlite(db, { store: 'memory' });
      return adapter;
    });
    await rx.connect('pglite');
  });

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  it('返回值不得残留语句分隔哨兵', async () => {
    const sql = await create_tables_sql(adapter, WorktreeTableSet.MAIN, [Todo]);
    expect(sql).not.toContain(STATEMENT_SEPARATOR);
  });

  it('所有 CREATE TABLE 必须排在所有 trigger 之前', async () => {
    const sql = await create_tables_sql(adapter, WorktreeTableSet.MAIN, [User, Todo]);

    const lastCreateTable = sql.lastIndexOf('CREATE TABLE');
    const firstTriggerFunction = sql.indexOf('CREATE OR REPLACE FUNCTION');

    expect(lastCreateTable).toBeGreaterThan(-1);
    expect(firstTriggerFunction).toBeGreaterThan(-1);
    // 交错生成时最后一张表会排在第一个 trigger 之后
    expect(lastCreateTable).toBeLessThan(firstTriggerFunction);
  });

  it('返回值可以在一个干净的库上直接执行', async () => {
    const sql = await create_tables_sql(adapter, WorktreeTableSet.MAIN, adapter.rx.config.entities);

    const fresh = new PGliteClient();
    await fresh.init(`create-tables-executable-target-${Date.now()}`, { store: 'memory' });
    try {
      await expect(fresh.exec(sql)).resolves.toBeDefined();
    } finally {
      await fresh.disconnect();
    }
  });
});
