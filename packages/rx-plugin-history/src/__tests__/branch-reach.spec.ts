/**
 * @fileoverview 一条分支的数据由哪些变更组成，两条分支从哪里开始不一样
 */
import { AiaoRxBranch, AiaoRxError } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { BranchReach } from '../branch-reach.js';

const branchesOf = (forks: Readonly<Record<string, readonly [parentId: string | null, fromChangeId: number | null]>>) =>
  new Map(
    Object.entries(forks).map(([id, [parentId, fromChangeId]]) => [
      id,
      Object.assign(Object.create(AiaoRxBranch.prototype) as AiaoRxBranch, { id, parentId, fromChangeId })
    ])
  );

/** `main` 在 10 分出 `work`，`work` 在 20 分出 `leaf`；`side` 从 `main` 的 5 分出；`early` 停在 `work` 自己的分叉点上 */
const BRANCHES = branchesOf({
  main: [null, null],
  work: ['main', 10],
  leaf: ['work', 20],
  side: ['main', 5],
  early: ['work', null]
});
const reachOf = (id: string): BranchReach => new BranchReach(BRANCHES.get(id)!, BRANCHES);

describe('BranchReach', () => {
  it('自己的全看得到，祖先的只到分叉点，不相干的看不到', () => {
    const leaf = reachOf('leaf');
    expect(leaf.lineage).toEqual(['leaf', 'work', 'main']);
    const seen = [
      { id: 99, branchId: 'leaf' },
      { id: 20, branchId: 'work' },
      { id: 21, branchId: 'work' },
      { id: 10, branchId: 'main' },
      { id: 11, branchId: 'main' },
      { id: 6, branchId: 'side' }
    ].map(change => leaf.sees(change));
    expect(seen).toEqual([true, true, false, true, false, false]);
  });

  it('停在父分支的分叉点上：父分支的一条都不算，再往上的照算', () => {
    const early = reachOf('early');
    expect(early.sees({ id: 12, branchId: 'work' })).toBe(false);
    expect(early.sees({ id: 10, branchId: 'main' })).toBe(true);
  });

  it('拉取补记的照它算在哪个位置看，不看自己排在日志哪里', () => {
    const work = reachOf('work');
    expect(work.sees({ id: 15, branchId: 'main', localId: 0 })).toBe(true);
    expect(work.sees({ id: 15, branchId: 'main', localId: 9 })).toBe(true);
    expect(work.sees({ id: 15, branchId: 'main', localId: 12 })).toBe(false);
    expect(work.sees({ id: 15, branchId: 'elsewhere', localId: 0 })).toBe(false);
  });

  it.each([
    ['main', 'work', 10],
    ['work', 'main', 10],
    ['leaf', 'work', 20],
    ['leaf', 'main', 10],
    ['leaf', 'side', 5],
    ['work', 'work', Infinity]
  ])('%s 与 %s 到 %s 为止一样', (one, another, through) => {
    expect(reachOf(one).commonWith(reachOf(another))).toBe(through);
  });

  it('父链成环或断开：报错，不猜', () => {
    const broken = branchesOf({ a: ['b', 1], b: ['a', 1], c: ['gone', 1] });
    for (const id of ['a', 'c']) expect(() => new BranchReach(broken.get(id)!, broken)).toThrow(AiaoRxError);
  });
});
