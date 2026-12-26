/**
 * @fileoverview 一批写入里唯一值换手时的执行次序：先让出、后接手，没有换手的不动。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxUniqueHandoverError } from '../../AiaoRxError.js';
import {
  Entity,
  EntityBase,
  getEntityStatus,
  OnUpdateAction,
  PropertyType,
  SyncType,
  type AiaoRxMutationsMap,
  type EntityMetadata,
  type EntityType
} from '../../index.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { planMutationWrites } from '../../system/exclusion-write-order.js';
import {
  opaqueUniqueIndexesOf,
  orderUniqueWrites,
  planUniqueWrites,
  uniqueWriteFieldsOf,
  writesUpdatesBeforeInserts,
  type UniqueWrite
} from '../../system/unique-write-order.js';

@Entity({
  name: 'OrderTag',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'name', type: PropertyType.string, unique: true, nullable: true },
    { name: 'list', type: PropertyType.string, nullable: true },
    { name: 'position', type: PropertyType.integer, nullable: true },
    { name: 'note', type: PropertyType.string, nullable: true }
  ],
  indexes: [{ name: 'list_position', properties: ['list', 'position'], unique: true }]
})
class OrderTag extends EntityBase {
  name!: string | null;
  list!: string | null;
  position!: number | null;
  note!: string | null;
}

@Entity({
  name: 'OrderAddress',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'owner', type: PropertyType.string },
    { name: 'preferred', type: PropertyType.boolean },
    { name: 'closedAt', type: PropertyType.date, nullable: true }
  ],
  indexes: [
    {
      name: 'preferred_address',
      properties: ['owner'],
      unique: true,
      where: {
        combinator: 'and',
        rules: [
          { field: 'preferred', operator: '=', value: true },
          { field: 'closedAt', operator: 'null' }
        ]
      }
    }
  ]
})
class OrderAddress extends EntityBase {
  owner!: string;
  preferred!: boolean;
  closedAt!: Date | null;
}

@Entity({
  name: 'OrderFolder',
  namespace: 'unique-order',
  log: false,
  properties: [{ name: 'title', type: PropertyType.string, nullable: true }],
  indexes: [{ name: 'title_normalized', properties: ['title'], unique: true, normalized: true }]
})
class OrderFolder extends EntityBase {
  title!: string | null;
}

@Entity({
  name: 'OrderPlain',
  namespace: 'unique-order',
  log: false,
  properties: [{ name: 'title', type: PropertyType.string }]
})
class OrderPlain extends EntityBase {
  title!: string;
}

@Entity({
  name: 'OrderMember',
  namespace: 'unique-order',
  log: false,
  properties: [{ name: 'tagName', type: PropertyType.string, nullable: true }],
  foreignKeys: [
    {
      name: 'member_tag',
      properties: ['tagName'],
      mappedEntity: 'OrderTag',
      mappedNamespace: 'unique-order',
      mappedProperties: ['name']
    }
  ]
})
class OrderMember extends EntityBase {
  tagName!: string | null;
}

/** 排班：`(line, shift)` 被 {@link OrderDuty} 的外键引用着；`shift` 是枚举，给不出临时值 */
@Entity({
  name: 'OrderRoster',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'line', type: PropertyType.integer, check: { operator: '<=', value: 100 } },
    { name: 'shift', type: PropertyType.enum, enum: ['早', '晚'] },
    { name: 'floor', type: PropertyType.integer }
  ],
  checks: [
    { name: 'above_floor', rule: { combinator: 'and', rules: [{ field: 'line', operator: '>=', ref: 'floor' }] } }
  ],
  indexes: [{ name: 'line_shift', properties: ['line', 'shift'], unique: true }]
})
class OrderRoster extends EntityBase {}

@Entity({
  name: 'OrderDuty',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'line', type: PropertyType.integer, nullable: true },
    { name: 'shift', type: PropertyType.enum, enum: ['早', '晚'], nullable: true }
  ],
  foreignKeys: [
    {
      name: 'duty_roster',
      properties: ['line', 'shift'],
      mappedEntity: 'OrderRoster',
      mappedProperties: ['line', 'shift'],
      onUpdate: OnUpdateAction.SET_NULL
    }
  ]
})
class OrderDuty extends EntityBase {}

/** 值班牌：父行改了被引用的值，数据库不让改 */
@Entity({
  name: 'OrderBadge',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'line', type: PropertyType.integer, nullable: true },
    { name: 'shift', type: PropertyType.enum, enum: ['早', '晚'], nullable: true }
  ],
  foreignKeys: [
    {
      name: 'badge_roster',
      properties: ['line', 'shift'],
      mappedEntity: 'OrderRoster',
      mappedProperties: ['line', 'shift'],
      onUpdate: OnUpdateAction.RESTRICT
    }
  ]
})
class OrderBadge extends EntityBase {}

/** 三种高级唯一索引：写明 `method` 的占着什么值算得出来，表达式与生成列的算不出来 */
@Entity({
  name: 'OrderSerial',
  namespace: 'unique-order',
  log: false,
  properties: [
    { name: 'serial', type: PropertyType.string },
    { name: 'ext', type: PropertyType.json }
  ],
  generatedColumns: [
    { name: 'code_text', expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' } }
  ],
  indexes: [
    { name: 'serial_method', properties: ['serial'], unique: true, method: 'btree' },
    { name: 'serial_plain', properties: ['serial'], method: 'btree' },
    { name: 'generated_code', properties: ['code_text'], unique: true },
    {
      name: 'ext_code',
      unique: true,
      expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' }
    }
  ]
})
class OrderSerial extends EntityBase {}

const entities = [
  OrderTag,
  OrderAddress,
  OrderFolder,
  OrderPlain,
  OrderMember,
  OrderRoster,
  OrderDuty,
  OrderBadge,
  OrderSerial
];
// 只借它的 entityManager 造带状态的实体，不连接
const rx = new AiaoRx({
  dbName: 'unique-write-order',
  entities,
  sync: { local: { adapter: 'local' }, type: SyncType.None }
});
rx.init();

const tag = getEntityMetadata(OrderTag);
const address = getEntityMetadata(OrderAddress);
const folder = getEntityMetadata(OrderFolder);
const roster = getEntityMetadata(OrderRoster);
const duty = getEntityMetadata(OrderDuty);
const badge = getEntityMetadata(OrderBadge);
const serial = getEntityMetadata(OrderSerial);
const schema = entities.map(EntityType => getEntityMetadata(EntityType));

type Row = Record<string, unknown>;
const write = (metadata: EntityMetadata, id: string, before: Row | undefined, values: Row): UniqueWrite => ({
  metadata,
  id,
  before,
  values
});
const plan = (writes: readonly UniqueWrite[], schema: readonly EntityMetadata[] = []) => {
  const { order, lifted } = planUniqueWrites(
    writes,
    item => item,
    () => schema
  );
  return { order: order.map(({ id }) => id), lifted: lifted.map(({ constraint }) => constraint.name) };
};

describe('planUniqueWrites：先让出、后接手', () => {
  it('没有换手的写入次序不变', () => {
    expect(
      plan([
        write(tag, 'new', undefined, { name: 'D' }),
        write(tag, 'b', { name: 'B' }, { note: 'x' }),
        write(tag, 'a', { name: 'A' }, { name: 'C' })
      ])
    ).toEqual({ order: ['new', 'b', 'a'], lifted: [] });
  });

  it('改名后新建同名：让出旧名的更新提到插入之前，别的更新不动', () => {
    expect(
      plan([
        write(tag, 'other', undefined, { name: 'Z' }),
        write(tag, 'new', undefined, { name: 'A' }),
        write(tag, 'b', { name: 'B' }, { note: 'x' }),
        write(tag, 'a', { name: 'A' }, { name: 'C' })
      ]).order
    ).toEqual(['other', 'a', 'new', 'b']);
  });

  it('接力从链尾往链头写，整列序号加一也排得开', () => {
    const count = 20_000;
    const shifted = Array.from({ length: count }, (_, index) =>
      write(tag, String(index), { list: 'L', position: index }, { position: index + 1 })
    );
    const { order, lifted } = plan(shifted);
    expect(lifted).toEqual([]);
    expect(order).toEqual(Array.from({ length: count }, (_, index) => String(count - 1 - index)));
  });

  it('覆盖已有行的插入也会让出旧值', () => {
    expect(
      plan([
        write(tag, 'new', undefined, { name: 'A' }),
        write(tag, 'revived', { name: 'A' }, { name: 'B' }),
        write(tag, 'c', { name: 'C' }, { name: 'A2' })
      ]).order
    ).toEqual(['revived', 'new', 'c']);
  });

  it('互换：排不开，交回圈上那一条约束，不牵连别的', () => {
    const swapped = plan([
      write(tag, 'a', { name: 'A', list: 'L', position: 1 }, { name: 'B' }),
      write(tag, 'b', { name: 'B', list: 'L', position: 2 }, { name: 'A' }),
      write(tag, 'c', { name: 'C', list: 'L', position: 3 }, { position: 4 })
    ]);
    expect(swapped).toEqual({ order: ['a', 'b', 'c'], lifted: ['name'] });
  });

  it('两条约束合起来才绕成一圈：只拆其中一条，另一条照样先让出后接手', () => {
    const { order, lifted } = plan([
      write(tag, 'a', { name: 'A', list: 'L', position: 1 }, { name: 'B', position: 3 }),
      write(tag, 'b', { name: 'B', list: 'L', position: 2 }, { name: 'C', position: 1 })
    ]);
    expect(lifted).toHaveLength(1);
    expect(order).toEqual(lifted[0] === 'name' ? ['a', 'b'] : ['b', 'a']);
  });

  it('真的重复不算换手：占着的那条写完仍占着，留给数据库报', () => {
    expect(
      plan([write(tag, 'a', { name: 'A' }, { name: 'B' }), write(tag, 'b', { name: 'B' }, { name: 'B', note: 'x' })])
    ).toEqual({ order: ['a', 'b'], lifted: [] });
  });

  it('NULL 不占值；normalized 索引里 NULL 与空串同值、不分大小写', () => {
    expect(
      plan([write(tag, 'a', { name: 'A' }, { name: null }), write(tag, 'b', { name: null }, { name: 'B' })])
    ).toEqual({ order: ['a', 'b'], lifted: [] });
    expect(
      plan([
        write(folder, 'new', undefined, { title: 'DOCS' }),
        write(folder, 'old', { title: 'docs' }, { title: 'archive' })
      ]).order
    ).toEqual(['old', 'new']);
    expect(
      plan([write(folder, 'new', undefined, { title: '' }), write(folder, 'old', { title: null }, { title: 'x' })])
        .order
    ).toEqual(['old', 'new']);
  });

  it('normalized 索引只改大小写也算让出：SQLite 的 lower() 只管 ASCII，É 与 é 是两个值', () => {
    expect(
      plan([write(folder, 'new', undefined, { title: 'É' }), write(folder, 'old', { title: 'É' }, { title: 'é' })])
        .order
    ).toEqual(['old', 'new']);
    expect(
      plan([
        write(folder, 'taker', { title: 'é' }, { title: 'É' }),
        write(folder, 'giver', { title: 'É' }, { title: 'x' })
      ]).order,
      '接手的一条自己原来占着另一种大小写'
    ).toEqual(['giver', 'taker']);
    expect(
      plan([
        write(folder, 'new', undefined, { title: 'É' }),
        write(folder, 'upper', { title: 'É' }, { title: 'x' }),
        write(folder, 'lower', { title: 'é' }, { title: 'y' })
      ]).order.at(-1),
      '两种大小写各有一条占着：都让出来才轮到接手的'
    ).toBe('new');
    expect(plan([write(folder, 'only', { title: 'É' }, { title: 'é' })])).toEqual({ order: ['only'], lifted: [] });
  });

  it('normalized 索引按逐字小写比，与 PG 的 lower() 一致：词尾的 Σ、带点的 İ', () => {
    for (const [held, claimed] of [
      ['ΑΣ', 'ασ'],
      ['İ', 'i']
    ]) {
      expect(
        plan([
          write(folder, 'new', undefined, { title: claimed }),
          write(folder, 'old', { title: held }, { title: 'x' })
        ]).order,
        held
      ).toEqual(['old', 'new']);
    }
  });

  it('条件唯一索引看 where：换「首选」不改索引列，也要旧的先让出', () => {
    const owned = { owner: 'me', closedAt: null };
    expect(
      plan([
        write(address, 'next', { ...owned, preferred: false }, { preferred: true }),
        write(address, 'current', { ...owned, preferred: true }, { preferred: false })
      ])
    ).toEqual({ order: ['current', 'next'], lifted: [] });
    expect(
      plan([
        write(address, 'next', undefined, { ...owned, preferred: true }),
        write(address, 'closed', { ...owned, closedAt: new Date(0), preferred: true }, { owner: 'you' })
      ]).order
    ).toEqual(['next', 'closed']);
  });

  it('不同类型的同一个值算相同：日期按时刻，整数与 bigint 按数值', () => {
    expect(
      plan([
        write(tag, 'new', undefined, { list: 'L', position: 1 }),
        write(tag, 'old', { list: 'L', position: 1n }, { position: 2 })
      ]).order
    ).toEqual(['old', 'new']);
  });

  it('写明 method 的唯一索引照样排：接力从链尾写起，互换拆开它', () => {
    expect(
      plan([write(serial, 'a', { serial: 'A' }, { serial: 'B' }), write(serial, 'b', { serial: 'B' }, { serial: 'C' })])
    ).toEqual({ order: ['b', 'a'], lifted: [] });
    expect(
      plan([write(serial, 'a', { serial: 'A' }, { serial: 'B' }), write(serial, 'b', { serial: 'B' }, { serial: 'A' })])
    ).toEqual({ order: ['a', 'b'], lifted: ['serial_method'] });
  });

  describe('索引被外键引用着，拆不得', () => {
    const planPinned = (writes: readonly UniqueWrite[]) => {
      const { order, lifted, vacated, resumed } = planUniqueWrites(
        writes,
        item => item,
        () => schema
      );
      expect(lifted).toEqual([]);
      return {
        order: order.map(({ id }) => id),
        vacated,
        resumed: Array.from(resumed, ([{ id }, { values }]) => [id, values])
      };
    };

    it('互换：让一行先占临时值，再照次序写', () => {
      const { order, vacated, resumed } = planPinned([
        write(tag, 'a', { name: 'A' }, { name: 'B' }),
        write(tag, 'b', { name: 'B' }, { name: 'A' })
      ]);
      expect(vacated).toEqual([
        { metadata: tag, id: 'b', values: { name: expect.stringMatching(/^B~.{36}$/) }, vacates: 'name' }
      ]);
      expect(order).toEqual(['a', 'b']);
      expect(resumed).toEqual([]);
    });

    it('许多组互换：每一圈只让出一行', () => {
      const count = 2_000;
      const swaps = Array.from({ length: count }, (_, pair) => [
        write(tag, `a${pair}`, { name: `A${pair}` }, { name: `B${pair}` }),
        write(tag, `b${pair}`, { name: `B${pair}` }, { name: `A${pair}` })
      ]).flat();
      const { order, vacated } = planPinned(swaps);
      expect(vacated).toHaveLength(count);
      expect(new Set(order).size).toBe(count * 2);
    });

    it('临时值要过得了 CHECK；改的那一列自己不写，写它之前先补成最终的值', () => {
      const { order, vacated, resumed } = planPinned([
        write(roster, 'a', { line: 7, shift: '早', floor: -(2 ** 31) }, { shift: '晚' }),
        write(roster, 'b', { line: 7, shift: '晚', floor: -(2 ** 31) }, { shift: '早' })
      ]);
      const [{ values, vacates }] = vacated;
      expect(vacates).toBe('line_shift');
      expect(Object.keys(values)).toEqual(['line']);
      expect(values['line']).toBeLessThan(-(2 ** 29));
      expect(order).toEqual(['a', 'b']);
      expect(resumed).toEqual([['b', { line: 7, shift: '早' }]]);
    });

    it('一列也给不出合法的临时值：报错说清表、索引、记录与绕开的办法', () => {
      const attempt = () =>
        planPinned([
          write(roster, 'id-a', { line: 7, shift: '早', floor: 0 }, { shift: '晚' }),
          write(roster, 'id-b', { line: 7, shift: '晚', floor: 0 }, { shift: '早' })
        ]);
      expect(attempt).toThrow(AiaoRxUniqueHandoverError);
      for (const part of ['unique-order.OrderRoster', 'line_shift', 'id-a', 'id-b', 'duty_roster', '都改成临时值']) {
        expect(attempt).toThrow(part);
      }
    });

    it('圈里夹着没有唯一约束的实体的删除：照样让占着值的那一行先让出', () => {
      // taker 要 parent 的名字；parent 等它的子行 plain 先删；plain 又等 taker 先从它下面离开
      const items = ['taker', 'plain', 'parent'];
      const writes: Record<string, UniqueWrite | undefined> = {
        taker: write(tag, 'taker', { name: 'A' }, { name: 'B' }),
        parent: { metadata: tag, id: 'parent', before: { name: 'B' }, values: null }
      };
      const { order, vacated, resumed } = planUniqueWrites(
        items,
        item => writes[item],
        () => schema,
        [
          { holder: 1, claimant: 2 },
          { holder: 0, claimant: 1 }
        ]
      );
      expect(order).toEqual(items);
      expect(vacated.map(({ id }) => id)).toEqual(['parent']);
      expect(resumed.size, '要删的行不用改回来').toBe(0);
    });
  });

  it('与唯一约束无关的写入留在原来的相对位置', () => {
    const items = ['plain-1', 'new', 'plain-2', 'old'];
    const writes: Record<string, UniqueWrite | undefined> = {
      new: write(tag, 'new', undefined, { name: 'A' }),
      old: write(tag, 'old', { name: 'A' }, { name: 'B' })
    };
    expect(
      planUniqueWrites(
        items,
        item => writes[item],
        () => []
      ).order
    ).toEqual(['plain-1', 'old', 'new', 'plain-2']);
  });
});

describe('orderUniqueWrites：占着什么值从库里读', () => {
  const plain = getEntityMetadata(OrderPlain);
  const step = (metadata: EntityMetadata, id: string | number, values: Row) => ({ metadata, row: { id, values } });

  it('没有唯一约束的实体、只写一行的实体都不读库，次序原样', async () => {
    const steps = [
      step(plain, 'p1', { title: 'x' }),
      step(tag, 't1', { name: 'A' }),
      { metadata: tag },
      step(plain, 'p2', { title: 'y' })
    ];
    const reads: string[] = [];
    const read = async (metadata: EntityMetadata) => {
      reads.push(metadata.name);
      return [];
    };
    expect(await orderUniqueWrites([], steps, read, () => [])).toEqual({
      order: steps.map(step => ({ write: step })),
      lifted: []
    });
    expect(reads).toEqual([]);
  });

  it('每个实体只读一次；整数主键读出来是 bigint 也认得', async () => {
    const steps = [step(tag, 9, { name: 'A' }), step(tag, 7, { name: 'B' }), step(folder, 'f1', { title: 'x' })];
    const reads: unknown[] = [];
    const read = async (metadata: EntityMetadata, ids: readonly unknown[], fields: readonly string[]) => {
      reads.push([metadata.name, ids, fields]);
      return [[7n, { name: 'A' }]] as const;
    };
    const { order } = await orderUniqueWrites([], steps, read, () => []);
    expect(order.map(step => 'write' in step && step.write.row!.id)).toEqual([7, 9, 'f1']);
    expect(reads).toEqual([['OrderTag', [9, 7], ['name', 'list', 'position']]]);
  });
});

describe('orderUniqueWrites：父行改了被引用的值，子行再写', () => {
  /** 库里的行，按实体与主键 */
  const readerOf =
    (stored: ReadonlyMap<EntityMetadata, Record<string, Row>>) =>
    async (metadata: EntityMetadata, ids: readonly unknown[], fields: readonly string[]) =>
      ids.flatMap(id => {
        const row = stored.get(metadata)?.[String(id)];
        return row ? [[id, Object.fromEntries(fields.map(field => [field, row[field] ?? null]))] as const] : [];
      });
  const step = (metadata: EntityMetadata, id: string, values: Row) => ({ metadata, row: { id, values } });
  const stored = new Map<EntityMetadata, Record<string, Row>>([
    [
      roster,
      {
        r1: { line: 1, shift: '早', floor: 0 },
        r2: { line: 2, shift: '早', floor: 0 },
        r3: { line: 3, shift: '早', floor: 0 }
      }
    ],
    [duty, { d1: { line: 1, shift: '早' }, d3: { line: 3, shift: '早' } }],
    [badge, { b1: { line: 1, shift: '早' }, b3: { line: 3, shift: '早' } }]
  ]);
  const plan = async (steps: ReturnType<typeof step>[]) => {
    const { order } = await orderUniqueWrites([], steps, readerOf(stored), () => schema);
    return order.map(item => {
      if ('patch' in item) return { [String(item.patch.id)]: item.patch.values };
      return 'write' in item ? item.write.row.id : undefined;
    });
  };

  it('子行指到的值正要被父行让出：等它让出再写，并补回自己没写、会被清空的列', async () => {
    expect(
      await plan([
        step(duty, 'd1', { line: 2 }),
        step(roster, 'r1', { line: 2 }),
        step(roster, 'r2', { line: 9 }),
        step(duty, 'fresh', { line: 2, shift: '早' })
      ])
    ).toEqual(['r2', 'r1', { d1: { shift: '早' } }, 'd1', 'fresh']);
  });

  it('外键一列没写、值换了主人：补成原来的值；没人接手就跟着父行走', async () => {
    const kept = step(duty, 'd1', {});
    expect(await plan([kept, step(roster, 'r1', { line: 9 }), step(roster, 'r2', { line: 1 })])).toEqual([
      'r1',
      { d1: { line: 1, shift: '早' } },
      'd1',
      'r2'
    ]);
    expect(await plan([kept, step(roster, 'r1', { line: 9 })])).toEqual(['r1', 'd1']);
  });

  it('RESTRICT 不让父行改值：子行先松手，父行改完再写成最终的值', async () => {
    expect(
      await plan([step(badge, 'b1', { line: 2 }), step(roster, 'r1', { line: 9 }), step(badge, 'b3', { line: 2 })])
    ).toEqual([{ b1: { line: null } }, 'r1', 'b1', 'b3']);
  });

  it('RESTRICT：松手时动的那一列自己不写，先补成原来的值', async () => {
    expect(await plan([step(badge, 'b1', { shift: '晚' }), step(roster, 'r1', { line: 9 })])).toEqual([
      { b1: { line: null } },
      'r1',
      { b1: { line: 1 } },
      'b1'
    ]);
  });

  it('父行没改被引用的值：次序不变', async () => {
    expect(await plan([step(duty, 'd3', { line: 1 }), step(roster, 'r3', { line: 3 })])).toEqual(['d3', 'r3']);
  });
});

describe('opaqueUniqueIndexesOf', () => {
  it('只列占着什么值算不出来的：表达式与生成列', () => {
    expect(opaqueUniqueIndexesOf(serial).map(({ name }) => name)).toEqual(['generated_code', 'ext_code']);
    expect(opaqueUniqueIndexesOf(tag)).toEqual([]);
  });
});

describe('uniqueWriteFieldsOf / writesUpdatesBeforeInserts', () => {
  it('列出约束的列与 where 的列', () => {
    expect(uniqueWriteFieldsOf(tag)).toEqual(['name', 'list', 'position']);
    expect(uniqueWriteFieldsOf(address)).toEqual(['owner', 'preferred', 'closedAt']);
    expect(uniqueWriteFieldsOf(getEntityMetadata(OrderPlain))).toEqual([]);
    expect(uniqueWriteFieldsOf(serial)).toEqual(['serial']);
    expect(uniqueWriteFieldsOf(duty), '跟着父行改的外键').toEqual(['line', 'shift']);
  });

  it('普通唯一约束不必整组提前', () => {
    expect(writesUpdatesBeforeInserts(tag)).toBe(false);
    expect(writesUpdatesBeforeInserts(getEntityMetadata(OrderPlain))).toBe(false);
    expect(writesUpdatesBeforeInserts(serial)).toBe(true);
  });
});

describe('planMutationWrites：saveMany 里的换手', () => {
  const mutationsOf = (
    ...groups: ReadonlyArray<readonly ['create' | 'update' | 'remove', EntityType, readonly object[]]>
  ): AiaoRxMutationsMap => {
    const mutations: AiaoRxMutationsMap = { create: new Map(), update: new Map(), remove: new Map() };
    for (const [kind, EntityType, rows] of groups) mutations[kind].set(EntityType, new Set(rows) as never);
    return mutations;
  };
  /** 已在库里的一条，再改成 `values` */
  const stored = (before: Partial<OrderTag>, values: Partial<OrderTag>): OrderTag => {
    const row = rx.entityManager.instantiate(OrderTag, before);
    const status = getEntityStatus(row);
    status.local = true;
    status.reset();
    status.origin = { ...row } as OrderTag;
    return Object.assign(row, values);
  };
  const made = (values: Partial<OrderTag>): OrderTag => rx.entityManager.instantiate(OrderTag, values);
  const stepsOf = (mutations: AiaoRxMutationsMap) =>
    planMutationWrites(mutations).map(step => [step.kind, (step.entities as OrderTag[]).map(row => row.name)]);

  it('没有换手：插入 → 更新 → 删除，一步都不变', () => {
    const steps = stepsOf(
      mutationsOf(
        ['create', OrderTag, [made({ name: '新' })]],
        ['update', OrderTag, [stored({ name: '甲' }, { note: 'x' }), stored({ name: '乙' }, { name: '丙' })]],
        ['remove', OrderTag, [stored({ name: '丁' }, {})]]
      )
    );
    expect(steps).toEqual([
      ['create', ['新']],
      ['update', ['甲', '丙']],
      ['remove', ['丁']]
    ]);
  });

  it('改名后新建同名：只把让出旧名的更新提到插入之前，插入仍是一步', () => {
    const steps = stepsOf(
      mutationsOf(
        ['create', OrderTag, [made({ name: '新' }), made({ name: '办公' })]],
        ['update', OrderTag, [stored({ name: '甲' }, { note: 'x' }), stored({ name: '办公' }, { name: '旧办公' })]]
      )
    );
    expect(steps).toEqual([
      ['update', ['旧办公']],
      ['create', ['新', '办公']],
      ['update', ['甲']]
    ]);
  });

  it('接力改名从链尾写起；互换保持原次序，留给数据库报重复', () => {
    const relay = [stored({ name: 'A' }, { name: 'B' }), stored({ name: 'B' }, { name: 'C' })];
    expect(stepsOf(mutationsOf(['update', OrderTag, relay]))).toEqual([['update', ['C', 'B']]]);
    const swap = [stored({ name: 'A' }, { name: 'B' }), stored({ name: 'B' }, { name: 'A' })];
    expect(stepsOf(mutationsOf(['update', OrderTag, swap]))).toEqual([['update', ['B', 'A']]]);
  });
});
