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
import { addColumnStatements, declaredForeignKeys, newColumnIndexes } from '../../table/create_table_sql.js';
import { foreignKeyConstraintStatements } from '../../table/foreign-key-constraints.js';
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
const ALTER = 'ALTER TABLE "test"."ac_types" ADD COLUMN';

describe('addColumnStatements', () => {
  it('可空字段只加一列', () => {
    expect(add('body')).toEqual([expect.stringMatching(/ADD COLUMN "body" \w+;$/)]);
  });

  it('常量默认值与非空、取值检查一起带上', () => {
    const columns = add('pinned', 'kind');

    expect(columns[0]).toMatch(/"pinned" boolean .*DEFAULT true/);
    expect(columns[0]).toContain('NOT NULL');
    expect(columns[1]).toContain('NOT NULL');
    expect(columns[1]).toContain("DEFAULT 'memo'");
    expect(columns[1]).toMatch(/CHECK .*'memo'.*'task'/);
  });

  it.each(['secret', 'grade'])('可空的加密字段 %s：没有默认值，也没有取值检查', name => {
    const [column] = add(name);

    expect(column).toContain(`${ALTER} "${name}" `);
    expect(column).not.toMatch(/CHECK|DEFAULT/);
  });

  it('默认值是当前时刻：先补成空，再设默认值，不把升级的时刻填给旧行', () => {
    expect(add('seenAt')).toEqual([
      expect.stringMatching(/ADD COLUMN "seenAt" [\w() ]+;$/),
      'ALTER TABLE "test"."ac_types" ALTER COLUMN "seenAt" SET DEFAULT now();'
    ]);
    expect(add('seenAt')[0]).not.toContain('DEFAULT');
  });

  it('按物理列名找字段', () => {
    expect(add('due_at')[0]).toContain(`${ALTER} "due_at" `);
    expect(() => add('dueAt')).toThrow('没有声明列 dueAt');
  });

  it('可空关系：列与外键约束分开', () => {
    const child = getEntityMetadata(AcChild);
    const columns = ['parentId', 'cardId'];

    expect(addColumnStatements(adapter, child, columns, WorktreeTableSet.MAIN)).toEqual([
      expect.stringContaining('ADD COLUMN "parentId" '),
      expect.stringContaining('ADD COLUMN "cardId" ')
    ]);
    expect(declaredForeignKeys(adapter, child, ['title', ...columns], WorktreeTableSet.MAIN)).toEqual([
      {
        column: 'parentId',
        create: expect.stringMatching(
          /ADD CONSTRAINT "public\.ac_child_parentId_fk" FOREIGN KEY \("parentId"\) REFERENCES "public"\."AcParent"\("id"\) ON DELETE CASCADE/
        ),
        createUnnamed: expect.stringMatching(
          /"ac_child" ADD FOREIGN KEY \("parentId"\) REFERENCES "public"\."AcParent"\("id"\) ON DELETE CASCADE/
        )
      },
      {
        column: 'cardId',
        create: expect.stringMatching(/FOREIGN KEY \("cardId"\) REFERENCES "public"\."AcParent"/),
        createUnnamed: expect.stringContaining('"ac_child" ADD FOREIGN KEY ("cardId")')
      }
    ]);
  });
});

describe('newColumnIndexes', () => {
  const indexes = (...columns: string[]) =>
    newColumnIndexes(adapter, metadata, columns, WorktreeTableSet.MAIN).map(({ drop, create }) => [drop, create]);

  it('唯一字段自己的唯一索引，与用到新列的普通索引', () => {
    expect(indexes('slug')).toEqual([
      [
        'DROP INDEX IF EXISTS "test"."idx_test_ac_types_slug";',
        'CREATE UNIQUE INDEX "idx_test_ac_types_slug" on "test"."ac_types" ("slug" bpchar_ops);'
      ],
      [
        'DROP INDEX IF EXISTS "test"."idx_ac_types_by_body";',
        'CREATE INDEX "idx_ac_types_by_body" ON "test"."ac_types"("body", "slug");'
      ]
    ]);
  });

  it('索引写的是属性名，按物理列名也找得到', () => {
    expect(indexes('due_at')).toEqual([
      [
        'DROP INDEX IF EXISTS "test"."idx_ac_types_by_due";',
        'CREATE UNIQUE INDEX "idx_ac_types_by_due" ON "test"."ac_types"("due_at");'
      ]
    ]);
  });

  it('一对一关系的外键列带唯一索引', () => {
    expect(newColumnIndexes(adapter, getEntityMetadata(AcChild), ['cardId'], WorktreeTableSet.MAIN)).toMatchObject([
      { ofColumn: true, unique: true, create: expect.stringMatching(/^CREATE UNIQUE INDEX .*\("cardId"\);$/) }
    ]);
  });
});

describe('foreignKeyConstraintStatements', () => {
  const nameOf = (column: string) => `public.ac_child_${column}_fk`;
  const ALTER_CHILD = 'ALTER TABLE "public"."ac_child"';
  const rename = (from: string, to: string) => `${ALTER_CHILD} RENAME CONSTRAINT "${nameOf(from)}" TO "${nameOf(to)}";`;
  const drop = (column: string) => `${ALTER_CHILD} DROP CONSTRAINT "${nameOf(column)}";`;

  /** 库里的约束写成 `[名字里的列, 实际管的列]`；返回建约束之前那几条 */
  const released = async (stored: readonly (readonly [string, string])[], columns = ['parentId']) => {
    const rows = stored.map(([named, column]) => ({ name: nameOf(named), column }));
    const reader = { query: async () => ({ rows, fields: [] }) } as unknown as PGliteRowReader;
    const child = getEntityMetadata(AcChild);
    const statements = await foreignKeyConstraintStatements(adapter, reader, child, columns, WorktreeTableSet.MAIN);
    const created = columns.map(column => expect.stringContaining(`ADD CONSTRAINT "${nameOf(column)}"`));
    expect(statements.slice(-columns.length)).toEqual(created);
    return statements.slice(0, -columns.length);
  };

  it('名字空着：直接建', async () => {
    expect(await released([['cardId', 'cardId']])).toEqual([]);
  });

  it('这一列自己已经有同名的：先删掉', async () => {
    expect(await released([['parentId', 'parentId']])).toEqual([drop('parentId')]);
  });

  it('名字被改过名的列占着：改成那一列自己的名字', async () => {
    expect(await released([['parentId', 'ownerId']])).toEqual([rename('parentId', 'ownerId')]);
  });

  it('让出来的名字也被占着：从最后一条改起', async () => {
    const chain = [
      ['parentId', 'cardId'],
      ['cardId', 'ownerId']
    ] as const;

    expect(await released(chain)).toEqual([rename('cardId', 'ownerId'), rename('parentId', 'cardId')]);
  });

  it('占着名字的列已经有自己的约束：多余的那条删掉', async () => {
    const stored = [
      ['parentId', 'ownerId'],
      ['ownerId', 'ownerId']
    ] as const;

    expect(await released(stored)).toEqual([drop('parentId')]);
  });

  it('两列互换过名字，其中一列还多占着一条：每列各留一条', async () => {
    const stored = [
      ['parentId', 'cardId'],
      ['cardId', 'ownerId'],
      ['ownerId', 'cardId']
    ] as const;

    expect(await released(stored)).toEqual([
      drop('ownerId'),
      rename('cardId', 'ownerId'),
      rename('parentId', 'cardId')
    ]);
  });

  it('一次给两列建，名字互相占着：都先删掉', async () => {
    const stored = [
      ['parentId', 'cardId'],
      ['cardId', 'parentId']
    ] as const;

    expect((await released(stored, ['parentId', 'cardId'])).sort()).toEqual([drop('cardId'), drop('parentId')]);
  });

  it('不是外键的列：什么都不出，也不读库', async () => {
    const reader = { query: () => expect.unreachable() } as unknown as PGliteRowReader;

    expect(
      await foreignKeyConstraintStatements(
        adapter,
        reader,
        getEntityMetadata(AcChild),
        ['title'],
        WorktreeTableSet.MAIN
      )
    ).toEqual([]);
  });
});
