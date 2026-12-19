/**
 * US-336 AC#9：经 Angular 的 `useTeamCommitSync` 拉取一次压缩合并，落地结果（回到主干、分支已合并、未推送修改）在 `landing` 上，
 * 与 `lastPull.landing` 是同一份。三端同名同断言、逐条对齐：
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-commit-sync-landing.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-commit-sync-landing.spec.ts`
 */
import {
  TeamCommitSync,
  type TeamCommitCheckout,
  type TeamCommitLandingOptions,
  type TeamCommitPage,
  type TeamCommitWorkingTree,
  type TeamSquashMerge
} from '@aiao/rx-plugin-team';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { useTeamCommitSync } from '../index';

/** 主干上的压缩合并版本与它的候选引用：作者的任务分支 `task-t` 推到 `tasks/t`，服务端的头是 t-3。 */
const squashCommit: TeamCommitPage['commits'][number] = {
  commitId: 'm1',
  parentIds: ['root'],
  kind: 'normal',
  message: '合并数据 PR：任务 t',
  authorId: 'merger',
  createdAt: new Date('2026-12-19T00:00:00.000Z'),
  contentFingerprint: '0'.repeat(64),
  units: []
};
const squashed: TeamSquashMerge = {
  commitId: 'm1',
  pullId: 'pull-1',
  candidateId: 'cand-1',
  sourceRef: 'tasks/t',
  sourceHead: 't-3'
};
const landing: TeamCommitLandingOptions = {
  trunkBranch: 'main',
  branches: [{ branchId: 'task-t', ref: 'tasks/t', remoteHead: 't-3' }]
};
const merged = {
  branchId: 'task-t',
  ref: 'tasks/t',
  pullId: 'pull-1',
  candidateId: 'cand-1',
  commitId: 'm1',
  sourceHead: 't-3'
};

/**
 * 一台设备上的提交交换：真的 `TeamCommitSync`，传输与工作树是桩——主干分支 `main` 停在根上，当前分支是 `task-t`（头 t-3，
 * 未提交条目 `entryCount` 条），下载交出一页带压缩合并的主干。
 */
function device(entryCount: number) {
  let active = 'task-t';
  const switches: string[] = [];
  const result = (commits: readonly { commitId: string }[]) => ({
    ok: true as const,
    headCommitId: commits[commits.length - 1].commitId,
    headRevision: 2,
    importedCount: commits.length,
    appliedCount: commits.length
  });
  const workingTree: TeamCommitWorkingTree = {
    status: async () => ({ branchId: active, activationRevision: 1, headRevision: 1, workingTreeRevision: 1 }) as never,
    exportCommits: async () => ({ branchId: active, headCommitId: null, headRevision: 0, commits: [] }),
    importCommits: async commits => result(commits)
  };
  const checkout: TeamCommitCheckout = {
    importCommitsToBranch: async (_branchId, commits) => result(commits),
    branchSummary: async baseBranchId => ({
      baseBranchId,
      branches: [
        {
          branchId: 'main',
          activated: active === 'main',
          headCommitId: 'root',
          headRevision: 1,
          entryCount: 0,
          ahead: 0,
          behind: 0
        },
        {
          branchId: 'task-t',
          activated: active === 'task-t',
          headCommitId: 't-3',
          headRevision: 4,
          entryCount,
          ahead: 3,
          behind: 0
        }
      ]
    }),
    switchBranch: async branchId => {
      switches.push(branchId);
      active = branchId;
    }
  };
  const client = {
    upload: async () => {
      throw new Error('no upload');
    },
    download: async (): Promise<TeamCommitPage> => ({
      head: 'm1',
      more: false,
      remaining: 1,
      commits: [squashCommit],
      squashes: [squashed]
    })
  };
  const sync = new TeamCommitSync({ client, partition: { teamId: 'acme', appId: 'prices' }, workingTree, checkout });
  return { sync, switches };
}

function mount(sync: TeamCommitSync) {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  const resource = runInInjectionContext(injector, () => useTeamCommitSync(sync));
  return { injector, read: () => ({ landing: resource.landing(), lastPull: resource.lastPull() }) };
}

describe('useTeamCommitSync 的落地结果（Angular，US-336 AC#9）', () => {
  it('作者停在来源分支上、没有未推送修改：拉取之后回到主干，分支标为已合并', async () => {
    const { sync, switches } = device(0);
    const { read } = mount(sync);
    expect(read().landing).toBeNull();
    await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    const expected = { branchId: 'main', merged: [{ ...merged, unpushed: false, returned: true }] };
    expect(read().landing).toEqual(expected);
    expect(read().lastPull).toEqual({ ok: true, head: 'm1', imported: 1, landing: expected });
    expect(switches).toEqual(['main']);
  });

  it('还有未推送修改：留在分支上，落地结果写明还有未推送修改', async () => {
    const { sync, switches } = device(2);
    const { read } = mount(sync);
    await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(read().landing).toEqual({ branchId: 'task-t', merged: [{ ...merged, unpushed: true, returned: false }] });
    expect(switches).toEqual([]);
  });

  it('不带 landing 的拉取：landing 为 null', async () => {
    const { sync } = device(0);
    const { read } = mount(sync);
    await sync.pull({ ref: 'main', afterCommitId: 'root' });
    expect(read().lastPull).toEqual({ ok: true, head: 'm1', imported: 1 });
    expect(read().landing).toBeNull();
  });
});
