import { describe, expect, it } from 'vitest';
import type { Task } from '../model.js';
import { attentionKinds, mergeAttention } from './attention.js';
import { finalSuccessor, succeededItems, successorIds, type SucceededBranch } from './succeeded-branch.js';
import type { PendingUpload, TaskEntry } from './task-ledger.js';

const successor: Task = {
  id: 's1',
  name: '调价',
  ownerId: 'alice',
  base: 'main-2',
  head: 's1-head',
  originTaskId: null,
  succeededFrom: 't1',
  originBase: 'main-1',
  succeededBy: null,
  archivedAt: null,
  deletedAt: null,
  stateRevision: 0,
  stateChangedAt: null,
  stateChangedBy: null,
  pastOwners: [],
  versionAuthors: [],
  transfer: null
};

function branch(unpushed: number, uploads: PendingUpload[] = [], taskId = 't1', merged = false): SucceededBranch {
  const entry = {
    context: { userId: 'alice', teamId: 'team', appId: 'app', taskId },
    name: '调价',
    createdAt: 5,
    unpushed,
    uploads
  } as unknown as TaskEntry;
  return { entry, successor, merged };
}

describe('已被接替分支的需要处理条目（ADMIN-US-256 步骤三，AC#4）', () => {
  it('有未推送内容才有条目，动作为搬到更新后的分支与另存为新分支，重复计算不重复', () => {
    const [item] = succeededItems([branch(1)], { id: 't1', pushable: 2 });
    expect(item).toMatchObject({
      id: 'succeeded:t1',
      kind: 'succeeded',
      branchId: 't1',
      branchName: '调价',
      createdAt: 5,
      reason: '这条分支已在另一台设备更新，此设备还有 {v0} 项未推送的修改：可以搬到更新后的分支，或另存为新分支',
      // 当前分支的未推送数取内核现算的
      values: { v0: 2 },
      details: [{ label: '更新后的分支', value: 's1' }],
      blocks: false,
      relatesTo: null
    });
    expect(item!.actions.map(action => action.id)).toEqual(['move-successor', 'fork']);
    expect(item!.actions.every(action => action.online)).toBe(true);
    // 派生来源，各标签页各自现算，不落盘
    expect(attentionKinds.succeeded).toEqual({ source: 'derived', blocks: false });
    // 不是当前分支：取本机记录
    expect(succeededItems([branch(3)], { id: 'other', pushable: 9 })[0]!.values).toEqual({ v0: 3 });
    // 没有未推送的修改、也没有未结束的上传：没有条目（拉取时跟到更新后的分支）
    expect(succeededItems([branch(0)], null)).toEqual([]);
    expect(succeededItems([branch(0)], { id: 't1', pushable: 0 })).toEqual([]);
    // 只有一批没传完的版本（↑N 已记 0）也算此设备还有内容
    const upload: PendingUpload = { operationId: 'op', expectedHead: 'h', head: 'h2', createdAt: 1, register: null };
    expect(succeededItems([branch(0, [upload])], null)).toHaveLength(1);
    // 重复计算（重复拉取、另一个标签页）同一条分支只有一条，标识相同，合集里也只留一条
    const again = succeededItems([branch(1)], { id: 't1', pushable: 2 });
    expect(again).toEqual([item]);
    expect(mergeAttention([item!], again, succeededItems([branch(1)], null))).toHaveLength(1);
  });

  it('更新后的分支已经合并：条目只留另存为新分支，写明更新后的分支已合并、修改另存为新分支（搬过去必被拒，不给）', () => {
    const [item] = succeededItems([branch(2, [], 't1', true)], { id: 't1', pushable: 2 });
    expect(item).toMatchObject({
      id: 'succeeded:t1',
      kind: 'succeeded',
      reason: '这条分支已在另一台设备更新，更新后的分支也已合并，此设备还有 {v0} 项未推送的修改：另存为新分支',
      values: { v0: 2 },
      details: [{ label: '更新后的分支', value: 's1' }]
    });
    expect(item!.actions.map(action => action.id)).toEqual(['fork']);
    // 没有内容时同样没有条目（拉取回到主干）
    expect(succeededItems([branch(0, [], 't1', true)], null)).toEqual([]);
  });

  it('沿接替关系找到最后一条接替分支：中间被接替过的接着往下找；团队页里还没有下一条时停在已知的最后一条，有环时不死循环', () => {
    const tasks = [
      { ...successor, id: 'a', succeededBy: 'b' },
      { ...successor, id: 'b', succeededFrom: 'a', succeededBy: 'c' },
      { ...successor, id: 'c', succeededFrom: 'b', succeededBy: null }
    ];
    expect(finalSuccessor(tasks, 'a')?.id).toBe('c');
    expect(finalSuccessor(tasks, 'b')?.id).toBe('c');
    // 没有被接替：没有接替分支
    expect(finalSuccessor(tasks, 'c')).toBeNull();
    // 不在团队页里
    expect(finalSuccessor(tasks, 'x')).toBeNull();
    // 下一条还没读进团队页
    expect(
      finalSuccessor(
        [
          { ...successor, id: 'a', succeededBy: 'b' },
          { ...successor, id: 'b', succeededBy: 'z' }
        ],
        'a'
      )?.id
    ).toBe('b');
    expect(finalSuccessor([{ ...successor, id: 'a', succeededBy: 'b' }], 'a')).toBeNull();
    // 有环（数据损坏）：停下，不死循环
    expect(
      finalSuccessor(
        [
          { ...successor, id: 'a', succeededBy: 'b' },
          { ...successor, id: 'b', succeededBy: 'a' }
        ],
        'a'
      )?.id
    ).toBe('b');
  });

  it('团队页要钉住的接替分支标识：沿接替关系列出，含还没读进团队页的下一条（下次读团队页带上它）；有环时不重复', () => {
    const tasks = [
      { ...successor, id: 'a', succeededBy: 'b' },
      { ...successor, id: 'b', succeededFrom: 'a', succeededBy: 'z' }
    ];
    expect(successorIds(tasks, 'a')).toEqual(['b', 'z']);
    expect(successorIds(tasks, 'b')).toEqual(['z']);
    expect(successorIds(tasks, 'z')).toEqual([]);
    expect(
      successorIds(
        [
          { ...successor, id: 'a', succeededBy: 'b' },
          { ...successor, id: 'b', succeededBy: 'a' }
        ],
        'a'
      )
    ).toEqual(['b']);
  });
});
