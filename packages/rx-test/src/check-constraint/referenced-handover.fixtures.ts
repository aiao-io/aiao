/**
 * @fileoverview 被外键引用着的唯一值换手，各种下级都有一份；只给 `referenced-handover.suite.ts` 用，不从包入口导出。
 */

import {
  Entity,
  EntityBase,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  RelationKind,
  type EntityType
} from '@aiao/rx';

type Name = Uncapitalize<string>;
type EntityOptions = Omit<Parameters<typeof Entity>[0], 'name' | 'namespace'>;

const { CASCADE, RESTRICT, SET_NULL } = OnUpdateAction;

const define = (name: Capitalize<string>, options: EntityOptions): EntityType =>
  Entity({ name, namespace: 'check-constraint-fixtures', ...options })(class extends EntityBase {});
const text = (...names: Name[]) => names.map(name => ({ name, type: PropertyType.string as const }));
const nullable = (...names: Name[]) =>
  names.map(name => ({ name, type: PropertyType.string as const, nullable: true }));
const integer = (name: Name) => ({ name, type: PropertyType.integer as const });
const uniqueOn = (...properties: Name[]) => ({ name: properties.join('_') as Name, properties, unique: true });
/** 照几列引用另一张表，两边列名相同 */
const foreignKey = (
  mappedEntity: Capitalize<string>,
  properties: [Name, ...Name[]],
  onUpdate: OnUpdateAction,
  onDelete?: OnDeleteAction
) => ({
  name: `by_${properties.join('_')}` as Name,
  properties,
  mappedEntity,
  mappedProperties: properties,
  onUpdate,
  onDelete
});

const ROOM: [Name, Name] = ['site', 'slot'];

/** 房间 */
export const HandoverRoom = define('HandoverRoom', { properties: text(...ROOM), indexes: [uniqueOn(...ROOM)] });

/** 跟着房间改号的东西；`note` 与外键无关 */
export const HandoverGoods = define('HandoverGoods', {
  properties: nullable(...ROOM, 'note'),
  foreignKeys: [foreignKey('HandoverRoom', ROOM, CASCADE)]
});

/** 房间一改号就清空的标签；两列要么都空、要么都有 */
export const HandoverTag = define('HandoverTag', {
  properties: nullable(...ROOM),
  foreignKeys: [foreignKey('HandoverRoom', ROOM, SET_NULL)],
  checks: [
    {
      name: 'whole_room',
      rule: {
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'site', operator: 'null' },
              { field: 'slot', operator: 'null' }
            ]
          },
          {
            combinator: 'and',
            rules: [
              { field: 'site', operator: 'notNull' },
              { field: 'slot', operator: 'notNull' }
            ]
          }
        ]
      }
    }
  ]
});

/** 一间房至多一个，跟着房间改号 */
export const HandoverPlug = define('HandoverPlug', {
  properties: text(...ROOM),
  indexes: [uniqueOn(...ROOM)],
  foreignKeys: [foreignKey('HandoverRoom', ROOM, CASCADE)]
});

/** 挂着就不让房间改号 */
export const HandoverLock = define('HandoverLock', {
  properties: nullable(...ROOM),
  foreignKeys: [foreignKey('HandoverRoom', ROOM, RESTRICT)]
});

/** 订单 */
export const HandoverOrder = define('HandoverOrder', { properties: text('code'), indexes: [uniqueOn('code')] });

/** 订单行：跟着订单改名，又在订单里编号 */
export const HandoverLine = define('HandoverLine', {
  properties: [...text('code'), integer('number')],
  indexes: [uniqueOn('code', 'number')],
  foreignKeys: [foreignKey('HandoverOrder', ['code'], CASCADE)]
});

/** 订单行下面的备注，跟着订单行走 */
export const HandoverRemark = define('HandoverRemark', {
  properties: [...nullable('code'), { ...integer('number'), nullable: true }],
  foreignKeys: [foreignKey('HandoverLine', ['code', 'number'], CASCADE)]
});

/** 两条唯一索引共用 `slot`，各被一张表引用着；`kind` 给不出临时值 */
export const HandoverBox = define('HandoverBox', {
  properties: [{ name: 'kind', type: PropertyType.enum, enum: ['k1', 'k2', 'k3'] }, ...text('slot', 'region')],
  indexes: [uniqueOn('kind', 'slot'), uniqueOn('slot', 'region')]
});

/** 按 `(kind, slot)` 跟着箱子走 */
export const HandoverKid = define('HandoverKid', {
  properties: nullable('kind', 'slot'),
  foreignKeys: [foreignKey('HandoverBox', ['kind', 'slot'], CASCADE)]
});

/** 按 `(slot, region)` 引用箱子，箱子一改就清空 */
export const HandoverNil = define('HandoverNil', {
  properties: nullable('slot', 'region'),
  foreignKeys: [foreignKey('HandoverBox', ['slot', 'region'], SET_NULL)]
});

/** 引用自己编号的部门 */
export const HandoverDept = define('HandoverDept', {
  properties: [...text('code'), ...nullable('parentCode')],
  indexes: [uniqueOn('code')],
  foreignKeys: [
    {
      name: 'dept_parent',
      properties: ['parentCode'],
      mappedEntity: 'HandoverDept',
      mappedProperties: ['code'],
      onUpdate: CASCADE
    }
  ]
});

/** 编号被引用着；另一条 CHECK 只管联系方式，与编号无关 */
export const HandoverDepot = define('HandoverDepot', {
  properties: [...text('code'), ...nullable('email', 'phone')],
  indexes: [uniqueOn('code')],
  checks: [
    {
      name: 'reachable',
      rule: {
        combinator: 'or',
        rules: [
          { field: 'email', operator: 'notNull' },
          { field: 'phone', operator: 'notNull' }
        ]
      }
    }
  ]
});

/** 停在仓库里的车 */
export const HandoverVan = define('HandoverVan', {
  properties: nullable('code'),
  foreignKeys: [foreignKey('HandoverDepot', ['code'], CASCADE)]
});

/** 夜班至少五个人；`shift` 给不出临时值 */
export const HandoverRoster = define('HandoverRoster', {
  properties: [...text('line'), { name: 'shift', type: PropertyType.enum, enum: ['day', 'night'] }, integer('crew')],
  indexes: [uniqueOn('line', 'shift')],
  checks: [
    {
      name: 'night_crew',
      rule: {
        combinator: 'or',
        rules: [
          { field: 'shift', operator: '=', value: 'day' },
          { field: 'crew', operator: '>=', value: 5 }
        ]
      }
    }
  ]
});

/** 按班次排的人 */
export const HandoverDuty = define('HandoverDuty', {
  properties: [...nullable('line'), { name: 'shift', type: PropertyType.enum, enum: ['day', 'night'], nullable: true }],
  foreignKeys: [foreignKey('HandoverRoster', ['line', 'shift'], CASCADE)]
});

/** 编号被引用着的树；删掉上级时下级跟着删 */
export const HandoverNode = define('HandoverNode', {
  properties: text('code'),
  indexes: [uniqueOn('code')],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'HandoverNode',
      mappedProperty: 'children',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'HandoverNode', mappedProperty: 'parent' }
  ]
});

/** 按编号挂在树上，跟着改号、跟着删 */
export const HandoverSticker = define('HandoverSticker', {
  properties: nullable('code'),
  foreignKeys: [foreignKey('HandoverNode', ['code'], CASCADE, OnDeleteAction.CASCADE)]
});

/** 建库清单 */
export const referencedHandoverFixtures: readonly EntityType[] = [
  HandoverRoom,
  HandoverGoods,
  HandoverTag,
  HandoverPlug,
  HandoverLock,
  HandoverOrder,
  HandoverLine,
  HandoverRemark,
  HandoverBox,
  HandoverKid,
  HandoverNil,
  HandoverDept,
  HandoverDepot,
  HandoverVan,
  HandoverRoster,
  HandoverDuty,
  HandoverNode,
  HandoverSticker
];
