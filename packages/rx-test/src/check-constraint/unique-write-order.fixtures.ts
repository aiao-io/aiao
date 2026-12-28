/**
 * @fileoverview 唯一约束重放次序套件的夹具，只给 `unique-write-order.suite.ts` 用，不从包入口导出。
 */

import { Entity, EntityBase, OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';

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

/** 唯一性落在生成列上：平台同样算不出一行占着什么值。 */
@Entity({
  name: 'UniqueOrderTicket',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'ext', type: PropertyType.json }],
  generatedColumns: [
    { name: 'code_text', expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' } }
  ],
  indexes: [{ name: 'ticket_code', properties: ['code_text'], unique: true }]
})
export class UniqueOrderTicket extends EntityBase {
  ext!: { code: string };
}

/** 列都是普通列，只是索引写明了 `method` 或 `dialects`。 */
@Entity({
  name: 'UniqueOrderSerial',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'serial', type: PropertyType.string },
    { name: 'seal', type: PropertyType.string }
  ],
  indexes: [
    { name: 'serial_method', properties: ['serial'], unique: true, method: 'btree' },
    { name: 'seal_dialects', properties: ['seal'], unique: true, dialects: ['sqlite', 'postgres'] }
  ]
})
export class UniqueOrderSerial extends EntityBase {
  serial!: string;
  seal!: string;
}

/** 班次：唯一索引被外键引用着拆不得，枚举列又给不出临时值，换手排不开。 */
@Entity({
  name: 'UniqueOrderShift',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'shift', type: PropertyType.enum, enum: ['早', '中', '晚', '备一', '备二', '备三'], unique: true }
  ]
})
export class UniqueOrderShift extends EntityBase {
  shift!: string;
}

/** 按班次引用 {@link UniqueOrderShift}。 */
@Entity({
  name: 'UniqueOrderDuty',
  namespace: 'check-constraint-fixtures',
  properties: [
    {
      name: 'shift',
      type: PropertyType.enum,
      enum: ['早', '中', '晚', '备一', '备二', '备三'],
      nullable: true
    }
  ],
  foreignKeys: [
    { name: 'duty_shift', properties: ['shift'], mappedEntity: 'UniqueOrderShift', mappedProperties: ['shift'] }
  ]
})
export class UniqueOrderDuty extends EntityBase {
  shift!: string | null;
}

/** 建库清单。 */
export const uniqueOrderFixtures = [UniqueOrderTag, UniqueOrderNode, UniqueOrderDevice] as const;

/** 换手用例的建库清单：平台要另想办法的几种唯一索引。 */
export const uniqueRotationFixtures = [
  UniqueOrderPlace,
  UniqueOrderBooking,
  UniqueOrderBadge,
  UniqueOrderTicket,
  UniqueOrderSerial,
  UniqueOrderShift,
  UniqueOrderDuty
] as const;

/** 名称唯一的文件夹，挂在上级文件夹下面；删掉上级时跟着删。 */
@Entity({
  name: 'ReparentFolder',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReparentFolder',
      mappedProperty: 'children',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReparentFolder', mappedProperty: 'parent' },
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReparentFile', mappedProperty: 'folder' },
    { name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReparentNote', mappedProperty: 'folder' },
    { name: 'labels', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReparentLabel', mappedProperty: 'folder' }
  ]
})
export class ReparentFolder extends EntityBase {
  title!: string;
  parentId!: string | null;
}

/** 删掉文件夹时跟着删的文件；标题在库里唯一。 */
@Entity({
  name: 'ReparentFile',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string, unique: true }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReparentFolder',
      mappedProperty: 'files',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
export class ReparentFile extends EntityBase {
  title!: string;
  folderId!: string;
}

/** 必填多对一不写 `onDelete`，默认是 `RESTRICT`：下面还有便签的文件夹删不掉。 */
@Entity({
  name: 'ReparentNote',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'folder', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'ReparentFolder', mappedProperty: 'notes' }
  ]
})
export class ReparentNote extends EntityBase {
  title!: string;
  folderId!: string;
}

/** 可空多对一不写 `onDelete`，默认是 `SET NULL`。 */
@Entity({
  name: 'ReparentLabel',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReparentFolder',
      mappedProperty: 'labels',
      nullable: true
    }
  ]
})
export class ReparentLabel extends EntityBase {
  title!: string;
  folderId!: string | null;
}

/** 一个文件夹至多一张封面；一对一不写 `onDelete`，默认是 `CASCADE`。 */
@Entity({
  name: 'ReparentCover',
  namespace: 'check-constraint-fixtures',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    { name: 'folder', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'ReparentFolder', mappedProperty: 'cover' }
  ]
})
export class ReparentCover extends EntityBase {
  title!: string;
  folderId!: string;
}

/** 按 `(site, slot)` 引用 {@link UniqueOrderPlace}，格子删掉时跟着删。 */
@Entity({
  name: 'ReparentParcel',
  namespace: 'check-constraint-fixtures',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'site', type: PropertyType.string },
    { name: 'slot', type: PropertyType.string }
  ],
  foreignKeys: [
    {
      name: 'parcel_place',
      properties: ['site', 'slot'],
      mappedEntity: 'UniqueOrderPlace',
      mappedProperties: ['site', 'slot'],
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
export class ReparentParcel extends EntityBase {
  title!: string;
  site!: string;
  slot!: string;
}

/** 改挂用例的建库清单。 */
export const reparentFixtures = [
  ReparentFolder,
  ReparentFile,
  ReparentNote,
  ReparentLabel,
  ReparentCover,
  UniqueOrderPlace,
  ReparentParcel
] as const;
