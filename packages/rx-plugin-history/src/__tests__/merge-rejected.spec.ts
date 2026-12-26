/**
 * @fileoverview 推送被拒、退回远端之后合并分支：退回的那一步不搬，目标上已经退掉的新行整行带过去。
 */
import { parseAiaoRxChangeKey, type SwitchVersionActions, type TransactionExecutor, WorktreeTableSet } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { preview_merge } from '../branch-compare.js';
import { merge_branch } from '../merge-branch.js';
import type { VersionManager } from '../VersionManager.js';
import { MemoryBranchHistory, type MemoryRow } from './fixtures/memory-branch-history.js';

/** 真的合并一遍：交回目标分支合完的样子，和分几次写的 */
const mergeInto = async (
  history: MemoryBranchHistory,
  source: string,
  target: string,
  strategy: 'squash' | 'normal'
): Promise<{ merged: number; rows: Record<string, MemoryRow>; writes: string[][] }> => {
  const readers = history.readers();
  const rows = history.stateOf(target);
  const writes: string[][] = [];
  const idOf = (key: string): string => String(parseAiaoRxChangeKey(key)[2]);
  const mergeChanges = async ({ deletes, updates, inserts }: SwitchVersionActions): Promise<void> => {
    writes.push([...deletes, ...updates, ...inserts].map(([key]) => idOf(key)));
    for (const key of deletes.keys()) rows.delete(idOf(key));
    for (const [key, { patch }] of inserts) rows.set(idOf(key), { ...patch });
    for (const [key, { patch }] of updates) {
      const row = rows.get(idOf(key));
      if (row) rows.set(idOf(key), { ...row, ...patch });
    }
    for (const { parentId } of rows.values()) {
      if (parentId != null) expect([...rows.keys()], '上级都在').toContain(parentId);
    }
  };
  const executor = {
    tableSet: WorktreeTableSet.MAIN,
    getRepository: () => ({ find: async () => [{ id: target }] }),
    mergeChanges
  } as unknown as TransactionExecutor;
  const adapter = {
    tableSet: WorktreeTableSet.MAIN,
    transaction: (run: (executor: TransactionExecutor) => Promise<unknown>) => run(executor)
  };
  const version = {
    getLocalRepositories: async () => ({ ...readers, adapter }),
    rx: { schemaManager: { getEntityMetadata: readers.findMetadata } }
  } as unknown as VersionManager;
  const preview = await preview_merge(readers, source, target, { strategy });
  const { merged } = await merge_branch(version, source, target, { strategy });
  expect(preview.merged, '预览与合并的条数').toBe(merged);
  const inserted = preview.entries.filter(({ operation }) => operation === 'INSERT');
  for (const { entityId, patch } of inserted) expect(rows.get(String(entityId)), '预览的整行').toEqual(patch);
  return { merged, rows: Object.fromEntries(rows), writes };
};

describe.each(['squash', 'normal'] as const)('被拒之后合并（%s）', strategy => {
  it('子分支上退回的那一步不搬：`main` 后来的值留着', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { title: '旧', note: null });
    const refused = history.update('main', 'a', { title: '被拒' });
    history.branch('work', 'main');
    history.update('work', 'a', { note: '子分支写的' });
    history.reject(refused);
    history.undoRefused('main', 'UPDATE', 'a', { title: '旧' });
    history.undoRefused('work', 'UPDATE', 'a', { title: '旧' });
    history.update('main', 'a', { title: '后来改的' });
    const { merged, rows } = await mergeInto(history, 'work', 'main', strategy);
    expect(rows).toEqual({ a: { title: '后来改的', note: '子分支写的' } });
    expect(merged).toBe(1);
  });

  it('改动就是在源分支上被拒的：退掉的改动和退回的那一步都不搬', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { title: '旧', note: null });
    for (const id of ['dev', 'work']) history.branch(id, 'main');
    history.update('work', 'a', { title: '目标上改的' });
    history.reject(history.update('dev', 'a', { title: '被拒' }));
    history.reject(history.insert('dev', 'x', { title: '被拒的新行' }));
    history.undoRefused('dev', 'UPDATE', 'a', { title: '旧' });
    history.undoRefused('dev', 'DELETE', 'x');
    history.update('dev', 'a', { note: '后来写的' });
    const { merged, rows } = await mergeInto(history, 'dev', 'work', strategy);
    expect(rows).toEqual({ a: { title: '目标上改的', note: '后来写的' } });
    expect(merged).toBe(1);
  });

  it('新行被拒、`main` 上退掉了，子分支接着改过它：整行带过去', async () => {
    const history = new MemoryBranchHistory();
    const refused = history.insert('main', 'x', { title: 'X', note: null });
    history.branch('work', 'main');
    history.update('work', 'x', { note: '写了很多' });
    history.reject(refused);
    history.undoRefused('main', 'DELETE', 'x');
    const { merged, rows } = await mergeInto(history, 'work', 'main', strategy);
    expect(rows).toEqual({ x: { title: 'X', note: '写了很多' } });
    expect(merged).toBe(strategy === 'squash' ? 1 : 2);
  });

  it('子分支在退掉的新行下面放了东西：上级、上级的上级一起带过去，一次写完', async () => {
    const history = new MemoryBranchHistory();
    const refused = [history.insert('main', 'top', { title: '顶' }), history.insert('main', 'n', { title: 'N' })];
    refused.push(history.update('main', 'n', { parentId: 'top' }));
    refused.push(history.insert('main', 'unrelated', { title: '子分支没用到' }));
    history.branch('work', 'main');
    history.insert('work', 'f', { title: 'F', parentId: 'n' });
    for (const change of refused) history.reject(change);
    for (const id of ['n', 'top', 'unrelated']) history.undoRefused('main', 'DELETE', id);
    const { merged, rows, writes } = await mergeInto(history, 'work', 'main', strategy);
    expect(rows).toEqual({
      top: { title: '顶' },
      n: { title: 'N', parentId: 'top' },
      f: { title: 'F', parentId: 'n' }
    });
    expect(merged).toBe(3);
    expect(writes.map(ids => ids.toSorted())).toEqual(
      strategy === 'squash' ? [['f', 'n', 'top']] : [['n', 'top'], ['f']]
    );
  });

  it('子分支自己删掉了它：不带', async () => {
    const history = new MemoryBranchHistory();
    const refused = history.insert('main', 'x', { title: 'X', note: null });
    history.branch('work', 'main');
    history.update('work', 'x', { note: '写过' });
    history.delete('work', 'x');
    history.reject(refused);
    history.undoRefused('main', 'DELETE', 'x');
    expect((await mergeInto(history, 'work', 'main', strategy)).rows).toEqual({});
  });

  it('远端收下过、后来被别人删掉的行：不带', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'x', { title: 'X', note: null });
    history.branch('work', 'main');
    history.update('work', 'x', { note: '写过' });
    history.reject(history.update('main', 'x', { title: 'X2' }));
    history.undoRefused('main', 'DELETE', 'x');
    expect((await mergeInto(history, 'work', 'main', strategy)).rows).toEqual({});
  });

  it('被拒的新行用户自己在 `main` 上删掉的：不带', async () => {
    const history = new MemoryBranchHistory();
    const refused = history.insert('main', 'x', { title: 'X', note: null });
    history.branch('work', 'main');
    history.update('work', 'x', { note: '写过' });
    history.reject(refused);
    history.delete('main', 'x');
    expect((await mergeInto(history, 'work', 'main', strategy)).rows).toEqual({});
  });

  it('被拒而没退的改动还显示在源分支上：照搬', async () => {
    const history = new MemoryBranchHistory();
    history.insert('main', 'a', { title: '旧' });
    history.branch('work', 'main');
    history.reject(history.update('main', 'a', { title: '没退' }));
    expect((await mergeInto(history, 'main', 'work', strategy)).rows).toEqual({ a: { title: '没退' } });
  });
});
