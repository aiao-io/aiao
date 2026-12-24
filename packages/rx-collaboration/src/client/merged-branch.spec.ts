import { describe, expect, it } from 'vitest';
import type { Notice, PullRequest } from '../model.js';
import { mergedItems, mergedNotices, type MergedBranch } from './merged-branch.js';
import type { MergedMove, TaskEntry } from './task-ledger.js';

const pr: PullRequest = {
  id: 'pr-1',
  taskId: 't1',
  authorId: 'alice',
  title: '调价',
  description: '',
  target: 'shared',
  status: 'merged',
  revision: 3,
  candidateId: 'c1',
  subscribers: ['alice'],
  autoMerge: null
};

function branch(unpushed: number, mergedMove?: MergedMove, taskId = 't1'): MergedBranch {
  const entry = {
    context: { userId: 'alice', teamId: 'team', appId: 'app', taskId },
    name: '调价',
    createdAt: 5,
    unpushed,
    ...(mergedMove && { mergedMove })
  } as TaskEntry;
  return { entry, pr: { ...pr, taskId } };
}

describe('已合并分支的需要处理条目（ADMIN-US-235 步骤三）', () => {
  it('还没处理、有未推送修改：写明拉取时搬走，动作是搬到新分支；对应这条变更请求；当前分支的未推送数取内核现算的', () => {
    const [item] = mergedItems([branch(1)], { id: 't1', pushable: 2 });
    expect(item).toMatchObject({
      id: 'merged:t1',
      kind: 'merged',
      subkind: 'pending',
      branchId: 't1',
      branchName: '调价',
      createdAt: 5,
      reason: '这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支',
      values: { v0: 2 },
      blocks: false,
      relatesTo: 'pr-1'
    });
    expect(item!.actions.map(action => action.id)).toEqual(['move']);
    // 不是当前分支：取本机记录
    expect(mergedItems([branch(1)], { id: 'other', pushable: 9 })[0]!.values).toEqual({ v0: 1 });
    // 没有未推送的修改：没有条目
    expect(mergedItems([branch(0)], null)).toEqual([]);
  });

  it('已搬走：写明搬到哪条分支，动作是查看与关闭；关闭之后、已放弃时没有条目', () => {
    const moved: MergedMove = { state: 'moved', taskId: 't2', name: '调价（合并后的修改）', count: 2 };
    const [item] = mergedItems([branch(0, moved)], null);
    expect(item).toMatchObject({
      subkind: 'moved',
      reason: '这条分支已合并，{v0} 项修改已搬到分支「{v1}」',
      values: { v0: 2, v1: '调价（合并后的修改）' }
    });
    expect(item!.actions.map(action => action.id)).toEqual(['open-branch', 'dismiss']);
    expect(mergedItems([branch(0, { ...moved, dismissed: true })], null)).toEqual([]);
    expect(mergedItems([branch(2, { state: 'discarded' })], null)).toEqual([]);
  });

  it('搬不动：用记录显示名与字段标签写明哪一项不一致，动作是导出与放弃', () => {
    const [item] = mergedItems(
      [
        branch(2, {
          state: 'blocked',
          problems: [{ kind: 'field', entity: 'AssetCategory', recordId: 'r1', name: '办公用品', label: '分类名' }]
        })
      ],
      { id: 't1', pushable: 2 }
    );
    expect(item!.subkind).toBe('blocked');
    expect(item!.values).toEqual({ v0: '「办公用品」的「分类名」与本机主干不一致' });
    expect(item!.actions.map(action => action.id)).toEqual(['move-resolve', 'export', 'discard']);
  });

  it('搬不动的条目多一条逐项选择后搬到新分支，导出与放弃仍在（ADMIN-US-256 AC#7）', () => {
    const blocked: MergedMove = {
      state: 'blocked',
      problems: [{ kind: 'field', entity: 'AssetCategory', recordId: 'r1', name: '办公用品', label: '分类名' }]
    };
    const [item] = mergedItems([branch(2, blocked)], null);
    expect(item!.actions).toEqual([
      { id: 'move-resolve', label: '逐项选择后搬到新分支', online: true },
      { id: 'export', label: '导出修改清单', online: false },
      { id: 'discard', label: '放弃修改', online: false }
    ]);
    // 说明写明三条出路：逐项选择后搬到新分支，或导出之后放弃
    expect(item!.reason).toBe(
      '这条分支已合并，修改与主干新版本不一致，没有搬：{v0}。可以逐项选择后搬到新分支；或先导出清单，回到主干后重新录入需要保留的修改，再放弃这些修改'
    );
    // 逐项选择后搬完（记为已搬走且已关闭）条目随之消失，不再出现已搬走的那一种
    const moved: MergedMove = { state: 'moved', taskId: 't2', name: '调价（合并后的修改）', count: 2, dismissed: true };
    expect(mergedItems([branch(0, moved)], null)).toEqual([]);
  });

  it('承接的通知：条目对应的变更请求名下、不带讨论标识的未读通知；已读的与讨论的不算', () => {
    const notice = (id: string, prId: string | null, threadId: string | null, read = false) =>
      ({ id, prId, threadId, read, kind: 'change-request' }) as unknown as Notice;
    const items = mergedItems([branch(1)], null);
    expect(
      mergedNotices(items, [
        notice('n1', 'pr-1', null),
        notice('n2', 'pr-1', 'thread'),
        notice('n3', 'pr-1', null, true),
        notice('n4', 'pr-2', null),
        notice('n5', null, null)
      ])
    ).toEqual(['n1']);
  });
});
