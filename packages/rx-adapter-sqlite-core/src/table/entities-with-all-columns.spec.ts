/**
 * @fileoverview 引导收尾重建变更触发器时，哪些实体的表已经结构齐全。
 *
 * 在真实 SQLite 上跑；整条 `connect()` 的行为见 `rx-adapter-electron` 的 `change-triggers-after-migration.spec.ts`。
 */
import { Entity, EntityBase, PropertyType, RelationKind, WorktreeTableSet } from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { entities_with_all_columns } from './entities-with-all-columns.js';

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

const BASE = '"id", "createdAt", "updatedAt", "createdBy", "updatedBy"';

describe('entities_with_all_columns', () => {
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

  const complete = () => entities_with_all_columns(executor, WorktreeTableSet.MAIN, [Book, Shelf]);

  it('列都在的留下，保持原来的顺序；几张表也只查一次', async () => {
    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "shelf_label")`);
    db.exec(`CREATE TABLE "columns$Book" (${BASE}, "title", "shelfId", "应用自己多加的列")`);

    expect(await complete()).toEqual([Book, Shelf]);
    expect(statements).toBe(1);
  });

  it('表还没建、缺普通列、缺外键列的都不算', async () => {
    db.exec(`CREATE TABLE "columns$Book" (${BASE}, "title")`);
    expect(await complete()).toEqual([]);

    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "label")`);
    expect(await complete()).toEqual([]);

    db.exec(`ALTER TABLE "columns$Book" ADD COLUMN "shelfId"`);
    expect(await complete()).toEqual([Book]);
  });

  it('别的表有同名列不算数', async () => {
    db.exec(`CREATE TABLE "columns$Book" (${BASE}, "title")`);
    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "shelf_label", "shelfId")`);

    expect(await complete()).toEqual([Shelf]);
  });

  it('列名大小写不同仍是同一列', async () => {
    db.exec(`CREATE TABLE "columns$Shelf" (${BASE}, "Shelf_Label")`);

    expect(await complete()).toEqual([Shelf]);
  });
});
