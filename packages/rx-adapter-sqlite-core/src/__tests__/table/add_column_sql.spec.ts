/**
 * @fileoverview 给已有的表补列的语句（US-045）：列、约束与索引要和新建的表一样。
 *
 * 真实库上补完再比对结构的用例在 `rx-adapter-electron` 的 `entity-columns-added.spec.ts`。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  transitionMetadata,
  WorktreeTableSet
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '../../AiaoRxAdapterSqliteBase.js';
import { add_column_sql, new_column_index_sql } from '../../table/create_table_sql.js';

@Entity({ name: 'AcParent', properties: [{ name: 'title', type: PropertyType.string }] })
class AcParent extends EntityBase {}

@Entity({
  name: 'AcChild',
  tableName: 'ac_child',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'AcParent',
      mappedProperty: 'id',
      nullable: true,
      onDelete: 'CASCADE'
    },
    { name: 'card', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'AcParent', mappedProperty: 'id', nullable: true }
  ]
})
class AcChild extends EntityBase {}

class AddColumnTestAdapter extends AiaoRxAdapterSqliteBase {
  readonly name = 'sqlite-core-add-column-test';

  protected async createClient(): Promise<SqliteClientLike> {
    throw new Error('AddColumnTestAdapter.createClient must not be called');
  }
}

const rx = new AiaoRx({
  dbName: 'sqlite-core-add-column',
  entities: [AcParent, AcChild],
  sync: { local: { adapter: 'noop' }, type: SyncType.None }
});
rx.schemaManager.init();
const adapter = new AddColumnTestAdapter(rx);

const metadata = transitionMetadata({
  name: 'AcTypes',
  namespace: 'test',
  tableName: 'ac_types',
  properties: [
    { name: 'id', type: PropertyType.integer, primary: true },
    { name: 'body', type: PropertyType.string, nullable: true },
    { name: 'pinned', type: PropertyType.boolean, default: true },
    { name: 'kind', type: PropertyType.enum, enum: ['memo', 'task'], default: 'memo' },
    { name: 'meta', type: PropertyType.json, nullable: true },
    { name: 'secret', type: PropertyType.json, encrypted: true, nullable: true },
    { name: 'dueAt', columnName: 'due_at', type: PropertyType.date, nullable: true },
    { name: 'slug', type: PropertyType.string, nullable: true, unique: true },
    { name: 'seenAt', type: PropertyType.date, nullable: true, default: 'CURRENT_TIMESTAMP' }
  ],
  indexes: [
    { name: 'by_body', properties: ['body', 'slug'] },
    { name: 'by_due', properties: ['dueAt'], unique: true }
  ]
});

const add = (column: string): string => add_column_sql(adapter, metadata, column, WorktreeTableSet.MAIN);
const ALTER = 'ALTER TABLE "test$ac_types" ADD COLUMN';

describe('add_column_sql', () => {
  it('可空字段只有类型', () => {
    expect(add('body')).toBe(`${ALTER} "body" TEXT;`);
  });

  it('常量默认值与非空、取值检查一起带上', () => {
    expect(add('pinned')).toBe(`${ALTER} "pinned" INTEGER DEFAULT 1 NOT NULL CHECK ("pinned" in(0,1));`);
    expect(add('kind')).toMatch(/"kind" TEXT DEFAULT 'memo' NOT NULL CHECK .*'memo'.*'task'/);
  });

  it('可空的加密字段不带明文的取值检查', () => {
    expect(add('meta')).toContain('JSON_VALID("meta")');
    expect(add('secret')).not.toContain('CHECK');
    expect(add('secret')).not.toContain('DEFAULT');
  });

  it('按物理列名找字段', () => {
    expect(add('due_at')).toContain(`${ALTER} "due_at" `);
    expect(() => add('dueAt')).toThrow('没有声明列 dueAt');
  });

  it('默认值是当前时刻：SQLite 加列时不收它，补成没有默认值的可空列', () => {
    const sql = add_column_sql(adapter, metadata, 'seenAt', WorktreeTableSet.MAIN);

    expect(sql).toMatch(/^ALTER TABLE "test\$ac_types" ADD COLUMN "seenAt" \w+;$/);
  });

  it('可空关系：补外键列，级联配置与新建的表一致', () => {
    expect(add_column_sql(adapter, getEntityMetadata(AcChild), 'parentId', WorktreeTableSet.MAIN)).toMatch(
      /^ALTER TABLE "public\$ac_child" ADD COLUMN "parentId" TEXT REFERENCES "public\$AcParent"\("id"\) ON DELETE CASCADE/
    );
  });
});

describe('new_column_index_sql', () => {
  const indexes = (columns: string[], migrated: string[] = []): string[] =>
    new_column_index_sql(metadata, columns, migrated, WorktreeTableSet.MAIN);

  it('唯一字段建唯一索引；用到新列的普通索引先删同名的旧索引再建', () => {
    expect(indexes(['slug'])).toEqual([
      'CREATE UNIQUE INDEX "idx_test$ac_types_slug" on "test$ac_types"("slug");',
      'DROP INDEX IF EXISTS "idx_test$ac_types_by_body";',
      'CREATE INDEX "idx_test$ac_types_by_body" ON "test$ac_types"("body", "slug");'
    ]);
  });

  it('索引写的是属性名，按物理列名也找得到', () => {
    expect(indexes(['due_at'])).toEqual([
      'DROP INDEX IF EXISTS "idx_test$ac_types_by_due";',
      'CREATE UNIQUE INDEX "idx_test$ac_types_by_due" ON "test$ac_types"("due_at");'
    ]);
  });

  it('迁移补上的列：迁移可能自己建过唯一索引，先删再建', () => {
    expect(indexes([], ['slug']).slice(0, 2)).toEqual([
      'DROP INDEX IF EXISTS "idx_test$ac_types_slug";',
      'CREATE UNIQUE INDEX "idx_test$ac_types_slug" on "test$ac_types"("slug");'
    ]);
  });

  it('没有索引用到的列：什么都不建', () => {
    expect(indexes(['pinned'])).toEqual([]);
  });

  it('一对一关系的外键列带唯一索引', () => {
    expect(new_column_index_sql(getEntityMetadata(AcChild), ['cardId'], [], WorktreeTableSet.MAIN)).toEqual([
      expect.stringMatching(/^CREATE UNIQUE INDEX .*\("cardId"\);$/)
    ]);
  });
});
