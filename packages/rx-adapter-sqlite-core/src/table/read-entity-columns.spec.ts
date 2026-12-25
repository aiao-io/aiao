/**
 * @fileoverview 读出已有的表与实体声明对不对得上（US-045）。
 *
 * 在真实 SQLite 上跑；整条 `connect()` 的行为见 `rx-adapter-electron` 的 `entity-columns-upgrade.spec.ts`。
 */
import { Entity, EntityBase, getEntityMetadata, PropertyType, RelationKind, WorktreeTableSet } from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { read_entity_columns } from './read-entity-columns.js';

@Entity({
  name: 'Shelf',
  namespace: 'columns',
  properties: [{ name: 'label', columnName: 'shelf_label', type: PropertyType.string }]
})
class Shelf extends EntityBase {}

@Entity({
  name: 'Book',
  namespace: 'columns',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'shelf', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Shelf', mappedProperty: 'id', nullable: true }
  ]
})
class Book extends EntityBase {}

const BASE = '"id" TEXT PRIMARY KEY, "createdAt", "updatedAt", "createdBy", "updatedBy"';
const metadatas = [getEntityMetadata(Book), getEntityMetadata(Shelf)];

describe('read_entity_columns', () => {
  let db: RealSqliteDatabase;
  let statements: number;
  let executor: SqlExecutor;

  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    statements = 0;
    executor = {
      execute: async (sql, bindings) => {
        statements += 1;
        return { sql, rowsAffected: 0, elapsed: 0, results: [{ columns: [], rows: db.all(sql, bindings) as never }] };
      }
    };
  });
  afterEach(() => db.close());

  const read = async () => {
    const tables = await read_entity_columns(executor, WorktreeTableSet.MAIN, metadatas);
    return tables.map(table => table && { missing: table.missing, extra: table.extra });
  };

  it('都对得上：没有缺的也没有多的；几张表只查一次', async () => {
    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "shelf_label")`);
    db.exec(`CREATE TABLE "columns$Book" (${BASE}, "title", "shelfId")`);

    expect(await read()).toEqual([
      { missing: [], extra: [] },
      { missing: [], extra: [] }
    ]);
    expect(statements).toBe(1);
  });

  it('表还没建的是 undefined；缺普通列、缺外键列都列出来，写声明的名字', async () => {
    db.exec(`CREATE TABLE "columns$Book" (${BASE}, "shelf_label")`);

    expect(await read()).toEqual([{ missing: ['title', 'shelfId'], extra: [] }, undefined]);
  });

  it('列名大小写不同仍是同一列', async () => {
    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "Shelf_Label" TEXT NOT NULL)`);

    expect((await read())[1]).toEqual({ missing: [], extra: [] });
  });

  it('多出来的列只点名非空又没有默认值的；生成列与自增主键不算', async () => {
    db.exec(
      `CREATE TABLE "columns$Shelf" (${BASE}, "shelf_label",
        "必填" TEXT NOT NULL, "默认空" TEXT NOT NULL DEFAULT NULL, "有默认" TEXT NOT NULL DEFAULT 'x', "可空" TEXT,
        "gc_label" TEXT NOT NULL GENERATED ALWAYS AS ("必填") STORED)`
    );

    expect((await read())[1]).toEqual({ missing: [], extra: ['必填', '默认空'] });
  });
});
