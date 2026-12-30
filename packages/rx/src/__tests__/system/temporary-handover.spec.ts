/**
 * @fileoverview 互换的唯一值被外键引用着、索引拆不得：经临时值写进去，写不对的一律拒绝；次序排得开的批次不走这条路。
 */
import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxUniqueHandoverError } from '../../AiaoRxError.js';
import {
  Entity,
  EntityBase,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType
} from '../../index.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { comparable } from '../../system/current-rows.js';
import { uniqueWriteFieldsOf } from '../../system/unique-handover.js';
import {
  MemoryReplayDatabase,
  type Batch,
  type ReplayOptions,
  type Row,
  type Rows
} from './fixtures/memory-replay-database.js';

type EntityOptions = Omit<Parameters<typeof Entity>[0], 'name' | 'namespace'>;

const { CASCADE, RESTRICT, SET_NULL } = OnUpdateAction;

const define = (name: Capitalize<string>, options: EntityOptions): EntityType => {
  class Model extends EntityBase {}
  Entity({ name, namespace: 'handover', log: false, ...options })(Model);
  return Model;
};
type Name = Uncapitalize<string>;
const text = (...names: Name[]) => names.map(name => ({ name, type: PropertyType.string as const, nullable: true }));
const integer = (name: Name) => ({ name, type: PropertyType.integer as const, nullable: true });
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

const PLACE: [Name, Name] = ['site', 'slot'];
const childOfPlace = (name: Capitalize<string>, onUpdate: OnUpdateAction) =>
  define(name, { properties: text(...PLACE, 'note'), foreignKeys: [foreignKey('Place', PLACE, onUpdate)] });

const entities = [
  define('Place', { properties: text(...PLACE), indexes: [uniqueOn(...PLACE)] }),
  childOfPlace('Parcel', CASCADE),
  childOfPlace('Label', SET_NULL),
  childOfPlace('Claim', RESTRICT),
  /** 不让货位改号，自己又被 `Tally` 跟着 */
  define('Hold', {
    properties: [...text(...PLACE), integer('number')],
    indexes: [uniqueOn(...PLACE, 'number')],
    foreignKeys: [foreignKey('Place', PLACE, RESTRICT)]
  }),
  define('Tally', {
    properties: [...text(...PLACE), integer('number')],
    foreignKeys: [foreignKey('Hold', [...PLACE, 'number'], CASCADE)]
  }),
  /** 三层，每一层都跟着上一层改 */
  define('Project', { properties: text('code'), indexes: [uniqueOn('code')] }),
  define('Task', {
    properties: [...text('code'), integer('number')],
    indexes: [uniqueOn('code', 'number')],
    foreignKeys: [foreignKey('Project', ['code'], CASCADE)]
  }),
  define('Step', {
    properties: [...text('code'), integer('number')],
    foreignKeys: [foreignKey('Task', ['code', 'number'], CASCADE)]
  }),
  /** 两条唯一索引共用 `slot`，各被一张表引用着；`kind` 给不出临时值 */
  define('Box', {
    properties: [{ name: 'kind', type: PropertyType.enum, enum: ['k1', 'k2', 'k3'] }, ...text('slot', 'region')],
    indexes: [uniqueOn('kind', 'slot'), uniqueOn('slot', 'region')]
  }),
  define('Kid', { properties: text('kind', 'slot'), foreignKeys: [foreignKey('Box', ['kind', 'slot'], CASCADE)] }),
  define('Nil', { properties: text('slot', 'region'), foreignKeys: [foreignKey('Box', ['slot', 'region'], SET_NULL)] }),
  /** 夜班至少五个人；`shift` 给不出临时值 */
  define('Roster', {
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
  }),
  define('Duty', {
    properties: text('line', 'shift'),
    foreignKeys: [foreignKey('Roster', ['line', 'shift'], CASCADE)]
  }),
  /** 两条 CHECK 经 `crew` 连着；`shift` 给不出临时值 */
  define('Watch', {
    properties: [
      ...text('line'),
      { name: 'shift', type: PropertyType.enum, enum: ['day', 'night', 'eve'] },
      integer('crew'),
      integer('least')
    ],
    indexes: [uniqueOn('shift', 'line')],
    checks: [
      {
        name: 'night_crew',
        rule: {
          combinator: 'or',
          rules: [
            { field: 'shift', operator: '!=', value: 'night' },
            { field: 'crew', operator: '>=', value: 5 }
          ]
        }
      },
      { name: 'least_crew', rule: { combinator: 'and', rules: [{ field: 'crew', operator: '>=', ref: 'least' }] } }
    ]
  }),
  define('Guard', {
    properties: text('line', 'shift'),
    foreignKeys: [foreignKey('Watch', ['shift', 'line'], CASCADE)]
  }),
  /** 至少留一种联系方式；这条 CHECK 与编号无关。名称没人引用，它的索引拆得了 */
  define('Depot', {
    properties: text('code', 'title', 'email', 'phone'),
    indexes: [uniqueOn('code'), uniqueOn('title')],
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
  }),
  define('Van', { properties: text('code'), foreignKeys: [foreignKey('Depot', ['code'], CASCADE)] }),
  /** 只认这三个编号，占不了临时值 */
  define('Cart', {
    properties: text('code'),
    foreignKeys: [foreignKey('Depot', ['code'], CASCADE)],
    checks: [
      {
        name: 'known',
        rule: { combinator: 'and', rules: [{ field: 'code', operator: 'in', value: ['A', 'B', 'C'] }] }
      }
    ]
  }),
  /** 一个货位里每种标记至多一个 */
  define('Mark', {
    properties: text(...PLACE, 'kind'),
    indexes: [uniqueOn(...PLACE, 'kind')],
    foreignKeys: [foreignKey('Place', PLACE, CASCADE)]
  }),
  /** 自己引用自己的编号 */
  define('Dept', {
    properties: text('code', 'parentCode'),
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
  }),
  /** 树，编号被 `Tag` 引用着 */
  define('Node', {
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
  }),
  define('Tag', {
    properties: text('code'),
    foreignKeys: [foreignKey('Node', ['code'], CASCADE, OnDeleteAction.CASCADE)]
  }),
  /** 跟着货位改号，又跟着箱子一起删 */
  define('Crate', { properties: text('label'), indexes: [uniqueOn('label')] }),
  define('Piece', {
    properties: text(...PLACE, 'label'),
    foreignKeys: [foreignKey('Place', PLACE, CASCADE), foreignKey('Crate', ['label'], CASCADE, OnDeleteAction.CASCADE)]
  })
];
// 只借它补全元数据，不连接
new AiaoRx({ dbName: 'handover', entities, sync: { local: { adapter: 'local' }, type: SyncType.None } }).init();
const schema = entities.map(EntityType => getEntityMetadata(EntityType));

const at = (site: string | null, slot: string | null): Row => ({ site, slot });

const replay = async (rows: Rows, batch: Batch, options: ReplayOptions = {}) => {
  const database = new MemoryReplayDatabase(schema, rows, options);
  const route = await database.replay(batch);
  return { database, route, rows: Object.fromEntries(database.rows) };
};

const failureOf = async (rows: Rows, batch: Batch, options?: ReplayOptions): Promise<unknown> =>
  replay(rows, batch, options).then(
    ({ rows }) => rows,
    (error: unknown) => error
  );

/** 拒绝时报的是换手错误，话里有这几段 */
const expectRefused = async (rows: Rows, batch: Batch, options: ReplayOptions, ...parts: string[]): Promise<void> => {
  const failure = await failureOf(rows, batch, options);
  expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
  for (const part of parts) expect(String(failure)).toContain(part);
};

const PLACES: Rows = { 'Place a': at('S', '1'), 'Place b': at('S', '2') };
const SWAP: Batch = { 'Place a': { slot: '2' }, 'Place b': { slot: '1' } };

describe('经临时值写：互换与轮换', () => {
  it('不在批里的下级跟着各自的上级走，临时值不留在任何一行', async () => {
    const { route, rows } = await replay({ ...PLACES, 'Parcel p': at('S', '1'), 'Parcel q': at('S', '2') }, SWAP);
    expect(route).toBe('从上级到下级');
    expect(rows).toEqual({
      'Place a': at('S', '2'),
      'Place b': at('S', '1'),
      'Parcel p': at('S', '2'),
      'Parcel q': at('S', '1')
    });
  });

  it('三条轮换：只让出一行，多写一条', async () => {
    const { database, rows } = await replay(
      { ...PLACES, 'Place c': at('S', '3') },
      { 'Place a': { slot: '2' }, 'Place b': { slot: '3' }, 'Place c': { slot: '1' } }
    );
    expect(database.statements).toBe(4);
    expect(rows).toMatchObject({ 'Place a': at('S', '2'), 'Place b': at('S', '3'), 'Place c': at('S', '1') });
  });

  it('许多组互换、一条很长的轮换：一圈只让出一行，步数随行数涨', async () => {
    const count = 2_000;
    const pairs = Array.from({ length: count }, (_, index) => index);
    const swaps = await replay(
      Object.fromEntries(
        pairs.flatMap(pair => [
          [`Place a${pair}`, at(`S${pair}`, '1')],
          [`Place b${pair}`, at(`S${pair}`, '2')]
        ])
      ),
      Object.fromEntries(
        pairs.flatMap(pair => [
          [`Place a${pair}`, { slot: '2' }],
          [`Place b${pair}`, { slot: '1' }]
        ])
      ),
      { countsOnly: true }
    );
    expect(swaps.database.statements).toBe(count * 3);
    const rotation = await replay(
      Object.fromEntries(pairs.map(index => [`Place r${index}`, at('R', String(index))])),
      Object.fromEntries(pairs.map(index => [`Place r${index}`, { slot: String((index + 1) % count) }])),
      { countsOnly: true }
    );
    expect(rotation.database.statements).toBe(count + 1);
  });

  it('两头取值相同、中途动过的下级写回原处（报告第 3 条）；清空的、新来的也一样', async () => {
    const { rows } = await replay(
      { ...PLACES, 'Parcel kept': at('S', '1'), 'Label kept': at('S', '2') },
      { ...SWAP, 'Parcel kept': at('S', '1'), 'Label kept': at('S', '2'), '+ Parcel fresh': at('S', '1') }
    );
    expect(rows).toMatchObject({
      'Parcel kept': at('S', '1'),
      'Label kept': at('S', '2'),
      'Parcel fresh': at('S', '1')
    });
  });

  it('外键只写了一部分列：没写的列保持原值，不留下被带动、被清空的样子', async () => {
    const { rows } = await replay(
      { ...PLACES, 'Place c': at('T', '1'), 'Parcel p': at('S', '1'), 'Label l': at('S', '1') },
      { ...SWAP, 'Parcel p': { site: 'T' }, 'Label l': { site: 'T' } }
    );
    expect(rows).toMatchObject({ 'Parcel p': at('T', '1'), 'Label l': at('T', '1') });
  });

  it('改名换了一列，下面三层都跟着（planning-M3）：孙辈不被中途带走', async () => {
    const task = (code: string, number: number): Row => ({ code, number });
    const { rows } = await replay(
      {
        'Project p1': { code: 'p' },
        'Project p2': { code: 't' },
        'Project p3': { code: 'r' },
        'Task m1': task('p', 2),
        'Task m2': task('p', 1),
        'Step c5': { code: null, number: null }
      },
      {
        'Step c5': task('r', 1),
        'Project p1': { code: 'r' },
        'Project p3': { code: 'p' },
        'Task m2': { code: 't' },
        'Task m1': task('r', 1)
      }
    );
    expect(rows).toEqual({
      'Project p1': { code: 'r' },
      'Project p2': { code: 't' },
      'Project p3': { code: 'p' },
      'Task m1': task('r', 1),
      'Task m2': task('t', 1),
      'Step c5': task('r', 1)
    });
  });

  it('同一批里另有拆得了的索引、读回结果的步骤、与互换无关的删除', async () => {
    const { database, rows } = await replay(
      {
        'Depot a': { code: 'A', title: '甲', email: 'e' },
        'Depot b': { code: 'B', title: '乙', email: 'e' },
        'Depot gone': { code: 'C', title: '丙', email: 'e' }
      },
      {
        'Depot gone': null,
        'Depot a': { code: 'B', title: '乙' },
        'Depot b': { code: 'A', title: '甲' },
        Depot: {}
      }
    );
    expect(rows).toEqual({
      'Depot a': { code: 'B', title: '乙', email: 'e' },
      'Depot b': { code: 'A', title: '甲', email: 'e' }
    });
    expect(database.readBacks, '读回结果的步骤在写完之后').toEqual([3]);
  });

  it('上级要等下级离开才删：先写，再删', async () => {
    const { rows } = await replay(
      {
        'Node a': { code: '1' },
        'Node b': { code: '2' },
        'Node old': { code: '3' },
        'Node c': { code: '4', parentId: 'old' }
      },
      { 'Node old': null, 'Node a': { code: '2' }, 'Node b': { code: '1' }, 'Node c': { parentId: 'a' } }
    );
    expect(rows).toEqual({
      'Node a': { code: '2' },
      'Node b': { code: '1' },
      'Node c': { code: '4', parentId: 'a' }
    });
  });

  it('更新的行库里没有：照旧什么也不做', async () => {
    const { rows } = await replay(PLACES, { ...SWAP, 'Parcel missing': at('S', '1') });
    expect(rows).toEqual({ 'Place a': at('S', '2'), 'Place b': at('S', '1') });
  });
});

describe('经临时值写：不让上级改号的下级', () => {
  const CLAIMS: Rows = { ...PLACES, 'Claim a': at('S', '1'), 'Claim b': at('S', '2') };
  const followed: Batch = { ...SWAP, 'Claim a': { slot: '2' }, 'Claim b': { slot: '1' } };

  it.each([false, true])('在同一批里跟着改的先松开，上级改完再挂回去（当场就拦：%s）', async restricts => {
    const { rows } = await replay(CLAIMS, followed, { restricts });
    expect(rows).toEqual({
      'Place a': at('S', '2'),
      'Place b': at('S', '1'),
      'Claim a': at('S', '2'),
      'Claim b': at('S', '1')
    });
  });

  it('松开用的列自己不写：一起补回来', async () => {
    const { rows } = await replay(
      { ...PLACES, 'Claim a': at('S', '1') },
      { ...SWAP, 'Claim a': { slot: '1' } },
      { restricts: true }
    );
    expect(rows).toMatchObject({ 'Claim a': at('S', '1') });
  });

  it('自己又被别人跟着的不写 NULL（报告第 2 条）：它的下级不断开', async () => {
    const hold = (slot: string): Row => ({ ...at('S', slot), number: 1 });
    const { rows } = await replay(
      { ...PLACES, 'Hold h': hold('1'), 'Tally outside': hold('1') },
      { ...SWAP, 'Hold h': { slot: '2' } },
      { restricts: true }
    );
    expect(rows).toMatchObject({ 'Hold h': hold('2'), 'Tally outside': hold('2') });
  });

  it('不在批里的挡住了改号（报告第 10 条）：报错点名外键，给走得通的办法', async () => {
    await expectRefused(CLAIMS, SWAP, { restricts: true }, '外键 by_site_slot', '先让那几条记录不再引用它们');
    const { rows } = await replay(CLAIMS, SWAP);
    expect(rows, '推迟到提交才查的，留给提交判断').toMatchObject({ 'Claim a': at('S', '1') });
  });

  it('不是被外键拦下的错误原样抛出', async () => {
    const failure = await failureOf(PLACES, SWAP, {
      afterWrite: () => {
        throw new TypeError('断开了');
      }
    });
    expect(failure).toBeInstanceOf(TypeError);
  });
});

describe('经临时值写：CHECK（报告第 5 条）', () => {
  const NIGHT: Rows = {
    'Roster a': { line: 'L', shift: 'day', crew: 1 },
    'Roster b': { line: 'L', shift: 'night', crew: 9 }
  };

  it('与编号无关的 CHECK 不妨碍占临时值', async () => {
    const { rows } = await replay(
      { 'Depot a': { code: 'A', email: 'e' }, 'Depot b': { code: 'B', email: 'e' } },
      { 'Depot a': { code: 'B' }, 'Depot b': { code: 'A' } }
    );
    expect(rows).toEqual({ 'Depot a': { code: 'B', email: 'e' }, 'Depot b': { code: 'A', email: 'e' } });
  });

  it.each([
    ['先写 a', { 'Roster a': { shift: 'night', crew: 9 }, 'Roster b': { shift: 'day', crew: 1 } }],
    ['先写 b', { 'Roster b': { shift: 'day', crew: 1 }, 'Roster a': { shift: 'night', crew: 9 } }]
  ])('同一条 CHECK 里的几列一起写回去：%s', async (_title, batch) => {
    const { rows } = await replay(NIGHT, batch);
    expect(rows).toEqual({
      'Roster a': { line: 'L', shift: 'night', crew: 9 },
      'Roster b': { line: 'L', shift: 'day', crew: 1 }
    });
  });

  it('几条 CHECK 经同一列连着：占着临时值的那行把它们管的列一起写回去', async () => {
    const day: Row = { shift: 'day', crew: 1, least: 1 };
    const night: Row = { shift: 'night', crew: 9, least: 9 };
    const { rows } = await replay(
      { 'Watch a': { line: 'L', ...day }, 'Watch b': { line: 'L', ...night } },
      { 'Watch b': day, 'Watch a': night }
    );
    expect(rows).toEqual({ 'Watch a': { line: 'L', ...night }, 'Watch b': { line: 'L', ...day } });
  });

  it('下级的 CHECK 不认上级的临时值：按换手拒绝，原来的错误留在 cause 里', async () => {
    const depots: Rows = { 'Depot a': { code: 'A', email: 'e' }, 'Depot b': { code: 'B', email: 'e' } };
    const swap: Batch = { 'Depot a': { code: 'B' }, 'Depot b': { code: 'A' } };
    const failure = await failureOf({ ...depots, 'Cart c': { code: 'A' }, 'Cart d': { code: 'B' } }, swap);
    expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
    expect(String(failure)).toContain('跟着它们改的别的记录过不了自己的约束');
    expect(String((failure as Error).cause)).toContain('CHECK constraint failed: known');
  });

  it('一列也给不出合法的临时值：报错说清表、索引、记录与绕开的办法', async () => {
    const boxes = { 'Box a': { kind: 'k1', slot: null }, 'Box b': { kind: 'k2', slot: null } };
    expect(await failureOf(boxes, { 'Box a': { kind: 'k2' }, 'Box b': { kind: 'k1' } }), '含 NULL 的不算占着').toEqual({
      'Box a': { kind: 'k2', slot: null },
      'Box b': { kind: 'k1', slot: null }
    });
    await expectRefused(
      {
        'Box a': { kind: 'k1', slot: 's', region: 'x' },
        'Box b': { kind: 'k2', slot: 's', region: 'y' },
        'Nil n': { slot: 's', region: 'y' }
      },
      { 'Box a': { kind: 'k2' }, 'Box b': { kind: 'k1' } },
      {},
      ...['handover.Box', 'kind_slot', 'a', 'b', 'by_kind_slot', '都改成临时值']
    );
  });
});

describe('经临时值写：说不准的一律拒绝', () => {
  it('临时值不占别的被引用键里、这次不变的列（writers-M3）', async () => {
    const boxes: Rows = {
      'Box a': { kind: 'k1', slot: 's', region: 'x' },
      'Box b': { kind: 'k2', slot: 's', region: 'y' },
      'Nil na': { slot: 's', region: 'x' },
      'Nil nb': { slot: 's', region: 'y' }
    };
    await expectRefused(boxes, { 'Box a': { kind: 'k2' }, 'Box b': { kind: 'k1' } }, {}, '给不出合法的临时值');
  });

  it('外键绕回自己的表（planning-M4）：不写成自己的上级', async () => {
    await expectRefused(
      { 'Dept a': { code: 'A', parentCode: null }, 'Dept b': { code: 'B', parentCode: 'A' } },
      { 'Dept a': { code: 'B' }, 'Dept b': { code: 'A', parentCode: 'B' } },
      {},
      'handover.Dept 的外键绕回它自己'
    );
  });

  it('圈上有要删的行（报告第 7 条）：一行也不写，挂在上面的下级还在', async () => {
    const rows: Rows = { 'Node a': { code: '1' }, 'Node b': { code: '2', parentId: 'a' }, 'Tag t': { code: '1' } };
    const batch: Batch = { 'Node a': null, 'Node b': { code: '1', parentId: null }, 'Tag t': { code: '1' } };
    const database = new MemoryReplayDatabase(schema, rows, {});
    await expect(database.replay(batch)).rejects.toBeInstanceOf(AiaoRxUniqueHandoverError);
    expect(Object.fromEntries(database.rows)).toEqual(rows);
  });

  it('写完核对：值被改掉了、行不见了，都拒绝', async () => {
    const tamper = (work: (database: MemoryReplayDatabase) => void): ReplayOptions => ({
      afterWrite: database => database.statements === 3 && work(database)
    });
    await expectRefused(
      PLACES,
      SWAP,
      tamper(database => database.rows.set('Place a', at('S', '9'))),
      'handover.Place 的记录 a 的 slot 不是要写的值'
    );
    await expectRefused(
      PLACES,
      SWAP,
      tamper(database => database.rows.delete('Place b')),
      '记录 b 不见了'
    );
  });
});

describe('经临时值写：拉来的一批没有记级联改动', () => {
  const pulled: ReplayOptions = { includesCascades: false };
  const PARCELS: Rows = { ...PLACES, 'Place c': at('S', '3'), 'Parcel p': at('S', '1') };

  it('下级一列外键也没写：跟着原来的上级（writers-M2）', async () => {
    const { rows } = await replay(PARCELS, { ...SWAP, 'Parcel p': { note: 'x' } }, pulled);
    expect(rows).toMatchObject({ 'Parcel p': at('S', '2') });
  });

  it('下级跟着上级正好到了要写的号、挂到没动过的上级下面：照写', async () => {
    expect((await replay(PARCELS, { ...SWAP, 'Parcel p': { slot: '2' } }, pulled)).rows).toMatchObject({
      'Parcel p': at('S', '2')
    });
    expect((await replay(PARCELS, { ...SWAP, 'Parcel p': at('S', '3') }, pulled)).rows).toMatchObject({
      'Parcel p': at('S', '3')
    });
  });

  it.each([
    ['挂到这一批里让出来的号', { ...SWAP, 'Parcel p': { slot: '1' } }],
    ['新来的挂到这一批里让出来的号', { ...SWAP, '+ Parcel q': at('S', '2') }],
    ['清空了一半，剩下那一列是让出来的', { ...SWAP, 'Parcel p': at(null, '1') }],
    ['挂到动过又改回来的上级下面', { ...SWAP, 'Place c': { slot: '3' }, 'Parcel p': { slot: '3' } }]
  ])('%s：拒绝，不猜', async (_title, batch) => {
    await expectRefused(PARCELS, batch, pulled, 'handover.Parcel 的记录', '没有说清');
  });

  it('只写了外键的一部分，而原来的上级动过没写的那一列：拒绝', async () => {
    const rows: Rows = { ...PARCELS, 'Place d': at('T', '3'), 'Parcel p': at('S', '3') };
    await expectRefused(rows, { ...SWAP, 'Place c': at('S', '3'), 'Parcel p': { site: 'T' } }, pulled, '没有说清');
    const label: Rows = { ...PARCELS, 'Place d': at('T', '1'), 'Label l': at('S', '1') };
    await expectRefused(label, { ...SWAP, 'Label l': { site: 'T' } }, pulled, '没有说清');
  });

  it('上级自己没写、是再上一层带着它改的：同样看得出来', async () => {
    const rows: Rows = {
      'Project a': { code: 'a' },
      'Project b': { code: 'b' },
      'Task t': { code: 'a', number: 1 },
      'Step s': { code: null, number: null }
    };
    const batch: Batch = { 'Project a': { code: 'b' }, 'Project b': { code: 'a' }, 'Step s': { code: 'a', number: 1 } };
    await expectRefused(rows, batch, pulled, 'handover.Step 的记录 s');
  });
});

describe('次序排得开的不走临时值', () => {
  it('下级离开正在改名的上级、又重新编号（报告第 4 条、planning-M1）', async () => {
    const line = (code: string, number: number): Row => ({ code, number });
    const { route, rows } = await replay(
      { 'Project n1': { code: 'N1' }, 'Task l1': line('N1', 1), 'Task l2': line('N1', 2), 'Task l3': line('N1', 3) },
      {
        '+ Task fresh': line('N9', 1),
        'Task l1': line('N9', 2),
        'Task l2': line('N9', 3),
        'Task l3': line('N9', 4),
        'Project n1': { code: 'N9' }
      }
    );
    expect(route).toBe('一次写成');
    expect(rows).toEqual({
      'Project n1': { code: 'N9' },
      'Task fresh': line('N9', 1),
      'Task l1': line('N9', 2),
      'Task l2': line('N9', 3),
      'Task l3': line('N9', 4)
    });
  });

  it('自引用的表接力改号（报告第 1 条）：挂在原来那条的下面', async () => {
    const { route, rows } = await replay(
      {
        'Dept a': { code: 'A', parentCode: null },
        'Dept b': { code: 'B', parentCode: 'A' },
        'Dept x': { code: 'X', parentCode: null }
      },
      { 'Dept a': { code: 'X', parentCode: 'B' }, 'Dept x': { code: 'B' }, 'Dept b': { code: 'B2', parentCode: null } }
    );
    expect(route).toBe('一次写成');
    expect(rows).toEqual({
      'Dept a': { code: 'X', parentCode: 'B' },
      'Dept b': { code: 'B2', parentCode: null },
      'Dept x': { code: 'B', parentCode: null }
    });
  });

  it('不让改号的下级自己先挪走（报告第 2 条）：不用松开，它的下级跟着走', async () => {
    const hold = (site: string): Row => ({ ...at(site, '1'), number: 1 });
    const { route, rows } = await replay(
      { 'Place p1': at('A', '1'), 'Place p2': at('Z', '1'), 'Hold t': hold('A'), 'Tally local': hold('A') },
      { 'Hold t': { site: 'Z' }, 'Place p1': { site: 'B' } },
      { restricts: true }
    );
    expect(route).toBe('一次写成');
    expect(rows).toMatchObject({ 'Hold t': hold('Z'), 'Tally local': hold('Z') });
  });

  it('孙辈与中间一层各自改挂（planning-M2）', async () => {
    const task = (code: string, number: number): Row => ({ code, number });
    const { route, rows } = await replay(
      {
        'Project p1': { code: 't' },
        'Project p2': { code: 'q' },
        'Project p3': { code: 'r' },
        'Task m1': task('q', 3),
        'Task m2': task('r', 3),
        'Step c2': { code: null, number: null }
      },
      { 'Step c2': task('s', 3), 'Task m1': { code: 't' }, 'Project p2': { code: 's' }, 'Task m2': { code: 's' } }
    );
    expect(route).toBe('一次写成');
    expect(rows).toMatchObject({ 'Task m1': task('t', 3), 'Task m2': task('s', 3), 'Step c2': task('s', 3) });
  });

  it('拉来的下级只写了一部分外键，上级改了另一列（writers-M1）：各改各的', async () => {
    const { route, rows } = await replay(
      { ...PLACES, 'Parcel p': at('S', '1') },
      { 'Place a': { site: 'S2' }, 'Place b': { site: 'S2' }, 'Parcel p': { slot: '2' } },
      { includesCascades: false }
    );
    expect(route).toBe('一次写成');
    expect(rows).toMatchObject({ 'Parcel p': at('S2', '2') });
  });

  it('拉来的下级没写外键，原来的号换了主人（writers-M2）：跟着原来的上级', async () => {
    const { route, rows } = await replay(
      { ...PLACES, 'Parcel p': at('S', '1') },
      { 'Place a': { slot: '9' }, 'Place b': { slot: '1' }, 'Parcel p': { note: 'x' } },
      { includesCascades: false }
    );
    expect(route).toBe('一次写成');
    expect(rows).toMatchObject({ 'Parcel p': at('S', '9') });
  });

  it('自引用的树整体往后挪一号（报告第 6 条）：每行只写一次', async () => {
    const count = 3_000;
    const code = (index: number): string | null => (index < 0 ? null : String(index));
    const parentOf = (index: number): number => (index === 0 ? -1 : Math.floor((index - 1) / 10));
    const indexes = Array.from({ length: count }, (_, index) => index);
    const { database, route } = await replay(
      Object.fromEntries(
        indexes.map(index => [`Dept d${index}`, { code: code(index), parentCode: code(parentOf(index)) }])
      ),
      Object.fromEntries(
        indexes.map(index => [
          `Dept d${index}`,
          { code: code(index + 1), parentCode: index === 0 ? null : code(parentOf(index) + 1) }
        ])
      ),
      { countsOnly: true }
    );
    expect(route).toBe('一次写成');
    expect(database.statements).toBe(count);
  });
});

describe('次序排得开，下级却会被带歪的：写完核对，对不上就退回重写', () => {
  /** 甲接手乙的号，乙改到没人用的号；下级跟着甲 */
  const RELAY: Batch = { 'Parcel p': { slot: '2' }, 'Place b': { slot: '3' }, 'Place a': { slot: '2' } };

  it('接力改号：刚写到新号下面的下级，不被还没让出的旧主人带走', async () => {
    const { route, rows } = await replay({ ...PLACES, 'Parcel p': at('S', '1') }, RELAY);
    expect(route).toBe('从上级到下级');
    expect(rows).toEqual({ 'Place a': at('S', '2'), 'Place b': at('S', '3'), 'Parcel p': at('S', '2') });
  });

  it('核对得上的不重写：该写几条就写几条', async () => {
    const { 'Parcel p': parcel, ...places } = RELAY;
    const { database, route, rows } = await replay(
      { ...PLACES, 'Parcel p': at('S', '1') },
      { ...places, 'Parcel p': parcel }
    );
    expect(route).toBe('一次写成');
    expect(database.statements).toBe(3);
    expect(rows).toMatchObject({ 'Parcel p': at('S', '2') });
  });

  it.each([false, true])('接力改号，不让改号的下级都在批里：当场拦下的先松开再写（当场就拦：%s）', async restricts => {
    const { route, rows } = await replay(
      { ...PLACES, 'Claim c': at('S', '1'), 'Claim d': at('S', '2') },
      { 'Claim c': { slot: '2' }, 'Claim d': { slot: '3' }, 'Place b': { slot: '3' }, 'Place a': { slot: '2' } },
      { restricts }
    );
    expect(route).toBe(restricts ? '从上级到下级' : '一次写成');
    expect(rows).toEqual({
      'Place a': at('S', '2'),
      'Place b': at('S', '3'),
      'Claim c': at('S', '2'),
      'Claim d': at('S', '3')
    });
  });

  it('接力改号，批外还有不让改号的：报错点名外键，给走得通的办法', async () => {
    await expectRefused(
      { ...PLACES, 'Claim c': at('S', '1'), 'Claim local': at('S', '1') },
      { 'Claim c': { slot: '2' }, 'Place b': { slot: '3' }, 'Place a': { slot: '2' } },
      { restricts: true },
      '它们换了被引用的值，还有别的记录引用着它们原来的值',
      '不再引用它们'
    );
  });

  it('写的时候抛的别的错误原样抛出', async () => {
    const failure = new Error('磁盘满了');
    const afterWrite = () => {
      throw failure;
    };
    expect(await failureOf({ ...PLACES, 'Parcel p': at('S', '1') }, RELAY, { afterWrite })).toBe(failure);
  });

  it.each([true, false])(
    '旧上级删掉、号由别人接手：留在原号的下级不跟着没了（级联记进日志：%s）',
    async includesCascades => {
      const { rows } = await replay(
        { 'Node a': { code: '1' }, 'Node c': { code: '2' }, 'Tag t': { code: '1' }, 'Tag gone': { code: '1' } },
        { 'Node a': null, 'Node c': { code: '1' }, 'Tag t': { code: '1' } },
        { includesCascades }
      );
      expect(rows, '批里没提到的照旧跟着删').toEqual({ 'Node c': { code: '1' }, 'Tag t': { code: '1' } });
    }
  );

  it('旧上级删掉、号由新建的接手：也一样', async () => {
    const { rows } = await replay(
      { 'Node a': { code: '1' }, 'Tag t': { code: '1' } },
      { 'Node a': null, '+ Node c': { code: '1', parentId: null }, 'Tag t': { code: '1' } }
    );
    expect(rows).toMatchObject({ 'Node c': { code: '1' }, 'Tag t': { code: '1' } });
  });

  it('下级跟着另一个上级删掉了：不算带歪', async () => {
    const { route, rows } = await replay(
      { 'Place a': at('S', '1'), 'Crate c': { label: 'x' }, 'Piece p': { ...at('S', '1'), label: 'x' } },
      { 'Piece p': { slot: '2' }, 'Place a': { slot: '2' }, 'Crate c': null }
    );
    expect(route).toBe('一次写成');
    expect(rows).toEqual({ 'Place a': at('S', '2') });
  });

  it('下级被带动的那一刻撞上自己的唯一索引：退回重写', async () => {
    const mark = (slot: string): Row => ({ ...at('S', slot), kind: 'k' });
    const { route, rows } = await replay(
      { ...PLACES, 'Mark m': mark('1'), 'Mark n': mark('2') },
      { 'Mark n': { slot: '3' }, 'Mark m': { slot: '2' }, 'Place b': { slot: '3' }, 'Place a': { slot: '2' } }
    );
    expect(route).toBe('从上级到下级');
    expect(rows).toEqual({
      'Place a': at('S', '2'),
      'Place b': at('S', '3'),
      'Mark m': mark('2'),
      'Mark n': mark('3')
    });
  });

  it('写完真有重复的：重写也不成，报的是重复，不是换手', async () => {
    const mark = (slot: string): Row => ({ ...at('S', slot), kind: 'k' });
    const failure = await failureOf(
      { ...PLACES, 'Mark m': mark('1'), 'Mark local': mark('2') },
      { 'Mark m': { slot: '3' }, 'Place b': { slot: '3' } }
    );
    expect(failure).not.toBeInstanceOf(AiaoRxUniqueHandoverError);
    expect(String(failure)).toContain('UNIQUE constraint failed: Mark.site_slot_kind');
  });

  it.each<[string, Batch]>([
    ['接手的是原来的上级', { 'Dept y': { code: 'Z', parentCode: 'Y' }, 'Dept x': { code: 'Y' } }],
    ['接手的是新建的', { 'Dept y': { code: 'Z', parentCode: 'Y' }, '+ Dept n': { code: 'Y', parentCode: null } }]
  ])(
    '一条里既让出旧号、又引用接手旧号的那一条：不写成自己的上级，整批拒绝（planning-M4，%s）',
    async (_title, batch) => {
      await expectRefused(
        { 'Dept x': { code: 'X', parentCode: null }, 'Dept y': { code: 'Y', parentCode: 'X' } },
        batch,
        {},
        '唯一索引 code',
        '它们换了被引用的值',
        'handover.Dept 的外键绕回它自己'
      );
    }
  );

  it('要接手的号由一条等下级离开才能删的记录占着：拒绝，不丢下级', async () => {
    await expectRefused(
      {
        'Node a': { code: 'd' },
        'Node b': { code: 'e', parentId: 'a' },
        'Node c': { code: 'b', parentId: 'b' },
        'Tag t': { code: 'b' }
      },
      { 'Node b': null, 'Node c': null, 'Node a': { code: 'e' }, 'Tag t': { code: 'e' } },
      {},
      '其中有的号由要删掉的记录占着'
    );
  });
});

describe('uniqueWriteFieldsOf：核对要用的列', () => {
  it('能被引用的列、外键的列，以及和它们写在同一条 CHECK 里的列', () => {
    const fieldsOf = (name: string) => uniqueWriteFieldsOf(schema.find(metadata => metadata.name === name)!);
    expect(fieldsOf('Parcel')).toEqual(['site', 'slot']);
    expect(fieldsOf('Roster')).toEqual(['line', 'shift', 'crew']);
    expect(fieldsOf('Depot'), '无关的 CHECK 不算').toEqual(['code', 'title']);
  });
});

describe('comparable：核对时两边的值是不是同一个', () => {
  it('键的次序不同的 JSON 是同一个值，数组的次序算数', () => {
    expect(comparable({ b: [{ d: 1, c: null }], a: 2 })).toBe(comparable({ a: 2, b: [{ c: null, d: 1 }] }));
    expect(comparable({ a: [1, 2] })).not.toBe(comparable({ a: [2, 1] }));
  });
});
