/**
 * @fileoverview 唯一约束重放次序套件的夹具，只给 `unique-write-order.suite.ts` 用，不从包入口导出。
 */

import { Entity, EntityBase, PropertyType, RelationKind } from '@aiao/rx';

/** 一个唯一属性，外加一条复合唯一索引；`position` 带 CHECK，用来在写到一半时失败。 */
@Entity({
  name: 'UniqueOrderTag',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'name', type: PropertyType.string, unique: true },
    { name: 'list', type: PropertyType.string },
    { name: 'position', type: PropertyType.integer, check: { operator: '>=', value: 0 } }
  ],
  indexes: [{ name: 'list_position', properties: ['list', 'position'], unique: true }]
})
export class UniqueOrderTag extends EntityBase {
  name!: string;
  list!: string;
  position!: number;
}

/** 名称唯一、引用自己的树。 */
@Entity({
  name: 'UniqueOrderNode',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'UniqueOrderNode',
      mappedProperty: 'children',
      nullable: true
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'UniqueOrderNode', mappedProperty: 'parent' }
  ]
})
export class UniqueOrderNode extends EntityBase {
  title!: string;
  parentId!: string | null;
}

/** 条件唯一、不分大小写：在用的编号不能重复，停用的随意。 */
@Entity({
  name: 'UniqueOrderDevice',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'code', type: PropertyType.string },
    { name: 'active', type: PropertyType.boolean }
  ],
  indexes: [
    {
      name: 'active_code',
      properties: ['code'],
      unique: true,
      normalized: true,
      where: { combinator: 'and', rules: [{ field: 'active', operator: '=', value: true }] }
    }
  ]
})
export class UniqueOrderDevice extends EntityBase {
  code!: string;
  active!: boolean;
}

/** 唯一索引被别的表的外键引用着，拆不得。 */
@Entity({
  name: 'UniqueOrderPlace',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'site', type: PropertyType.string },
    { name: 'slot', type: PropertyType.string }
  ],
  indexes: [{ name: 'site_slot', properties: ['site', 'slot'], unique: true }]
})
export class UniqueOrderPlace extends EntityBase {
  site!: string;
  slot!: string;
}

/** 按 `(site, slot)` 引用 {@link UniqueOrderPlace}。 */
@Entity({
  name: 'UniqueOrderBooking',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'site', type: PropertyType.string, nullable: true },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'booking_place',
      properties: ['site', 'slot'],
      mappedEntity: 'UniqueOrderPlace',
      mappedProperties: ['site', 'slot']
    }
  ]
})
export class UniqueOrderBooking extends EntityBase {
  site!: string | null;
  slot!: string | null;
}

/** 唯一性落在表达式索引上：平台算不出一行占着什么值。 */
@Entity({
  name: 'UniqueOrderBadge',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'ext', type: PropertyType.json }],
  indexes: [
    {
      name: 'ext_code',
      unique: true,
      expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' }
    }
  ]
})
export class UniqueOrderBadge extends EntityBase {
  ext!: { code: string };
}

/** 建库清单。 */
export const uniqueOrderFixtures = [
  UniqueOrderTag,
  UniqueOrderNode,
  UniqueOrderDevice,
  UniqueOrderPlace,
  UniqueOrderBooking,
  UniqueOrderBadge
] as const;
