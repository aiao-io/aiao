/**
 * @fileoverview 列比对的共用部分（US-045）：声明了哪些列、指纹要另外带哪些、报错写什么。
 */
import { describe, expect, it } from 'vitest';
import { AiaoRxColumnDriftError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import type { EntityMetadataOptions } from '../../entity/entity-options.interface.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import {
  assertEntityColumns,
  columnDriftReason,
  declaredColumnNames,
  inheritedColumns,
  isCurrentTimestampDefault,
  migrationColumnDefault,
  migrationColumnProperty,
  plainIndexesUsing,
  resolveSchemaEntities,
  undroppableColumnError
} from '../../system/column-drift.js';
import { WorktreeTableSet } from '../../system/worktree-table-set.js';

@Entity({ name: 'DriftFolder', namespace: 'drift', properties: [{ name: 'label', type: PropertyType.string }] })
class DriftFolder extends EntityBase {}

@Entity({
  name: 'DriftNote',
  namespace: 'drift',
  properties: [{ name: 'dueAt', columnName: 'due_at', type: PropertyType.date, nullable: true }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'DriftFolder',
      mappedProperty: 'notes',
      columnName: 'folder_id',
      nullable: true
    }
  ]
})
class DriftNote extends EntityBase {}

@Entity({
  name: 'DriftOwned',
  abstract: true,
  properties: [{ name: 'owner', columnName: 'owner_id', type: PropertyType.string }]
})
class DriftOwned extends EntityBase {}

@Entity({ name: 'DriftTask', namespace: 'drift', properties: [{ name: 'done', type: PropertyType.boolean }] })
class DriftTask extends DriftOwned {}

@Entity({
  name: 'DriftBadge',
  namespace: 'drift',
  properties: [
    { name: 'code', type: PropertyType.string, unique: true },
    { name: 'area', type: PropertyType.string },
    { name: 'rank', type: PropertyType.string }
  ],
  relations: [
    { name: 'owner', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'DriftFolder', mappedProperty: 'id', nullable: true },
    {
      name: 'cover',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'DriftFolder',
      mappedProperty: 'id',
      nullable: true,
      unique: true
    }
  ],
  indexes: [
    { name: 'pair', properties: ['area', 'code'], unique: true },
    { name: 'by_rank', properties: ['rank'] }
  ]
})
class DriftBadge extends EntityBase {}

const note = getEntityMetadata(DriftNote);
const folder = getEntityMetadata(DriftFolder);
const statements = {
  add: (_: unknown, column: string) => [`ADD ${column}`, `INDEX ${column}`],
  undroppable: async (_: unknown, column: string) => (column === 'stuck' ? 'error in table drift$folder' : undefined)
};

describe('列比对（US-045）', () => {
  it('声明的列取物理名：属性在前、外键在后，基类的也算', () => {
    expect(declaredColumnNames(note).slice(-2)).toEqual(['due_at', 'folder_id']);
    expect(declaredColumnNames(note)).toEqual(expect.arrayContaining(['id', 'createdAt', 'updatedBy']));
    expect(declaredColumnNames(getEntityMetadata(DriftTask))).toEqual(expect.arrayContaining(['owner_id', 'done']));
  });

  it('只继承 EntityBase 的没有另外要带的列；有别的基类时带上它的列', () => {
    expect(inheritedColumns(note)).toBeUndefined();
    expect(inheritedColumns(folder)).toBeUndefined();
    expect(inheritedColumns(getEntityMetadata(DriftTask))).toMatchObject([{ columnName: 'owner_id' }]);
  });

  it('表集指纹随基类的字段变化：多了一个，或者声明变了', () => {
    const level = { name: 'level', type: PropertyType.string } as const;
    const child = (...properties: NonNullable<EntityMetadataOptions['properties']>) => {
      @Entity({ name: 'DriftBase', abstract: true, properties })
      class DriftBase extends EntityBase {}
      @Entity({ name: 'DriftChild', properties: [{ name: 'title', type: PropertyType.string }] })
      class DriftChild extends DriftBase {}
      return WorktreeTableSet.schemaFingerprintOf([DriftChild]);
    };
    const versions = [child(), child(level), child({ ...level, nullable: true }), child({ ...level, default: '普通' })];
    expect(new Set(versions).size).toBe(versions.length);
    expect(child(level)).toBe(child(level));
  });

  it('都对得上，或者缺的列都能自动补时不抛', async () => {
    await assertEntityColumns([{ metadata: note, missing: [], extra: [] }], statements, []);
    await assertEntityColumns([{ metadata: note, missing: ['due_at', 'folder_id'], extra: [] }], statements, []);
  });

  it('删不掉的列不让用 dropColumn，报错里说清楚怎么办', async () => {
    const check = assertEntityColumns([{ metadata: folder, missing: [], extra: ['stuck'] }], statements, []);
    await expect(check).rejects.toMatchObject({
      drifts: [{ extra: [{ column: 'stuck', blockedBy: 'error in table drift$folder' }] }]
    });
    await expect(check).rejects.not.toThrow('executor.dropColumn(DriftFolder');
    await expect(check).rejects.toThrow(
      'undeclared column "stuck" is NOT NULL without a default, and this database cannot drop it ' +
        '(error in table drift$folder): drop the triggers and views it names first, in the same migration, and create ' +
        'them again after dropping the column; if a generated column uses the column, drop the generated column first; if a table constraint or a foreign key of another table uses the column, ' +
        'declare the field again, or rebuild that table'
    );
  });

  it('缺主键列：多半是改了名，不给会丢掉全部行标识的语句', async () => {
    const check = assertEntityColumns([{ metadata: folder, missing: ['id'], extra: [] }], statements, []);
    await expect(check).rejects.toThrow('set columnName back to the existing column, or declare a new entity');
    await expect(check).rejects.not.toThrow('ADD id');
    await expect(check).rejects.toMatchObject({
      drifts: [{ missing: [{ column: 'id', reason: 'primary-key', statements: [] }] }]
    });
  });

  it('唯一的列、用在唯一索引里的列：不给语句，说明要用 addColumn；普通索引用到的照给', async () => {
    const metadata = getEntityMetadata(DriftBadge);
    const missing = ['code', 'area', 'ownerId', 'coverId', 'rank'];
    const check = assertEntityColumns([{ metadata, missing, extra: [] }], statements, []);

    await expect(check).rejects.toMatchObject({
      drifts: [
        {
          missing: [
            { column: 'code', reason: 'required', statements: [] },
            { column: 'area', reason: 'required', statements: [] },
            { column: 'ownerId', statements: [] },
            { column: 'coverId', statements: [] },
            { column: 'rank', reason: 'required', statements: ['ADD rank', 'INDEX rank'] }
          ]
        }
      ]
    });
    await expect(check).rejects.toThrow(
      'missing column "code" (required, without a constant default); it is unique, so add it with executor.addColumn()'
    );
  });

  it('缺的外键列引用别的业务实体：不管这个库里它的表建没建，都说先建它的表', async () => {
    @Entity({
      name: 'DriftFiled',
      namespace: 'drift',
      relations: [
        { name: 'folder', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'DriftFolder', mappedProperty: 'id' },
        { name: 'parent', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'DriftFiled', mappedProperty: 'id' }
      ]
    })
    class DriftFiled extends EntityBase {}
    const filed = getEntityMetadata(DriftFiled);
    const check = (registered: EntityType[], column = 'folderId') =>
      assertEntityColumns([{ metadata: filed, missing: [column], extra: [] }], statements, registered);
    const registered = [DriftFiled, DriftNote, DriftFolder];

    await expect(check(registered)).rejects.toMatchObject({
      drifts: [{ missing: [{ column: 'folderId', reason: 'required', requiresTable: 'drift/DriftFolder' }] }]
    });
    await expect(check(registered)).rejects.toThrow(
      'missing column "folderId" (required, without a constant default); databases that skipped a version may have ' +
        'no table for drift/DriftFolder yet, so call executor.ensureSchema([DriftFolder]) before the statements\n' +
        '    ADD folderId'
    );
    await expect(check([DriftNote]), '没有注册的，是系统实体').rejects.not.toThrow('may have no table');
    await expect(check(registered, 'parentId'), '引用自己').rejects.not.toThrow('may have no table');
  });

  it('报错末尾说清楚：补列优先用 addColumn，用语句要先查、跑完先调 ensureSchema', async () => {
    const check = assertEntityColumns([{ metadata: folder, missing: ['label'], extra: [] }], statements, []);
    await expect(check).rejects.toThrow(
      'executor.dropColumn() looks up the indexes and the triggers of this library on each database'
    );
    await expect(check).rejects.not.toThrow('works on every database');
    await expect(check).rejects.toThrow('For missing columns prefer executor.addColumn().');
    await expect(check).rejects.toThrow('first check that the table exists and the column is still missing');
    await expect(check).rejects.toThrow('call executor.ensureSchema([Entity]) before writing to the table');
  });

  it('dropColumn 删不掉一列：写明实体、列、原因与两种办法', () => {
    expect(undroppableColumnError(folder, 'code', `blocked by the app's own trigger app_audit`).message).toMatch(
      /^删不掉 drift\/DriftFolder 的列 code：blocked by the app's own trigger app_audit。.*DROP TRIGGER IF EXISTS.*CREATE TRIGGER.*声明回来/s
    );
  });

  it('同一张表又缺列又多列：提醒可能是改名', async () => {
    const hint = 'if a field was renamed, use ALTER TABLE … RENAME COLUMN "old" TO "new" instead';
    await expect(
      assertEntityColumns([{ metadata: folder, missing: ['label'], extra: ['name'] }], statements, [])
    ).rejects.toThrow(hint);
    await expect(
      assertEntityColumns([{ metadata: folder, missing: [], extra: ['name'] }], statements, [])
    ).rejects.not.toThrow(hint);
  });

  it('一次列出全部实体与列，带上可以放进迁移的语句', async () => {
    const check = () =>
      assertEntityColumns(
        [
          { metadata: note, missing: ['due_at', 'folder_id'], extra: [] },
          { metadata: getEntityMetadata(DriftTask), missing: ['done'], extra: [] },
          { metadata: folder, missing: [], extra: ['legacy'] }
        ],
        statements,
        []
      );

    await expect(check()).rejects.toThrow(AiaoRxColumnDriftError);
    try {
      await check();
    } catch (error) {
      const { drifts, message } = error as AiaoRxColumnDriftError;
      expect(drifts).toEqual([
        {
          entity: 'DriftNote',
          namespace: 'drift',
          tableName: note.tableName,
          missing: [
            { column: 'due_at', statements: ['ADD due_at', 'INDEX due_at'] },
            { column: 'folder_id', statements: ['ADD folder_id', 'INDEX folder_id'] }
          ],
          extra: []
        },
        {
          entity: 'DriftTask',
          namespace: 'drift',
          tableName: getEntityMetadata(DriftTask).tableName,
          missing: [{ column: 'done', reason: 'required', statements: ['ADD done', 'INDEX done'] }],
          extra: []
        },
        {
          entity: 'DriftFolder',
          namespace: 'drift',
          tableName: folder.tableName,
          missing: [],
          extra: [{ column: 'legacy' }]
        }
      ]);
      // 能自动补的只说明会补，不给语句：照抄进迁移是多余的
      expect(message).toContain(
        '- drift/DriftNote: missing column "due_at" (added automatically once the others are resolved)\n- drift'
      );
      expect(message).toContain(
        '- drift/DriftTask: missing column "done" (required, without a constant default)\n    ADD done\n    INDEX done'
      );
      expect(message).toContain(
        '- drift/DriftFolder: undeclared column "legacy" is NOT NULL without a default\n' +
          '    executor.dropColumn(DriftFolder, "legacy")'
      );
    }
  });
});

describe('哪些列能自动补（US-045）', () => {
  /** 只有一处新声明的实体；物理列名都是 `added` 或 `added_id` */
  const reasonOf = (options: Omit<EntityMetadataOptions, 'name'>, column = 'added') => {
    @Entity({ name: 'DriftAdded', namespace: 'drift', ...options })
    class DriftAdded extends EntityBase {}
    return columnDriftReason(getEntityMetadata(DriftAdded), column);
  };
  const property = (declaration: object) =>
    reasonOf({ properties: [{ name: 'added', ...declaration }] } as Omit<EntityMetadataOptions, 'name'>);
  const relation = (declaration: object) =>
    reasonOf(
      {
        relations: [
          {
            name: 'added',
            columnName: 'added_id',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'DriftFolder',
            mappedProperty: 'added',
            ...declaration
          }
        ]
      } as Omit<EntityMetadataOptions, 'name'>,
      'added_id'
    );
  const text = { type: PropertyType.string };

  it.each([
    ['可空', { ...text, nullable: true }],
    ['可空，默认值是函数', { ...text, nullable: true, default: () => 'x' }],
    ['可空，默认值是 null', { ...text, nullable: true, default: null }],
    ['非空，有常量默认值', { ...text, default: 'x' }],
    ['可空，有常量默认值', { ...text, nullable: true, default: 'x' }],
    ['可空又唯一', { ...text, nullable: true, unique: true }],
    ['可空的加密字段', { ...text, nullable: true, encrypted: true }],
    ['可空的加密字段，有默认值：不写进建表语句', { ...text, nullable: true, encrypted: true, default: 'x' }],
    ['可空的二进制字段', { type: PropertyType.binary, nullable: true }],
    ['可空，默认值是当前时间', { type: PropertyType.date, nullable: true, default: 'CURRENT_TIMESTAMP' }],
    ['可空又唯一，默认值是当前时间', { type: PropertyType.date, nullable: true, unique: true, default: 'now()' }]
  ])('能补：%s', (_, declaration) => {
    expect(property(declaration)).toBeUndefined();
  });

  it.each([
    ['非空，没有默认值', 'required', { ...text }],
    ['非空，默认值是 null', 'required', { ...text, default: null }],
    ['非空，默认值是函数', 'function-default', { ...text, default: () => 'x' }],
    [
      '非空的二进制字段：默认值不写进建表语句',
      'function-default',
      { type: PropertyType.binary, default: new Uint8Array([1]) }
    ],
    ['非空，默认值是当前时间', 'current-time-default', { type: PropertyType.date, default: 'CURRENT_TIMESTAMP' }],
    ['非空的加密字段，有默认值', 'encrypted-required', { ...text, encrypted: true, default: 'x' }],
    ['唯一，又有默认值', 'unique-default', { ...text, nullable: true, unique: true, default: 'x' }]
  ])('不能补：%s', (_, reason, declaration) => {
    expect(property(declaration)).toBe(reason);
  });

  it('关系：可空的能补，非空的与有默认值的不能', () => {
    expect(relation({ nullable: true })).toBeUndefined();
    expect(relation({ nullable: true, kind: RelationKind.ONE_TO_ONE })).toBeUndefined();
    expect(relation({})).toBe('required');
    expect(relation({ onDelete: 'SET NULL' })).toBe('required');
    expect(relation({ nullable: true, default: 'root' })).toBe('relation-default');
  });

  it('属于一条复合外键的列不能补，实体上别的列不受影响', () => {
    const options = {
      properties: [
        { name: 'added', type: PropertyType.string, nullable: true },
        { name: 'other', type: PropertyType.string, nullable: true }
      ],
      foreignKeys: [
        {
          name: 'to_folder',
          properties: ['added', 'id'],
          mappedEntity: 'DriftFolder',
          mappedNamespace: 'drift',
          mappedProperties: ['label', 'id']
        }
      ]
    } as Omit<EntityMetadataOptions, 'name'>;
    expect(reasonOf(options)).toBe('composite-foreign-key');
    expect(reasonOf(options, 'other')).toBeUndefined();
  });

  /** `added` 另外还在一个实体级的索引里 */
  const indexed = (declaration: object, index: object) =>
    reasonOf({
      properties: [
        { name: 'other', type: PropertyType.string },
        { name: 'added', ...declaration }
      ],
      indexes: [{ name: 'with_added', properties: ['other', 'added'], ...index }]
    } as Omit<EntityMetadataOptions, 'name'>);

  it.each([
    ['唯一索引，有默认值', 'unique-default', { ...text, default: 'x' }, { unique: true }],
    ['唯一索引，可空又有默认值', 'unique-default', { ...text, nullable: true, default: 'x' }, { unique: true }],
    ['归一化的唯一索引，可空', 'unique-normalized', { ...text, nullable: true }, { unique: true, normalized: true }],
    [
      '归一化的唯一索引，默认值不写进旧行',
      'unique-normalized',
      { ...text, nullable: true, default: () => 'x' },
      { unique: true, normalized: true }
    ]
  ])('进了实体级索引就不能补：%s', (_, reason, declaration, index) => {
    expect(indexed(declaration, index)).toBe(reason);
  });

  it.each([
    ['唯一索引，可空', { ...text, nullable: true }, { unique: true }],
    ['唯一索引，默认值是函数，旧行为空', { ...text, nullable: true, default: () => 'x' }, { unique: true }],
    ['普通索引，有默认值', { ...text, default: 'x' }, {}]
  ])('进了实体级索引仍能补：%s', (_, declaration, index) => {
    expect(indexed(declaration, index)).toBeUndefined();
  });

  it('可空的关系进了归一化的唯一索引就不能补', () => {
    const options = (index: object) =>
      ({
        properties: [{ name: 'other', type: PropertyType.string }],
        relations: [
          {
            name: 'added',
            columnName: 'added_id',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'DriftFolder',
            mappedProperty: 'added',
            nullable: true
          }
        ],
        indexes: [{ name: 'siblings', properties: ['addedId', 'other'], unique: true, ...index }]
      }) as Omit<EntityMetadataOptions, 'name'>;
    expect(reasonOf(options({}), 'added_id')).toBeUndefined();
    expect(reasonOf(options({ normalized: true }), 'added_id')).toBe('unique-normalized');
  });

  it('主键列不能补', () => {
    expect(columnDriftReason(note, 'id')).toBe('primary-key');
  });
});

describe('迁移里写明的列（US-045）', () => {
  const level = { name: 'level', type: PropertyType.enum, enum: ['low', 'high'] } as const;

  it('按写明的定义补成可空列', () => {
    expect(migrationColumnProperty(level)).toEqual({ ...level, columnName: 'level', nullable: true });
  });

  it('带着常量默认值的字段，默认值也写在列上；其余的不写', () => {
    const TEXT = { type: PropertyType.string } as const;
    const isWritten = (declared: object, column: object = {}, index?: object): boolean => {
      const property = { ...TEXT, name: 'level', columnName: 'level', nullable: true, default: '普通', ...declared };
      const indexMap = new Map(index ? [['by_level', { name: 'by_level', ...index }]] : []);
      const metadata = {
        propertyMap: new Map([['level', property]]),
        foreignKeyRelationMap: new Map(),
        indexMap
      } as never;
      return migrationColumnDefault(metadata, { ...TEXT, name: 'level', ...column }) === (property as unknown);
    };
    expect(isWritten({})).toBe(true);
    expect(isWritten({ default: '' })).toBe(true);
    const KIND = { type: PropertyType.enum, enum: ['low', 'high'], default: 'high' };
    expect(isWritten(KIND, { type: PropertyType.enum })).toBe(true);
    expect(isWritten(KIND, { type: PropertyType.enum, enum: ['low', 'high'] })).toBe(true);
    expect(isWritten(KIND, { type: PropertyType.enum, enum: ['low'] }), '迁移里的取值检查不收它').toBe(false);

    expect(isWritten({}, { name: 'other' }), '实体没有声明').toBe(false);
    expect(isWritten({}, { type: PropertyType.integer }), '换过类型').toBe(false);
    expect(isWritten({ nullable: false }), '必填').toBe(true);
    // 几行旧记录都补成同一个值，就重复了
    const where = { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'x' }] };
    expect(isWritten({ unique: true }), '唯一').toBe(false);
    expect(isWritten({ unique: true, nullable: false }), '唯一、必填').toBe(false);
    expect(isWritten({}, {}, { properties: ['title', 'level'], unique: true }), '在唯一索引里').toBe(false);
    expect(isWritten({}, {}, { properties: ['level'], unique: true, where }), '在带条件的唯一索引里').toBe(false);
    const renamed = { columnName: 'lvl' };
    const byColumn = { properties: ['title', 'lvl'], unique: true };
    expect(isWritten(renamed, { name: 'lvl' }), '字段名与列名不同').toBe(true);
    expect(isWritten(renamed, { name: 'lvl' }, byColumn), '唯一索引里写的是列名').toBe(false);
    expect(isWritten({}, {}, { properties: ['level'] }), '在普通索引里').toBe(true);
    expect(isWritten({}, {}, { properties: ['title'], unique: true }), '唯一索引是别的列').toBe(true);
    expect(isWritten({ encrypted: true }, { encrypted: true })).toBe(false);
    expect(isWritten({}, { encrypted: true })).toBe(false);
    const BINARY = { type: PropertyType.binary, default: new Uint8Array([1]) };
    expect(isWritten(BINARY, { type: PropertyType.binary })).toBe(false);
    for (const value of [undefined, null, () => 'x', 'CURRENT_TIMESTAMP']) {
      expect(isWritten({ default: value })).toBe(false);
    }
  });
});

describe('默认值是当前时刻（US-045）', () => {
  it('只认 CURRENT_TIMESTAMP 与 now() 两种写法', () => {
    expect(['CURRENT_TIMESTAMP', 'now()'].every(isCurrentTimestampDefault)).toBe(true);
    expect(['NOW()', 'now', new Date(), undefined].some(isCurrentTimestampDefault)).toBe(false);
  });
});

describe('新列带出来的索引与表（US-045）', () => {
  @Entity({
    name: 'DriftIndexed',
    namespace: 'drift',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'dueAt', columnName: 'due_at', type: PropertyType.date, nullable: true }
    ],
    relations: [
      {
        name: 'folder',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'DriftFolder',
        mappedProperty: 'indexed',
        columnName: 'folder_id',
        nullable: true
      }
    ],
    indexes: [
      { name: 'title' },
      { name: 'by_due', properties: ['title', 'dueAt'] },
      { name: 'by_folder', properties: ['folderId'] },
      {
        name: 'open_due',
        properties: ['dueAt'],
        unique: true,
        where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: 'x' }] }
      }
    ]
  })
  class DriftIndexed extends EntityBase {}
  const indexed = getEntityMetadata(DriftIndexed);
  const names = (...columns: string[]) => plainIndexesUsing(indexed, columns).map(({ name }) => name);

  it('普通索引只要用到新列就算，按物理列名找；条件唯一索引是约束，不算', () => {
    expect(names('due_at')).toEqual(['by_due']);
    expect(names('folder_id')).toEqual(['by_folder']);
    expect(names('title', 'due_at')).toEqual(['title', 'by_due']);
    expect(names()).toEqual([]);
  });

  it('沿外键找到引用的实体，一路找下去；没有注册的报错', () => {
    @Entity({
      name: 'DriftComment',
      namespace: 'drift',
      relations: [
        {
          name: 'note',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'DriftNote',
          mappedNamespace: 'drift',
          mappedProperty: 'comments'
        }
      ]
    })
    class DriftComment extends EntityBase {}
    const registered = [DriftTask, DriftFolder, DriftNote, DriftComment];

    expect(resolveSchemaEntities([DriftComment], registered)).toEqual({
      requested: [DriftComment],
      referenced: [DriftNote, DriftFolder]
    });
    expect(resolveSchemaEntities([DriftFolder, DriftTask], registered)).toEqual({
      requested: [DriftFolder, DriftTask],
      referenced: []
    });
    expect(() => resolveSchemaEntities([DriftIndexed], registered)).toThrow('drift/DriftIndexed');
  });
});
