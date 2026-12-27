/**
 * @fileoverview 行又有了、日志里却没有那一步：切换时照日志折叠，哪几条不能再算。
 */
import type { AiaoRxChange, SwitchVersionActions } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { compare_branches } from '../branch-compare.js';
import { RowLog } from '../row-log.js';
import { compute_switch_branch_actions, get_switch_version_actions } from '../switch-branch-actions.js';
import { MemoryBranchHistory, type MemoryRow } from './fixtures/memory-branch-history.js';

const key = MemoryBranchHistory.keyOf;
const AT = '2026-01-01T00:00:00.000Z';

/** 照两个适配器的次序落到起点的数据上：先删，再整行写入，最后改字段；没有的行改不到 */
const applied = (state: Map<string, MemoryRow>, { deletes, inserts, updates }: SwitchVersionActions) => {
  const rows = new Map([...state].map(([id, row]) => [key(id), { ...row }]));
  for (const entity of deletes.keys()) rows.delete(entity);
  for (const [entity, { patch }] of inserts) rows.set(entity, { ...rows.get(entity), ...patch });
  for (const [entity, { patch }] of updates) {
    const row = rows.get(entity);
    if (row) rows.set(entity, { ...row, ...patch });
  }
  return rows;
};

/** 从 `from` 切到 `to`，业务表就是 `to` 的样子 */
const expectSwitch = async (history: MemoryBranchHistory, from: string, to: string): Promise<void> => {
  const actions = await compute_switch_branch_actions(history.readers(), to, from);
  const target = new Map([...history.stateOf(to)].map(([id, row]) => [key(id), row]));
  expect(applied(history.stateOf(from), actions), `${from} -> ${to}`).toEqual(target);
};

/**
 * 0.0.32 留下的库：`main` 上的删除被拒，行退了回来，日志里没有那一步；之后又改过它、推送成功。
 * `none` 分在新建它之前，`before` 分在改它之前。
 */
const recovered = (): MemoryBranchHistory => {
  const history = new MemoryBranchHistory();
  history.branch('none', 'main', 0);
  history.accept(history.insert('main', 'a', { title: 'A', note: null, createdAt: AT }));
  history.branch('before', 'main');
  history.accept(history.update('main', 'a', { title: 'B', note: '收下的' }));
  history.undoQuietly(history.delete('main', 'a'));
  history.accept(history.update('main', 'a', { title: 'C' }));
  return history;
};

describe('被拒的删除没有退回的记录，之后又改过那一行', () => {
  it.each(['before', 'none'])('切到更早的分支（%s）再切回来：两边都是各自的样子', async earlier => {
    const history = recovered();
    await expectSwitch(history, 'main', earlier);
    await expectSwitch(history, earlier, 'main');
  });

  it('改它的那一次在子分支上：同样切得来回', async () => {
    const history = new MemoryBranchHistory();
    history.accept(history.insert('main', 'a', { title: 'A', note: null, createdAt: AT }));
    history.branch('before', 'main');
    history.accept(history.update('main', 'a', { note: '收下的' }));
    history.undoQuietly(history.delete('main', 'a'));
    history.branch('work', 'main');
    history.update('work', 'a', { title: 'C' });
    await expectSwitch(history, 'work', 'before');
    await expectSwitch(history, 'before', 'work');
  });

  it('拉取改过的字段不写回日志里的旧值', async () => {
    const actions = await compute_switch_branch_actions(recovered().readers(), 'before', 'main');
    expect(actions.inserts.size + actions.deletes.size).toBe(0);
    expect(Object.keys(actions.updates.get(key('a'))!.patch!).sort()).toEqual(['note', 'title']);
  });

  it('对比两条分支：列的是两边真的不一样的字段', async () => {
    const { entries } = await compare_branches(recovered().readers(), 'before', 'main');
    expect(entries).toMatchObject([
      { operation: 'UPDATE', patch: { title: 'C', note: '收下的' }, inversePatch: { title: 'A', note: null } }
    ]);
  });

  it('照一条分支看这一行：没再改过的字段也还在', async () => {
    const changes = await recovered()
      .readers()
      .changeRepository.find({ where: { combinator: 'and', rules: [] } });
    const row = new RowLog(changes).on({ sees: () => true });
    expect(row).toMatchObject({
      isPresent: true,
      created: { type: 'INSERT' },
      values: { title: 'C', note: '收下的', createdAt: AT }
    });
  });

  it.each(['before', 'none'])('删除之前还没推的改名和它一起被拒（%s）：改名也不算数', async earlier => {
    const history = new MemoryBranchHistory();
    history.branch('none', 'main', 0);
    history.accept(history.insert('main', 'a', { title: 'A', note: null, createdAt: AT }));
    history.branch('before', 'main');
    history.accept(history.update('main', 'a', { note: '收下的' }));
    history.undoQuietly(history.update('main', 'a', { title: '被拒的' }));
    history.undoQuietly(history.delete('main', 'a'));
    history.accept(history.update('main', 'a', { note: '后来改的' }));
    await expectSwitch(history, 'main', earlier);
    await expectSwitch(history, earlier, 'main');
    const { entries } = await compare_branches(history.readers(), 'before', 'main');
    expect(entries.map(({ patch }) => patch)).toEqual([{ note: '后来改的' }]);
  });

  it('之后没有改过：照旧当作删掉了', async () => {
    const history = new MemoryBranchHistory();
    history.accept(history.insert('main', 'a', { title: 'A', createdAt: AT }));
    history.branch('before', 'main');
    history.reject(history.delete('main', 'a'));
    await expectSwitch(history, 'before', 'main');
  });
});

describe('拉取删掉、带回来的行，日志里没有', () => {
  const change = (id: number, type: AiaoRxChange['type'], patch: object | null, inversePatch: object | null) =>
    ({ id, type, namespace: 'public', entity: 'Todo', entityId: 'a', patch, inversePatch }) as AiaoRxChange;

  it('撤销删除插回整行：删除之后的修改不再写', () => {
    const changes = [
      change(1, 'UPDATE', { title: 'B' }, { title: 'A' }),
      change(2, 'DELETE', null, { title: 'B', note: 'n' }),
      change(3, 'UPDATE', { title: 'C' }, { title: 'B' })
    ];
    const { inserts, updates } = get_switch_version_actions(changes, false);
    expect(inserts.get(key('a'))?.patch).toEqual({ title: 'A', note: 'n' });
    expect(updates.size).toBe(0);
  });

  it('插入写整行：插入之前的修改不再写', () => {
    const changes = [
      change(1, 'UPDATE', { title: 'B' }, { title: 'A' }),
      change(2, 'INSERT', { title: 'C', note: 'n' }, null)
    ];
    const { inserts, updates } = get_switch_version_actions(changes, true);
    expect(inserts.get(key('a'))?.patch).toEqual({ title: 'C', note: 'n' });
    expect(updates.size).toBe(0);
  });
});
