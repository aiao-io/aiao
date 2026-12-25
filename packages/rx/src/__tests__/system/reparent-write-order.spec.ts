/**
 * @fileoverview 改挂与删除的先后：子行先离开、父行再删，和唯一值换手排在同一张图里。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxUniqueHandoverError } from '../../AiaoRxError.js';
import {
  Entity,
  EntityBase,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityMetadata,
  type EntityType
} from '../../index.js';
import { getEntityMetadata } from '../../rx-utils.js';
import type { CurrentRowsReader } from '../../system/current-rows.js';
import { orderUniqueWrites, uniqueWriteFieldsOf } from '../../system/unique-write-order.js';

const namespace = 'reparent-order';

/** 名称唯一的树；`code` 与 `shift` 被 {@link LeaveBadge} 的外键引用着，索引拆不得 */
@Entity({
  name: 'LeaveNode',
  namespace,
  log: false,
  properties: [
    { name: 'title', type: PropertyType.string, unique: true, nullable: true },
    { name: 'code', type: PropertyType.string, unique: true, nullable: true },
    { name: 'shift', type: PropertyType.enum, enum: ['早', '晚'], unique: true, nullable: true }
  ],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LeaveNode',
      mappedProperty: 'children',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LeaveNode', mappedProperty: 'parent' }
  ]
})
class LeaveNode extends EntityBase {}

@Entity({
  name: 'LeaveBadge',
  namespace,
  log: false,
  properties: [
    { name: 'code', type: PropertyType.string },
    { name: 'shift', type: PropertyType.enum, enum: ['早', '晚'] }
  ],
  foreignKeys: [
    { name: 'badge_node', properties: ['code'], mappedEntity: 'LeaveNode', mappedProperties: ['code'] },
    { name: 'badge_shift', properties: ['shift'], mappedEntity: 'LeaveNode', mappedProperties: ['shift'] }
  ]
})
class LeaveBadge extends EntityBase {}

/** 必填多对一，默认 `RESTRICT` */
@Entity({
  name: 'LeaveNote',
  namespace,
  log: false,
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'node', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'LeaveNode', mappedProperty: 'notes' }]
})
class LeaveNote extends EntityBase {}

/** 挂在便签下面 */
@Entity({
  name: 'LeaveReply',
  namespace,
  log: false,
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'note', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'LeaveNote', mappedProperty: 'replies' }]
})
class LeaveReply extends EntityBase {}

/** 可空多对一，默认 `SET NULL` */
@Entity({
  name: 'LeaveLabel',
  namespace,
  log: false,
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'node',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LeaveNode',
      mappedProperty: 'labels',
      nullable: true
    }
  ]
})
class LeaveLabel extends EntityBase {}

/** 同一个节点上的时段不能重叠：收窄的更新要排在前面 */
@Entity({
  name: 'LeaveBooking',
  namespace,
  log: false,
  properties: [
    { name: 'startsAt', type: PropertyType.date },
    { name: 'endsAt', type: PropertyType.date }
  ],
  relations: [
    {
      name: 'node',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LeaveNode',
      mappedProperty: 'bookings',
      onDelete: OnDeleteAction.CASCADE
    }
  ],
  exclusions: [{ name: 'no_overlap', equal: ['nodeId'], ranges: [{ from: 'startsAt', to: 'endsAt', bounds: '[)' }] }]
})
class LeaveBooking extends EntityBase {}

const entities: EntityType[] = [LeaveNode, LeaveBadge, LeaveNote, LeaveReply, LeaveLabel, LeaveBooking];
new AiaoRx({
  dbName: 'reparent-write-order',
  entities,
  sync: { local: { adapter: 'local' }, type: SyncType.None }
}).init();

const [node, , note, reply, label, booking] = entities.map(getEntityMetadata);

type Values = Record<string, unknown>;
type Stored = ReadonlyMap<EntityMetadata, Record<string, Values>>;

const writeOf = (metadata: EntityMetadata, id: string, values: Values) => ({ metadata, row: { id, values } });
const removalOf = (metadata: EntityMetadata, ...ids: string[]) => ({ metadata, ids: new Set(ids) });

/** 排出来的次序写成文本：写入是主键，删除是 `-主键,主键`，补写是 `~主键`；另记下读了哪些实体 */
const plan = async (stored: Stored, removals: ReturnType<typeof removalOf>[], writes: ReturnType<typeof writeOf>[]) => {
  const reads: string[] = [];
  const read: CurrentRowsReader = async (metadata, ids, fields) => {
    reads.push(`${metadata.name}:${ids.join(',')}`);
    const rows = stored.get(metadata) ?? {};
    return ids.flatMap(id => {
      const row = rows[String(id)];
      return row ? [[id, Object.fromEntries(fields.map(field => [field, row[field] ?? null]))] as const] : [];
    });
  };
  const { order, lifted } = await orderUniqueWrites(removals, writes, read, () => entities.map(getEntityMetadata));
  return {
    order: order.map(step => {
      if ('patch' in step) return `~${String(step.patch.id)}`;
      return 'write' in step ? step.write.row.id : `-${step.ids.join(',')}`;
    }),
    lifted: lifted.map(({ constraint }) => constraint.name),
    reads
  };
};

describe('orderUniqueWrites：子行先离开，父行再删', () => {
  it('没有子行离开：删除照旧整组在前；不改外键的写入不为它读库', async () => {
    const stored = new Map([[note, { n: { nodeId: 'p' } }]]);
    const { order, reads } = await plan(stored, [removalOf(node, 'p', 'q')], [writeOf(note, 'n', { title: '改名' })]);
    expect(order).toEqual(['-p,q', 'n']);
    expect(reads).toEqual([]);
  });

  it('外键写了却没变：不算离开', async () => {
    const stored = new Map([[note, { n: { nodeId: 'p' } }]]);
    const { order } = await plan(stored, [removalOf(node, 'p')], [writeOf(note, 'n', { nodeId: 'p' })]);
    expect(order).toEqual(['-p', 'n']);
  });

  it('只推迟被离开的那几行，同组其余照旧最先删', async () => {
    const stored = new Map<EntityMetadata, Record<string, Values>>([
      [note, { n: { nodeId: 'q' } }],
      [node, { p: {}, q: {}, r: {} }]
    ]);
    const { order } = await plan(
      stored,
      [removalOf(node, 'p', 'q', 'r')],
      [writeOf(label, 'l', { nodeId: null }), writeOf(note, 'n', { nodeId: 'z' })]
    );
    expect(order).toEqual(['-p,r', 'n', '-q', 'l']);
  });

  it('SET NULL 不用排', async () => {
    const stored = new Map([[label, { l: { nodeId: 'p' } }]]);
    const { order, reads } = await plan(stored, [removalOf(node, 'p')], [writeOf(label, 'l', { nodeId: 'z' })]);
    expect(order).toEqual(['-p', 'l']);
    expect(reads).toEqual([]);
  });

  it('多层：每一层要删的上级都等，中间没列出来的也沿着往上找', async () => {
    const stored = new Map<EntityMetadata, Record<string, Values>>([
      [note, { n: { nodeId: 'inner' } }],
      [node, { inner: { parentId: 'middle' }, middle: { parentId: 'outer' }, outer: {}, other: {} }]
    ]);
    const { order } = await plan(
      stored,
      [removalOf(node, 'outer', 'inner', 'other')],
      [writeOf(note, 'n', { nodeId: 'z' })]
    );
    expect(order).toEqual(['-other', 'n', '-outer,inner']);
  });

  it('只有删除：不让先删父行的，子行所在的实体在前，不读库', async () => {
    const { order, reads } = await plan(
      new Map(),
      [removalOf(node, 'p'), removalOf(label, 'l'), removalOf(note, 'n'), removalOf(reply, 'r')],
      []
    );
    expect(order).toEqual(['-r', '-n', '-p', '-l']);
    expect(reads).toEqual([]);
  });

  it('都要删、又不让先删父行的：子行在前', async () => {
    const stored = new Map<EntityMetadata, Record<string, Values>>([
      [reply, { r: { noteId: 'n' } }],
      [note, { n: { nodeId: 'p' } }],
      [node, { p: {} }]
    ]);
    const { order } = await plan(
      stored,
      [removalOf(node, 'p'), removalOf(note, 'n')],
      [writeOf(reply, 'r', { noteId: 'z' })]
    );
    expect(order).toEqual(['r', '-n', '-p']);
  });

  it('树上互相挂着的几行都要删：不会排不出来', async () => {
    const stored = new Map<EntityMetadata, Record<string, Values>>([
      [note, { n: { nodeId: 'a' } }],
      [node, { a: { parentId: 'b' }, b: { parentId: 'a' } }]
    ]);
    const { order } = await plan(stored, [removalOf(node, 'a', 'b')], [writeOf(note, 'n', { nodeId: 'z' })]);
    expect(order).toEqual(['n', '-a,b']);
  });

  it('接手要删的另一行的名字：先删那一行，再挪走，最后删旧上级', async () => {
    const stored = new Map([
      [node, { p: { title: '旧' }, other: { title: '甲', parentId: 'p' }, c: { title: '乙', parentId: 'p' } }]
    ]);
    const { order, lifted } = await plan(
      stored,
      [removalOf(node, 'p', 'other')],
      [writeOf(node, 'c', { title: '甲', parentId: null })]
    );
    expect(order).toEqual(['-other', 'c', '-p']);
    expect(lifted).toEqual([]);
  });

  it('接手旧上级的名字：两边互相等，拆索引', async () => {
    const stored = new Map([[node, { p: { title: '甲' }, c: { title: '乙', parentId: 'p' } }]]);
    const { order, lifted } = await plan(
      stored,
      [removalOf(node, 'p')],
      [writeOf(node, 'c', { title: '甲', parentId: null })]
    );
    expect(order).toEqual(['c', '-p']);
    expect(lifted).toEqual(['title']);
  });

  it('接手旧上级的编号，而编号的索引被外键引用着：旧上级先改成临时编号，子行离开、接手，再删旧上级', async () => {
    const stored = new Map([[node, { p: { code: '1' }, c: { code: '2', parentId: 'p' } }]]);
    const { order, lifted } = await plan(
      stored,
      [removalOf(node, 'p')],
      [writeOf(node, 'c', { code: '1', parentId: null })]
    );
    expect(order).toEqual(['~p', 'c', '-p']);
    expect(lifted).toEqual([]);
  });

  it('接手旧上级的班次，班次给不出临时值：整批不排，说清是哪几条', async () => {
    const stored = new Map([[node, { p: { shift: '早' }, c: { shift: '晚', parentId: 'p' } }]]);
    const failure = await plan(
      stored,
      [removalOf(node, 'p')],
      [writeOf(node, 'c', { shift: '早', parentId: null })]
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
    expect(new Set((failure as AiaoRxUniqueHandoverError).entityIds)).toEqual(new Set(['c', 'p']));
    expect(String(failure)).toContain('c 从 p');
    expect(String(failure)).toContain('badge_shift');
  });

  it('有区间排他的实体：提前挪走一条，排在它前面的收窄也一起提前', async () => {
    const stored = new Map<EntityMetadata, Record<string, Values>>([
      [booking, { narrow: { nodeId: 'z' }, moved: { nodeId: 'p' }, later: { nodeId: 'z' } }],
      [node, { p: {} }]
    ]);
    const { order } = await plan(
      stored,
      [removalOf(node, 'p')],
      [
        writeOf(booking, 'narrow', {}),
        writeOf(booking, 'moved', { nodeId: 'z' }),
        writeOf(booking, 'later', { nodeId: 'z' })
      ]
    );
    expect(order).toEqual(['narrow', 'moved', '-p', 'later']);
  });
});

describe('uniqueWriteFieldsOf', () => {
  it('列出删父行会连累这一行的外键，SET NULL 的不列', () => {
    expect(uniqueWriteFieldsOf(note)).toEqual(['nodeId']);
    expect(uniqueWriteFieldsOf(label)).toEqual([]);
    expect(uniqueWriteFieldsOf(node)).toEqual(['title', 'code', 'shift', 'parentId']);
  });
});
