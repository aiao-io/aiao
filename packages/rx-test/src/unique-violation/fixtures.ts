/**
 * @fileoverview 唯一冲突归一契约套件的共享夹具。
 *
 * {@link UniqueViolationItem} 把各种唯一约束放在同一个实体上：归一不但要认出「是唯一冲突」，
 * 还要在同一张表的多条约束里认出是哪一条。
 */

import { Entity, EntityBase, PropertyType, RelationKind } from '@aiao/rx';

const NAMESPACE = 'unique-violation-fixtures';

/**
 * 被 {@link UniqueViolationItem} 以唯一外键引用的实体。
 *
 * @remarks
 * `slot_identity` 含主键（复合外键引用目标的常见写法）：撞上它必然也撞主键，两个后端都原样抛出。
 */
@Entity({
  name: 'UniqueViolationSlot',
  namespace: NAMESPACE,
  tableName: 'unique_violation_slot',
  properties: [{ name: 'label', type: PropertyType.string }],
  indexes: [{ name: 'slot_identity', properties: ['id', 'label'], unique: true }],
  relations: [
    {
      name: 'item',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'UniqueViolationItem',
      mappedProperty: 'slot',
      nullable: true
    },
    {
      name: 'badgeItems',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'UniqueViolationItem',
      mappedProperty: 'badge'
    }
  ]
})
export class UniqueViolationSlot extends EntityBase {
  label!: string;
}

/**
 * 一个实体上的全部唯一约束。
 *
 * @remarks
 * - `label`：唯一属性，物理列名与字段名不同；
 * - `category_code`：联合唯一索引，其中一列的物理列名与字段名不同；
 * - `released_batch`：条件唯一索引；
 * - `title_variant`：`normalized` 唯一索引（表达式索引，SQLite 报索引名而不是列名）；
 * - `released_alias`：既带 `where` 又 `normalized` 的条件唯一索引；
 * - `slot`：一对一外键，自定义列名；`badge`：`unique` 的多对一外键，默认列名。
 */
@Entity({
  name: 'UniqueViolationItem',
  namespace: NAMESPACE,
  tableName: 'unique_violation_item',
  properties: [
    { name: 'label', columnName: 'item_label', type: PropertyType.string, unique: true },
    { name: 'category', type: PropertyType.string, nullable: true },
    { name: 'code', columnName: 'item_code', type: PropertyType.string, nullable: true },
    { name: 'batch', type: PropertyType.string, nullable: true },
    { name: 'state', type: PropertyType.string, nullable: true },
    { name: 'title', type: PropertyType.string },
    { name: 'variant', type: PropertyType.string, nullable: true },
    { name: 'alias', type: PropertyType.string, nullable: true }
  ],
  relations: [
    {
      name: 'slot',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'UniqueViolationSlot',
      mappedProperty: 'item',
      columnName: 'slot_ref',
      nullable: true
    },
    {
      name: 'badge',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'UniqueViolationSlot',
      mappedProperty: 'badgeItems',
      unique: true,
      nullable: true
    }
  ],
  indexes: [
    { name: 'category_code', properties: ['category', 'code'], unique: true },
    {
      name: 'released_batch',
      properties: ['batch'],
      unique: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
    },
    { name: 'title_variant', properties: ['title', 'variant'], unique: true, normalized: true },
    {
      name: 'released_alias',
      properties: ['alias'],
      unique: true,
      normalized: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
    }
  ]
})
export class UniqueViolationItem extends EntityBase {
  label!: string;
  category!: string | null;
  code!: string | null;
  batch!: string | null;
  state!: string | null;
  title!: string;
  variant!: string | null;
  alias!: string | null;
  slotId!: string | null;
  badgeId!: string | null;
}

/** 唯一索引显式声明了 `method`（高级索引）：两个后端都不归因，原样抛出。 */
@Entity({
  name: 'UniqueViolationAdvanced',
  namespace: NAMESPACE,
  tableName: 'unique_violation_advanced',
  properties: [{ name: 'code', type: PropertyType.string }],
  indexes: [{ name: 'code_btree', properties: ['code'], unique: true, method: 'btree' }]
})
export class UniqueViolationAdvanced extends EntityBase {
  code!: string;
}

/** 套件全部夹具（建库用）。 */
export const uniqueViolationFixtures = [UniqueViolationSlot, UniqueViolationItem, UniqueViolationAdvanced] as const;
