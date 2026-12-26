/**
 * @fileoverview 超限拆分的排序与切段（US-324）。
 *
 * @remarks
 * 六个后端的落库用例在 `testing/commit-batches.suite.ts`；这里钉判据本身：
 *
 * - 排序：新建里被引用者在前（跨实体、指向自己的树、多对多中间表指向两端），修改居中，删除里引用者在前；
 *   没有依赖的条目保持捕获顺序；互相占着对方要的值的几条排不出先后，放进同一个提交。
 * - 切段：条数上限与估算字节上限都不越过；单条自己就超过字节上限时整次拒绝。
 * - 上限校验：条数必须是正整数，字节给了必须是正数。
 * - 签名只收上限（AC#4）：上限类型只有两个字段，没有任何条目过滤。
 */

import { Entity, EntityBase, getEntityMetadata, PropertyType, RelationKind, type EntityMetadata } from '@aiao/rx';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { CommitChangeUnitContent } from '../../commit/change-unit.js';
import {
  assertCommitLimit,
  estimateChangeUnitBytes,
  orderEntriesForCommitBatches,
  planCommitBatches,
  splitCommitBatches,
  type WorkingTreeCommitLimit
} from '../../working-tree/commit-batches.js';
import type { CommitOptions } from '../../working-tree/commit-command.js';
import type { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';

/** 排序用的元数据替身 */
const metadata = (name: string, relations: { name: string; mappedEntity: string }[] = []): EntityMetadata =>
  ({
    namespace: 'app',
    name,
    foreignKeyRelations: relations,
    foreignKeys: [],
    foreignKeyRelationMap: new Map(),
    indexMap: new Map(),
    propertyMap: new Map()
  }) as unknown as EntityMetadata;

const SCHEMA = new Map<string, EntityMetadata>([
  ['Group', metadata('Group')],
  ['Task', metadata('Task', [{ name: 'group', mappedEntity: 'Group' }])],
  ['Node', metadata('Node', [{ name: 'parent', mappedEntity: 'Node' }])],
  [
    'Task_labels',
    metadata('Task_labels', [
      { name: 'task', mappedEntity: 'Task' },
      { name: 'label', mappedEntity: 'Label' }
    ])
  ],
  ['Label', metadata('Label')]
]);
const metadataOf = (_namespace: string, entity: string) => SCHEMA.get(entity);

const entry = (
  entity: string,
  entityId: string,
  operation: WorkingTreeEntry['operation'],
  values: Record<string, unknown> = {}
): WorkingTreeEntry =>
  ({
    id: `${entity}-${entityId}-${operation}`,
    namespace: 'app',
    entity,
    entityId,
    operation,
    patch: operation === 'delete' ? null : values,
    inversePatch: operation === 'delete' ? values : null
  }) as WorkingTreeEntry;

/** 排好序再切段，与 `commit(msg, { limit })` 走的是同一条路 */
const split = (
  entries: readonly WorkingTreeEntry[],
  limit: WorkingTreeCommitLimit,
  source: (namespace: string, entity: string) => EntityMetadata | undefined
) => {
  const plan = planCommitBatches(entries, source);
  return splitCommitBatches(plan.ordered, limit, toUnit, plan);
};

const idsOf = (entries: readonly WorkingTreeEntry[]) => entries.map(item => `${item.entity}#${item.entityId}`);

describe('orderEntriesForCommitBatches', () => {
  it('新建 → 修改 → 删除；没有依赖的条目保持捕获顺序', () => {
    const ordered = orderEntriesForCommitBatches(
      [
        entry('Label', 'd', 'delete'),
        entry('Label', 'u', 'update'),
        entry('Label', 'a', 'insert'),
        entry('Label', 'b', 'insert')
      ],
      metadataOf
    );
    expect(idsOf(ordered)).toEqual(['Label#a', 'Label#b', 'Label#u', 'Label#d']);
  });

  it('新建：被引用的行排在引用它的行前面（跨实体与多对多中间表）', () => {
    const ordered = orderEntriesForCommitBatches(
      [
        entry('Task_labels', 'j1', 'insert', { taskId: 't1', labelId: 'l1' }),
        entry('Task', 't1', 'insert', { groupId: 'g1' }),
        entry('Label', 'l1', 'insert'),
        entry('Group', 'g1', 'insert')
      ],
      metadataOf
    );
    const position = (id: string) => idsOf(ordered).indexOf(id);
    expect(position('Group#g1')).toBeLessThan(position('Task#t1'));
    expect(position('Task#t1')).toBeLessThan(position('Task_labels#j1'));
    expect(position('Label#l1')).toBeLessThan(position('Task_labels#j1'));
  });

  it('新建：指向自己的树，父行在子行前面；引用库里已有的行不算依赖', () => {
    const ordered = orderEntriesForCommitBatches(
      [
        entry('Node', 'leaf', 'insert', { parentId: 'mid' }),
        entry('Node', 'mid', 'insert', { parentId: 'root' }),
        entry('Node', 'root', 'insert', { parentId: 'already-stored' })
      ],
      metadataOf
    );
    expect(idsOf(ordered)).toEqual(['Node#root', 'Node#mid', 'Node#leaf']);
  });

  it('删除：引用者先删，被引用者后删（按删除前的旧值认外键）', () => {
    const ordered = orderEntriesForCommitBatches(
      [
        entry('Group', 'g1', 'delete'),
        entry('Task', 't1', 'delete', { groupId: 'g1' }),
        entry('Task_labels', 'j1', 'delete', { taskId: 't1', labelId: 'l9' })
      ],
      metadataOf
    );
    expect(idsOf(ordered)).toEqual(['Task_labels#j1', 'Task#t1', 'Group#g1']);
  });

  it('互相引用的新建放进同一个提交：没有哪个中间版本引用着不存在的行', () => {
    const rows = [
      entry('Node', 'a', 'insert', { parentId: 'b' }),
      entry('Node', 'c', 'insert'),
      entry('Node', 'b', 'insert', { parentId: 'a' }),
      entry('Node', 'leaf', 'insert', { parentId: 'b' })
    ];
    expect(split(rows, { maxEntries: 2 }, metadataOf).map(idsOf)).toEqual([
      ['Node#a', 'Node#b'],
      ['Node#c', 'Node#leaf']
    ]);
  });

  it('本库没注册的实体：按没有外键处理', () => {
    const ordered = orderEntriesForCommitBatches([entry('Ghost', 'x', 'insert', { ownerId: 'y' })], metadataOf);
    expect(idsOf(ordered)).toEqual(['Ghost#x']);
  });
});

@Entity({
  name: 'UniqueLabel',
  namespace: 'app',
  properties: [
    { name: 'code', type: PropertyType.string, nullable: true, unique: true },
    { name: 'name', type: PropertyType.string }
  ],
  indexes: [{ name: 'normalized_name', properties: ['name'], normalized: true, unique: true }]
})
class UniqueLabel extends EntityBase {}

const uniqueMetadata = (namespace: string, entity: string) =>
  namespace === 'app' && entity === 'UniqueLabel' ? getEntityMetadata(UniqueLabel) : undefined;

const changeLabel = (id: string, before: Record<string, unknown>, after: Record<string, unknown>) => ({
  ...entry('UniqueLabel', id, 'update', after),
  inversePatch: before
});

const toUnit = (item: WorkingTreeEntry): CommitChangeUnitContent => ({
  unitId: item.id,
  transactionId: null,
  namespace: item.namespace,
  entity: item.entity,
  entityId: item.entityId,
  operation: item.operation,
  patch: item.patch,
  inversePatch: item.inversePatch,
  origin: 'local'
});

describe('唯一值依赖与提交段', () => {
  it('删除先释放唯一值，随后新建可以在同一段接手；空值不占普通唯一键', () => {
    const owner = entry('UniqueLabel', 'old', 'delete', { code: 'shared', name: 'OLD' });
    const replacement = entry('UniqueLabel', 'new', 'insert', { code: 'shared', name: 'old' });
    const nullable = entry('UniqueLabel', 'null', 'insert', { code: null, name: 'other' });
    const plan = planCommitBatches([replacement, owner, nullable], uniqueMetadata);
    expect(plan.ordered).toEqual([nullable, owner, replacement]);
    expect(splitCommitBatches(plan.ordered, { maxEntries: 3 }, toUnit, plan)).toEqual([plan.ordered]);
  });

  it('重放先插入再更新，因此释放唯一值的更新要留在先前一段', () => {
    const release = changeLabel('old', { code: 'shared', name: 'same' }, { code: null, name: 'same' });
    const claim = entry('UniqueLabel', 'new', 'insert', { code: 'shared', name: 'new' });
    const plan = planCommitBatches([claim, release], uniqueMetadata);
    expect(plan.ordered).toEqual([release, claim]);
    expect(splitCommitBatches(plan.ordered, { maxEntries: 2 }, toUnit, plan)).toEqual([[release], [claim]]);
    const resumed = planCommitBatches([claim], uniqueMetadata);
    expect(splitCommitBatches(resumed.ordered, { maxEntries: 2 }, toUnit, resumed)).toEqual([[claim]]);
  });

  it('单个条目靠自身引用不构成外部依赖，同一行的重复依赖也只计算一次', () => {
    const linkedMetadata = {
      ...metadata('Node', [
        { name: 'parent', mappedEntity: 'Node' },
        { name: 'owner', mappedEntity: 'Node' }
      ]),
      foreignKeyRelations: [
        { name: 'parent', mappedEntity: 'Node', mappedNamespace: 'app', kind: RelationKind.ONE_TO_ONE },
        { name: 'owner', mappedEntity: 'Node', mappedNamespace: 'app', kind: RelationKind.MANY_TO_ONE, unique: true }
      ] as EntityMetadata['foreignKeyRelations']
    };
    const parent = entry('Node', 'a', 'insert', { parentId: 'a' });
    const child = entry('Node', 'b', 'insert', { parentId: 'a', ownerId: 'a' });
    expect(planCommitBatches([child, parent], () => linkedMetadata).ordered).toEqual([parent, child]);
  });

  it('复合外键改指时先建立新目标，再移动引用，最后删除旧目标', () => {
    const relation = {
      ...metadata('Assignment'),
      foreignKeys: [
        {
          name: 'label_key',
          properties: ['name', 'rank'],
          mappedNamespace: 'app',
          mappedEntity: 'Label',
          mappedProperties: ['name', 'rank']
        }
      ]
    } satisfies EntityMetadata;
    const label = {
      ...metadata('Label'),
      indexMap: new Map([['name_rank', { name: 'name_rank', properties: ['name', 'rank'], unique: true }]])
    } satisfies EntityMetadata;
    const schema = (_namespace: string, name: string) => (name === 'Label' ? label : relation);
    const created = entry('Label', 'new', 'insert', { name: '标签', rank: '新' });
    const removed = entry('Label', 'old', 'delete', { name: '标签', rank: '旧' });
    const moved = { ...entry('Assignment', 'task', 'update', { rank: '新' }), inversePatch: { rank: '旧' } };
    const plan = planCommitBatches([removed, moved, created], schema, row =>
      row === moved ? { name: '标签' } : undefined
    );
    expect(plan.ordered).toEqual([created, moved, removed]);
    expect(splitCommitBatches(plan.ordered, { maxEntries: 3 }, toUnit, plan)).toEqual([[created, moved], [removed]]);
  });

  it('有相同名称的不同命名空间各自拥有唯一键', () => {
    const label = getEntityMetadata(UniqueLabel);
    const old = entry('UniqueLabel', 'old', 'delete', { code: 'shared' });
    const next = { ...entry('UniqueLabel', 'new', 'insert', { code: 'shared' }), namespace: 'other' };
    expect(planCommitBatches([old, next], () => label).ordered).toEqual([next, old]);
  });

  it('只改大小写也算让出：SQLite 里 É 与 é 是两个值，接手的一条排在后面', () => {
    const release = changeLabel('old', { name: 'É' }, { name: 'é' });
    const claim = entry('UniqueLabel', 'new', 'insert', { name: 'É' });
    expect(split([claim, release], { maxEntries: 9 }, uniqueMetadata)).toEqual([[release], [claim]]);
    const greek = changeLabel('greek', { name: 'ΑΣ' }, { name: 'x' });
    const taker = entry('UniqueLabel', 'taker', 'insert', { name: 'ασ' });
    expect(split([taker, greek], { maxEntries: 9 }, uniqueMetadata)).toEqual([[greek], [taker]]);
  });
});

describe('互相占着对方要的值：成环的几条放进同一个提交', () => {
  const swapOf = (one: string, other: string) => [
    changeLabel(one, { code: one }, { code: other }),
    changeLabel(other, { code: other }, { code: one })
  ];
  const added = (id: string, code: string | null = null) => entry('UniqueLabel', id, 'insert', { code, name: id });

  it('互换的两条不拆开，别的条目照旧按上限切；两对互换各自成组', () => {
    const [a, b] = swapOf('A', 'B');
    const [c, d] = swapOf('C', 'D');
    const [first, second] = [added('first'), added('second')];
    const gone = entry('UniqueLabel', 'gone', 'delete', { code: 'gone', name: 'gone' });
    expect(split([a, c, gone, first, b, second, d], { maxEntries: 3 }, uniqueMetadata).map(idsOf)).toEqual([
      ['UniqueLabel#first', 'UniqueLabel#second'],
      ['UniqueLabel#A', 'UniqueLabel#B'],
      ['UniqueLabel#C', 'UniqueLabel#D', 'UniqueLabel#gone']
    ]);
  });

  it('三条轮换是一组；组外接手与让出的，先后不变', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((code, index, codes) =>
      changeLabel(code, { code, name: `旧${code}` }, { code: codes[(index + 1) % 3], name: `新${code}` })
    );
    // 新建的一条接手 a 让出的名称，要在它之后另起一段；让位的一条先腾出 b 要的名称
    const claim = entry('UniqueLabel', 'claim', 'insert', { code: null, name: '旧A' });
    const vacate = changeLabel('vacate', { name: '新B' }, { name: '别的' });
    expect(split([claim, a, b, c, vacate], { maxEntries: 9 }, uniqueMetadata).map(idsOf)).toEqual([
      ['UniqueLabel#vacate', 'UniqueLabel#A', 'UniqueLabel#B', 'UniqueLabel#C'],
      ['UniqueLabel#claim']
    ]);
  });

  it('一组就超过上限：写入第一批之前拒绝，说清是哪几条、怎么办', () => {
    const swap = swapOf('A', 'B');
    const size = estimateChangeUnitBytes(toUnit(swap[0]));
    for (const limit of [{ maxEntries: 1 }, { maxEntries: 9, maxBytes: size * 2 - 1 }]) {
      const attempt = () => split([added('first'), ...swap], limit, uniqueMetadata);
      for (const part of ['UniqueLabel#A', 'UniqueLabel#B', '上限', '都改成临时值']) expect(attempt).toThrow(part);
    }
    expect(split(swap, { maxEntries: 2, maxBytes: size * 2 }, uniqueMetadata)).toEqual([swap]);
  });

  describe('一条要先从被删的父行下面挪走，又等着这条删除：放在一起会先删父行，仍然拒绝', () => {
    const folder = {
      ...metadata('Folder', [{ name: 'parent', mappedEntity: 'Folder' }]),
      indexMap: new Map([['title', { name: 'title', properties: ['title'], unique: true }]])
    } satisfies EntityMetadata;
    const parent = entry('Folder', 'parent', 'delete', { title: '资料', parentId: null });
    const reject = (entries: readonly WorkingTreeEntry[], source: () => EntityMetadata) => () =>
      split(entries, { maxEntries: 9 }, source);

    it('接手父行名称的就是挪走的那一条', () => {
      const child = {
        ...entry('Folder', 'child', 'update', { title: '资料', parentId: null }),
        inversePatch: { title: '旧资料', parentId: 'parent' }
      };
      const attempt = reject([parent, child], () => folder);
      expect(attempt).toThrow('app:Folder#child 要先从 app:Folder#parent 下面挪走');
      expect(attempt).toThrow('先把 app:Folder#child 的唯一值改成临时值');
    });

    it('挪到接手旧名称的新父行下面：点名的是新父行', () => {
      const child = {
        ...entry('Folder', 'child', 'update', { parentId: 'next' }),
        inversePatch: { parentId: 'parent' }
      };
      const next = entry('Folder', 'next', 'insert', { title: '资料', parentId: null });
      const attempt = reject([child, parent, next], () => folder);
      expect(attempt).toThrow('app:Folder#child 要先从 app:Folder#parent 下面挪走');
      expect(attempt).toThrow('先把 app:Folder#next 的唯一值改成临时值');
    });

    /** 从 `from` 下面提到顶层，名称从 `before` 改成 `after` */
    const moveOut = (id: string, from: string, before: string, after: string): WorkingTreeEntry => ({
      ...entry('Folder', id, 'update', { title: after, parentId: null }),
      inversePatch: { title: before, parentId: from }
    });
    const removeFolder = (id: string, title: string, parentId: string | null = null) =>
      entry('Folder', id, 'delete', { title, parentId });
    /** 把点名的几条改成临时值之后的工作树 */
    const withTemporary = (entries: readonly WorkingTreeEntry[], ...ids: string[]) =>
      entries.map(item =>
        ids.includes(item.entityId as string) ?
          { ...item, patch: { ...item.patch, title: `临时 ${String(item.entityId)}` } }
        : item
      );

    it('子行提到顶层再逐个前移一位：只点名接手被删父行的那一条，照做就拆得开', () => {
      const entries = [
        ...[8, 7, 6, 5, 4, 3, 2, 1].map(index => moveOut(`c${index}`, 'parent', `${index + 1}`, `${index}`)),
        removeFolder('parent', '1')
      ];
      expect(reject(entries, () => folder)).toThrow('。先把 app:Folder#c1 的唯一值改成临时值提交一次');
      expect(
        split(withTemporary(entries, 'c1'), { maxEntries: 9 }, () => folder)
          .at(-1)
          ?.map(({ entityId }) => entityId)
      ).toEqual(['parent']);
    });

    it('接手的是上一级被删父行的名称：照样点名接手的那一条', () => {
      const entries = [
        removeFolder('upper', '资料'),
        removeFolder('parent', '合同', 'upper'),
        moveOut('child', 'parent', '附件', '资料')
      ];
      expect(reject(entries, () => folder)).toThrow('。先把 app:Folder#child 的唯一值改成临时值提交一次');
      expect(() => split(withTemporary(entries, 'child'), { maxEntries: 9 }, () => folder)).not.toThrow();
    });

    it('同一组里删了几条父行：接手它们的全部列出来，不省略', () => {
      const ids = ['1', '2', '3', '4', '5', '6', '7'];
      // 每条父行的子行都接手下一条父行的名称，首尾相接成一组
      const entries = ids.flatMap((id, index) => [
        removeFolder(`p${id}`, id),
        moveOut(`c${id}`, `p${id}`, `旧${id}`, ids[(index + 1) % ids.length])
      ]);
      const named = ids.map(id => `app:Folder#c${id}`).join('、');
      expect(reject(entries, () => folder)).toThrow(`。先把 ${named} 的唯一值改成临时值提交一次`);
    });

    it('没有谁接手唯一值，是被引用的键改了：说清要分开做的是哪两步', () => {
      const slot = {
        ...metadata('Slot', [{ name: 'parent', mappedEntity: 'Slot' }]),
        foreignKeys: [
          { properties: ['at'], mappedNamespace: 'app', mappedEntity: 'Slot', mappedProperties: ['code'] }
        ] as unknown as EntityMetadata['foreignKeys']
      } satisfies EntityMetadata;
      const gone = entry('Slot', 'gone', 'delete', { at: '旧', parentId: null, code: null });
      const moved = {
        ...entry('Slot', 'moved', 'update', { parentId: null, at: '新' }),
        inversePatch: { parentId: 'gone', at: null }
      };
      const renumbered = { ...entry('Slot', 'renumbered', 'update', { code: '新' }), inversePatch: { code: '旧' } };
      const attempt = reject([gone, moved, renumbered], () => slot);
      expect(attempt).toThrow('app:Slot#moved 要先从 app:Slot#gone 下面挪走');
      expect(attempt).toThrow('先只做这两步提交一次');
    });
  });

  it('接力有整批那么长也排得开', () => {
    const count = 20_000;
    const chain = Array.from({ length: count }, (_, index) =>
      changeLabel(`${index}`, { code: `c${index}` }, { code: `c${index + 1}` })
    );
    const ring = [...chain.slice(0, -1), changeLabel(`${count - 1}`, { code: `c${count - 1}` }, { code: 'c0' })];
    expect(split(chain, { maxEntries: count }, uniqueMetadata)).toEqual([[...chain].reverse()]);
    expect(split(ring, { maxEntries: count }, uniqueMetadata)).toEqual([ring]);
  });
});

describe('splitCommitBatches', () => {
  const unitOf = (item: WorkingTreeEntry) =>
    ({ entity: item.entity, entityId: item.entityId, patch: item.patch }) as never;
  const rows = Array.from({ length: 5 }, (_, index) => entry('Label', `l${index}`, 'insert', { name: 'x'.repeat(10) }));

  it('只给条数：按上限依次取各批', () => {
    expect(splitCommitBatches(rows, { maxEntries: 2 }, unitOf).map(idsOf)).toEqual([
      ['Label#l0', 'Label#l1'],
      ['Label#l2', 'Label#l3'],
      ['Label#l4']
    ]);
    expect(splitCommitBatches(rows, { maxEntries: 9 }, unitOf)).toEqual([rows]);
    expect(splitCommitBatches([], { maxEntries: 9 }, unitOf)).toEqual([]);
  });

  it('同时给字节：两条上限都不越过', () => {
    const size = estimateChangeUnitBytes(unitOf(rows[0]));
    expect(splitCommitBatches(rows, { maxEntries: 4, maxBytes: size * 3 }, unitOf).map(batch => batch.length)).toEqual([
      3, 2
    ]);
    expect(splitCommitBatches(rows, { maxEntries: 2, maxBytes: size * 3 }, unitOf).map(batch => batch.length)).toEqual([
      2, 2, 1
    ]);
    expect(
      splitCommitBatches(rows, { maxEntries: 4, maxBytes: size * 3 - 1 }, unitOf).map(batch => batch.length)
    ).toEqual([2, 2, 1]);
  });

  it('单条自己就超过字节上限：整次拒绝', () => {
    expect(() => splitCommitBatches(rows, { maxEntries: 4, maxBytes: 1 }, unitOf)).toThrow(/Label#l0 自己就超过/);
  });

  it('字节按 UTF-8 计：中文一个字三个字节', () => {
    expect(estimateChangeUnitBytes({ title: '中' } as never)).toBe(JSON.stringify({ title: '' }).length + 3);
  });
});

describe('assertCommitLimit', () => {
  it.each([0, -1, 1.5, Number.NaN])('条数 %s 被拒', maxEntries => {
    expect(() => assertCommitLimit({ maxEntries })).toThrow(/条数上限必须是正整数/);
  });

  it.each([0, -3, Number.NaN])('字节 %s 被拒', maxBytes => {
    expect(() => assertCommitLimit({ maxEntries: 1, maxBytes })).toThrow(/字节上限必须是正数/);
  });

  it('合法上限放行', () => {
    expect(() => assertCommitLimit({ maxEntries: 1 })).not.toThrow();
    expect(() => assertCommitLimit({ maxEntries: 10000, maxBytes: 4 * 1024 * 1024 })).not.toThrow();
  });
});

describe('AC#4 拆分入口只收上限', () => {
  it('上限只有条数与可选的估算字节数，提交选项只多一个可选的 limit', () => {
    expectTypeOf<WorkingTreeCommitLimit>().toEqualTypeOf<{
      readonly maxEntries: number;
      readonly maxBytes?: number;
    }>();
    expectTypeOf<CommitOptions['limit']>().toEqualTypeOf<WorkingTreeCommitLimit | undefined>();
  });
});
