/**
 * @fileoverview 随机对照里的十套小表：每一套挑一种外键动作、唯一索引或引用关系，取值很少，才常常换手。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType
} from '@aiao/rx';
import type { ModelTable, Value } from './replay-random-model.js';

const namespace = 'replay-random';

type EntityOptions = Omit<Parameters<typeof Entity>[0], 'name' | 'namespace'>;

/** 造一个只有元数据有用的实体 */
const define = (name: Capitalize<string>, options: EntityOptions): EntityType => {
  class Model extends EntityBase {}
  Entity({ name, namespace, log: false, ...options })(Model);
  return Model;
};

type Name = Uncapitalize<string>;
const text = (...names: Name[]) => names.map(name => ({ name, type: PropertyType.string as const }));
const nullable = (...names: Name[]) =>
  names.map(name => ({ name, type: PropertyType.string as const, nullable: true }));
const integer = (name: Name) => ({ name, type: PropertyType.integer as const });
const uniqueOn = (...properties: Name[]) => ({ name: properties.join('_') as Name, properties, unique: true });
/** 按几列引用另一张表，两边列名相同 */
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

const { CASCADE, RESTRICT, SET_NULL, NO_ACTION } = OnUpdateAction;
const PLACE: [Name, Name] = ['site', 'slot'];

const Place = define('Place', { properties: text('site', 'slot', 'note'), indexes: [uniqueOn('site', 'slot')] });
const childOfPlace = (name: Capitalize<string>, onUpdate: OnUpdateAction) =>
  define(name, {
    properties: [...nullable(...PLACE), ...text('note')],
    foreignKeys: [foreignKey('Place', PLACE, onUpdate)]
  });
const Parcel = childOfPlace('Parcel', CASCADE);
const Label = childOfPlace('Label', SET_NULL);
const Claim = childOfPlace('Claim', RESTRICT);
const Memo = childOfPlace('Memo', NO_ACTION);
/** 跟着货位走，又在货位里编号 */
const Line = define('Line', {
  properties: [...text(...PLACE), integer('position')],
  indexes: [uniqueOn('site', 'slot', 'position')],
  foreignKeys: [foreignKey('Place', PLACE, CASCADE)]
});
/** 不让货位改号，自己又被 {@link Tally} 跟着 */
const Hold = define('Hold', {
  properties: [...nullable(...PLACE), integer('position')],
  indexes: [uniqueOn('site', 'slot', 'position')],
  foreignKeys: [foreignKey('Place', PLACE, RESTRICT)]
});
const Tally = define('Tally', {
  properties: [...nullable(...PLACE), { ...integer('position'), nullable: true }],
  foreignKeys: [foreignKey('Hold', ['site', 'slot', 'position'], CASCADE)]
});

const Project = define('Project', { properties: text('code'), indexes: [uniqueOn('code')] });
const Task = define('Task', {
  properties: [...text('code'), integer('num')],
  indexes: [uniqueOn('code', 'num')],
  foreignKeys: [foreignKey('Project', ['code'], CASCADE)]
});
const Step = define('Step', {
  properties: [...nullable('code'), { ...integer('num'), nullable: true }, ...text('note')],
  foreignKeys: [foreignKey('Task', ['code', 'num'], CASCADE)]
});

/** 两条唯一索引共用一列，各被一张表引用着 */
const Box = define('Box', {
  properties: [{ name: 'kind', type: PropertyType.enum, enum: ['k1', 'k2'] }, ...text('slot', 'region')],
  indexes: [uniqueOn('kind', 'slot'), uniqueOn('slot', 'region')]
});
const Kid = define('Kid', {
  properties: nullable('kind', 'slot'),
  foreignKeys: [foreignKey('Box', ['kind', 'slot'], CASCADE)]
});
const Nil = define('Nil', {
  properties: nullable('slot', 'region'),
  foreignKeys: [foreignKey('Box', ['slot', 'region'], SET_NULL)]
});

/** 树，编号被 {@link Tag} 引用着 */
const Node = define('Node', {
  properties: text('code'),
  indexes: [uniqueOn('code')],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Node',
      mappedProperty: 'children',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Node', mappedProperty: 'parent' }
  ]
});
const Tag = define('Tag', {
  properties: nullable('code'),
  foreignKeys: [foreignKey('Node', ['code'], CASCADE, OnDeleteAction.CASCADE)]
});

/** 自己引用自己的编号 */
const Dept = define('Dept', {
  properties: [...text('code'), ...nullable('parentCode')],
  indexes: [uniqueOn('code')],
  foreignKeys: [
    {
      name: 'dept_parent',
      properties: ['parentCode'],
      mappedEntity: 'Dept',
      mappedProperties: ['code'],
      onUpdate: CASCADE
    }
  ]
});

/** 夜班至少五个人 */
const Roster = define('Roster', {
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
const Duty = define('Duty', {
  properties: nullable('line', 'shift'),
  foreignKeys: [foreignKey('Roster', ['line', 'shift'], CASCADE)]
});

const entities = [
  Place,
  Parcel,
  Label,
  Claim,
  Memo,
  Line,
  Hold,
  Tally,
  Project,
  Task,
  Step,
  Box,
  Kid,
  Nil,
  Node,
  Tag,
  Dept,
  Roster,
  Duty
];
// 只借它补全元数据，不连接
new AiaoRx({ dbName: 'replay-random', entities, sync: { local: { adapter: 'local' }, type: SyncType.None } }).init();

const table = (
  Type: EntityType,
  rows: number,
  values: Record<string, readonly Value[]>,
  check?: string
): ModelTable => ({
  metadata: getEntityMetadata(Type),
  rows,
  values,
  check
});

const SITES = ['S', 'T'];
const SLOTS = ['1', '2', '3', '4'];
const CODES = ['a', 'b', 'c', 'd', 'e'];
const NOTES = ['m', 'n'];
const places = table(Place, 4, { site: SITES, slot: SLOTS, note: NOTES });
const child = (Type: EntityType, rows = 4): ModelTable =>
  table(Type, rows, { site: [...SITES, null], slot: [...SLOTS, null], note: NOTES });

/** 一套小表 */
export interface World {
  readonly title: string;
  readonly tables: readonly ModelTable[];
  /** 编辑里有没有删除 */
  readonly removes?: boolean;
}

export const WORLDS: readonly World[] = [
  { title: '子行跟着改号', tables: [places, child(Parcel)] },
  {
    title: '子行跟着改号，又在里面编号',
    tables: [places, table(Line, 5, { site: SITES, slot: SLOTS, position: [1, 2, 3] })]
  },
  { title: '子行清空', tables: [places, child(Label)] },
  { title: '不让改号的子行', tables: [places, child(Claim, 3), child(Memo, 2)] },
  {
    title: '不让改号的子行，下面还有一层',
    tables: [
      places,
      table(Hold, 3, { site: [...SITES, null], slot: [...SLOTS, null], position: [1, 2] }),
      table(Tally, 3, { site: [...SITES, null], slot: [...SLOTS, null], position: [1, 2, null] })
    ]
  },
  {
    title: '三层',
    tables: [
      table(Project, 3, { code: CODES }),
      table(Task, 4, { code: CODES, num: [1, 2, 3] }),
      table(Step, 4, { code: [...CODES, null], num: [1, 2, 3, null], note: NOTES })
    ]
  },
  {
    title: '两条唯一索引共用一列',
    tables: [
      table(Box, 4, { kind: ['k1', 'k2'], slot: ['1', '2', '3'], region: ['x', 'y'] }),
      table(Kid, 3, { kind: ['k1', 'k2', null], slot: ['1', '2', '3', null] }),
      table(Nil, 3, { slot: ['1', '2', '3', null], region: ['x', 'y', null] })
    ]
  },
  {
    title: '有删除的树',
    tables: [table(Node, 4, { code: CODES, parentId: [null] }), table(Tag, 3, { code: [...CODES, null] })],
    removes: true
  },
  { title: '自己引用自己', tables: [table(Dept, 4, { code: CODES, parentCode: [...CODES, null] })] },
  {
    title: 'CHECK 管着要换手的列',
    tables: [
      table(
        Roster,
        4,
        { line: ['p', 'q', 'r'], shift: ['day', 'night'], crew: [1, 5, 9] },
        `"shift" = 'day' OR "crew" >= 5`
      ),
      table(Duty, 3, { line: ['p', 'q', 'r', null], shift: ['day', 'night', null] })
    ]
  }
];
