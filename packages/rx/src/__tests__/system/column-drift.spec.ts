/**
 * @fileoverview 列比对的共用部分（US-045）：声明了哪些列、指纹要另外带哪些、报错写什么。
 */
import { describe, expect, it } from 'vitest';
import { AiaoRxColumnDriftError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import type { EntityMetadataOptions } from '../../entity/entity-options.interface.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import {
  assertEntityColumns,
  columnDriftReason,
  declaredColumnNames,
  inheritedColumnNames,
  plainIndexesUsing,
  resolveSchemaEntities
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

const note = getEntityMetadata(DriftNote);
const folder = getEntityMetadata(DriftFolder);
const statements = {
  add: (_: unknown, column: string) => [`ADD ${column}`, `INDEX ${column}`],
  drop: (_: unknown, column: string) => [`DROP ${column}`]
};

describe('列比对（US-045）', () => {
  it('声明的列取物理名：属性在前、外键在后，基类的也算', () => {
    expect(declaredColumnNames(note).slice(-2)).toEqual(['due_at', 'folder_id']);
    expect(declaredColumnNames(note)).toEqual(expect.arrayContaining(['id', 'createdAt', 'updatedBy']));
    expect(declaredColumnNames(getEntityMetadata(DriftTask))).toEqual(expect.arrayContaining(['owner_id', 'done']));
  });

  it('只继承 EntityBase 的没有另外要带的列；有别的基类时带上它的列', () => {
    expect(inheritedColumnNames(note)).toBeUndefined();
    expect(inheritedColumnNames(folder)).toBeUndefined();
    expect(inheritedColumnNames(getEntityMetadata(DriftTask))).toEqual(['owner_id']);
  });

  it('表集指纹随基类的字段变化', () => {
    const child = (level: boolean) => {
      @Entity({
        name: 'DriftBase',
        abstract: true,
        properties: level ? [{ name: 'level', type: PropertyType.string }] : []
      })
      class DriftBase extends EntityBase {}
      @Entity({ name: 'DriftChild', properties: [{ name: 'title', type: PropertyType.string }] })
      class DriftChild extends DriftBase {}
      return WorktreeTableSet.schemaFingerprintOf([DriftChild]);
    };
    expect(child(true)).not.toBe(child(false));
  });

  it('都对得上时不抛', () => {
    expect(() => assertEntityColumns([{ metadata: note, missing: [], extra: [] }], statements)).not.toThrow();
  });

  it('缺的列都能自动补时不抛', () => {
    expect(() =>
      assertEntityColumns([{ metadata: note, missing: ['due_at', 'folder_id'], extra: [] }], statements)
    ).not.toThrow();
  });

  it('一次列出全部实体与列，带上可以放进迁移的语句', () => {
    const check = () =>
      assertEntityColumns(
        [
          { metadata: note, missing: ['due_at', 'folder_id'], extra: [] },
          { metadata: getEntityMetadata(DriftTask), missing: ['done'], extra: [] },
          { metadata: folder, missing: [], extra: ['legacy'] }
        ],
        statements
      );

    expect(check).toThrow(AiaoRxColumnDriftError);
    try {
      check();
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
          extra: [{ column: 'legacy', statements: ['DROP legacy'] }]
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
        '- drift/DriftFolder: undeclared column "legacy" is NOT NULL without a default\n    DROP legacy'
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
    ['可空的二进制字段', { type: PropertyType.binary, nullable: true }]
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
    ['默认值是当前时间', 'current-time-default', { type: PropertyType.date, default: 'CURRENT_TIMESTAMP' }],
    ['可空，默认值是当前时间', 'current-time-default', { type: PropertyType.date, nullable: true, default: 'now()' }],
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

  it('主键列不能补', () => {
    expect(columnDriftReason(note, 'id')).toBe('primary-key');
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
