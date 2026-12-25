import { describe, expect, it } from 'vitest';
import { lineageOf, onTrunk, pathOf, versionDiff, type ContentSource, type LinkRow } from './derive.js';
import type { ChangeUnit, CommitKind, Records } from './model.js';

const row = (
  id: string,
  parent: string | null,
  kind: LinkRow['kind'] = 'normal',
  candidate: string | null = null
): LinkRow => ({
  id,
  parent_id: parent,
  kind,
  candidate_id: candidate
});

describe('任务提交的血缘还原', () => {
  it('沿第一父走到最近的共享分支提交，它是锚点、不计入血缘', () => {
    const rows = [row('t2', 't1'), row('t1', 'm1'), row('m1', 'root', 'merge', 'k1'), row('root', null, 'baseline')];
    expect(lineageOf(rows, 't2')).toEqual({
      links: [
        { id: 't2', parent: 't1', kind: 'normal', candidateId: null },
        { id: 't1', parent: 'm1', kind: 'normal', candidateId: null }
      ],
      anchor: { id: 'm1', parent: 'root', kind: 'merge', candidateId: 'k1' }
    });
  });
  it('缺了父提交的行、或走到头也没有共享提交，都报找不到可信共同起点，而不是误报成环', () => {
    for (const rows of [[row('t2', 't1')], [row('t2', 't1'), row('t1', null)]])
      expect(() => lineageOf(rows, 't2'), JSON.stringify(rows)).toThrow(
        expect.objectContaining({ code: 'ancestry', message: '找不到可信共同起点' })
      );
  });
  it('真正的环才报提交图不能包含环；要还原的提交本身不存在报 not_found', () => {
    expect(() => lineageOf([row('a', 'b'), row('b', 'a')], 'a')).toThrow(
      expect.objectContaining({ code: 'ancestry', message: '版本图不能包含环' })
    );
    expect(() => lineageOf([row('a', null)], 'missing')).toThrow(expect.objectContaining({ code: 'not_found' }));
  });
});

describe('压缩合并版本是主干上的版本（ADMIN-US-275）', () => {
  it('种类不是 normal，或带合并预览标识，才是主干上的版本；不带合并预览标识的 normal 是分支上的版本', () => {
    expect(onTrunk({ kind: 'normal' })).toBe(false);
    expect(onTrunk({ kind: 'normal', candidateId: null })).toBe(false);
    expect(onTrunk({ kind: 'normal', candidateId: 'k1' })).toBe(true);
    expect(onTrunk({ kind: 'merge', candidateId: 'k1' })).toBe(true);
    expect(onTrunk({ kind: 'baseline', candidateId: null })).toBe(true);
  });
  it('分支血缘截断在压缩合并版本上：它是锚点，不再穿过它往主干的更早版本走', () => {
    // 主干：root ← m1（升级前的双父合并版本）← s2 ← s3（压缩合并版本，单父、带合并预览）；分支从 s3 起步
    const rows = [
      row('t2', 't1'),
      row('t1', 's3'),
      row('s3', 's2', 'normal', 'k3'),
      row('s2', 'm1', 'normal', 'k2'),
      row('m1', 'root', 'merge', 'k1'),
      row('root', null, 'baseline')
    ];
    expect(lineageOf(rows, 't2')).toEqual({
      links: [
        { id: 't2', parent: 't1', kind: 'normal', candidateId: null },
        { id: 't1', parent: 's3', kind: 'normal', candidateId: null }
      ],
      anchor: { id: 's3', parent: 's2', kind: 'normal', candidateId: 'k3' }
    });
    // 读取函数按同一判定截断，只交回到锚点为止的行：没有更早的主干版本也能还原
    expect(lineageOf(rows.slice(0, 3), 't2').anchor.id).toBe('s3');
  });
  it('分支起点就是压缩合并版本、分支上没有版本时，血缘为空，锚点是它自己', () => {
    expect(lineageOf([row('s1', 'root', 'normal', 'k1')], 's1')).toEqual({
      links: [],
      anchor: { id: 's1', parent: 'root', kind: 'normal', candidateId: 'k1' }
    });
  });
  it('路径的节点带出合并预览标识，主干上新旧两种合并版本连在一起照常走通', () => {
    const rows = [row('s2', 'm1', 'normal', 'k2'), row('m1', 'root', 'merge', 'k1'), row('root', null, 'baseline')];
    expect(pathOf(rows, 's2', 'root')).toEqual({
      links: [
        { id: 's2', parent: 'm1', kind: 'normal', candidateId: 'k2' },
        { id: 'm1', parent: 'root', kind: 'merge', candidateId: 'k1' }
      ],
      reached: true
    });
  });
});

describe('两个版本之间的净差异（ADMIN-US-258 AC#3）', () => {
  type Change = Omit<ChangeUnit, 'unitId' | 'transactionId' | 'namespace' | 'origin'>;
  const change = (change: Change): ChangeUnit => ({
    unitId: `${change.entityId}-${change.operation}`,
    transactionId: null,
    namespace: 'assets',
    origin: 'local',
    ...change
  });
  /** 内存里的版本图：每个版本的第一父与单元，主干头的记录；推导只经 {@link ContentSource} 读。 */
  function memory(
    graph: Record<string, { parent: string | null; kind?: CommitKind; candidate?: string; changes?: ChangeUnit[] }>,
    head: Records
  ) {
    const reads = { changes: [] as string[][], shared: [] as (readonly string[] | undefined)[] };
    const link = (id: string) => ({
      id,
      parent: graph[id].parent,
      kind: graph[id].kind ?? 'normal',
      candidateId: graph[id].candidate ?? null
    });
    const source: ContentSource = {
      commits: async () => new Map(),
      path: async (from, until) => {
        const links = [];
        let cursor: string | null = from;
        while (cursor !== null && cursor !== until) {
          links.push(link(cursor));
          cursor = graph[cursor].parent;
        }
        return { links, reached: cursor === until };
      },
      history: async () => [],
      lineage: async () => {
        throw new Error('not used');
      },
      changes: async (ids, records) => {
        reads.changes.push([...ids]);
        const wanted = records && new Set(records);
        return new Map(
          ids.map(id => [id, (graph[id].changes ?? []).filter(unit => !wanted || wanted.has(unit.entityId))])
        );
      },
      shared: async records => {
        reads.shared.push(records);
        const copy: Records = structuredClone(head);
        if (records) for (const id of Object.keys(copy)) if (!records.includes(id)) delete copy[id];
        return copy;
      }
    };
    return { source, reads };
  }
  // 主干：根 → V1（新增 r、q）→ V2（r 的价格 100 → 120，新增 s）→ V3（r 的价格改回 100，名称 A → B）
  const trunk = {
    root: { parent: null, kind: 'baseline' as const },
    v1: {
      parent: 'root',
      candidate: 'k1',
      changes: [
        change({
          entity: 'Asset',
          entityId: 'r',
          operation: 'insert',
          patch: { name: 'A', price: 100 },
          inversePatch: null
        }),
        change({ entity: 'Asset', entityId: 'q', operation: 'insert', patch: { name: 'Q' }, inversePatch: null })
      ]
    },
    v2: {
      parent: 'v1',
      candidate: 'k2',
      changes: [
        change({
          entity: 'Asset',
          entityId: 'r',
          operation: 'update',
          patch: { price: 120 },
          inversePatch: { price: 100 }
        }),
        change({ entity: 'Asset', entityId: 's', operation: 'insert', patch: { name: 'S' }, inversePatch: null })
      ]
    },
    v3: {
      parent: 'v2',
      candidate: 'k3',
      changes: [
        change({
          entity: 'Asset',
          entityId: 'r',
          operation: 'update',
          patch: { price: 100, name: 'B' },
          inversePatch: { price: 120, name: 'A' }
        })
      ]
    }
  };
  const head: Records = {
    r: { entity: 'Asset', fields: { name: 'B', price: 100 } },
    q: { entity: 'Asset', fields: { name: 'Q' } },
    s: { entity: 'Asset', fields: { name: 'S' } }
  };
  const shared = { head: 'v3', root: 'root' };

  it('主干上较早与较晚两个时刻的内容，只取其间改到的记录：中间改了又改回的字段不算差异，没被改到的记录不读', async () => {
    const { source, reads } = memory(trunk, head);
    const diff = await versionDiff(source, shared, { older: 'v1', newer: 'v3' });
    expect(diff).toEqual({
      before: { r: { entity: 'Asset', fields: { name: 'A', price: 100 } } },
      after: {
        r: { entity: 'Asset', fields: { name: 'B', price: 100 } },
        s: { entity: 'Asset', fields: { name: 'S' } }
      },
      changed: 2
    });
    // 只读较晚版本回到较早版本之间的两个版本的单元，记录只取改到的 r 与 s
    expect(reads.changes[0]).toEqual(['v3', 'v2']);
    expect(reads.shared.every(records => records?.join() === 'r,s')).toBe(true);
    const near = await versionDiff(source, shared, { older: 'v2', newer: 'v3' });
    expect(near).toEqual({
      before: { r: { entity: 'Asset', fields: { name: 'A', price: 120 } } },
      after: { r: { entity: 'Asset', fields: { name: 'B', price: 100 } } },
      changed: 1
    });
  });

  it('分支上的两个版本从分支起点时的主干记录推导；中间改了又改回的字段不出现', async () => {
    // 分支 X 从 V1 起步：X1 改 q 的名称，X2 把 r 的名称改成 C，X3 把它改回 A 并改 q
    const graph = {
      ...trunk,
      x1: {
        parent: 'v1',
        changes: [
          change({
            entity: 'Asset',
            entityId: 'q',
            operation: 'update',
            patch: { name: 'Q1' },
            inversePatch: { name: 'Q' }
          })
        ]
      },
      x2: {
        parent: 'x1',
        changes: [
          change({
            entity: 'Asset',
            entityId: 'r',
            operation: 'update',
            patch: { name: 'C' },
            inversePatch: { name: 'A' }
          })
        ]
      },
      x3: {
        parent: 'x2',
        changes: [
          change({
            entity: 'Asset',
            entityId: 'r',
            operation: 'update',
            patch: { name: 'A' },
            inversePatch: { name: 'C' }
          }),
          change({
            entity: 'Asset',
            entityId: 'q',
            operation: 'update',
            patch: { name: 'Q3' },
            inversePatch: { name: 'Q1' }
          })
        ]
      }
    };
    const { source } = memory(graph, head);
    const diff = await versionDiff(source, shared, { older: 'x1', newer: 'x3', base: 'v1' });
    expect(diff.changed).toBe(1);
    expect(diff.before).toEqual({ q: { entity: 'Asset', fields: { name: 'Q1' } } });
    expect(diff.after).toEqual({ q: { entity: 'Asset', fields: { name: 'Q3' } } });
  });

  it('净差异超过上限时拒绝（不交回部分结果）；两个版本不在同一条历史上时拒绝；同一个版本没有差异', async () => {
    const { source } = memory(trunk, head);
    await expect(versionDiff(source, shared, { older: 'v1', newer: 'v3' }, 1)).rejects.toMatchObject({
      code: 'limit',
      details: { limit: 1, changed: 2 }
    });
    await expect(versionDiff(source, shared, { older: 'v3', newer: 'v1' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(versionDiff(source, shared, { older: 'v2', newer: 'v2' })).resolves.toEqual({
      before: {},
      after: {},
      changed: 0
    });
  });
});
