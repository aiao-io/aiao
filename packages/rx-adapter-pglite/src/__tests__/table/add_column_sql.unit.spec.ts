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
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { addColumnStatements, newColumnIndexStatements } from '../../table/create_table_sql.js';
import type { PGliteRowReader } from '../../version/read_current_branch_id.js';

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

const rx = new AiaoRx({
  dbName: 'pglite-add-column-unit',
  entities: [AcParent, AcChild],
  sync: { local: { adapter: 'pglite' }, type: SyncType.None }
});
rx.schemaManager.init();
const adapter = new AiaoRxAdapterPGlite(rx, { store: 'memory' });

const metadata = transitionMetadata({
  name: 'AcTypes',
  namespace: 'test',
  tableName: 'ac_types',
  properties: [
    { name: 'id', type: PropertyType.integer, primary: true },
    { name: 'body', type: PropertyType.string, nullable: true },
    { name: 'pinned', type: PropertyType.boolean, default: true },
    { name: 'kind', type: PropertyType.enum, enum: ['memo', 'task'], default: 'memo' },
    { name: 'secret', type: PropertyType.json, encrypted: true, nullable: true },
    { name: 'grade', type: PropertyType.enum, enum: ['a', 'b'], encrypted: true, nullable: true },
    { name: 'dueAt', columnName: 'due_at', type: PropertyType.date, nullable: true },
    { name: 'slug', type: PropertyType.string, nullable: true, unique: true },
    { name: 'seenAt', type: PropertyType.date, nullable: true, default: 'CURRENT_TIMESTAMP' }
  ],
  indexes: [
    { name: 'by_body', properties: ['body', 'slug'] },
    { name: 'by_due', properties: ['dueAt'], unique: true }
  ]
});

const add = (...columns: string[]) => addColumnStatements(adapter, metadata, columns, WorktreeTableSet.MAIN);
/** 库里没有一个索引与声明一致 */
const noMatch = { query: async () => ({ rows: [], fields: [] }) } as unknown as PGliteRowReader;
const indexes = (added: string[], migrated: string[] = []) =>
  newColumnIndexStatements(adapter, noMatch, metadata, added, migrated, WorktreeTableSet.MAIN);
const ALTER = 'ALTER TABLE "test"."ac_types" ADD COLUMN';

describe('addColumnStatements', () => {
  it('可空字段只加一列', () => {
    expect(add('body').columns).toEqual([expect.stringMatching(/ADD COLUMN "body" \w+;$/)]);
  });

  it('常量默认值与非空、取值检查一起带上', () => {
    const { columns, foreignKeys } = add('pinned', 'kind');

    expect(columns[0]).toMatch(/"pinned" boolean .*DEFAULT true/);
    expect(columns[0]).toContain('NOT NULL');
    expect(columns[1]).toContain('NOT NULL');
    expect(columns[1]).toContain("DEFAULT 'memo'");
    expect(columns[1]).toMatch(/CHECK .*'memo'.*'task'/);
    expect(foreignKeys).toEqual([]);
  });

  it.each(['secret', 'grade'])('可空的加密字段 %s：没有默认值，也没有取值检查', name => {
    const [column] = add(name).columns;

    expect(column).toContain(`${ALTER} "${name}" `);
    expect(column).not.toMatch(/CHECK|DEFAULT/);
  });

  it('默认值是当前时刻：先补成空，再设默认值，不把升级的时刻填给旧行', () => {
    expect(add('seenAt').columns).toEqual([
      expect.stringMatching(/ADD COLUMN "seenAt" [\w() ]+;$/),
      'ALTER TABLE "test"."ac_types" ALTER COLUMN "seenAt" SET DEFAULT now();'
    ]);
    expect(add('seenAt').columns[0]).not.toContain('DEFAULT');
  });

  it('按物理列名找字段', () => {
    expect(add('due_at').columns[0]).toContain(`${ALTER} "due_at" `);
    expect(() => add('dueAt')).toThrow('没有声明列 dueAt');
  });

  it('可空关系：外键约束、列与一对一的唯一索引分开', async () => {
    const { columns, foreignKeys } = addColumnStatements(
      adapter,
      getEntityMetadata(AcChild),
      ['parentId', 'cardId'],
      WorktreeTableSet.MAIN
    );

    expect(columns).toEqual([
      expect.stringContaining('ADD COLUMN "parentId" '),
      expect.stringContaining('ADD COLUMN "cardId" ')
    ]);
    expect(foreignKeys).toEqual([
      expect.stringMatching(/FOREIGN KEY \("parentId"\) REFERENCES "public"\."AcParent"\("id"\) ON DELETE CASCADE/),
      expect.stringMatching(/FOREIGN KEY \("cardId"\) REFERENCES "public"\."AcParent"/)
    ]);
    expect(
      await newColumnIndexStatements(
        adapter,
        noMatch,
        getEntityMetadata(AcChild),
        ['cardId'],
        [],
        WorktreeTableSet.MAIN
      )
    ).toEqual([expect.stringMatching(/^CREATE UNIQUE INDEX .*\("cardId"\);$/)]);
  });
});

describe('newColumnIndexStatements', () => {
  it('唯一字段建唯一索引；用到新列的普通索引先删同名的旧索引再建', async () => {
    expect(await indexes(['slug'])).toEqual([
      'CREATE UNIQUE INDEX "idx_test_ac_types_slug" on "test"."ac_types" ("slug" bpchar_ops);',
      'DROP INDEX IF EXISTS "test"."idx_ac_types_by_body";',
      'CREATE INDEX "idx_ac_types_by_body" ON "test"."ac_types"("body", "slug");'
    ]);
  });

  it('索引写的是属性名，按物理列名也找得到', async () => {
    expect(await indexes(['due_at'])).toEqual([
      'DROP INDEX IF EXISTS "test"."idx_ac_types_by_due";',
      'CREATE UNIQUE INDEX "idx_ac_types_by_due" ON "test"."ac_types"("due_at");'
    ]);
  });

  it('迁移补上的列：迁移可能自己建过唯一索引，先删再建', async () => {
    expect((await indexes([], ['slug'])).slice(0, 2)).toEqual([
      'DROP INDEX IF EXISTS "test"."idx_test_ac_types_slug";',
      'CREATE UNIQUE INDEX "idx_test_ac_types_slug" on "test"."ac_types" ("slug" bpchar_ops);'
    ]);
  });
});
