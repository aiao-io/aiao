/**
 * @fileoverview 实体唯一约束清单与唯一冲突错误类（US-105 AC#6 / AC#16）。
 *
 * - 清单由元数据列出：唯一属性、一对一与 `unique` 关系的外键、普通唯一索引、条件唯一索引；继承来的一并列出；
 * - 主键与高级索引不在清单里：两个后端遇到它们的冲突都原样抛出；
 * - 错误类的 `fields` 列出约束涉及的全部字段，`field` 恒为第一项。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRxUniqueViolationError } from '../../AiaoRxError.js';
import { type EntityMetadataOptions, PropertyType } from '../../entity/metadata-options.interface.js';
import { transitionMetadata } from '../../entity/metadata-transition.js';
import { RelationKind } from '../../entity/relation-types.interface.js';
import { toEntityUniqueViolationError, uniqueConstraintsOf } from '../../system/unique-violation.js';

const metadataOf = (options: Partial<EntityMetadataOptions>, parent?: Partial<EntityMetadataOptions>) =>
  transitionMetadata(
    { name: 'Item', namespace: 'public', properties: [], ...options } as EntityMetadataOptions,
    parent && ({ name: 'Base', namespace: 'public', properties: [], ...parent } as EntityMetadataOptions)
  );

describe('uniqueConstraintsOf', () => {
  it('唯一属性：给出属性名与物理列名；非唯一属性不列出', () => {
    const metadata = metadataOf({
      properties: [
        { name: 'label', columnName: 'item_label', type: PropertyType.string, unique: true },
        { name: 'note', type: PropertyType.string }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'property', name: 'label', fields: ['label'], columns: ['item_label'] }
    ]);
  });

  it('联合唯一索引：字段与物理列按声明顺序；非唯一索引不列出', () => {
    const metadata = metadataOf({
      properties: [
        { name: 'code', columnName: 'item_code', type: PropertyType.string },
        { name: 'category', type: PropertyType.string }
      ],
      indexes: [
        { name: 'category_code', properties: ['category', 'code'], unique: true },
        { name: 'code_lookup', properties: ['code'] }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'index', name: 'category_code', fields: ['category', 'code'], columns: ['category', 'item_code'] }
    ]);
  });

  it('索引省略 properties：索引名就是字段名', () => {
    const metadata = metadataOf({
      properties: [{ name: 'code', type: PropertyType.string }],
      indexes: [{ name: 'code', unique: true }]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'index', name: 'code', fields: ['code'], columns: ['code'] }
    ]);
  });

  it('带 where 的唯一索引单列一类：它的物理名按条件唯一的规则生成', () => {
    const metadata = metadataOf({
      properties: [
        { name: 'batch', type: PropertyType.string },
        { name: 'state', type: PropertyType.string }
      ],
      indexes: [
        {
          name: 'released_batch',
          properties: ['batch'],
          unique: true,
          where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
        }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'conditional', name: 'released_batch', fields: ['batch'], columns: ['batch'] }
    ]);
  });

  it('外键：一对一与 unique 的多对一列出，字段名是 `${关系名}Id`，列名认自定义值；普通多对一不列出', () => {
    const metadata = metadataOf({
      relations: [
        {
          name: 'owner',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Owner',
          mappedProperty: 'items'
        },
        {
          name: 'slot',
          kind: RelationKind.ONE_TO_ONE,
          mappedEntity: 'Slot',
          mappedProperty: 'item',
          columnName: 'slot_ref'
        },
        {
          name: 'badge',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Badge',
          mappedProperty: 'items',
          unique: true
        }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'relation', name: 'slot', fields: ['slotId'], columns: ['slot_ref'] },
      { kind: 'relation', name: 'badge', fields: ['badgeId'], columns: ['badgeId'] }
    ]);
  });

  it('索引引用外键字段：物理列取关系的自定义列名', () => {
    const metadata = metadataOf({
      properties: [{ name: 'code', type: PropertyType.string }],
      relations: [
        {
          name: 'owner',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Owner',
          mappedProperty: 'items',
          columnName: 'owner_ref'
        }
      ],
      indexes: [{ name: 'owner_code', properties: ['ownerId', 'code'], unique: true, normalized: true }]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'index', name: 'owner_code', fields: ['ownerId', 'code'], columns: ['owner_ref', 'code'] }
    ]);
  });

  it('继承：父实体声明的唯一属性与唯一索引同样列出', () => {
    const metadata = metadataOf(
      { properties: [{ name: 'label', type: PropertyType.string, unique: true }] },
      {
        properties: [
          { name: 'serial', columnName: 'serial_no', type: PropertyType.string, unique: true },
          { name: 'site', type: PropertyType.string }
        ],
        indexes: [{ name: 'site_serial', properties: ['site', 'serial'], unique: true }]
      }
    );
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'property', name: 'serial', fields: ['serial'], columns: ['serial_no'] },
      { kind: 'property', name: 'label', fields: ['label'], columns: ['label'] },
      { kind: 'index', name: 'site_serial', fields: ['site', 'serial'], columns: ['site', 'serial_no'] }
    ]);
  });

  it('主键不列出：同时声明了 unique 的主键、只含主键的唯一索引都不算', () => {
    const metadata = metadataOf({
      properties: [
        { name: 'id', type: PropertyType.uuid, primary: true, unique: true },
        { name: 'code', type: PropertyType.string }
      ],
      indexes: [
        { name: 'only_id', properties: ['id'], unique: true },
        { name: 'id_code', properties: ['id', 'code'], unique: true }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([
      { kind: 'index', name: 'id_code', fields: ['id', 'code'], columns: ['id', 'code'] }
    ]);
  });

  it('高级索引不列出：表达式、显式 method、限定 dialects、引用生成列', () => {
    const metadata = metadataOf({
      properties: [
        { name: 'code', type: PropertyType.string },
        { name: 'ext', type: PropertyType.string }
      ],
      generatedColumns: [
        {
          name: 'rohs_hot',
          expression: { kind: 'jsonScalar', property: 'ext', key: 'rohs_status', dataType: 'string', jsonText: true }
        }
      ],
      indexes: [
        {
          name: 'by_expression',
          unique: true,
          expression: { kind: 'jsonScalar', property: 'ext', key: 'rohs_status', dataType: 'string', jsonText: true }
        },
        { name: 'by_method', properties: ['code'], unique: true, method: 'btree' },
        { name: 'by_dialect', properties: ['code'], unique: true, dialects: ['sqlite'] },
        { name: 'by_generated', properties: ['rohs_hot'], unique: true }
      ]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([]);
  });

  it('索引引用的名字不是本实体的字段（直接写了物理列名）：说不出字段名，不列出', () => {
    const metadata = metadataOf({
      properties: [{ name: 'code', columnName: 'item_code', type: PropertyType.string }],
      indexes: [{ name: 'physical', properties: ['item_code'], unique: true }]
    });
    expect(uniqueConstraintsOf(metadata)).toEqual([]);
  });
});

describe('toEntityUniqueViolationError', () => {
  const metadata = metadataOf({
    namespace: 'assets',
    properties: [
      { name: 'label', type: PropertyType.string, unique: true },
      { name: 'category', type: PropertyType.string },
      { name: 'code', type: PropertyType.string }
    ],
    indexes: [{ name: 'category_code', properties: ['category', 'code'], unique: true }]
  });
  const cause = new Error('duplicate');

  it('对上的那条约束决定错误里的字段', () => {
    const error = toEntityUniqueViolationError(cause, metadata, ({ name }) => name === 'category_code');
    expect(error).toBeInstanceOf(AiaoRxUniqueViolationError);
    expect(error).toMatchObject({
      namespace: 'assets',
      entity: 'Item',
      field: 'category',
      fields: ['category', 'code'],
      cause
    });
  });

  it('没有一条约束对得上：返回原错误', () => {
    expect(toEntityUniqueViolationError(cause, metadata, () => false)).toBe(cause);
  });
});

describe('AiaoRxUniqueViolationError', () => {
  const cause = new Error('UNIQUE constraint failed: public$item.label');

  it('只给一个字段：fields 是只含它的数组', () => {
    const error = new AiaoRxUniqueViolationError('public', 'Item', 'label', cause);
    expect(error).toMatchObject({ field: 'label', fields: ['label'], cause, message: cause.message });
  });

  it('联合唯一：fields 列出全部字段，field 是第一个', () => {
    const error = new AiaoRxUniqueViolationError('public', 'Item', 'category', cause, ['category', 'code']);
    expect(error).toMatchObject({ field: 'category', fields: ['category', 'code'] });
  });
});
