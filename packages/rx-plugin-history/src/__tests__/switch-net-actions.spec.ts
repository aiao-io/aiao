import type { SwitchVersionActions } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { compute_switch_branch_actions } from '../switch-branch-actions.js';
import { MemoryBranchHistory, type MemoryRow } from './fixtures/memory-branch-history.js';

/** 从 `from` 切到 `to` 要落的增删改。 */
const switching = (history: MemoryBranchHistory, from: string, to: string): Promise<SwitchVersionActions> =>
  compute_switch_branch_actions(history.readers(), to, from);

const key = MemoryBranchHistory.keyOf;

/** 三张表各有哪些实体、写什么，写成好比较的样子。 */
const written = ({ inserts, updates, deletes }: SwitchVersionActions) => ({
  inserts: Object.fromEntries([...inserts].map(([entity, { patch }]) => [entity, patch])),
  updates: Object.fromEntries([...updates]),
  deletes: [...deletes.keys()]
});

const nothing = { inserts: {}, updates: {}, deletes: [] };

/**
 * 照两个适配器的做法把增删改落到一份数据上：先删，再整行写入，最后改字段。
 *
 * @param state - 起点的数据
 * @param actions - 要落的增删改
 */
const applied = (state: Map<string, MemoryRow>, actions: SwitchVersionActions): Map<string, MemoryRow> => {
  const rows = new Map([...state].map(([id, row]) => [key(id), { ...row }]));
  for (const entity of actions.deletes.keys()) rows.delete(entity);
  for (const [entity, { patch }] of actions.inserts) rows.set(entity, { ...patch });
  for (const [entity, { patch }] of actions.updates) rows.set(entity, { ...rows.get(entity), ...patch });
  return rows;
};

const keyed = (state: Map<string, MemoryRow>) => new Map([...state].map(([id, row]) => [key(id), row]));

describe('切换只写净变化', () => {
  const seeded = (): MemoryBranchHistory => {
    const history = new MemoryBranchHistory();
    history.insert('main', 't1', { title: 'a', done: false, createdAt: '2026-01-01T00:00:00.000Z' });
    history.branch('feature', 'main');
    return history;
  };

  it('改了又改回去的字段不写，来回都一样', async () => {
    const history = seeded();
    history.update('main', 't1', { title: 'b' });
    history.update('main', 't1', { title: 'a', done: true });

    expect(written(await switching(history, 'main', 'feature'))).toEqual({
      ...nothing,
      updates: { [key('t1')]: { patch: { done: false }, inversePatch: { done: true } } }
    });
    expect(written(await switching(history, 'feature', 'main'))).toEqual({
      ...nothing,
      updates: { [key('t1')]: { patch: { done: true }, inversePatch: { done: false } } }
    });
  });

  it('两条分支各自改成同一个值：这个字段不写', async () => {
    const history = seeded();
    history.update('main', 't1', { title: 'same' });
    history.update('feature', 't1', { title: 'same' });

    expect(written(await switching(history, 'main', 'feature'))).toEqual(nothing);
    expect(written(await switching(history, 'feature', 'main'))).toEqual(nothing);
  });

  it('同一个字段改过几次：修改带的旧值是起点上的值', async () => {
    const history = seeded();
    history.update('main', 't1', { title: 'b' });
    history.update('main', 't1', { title: 'c' });

    expect(written(await switching(history, 'feature', 'main')).updates).toEqual({
      [key('t1')]: { patch: { title: 'c' }, inversePatch: { title: 'a' } }
    });
  });

  it('新建又删掉的行：两边都没有，一条也不写', async () => {
    const history = seeded();
    history.insert('main', 't2', { title: 'x' });
    history.delete('main', 't2');

    expect(written(await switching(history, 'main', 'feature'))).toEqual(nothing);
    expect(written(await switching(history, 'feature', 'main'))).toEqual(nothing);
  });

  describe('0.0.31 留下的库：被拒之后业务表退回了远端，日志里没有这一步', () => {
    it('要去的分支上是同一个值：照写，表里不一定是日志说的那个', async () => {
      const history = seeded();
      history.update('feature', 't1', { title: 'same' });
      history.reject(history.update('main', 't1', { title: 'same' }));

      expect(written(await switching(history, 'main', 'feature')).updates).toEqual({
        [key('t1')]: { patch: { title: 'same' }, inversePatch: { title: 'a' } }
      });
    });

    it('两边都删了它：照删', async () => {
      const history = seeded();
      history.delete('feature', 't1');
      history.reject(history.delete('main', 't1'));

      expect(written(await switching(history, 'main', 'feature'))).toMatchObject({ deletes: [key('t1')] });
    });

    it('退回已经进了日志、或者被拒的在要去的分支上：照旧只写净变化', async () => {
      const recorded = seeded();
      recorded.reject(recorded.update('main', 't1', { title: 'same' }));
      recorded.undoRefused('main', 'UPDATE', 't1', { title: 'a' });
      expect(written(await switching(recorded, 'main', 'feature'))).toEqual(nothing);

      const refusedThere = seeded();
      refusedThere.update('feature', 't1', { title: 'same' });
      refusedThere.reject(refusedThere.update('main', 't1', { title: 'same' }));
      expect(written(await switching(refusedThere, 'feature', 'main'))).toEqual(nothing);
    });

    it('别的行不受牵连', async () => {
      const history = seeded();
      history.insert('main', 't2', { title: 'x' });
      history.branch('late', 'main');
      history.update('late', 't1', { title: 'same' });
      history.update('late', 't2', { title: 'y' });
      history.reject(history.update('main', 't1', { title: 'same' }));
      history.update('main', 't2', { title: 'y' });

      expect(Object.keys(written(await switching(history, 'main', 'late')).updates)).toEqual([key('t1')]);
    });
  });

  it('删掉又原样恢复的行：不删也不重建；恢复时有字段不同，只改这几个字段', async () => {
    const history = seeded();
    const row = history.stateOf('main').get('t1')!;
    history.delete('main', 't1');
    history.insert('main', 't1', { ...row });
    expect(written(await switching(history, 'main', 'feature'))).toEqual(nothing);
    expect(written(await switching(history, 'feature', 'main'))).toEqual(nothing);

    history.update('main', 't1', { title: 'b' });
    expect(written(await switching(history, 'feature', 'main'))).toEqual({
      ...nothing,
      updates: { [key('t1')]: { patch: { title: 'b' }, inversePatch: { title: 'a' } } }
    });
  });

  it('同一个时刻写法不同的创建时间，算同一行', async () => {
    const history = seeded();
    const row = history.stateOf('main').get('t1')!;
    history.delete('main', 't1');
    history.insert('main', 't1', { ...row, createdAt: '2026-01-01T00:00:00+00:00' });

    const { inserts, deletes } = written(await switching(history, 'feature', 'main'));
    expect({ inserts, deletes }).toEqual({ inserts: {}, deletes: [] });
  });

  it('删掉之后用同一个 id 另建的行：先删再建，只读字段也换掉', async () => {
    const history = seeded();
    history.delete('main', 't1');
    const rebuilt = { title: 'a', done: false, createdAt: '2026-02-02T00:00:00.000Z' };
    history.insert('main', 't1', rebuilt);

    expect(written(await switching(history, 'feature', 'main'))).toEqual({
      ...nothing,
      deletes: [key('t1')],
      inserts: { [key('t1')]: rebuilt }
    });
  });

  it('同一趟里有另建的行：恢复回来的行也先删再建，父行真删一次时才不会被级联带走', async () => {
    const history = seeded();
    history.insert('main', 't0', { title: 'child', createdAt: '2026-01-01T00:00:00.000Z' });
    history.branch('later', 'main');
    const child = history.stateOf('main').get('t0')!;
    history.delete('main', 't0');
    history.delete('main', 't1');
    const rebuilt = { title: 'a', done: false, createdAt: '2026-02-02T00:00:00.000Z' };
    history.insert('main', 't1', rebuilt);
    history.insert('main', 't0', { ...child });

    const actions = written(await switching(history, 'later', 'main'));
    expect(actions.deletes.sort()).toEqual([key('t0'), key('t1')]);
    expect(actions.inserts).toEqual({ [key('t0')]: child, [key('t1')]: rebuilt });
  });

  it('没有创建时间的实体认不出是不是同一行：先删再建', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 't1', { code: 'x' });
    history.branch('feature', 'main');
    history.delete('main', 't1');
    history.insert('main', 't1', { code: 'y' });

    expect(written(await switching(history, 'feature', 'main'))).toEqual({
      ...nothing,
      deletes: [key('t1')],
      inserts: { [key('t1')]: { code: 'y' } }
    });
  });

  describe('拉取补记的：数据没有在那一刻变过', () => {
    it('重新建一次的行一直都在：来回都不删、不建', async () => {
      const history = seeded();
      history.restate('main', 't1');

      expect(written(await switching(history, 'main', 'feature'))).toEqual(nothing);
      expect(written(await switching(history, 'feature', 'main'))).toEqual(nothing);
    });

    it('照抄的改动算在原来的位置上：改之前分出的看不到，改之后分出的看得到', async () => {
      const history = seeded();
      const edited = history.update('main', 't1', { title: 'b' });
      history.branch('later', 'main');
      history.restate('main', 't1');
      history.restate('main', 't1', edited);

      expect(written(await switching(history, 'main', 'later'))).toEqual(nothing);
      const undone = { ...nothing, updates: { [key('t1')]: { patch: { title: 'a' }, inversePatch: { title: 'b' } } } };
      expect(written(await switching(history, 'main', 'feature'))).toEqual(undone);
      expect(written(await switching(history, 'later', 'feature'))).toEqual(undone);
    });

    it('补记之后又改的照常算', async () => {
      const history = seeded();
      history.restate('main', 't1');
      history.update('main', 't1', { title: 'c' });

      expect(written(await switching(history, 'main', 'feature')).updates).toEqual({
        [key('t1')]: { patch: { title: 'a' }, inversePatch: { title: 'c' } }
      });
    });
  });

  it('随机历史：照写之后正好是终点的数据，写的每个字段都真的变了', async () => {
    for (let seed = 1; seed <= 200; seed++) {
      const history = randomHistory(seed);
      for (const [from, to] of [
        ['main', 'b1'],
        ['b1', 'main'],
        ['b1', 'b2'],
        ['b2', 'b1']
      ]) {
        const start = keyed(history.stateOf(from));
        const actions = await switching(history, from, to);
        expect(applied(history.stateOf(from), actions), `种子 ${seed}：${from} → ${to}`).toEqual(
          keyed(history.stateOf(to))
        );
        for (const [entity, { patch, inversePatch }] of actions.updates) {
          for (const field of Object.keys(patch!)) {
            expect(start.get(entity)?.[field], `种子 ${seed}：${from} → ${to} ${entity}.${field}`).not.toEqual(
              (patch as MemoryRow)[field]
            );
            expect((inversePatch as MemoryRow)[field]).toEqual(start.get(entity)?.[field]);
          }
        }
        for (const entity of actions.deletes.keys()) expect(start.has(entity)).toBe(true);
      }
    }
  });
});

/** 三条分支上各随机改几轮的历史：值的范围很小，改回原值、删掉重建都常见。 */
function randomHistory(seed: number): MemoryBranchHistory {
  let state = seed;
  const below = (limit: number): number => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * limit);
  };
  const history = new MemoryBranchHistory();
  const step = (branchId: string): void => {
    const id = `t${below(3)}`;
    const row = history.stateOf(branchId).get(id);
    if (!row) {
      history.insert(branchId, id, { title: below(3), done: below(2) === 0, createdAt: `2026-01-0${1 + below(2)}` });
      return;
    }
    if (below(4) === 0) history.delete(branchId, id);
    else history.update(branchId, id, below(2) === 0 ? { title: below(3) } : { done: below(2) === 0 });
  };
  const steps = (branchId: string): void => {
    for (let round = below(6); round > 0; round--) step(branchId);
  };
  steps('main');
  history.branch('b1', 'main');
  steps('main');
  steps('b1');
  history.branch('b2', 'main');
  steps('b2');
  steps('main');
  steps('b1');
  return history;
}
