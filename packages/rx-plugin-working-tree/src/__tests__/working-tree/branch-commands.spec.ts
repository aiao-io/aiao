/**
 * @fileoverview US-106：命令层包装建分支、删分支、对比分支与分支列表。
 *
 * @remarks
 * 只测接线：每个命令驱动自己那一格、失败进状态且原样抛给调用方、分支列表在建 / 删 / 切 / 导入 / 从提交建分支之后重读。
 * 结果与 `VersionManager` 读回的一致由 `branch-summary.suite.ts` 在真库上验证。
 */

import type { AiaoRx, AiaoRxBranch } from '@aiao/rx';
import type { BranchComparison } from '@aiao/rx-plugin-history';
import { describe, expect, it, vi } from 'vitest';
import { WORKING_TREE_INITIAL_ASYNC_STATES, type WorkingTreeAsyncStates } from '../../working-tree/async-state.js';
import type { WorkingTreeCreateBranchFromCommitResult } from '../../working-tree/branch-from-commit.js';
import type { WorkingTreeBranchSummary } from '../../working-tree/branch-summary.js';
import type { CommitImportResult } from '../../working-tree/import-command.js';
import type { WorkingTreeStatus } from '../../working-tree/status.js';
import { createWorkingTreeCommands, type WorkingTreeStatePatch } from '../../working-tree/working-tree-commands.js';
import type { WorkingTreeManager } from '../../working-tree/working-tree-facade.js';

type MutableAsyncStates = { -readonly [K in keyof WorkingTreeAsyncStates]: WorkingTreeAsyncStates[K] };

const STATUS: WorkingTreeStatus = {
  branchId: 'main',
  entryCount: 0,
  clean: true,
  restoring: false,
  conflicted: false,
  byOrigin: { local: 0, remote_sync: 0 },
  activationRevision: 1,
  headRevision: 2,
  workingTreeRevision: 3
};

const branchOf = (id: string): AiaoRxBranch => ({ id, activated: id === 'main' }) as unknown as AiaoRxBranch;

const COMPARISON = { fromBranchId: 'main', toBranchId: 'feature', entries: [] } as unknown as BranchComparison;

const createFixture = () => {
  const states: MutableAsyncStates = { ...WORKING_TREE_INITIAL_ASYNC_STATES };
  const transitions: string[] = [];
  const patch: WorkingTreeStatePatch = (key, state) => {
    states[key] = state;
    transitions.push(`${key}:${state.phase}`);
  };
  const workingTree = {
    status: vi.fn<() => Promise<WorkingTreeStatus>>().mockResolvedValue(STATUS),
    importCommits: vi.fn<() => Promise<CommitImportResult>>(),
    createBranchFromCommit: vi.fn<() => Promise<WorkingTreeCreateBranchFromCommitResult>>(),
    branchSummary: vi.fn<(baseBranchId: string) => Promise<WorkingTreeBranchSummary>>(),
    importCommitsToBranch: vi.fn<() => Promise<CommitImportResult>>()
  };
  const versionManager = {
    createBranch: vi.fn<(branchId: string, fromChangeId?: number) => Promise<AiaoRxBranch>>(),
    removeBranch: vi.fn<(branchId: string) => Promise<void>>(),
    compareBranches: vi.fn<(from: string, to: string) => Promise<BranchComparison>>(),
    listBranches: vi.fn<() => Promise<AiaoRxBranch[]>>(),
    switchBranch: vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  };
  const database = {
    workingTree: workingTree as unknown as WorkingTreeManager,
    versionManager
  } as unknown as AiaoRx;
  return { commands: createWorkingTreeCommands(database, patch), states, transitions, workingTree, versionManager };
};

describe('建分支与删分支（US-106 AC#1）', () => {
  it('createBranch 依次经过 loading 与 success，入参原样交给 VersionManager', async () => {
    const { commands, states, transitions, versionManager } = createFixture();
    const created = branchOf('feature');
    versionManager.createBranch.mockResolvedValue(created);

    await expect(commands.createBranch('feature', 7)).resolves.toBe(created);

    expect(versionManager.createBranch).toHaveBeenCalledWith('feature', 7);
    expect(states.createBranchState).toEqual({ phase: 'success', value: created });
    expect(transitions).toEqual(['createBranchState:loading', 'createBranchState:success']);
  });

  it('removeBranch 失败时错误进状态，原样抛给调用方', async () => {
    const { commands, states, versionManager } = createFixture();
    const failure = new Error('不能删当前分支');
    versionManager.removeBranch.mockRejectedValue(failure);

    await expect(commands.removeBranch('main')).rejects.toBe(failure);

    expect(states.removeBranchState).toEqual({ phase: 'error', error: failure });
  });

  it('removeBranch 成功落在 success 相位', async () => {
    const { commands, states, versionManager } = createFixture();
    versionManager.removeBranch.mockResolvedValue(undefined);

    await commands.removeBranch('feature');

    expect(versionManager.removeBranch).toHaveBeenCalledWith('feature');
    expect(states.removeBranchState).toEqual({ phase: 'success', value: undefined });
  });
});

describe('对比分支（US-106 AC#2）', () => {
  it('compareBranches 的结果就是 VersionManager.compareBranches() 的结果', async () => {
    const { commands, states, versionManager } = createFixture();
    versionManager.compareBranches.mockResolvedValue(COMPARISON);

    await expect(commands.compareBranches('main', 'feature')).resolves.toBe(COMPARISON);

    expect(versionManager.compareBranches).toHaveBeenCalledWith('main', 'feature');
    expect(states.compareBranchesState).toEqual({ phase: 'success', value: COMPARISON });
  });
});

describe('分支列表（US-106 AC#3）', () => {
  it('没读过分支列表时，建分支不额外读列表', async () => {
    const { commands, states, versionManager } = createFixture();
    versionManager.createBranch.mockResolvedValue(branchOf('feature'));

    await commands.createBranch('feature');

    expect(versionManager.listBranches).not.toHaveBeenCalled();
    expect(states.branchesState).toEqual({ phase: 'idle' });
  });

  it('读过一次之后，建、删、切、导入、从提交建分支之后各重读一次', async () => {
    const { commands, states, versionManager, workingTree } = createFixture();
    const lists = [['main'], ['main', 'feature'], ['main'], ['main'], ['main'], ['main', 'hotfix']];
    for (const ids of lists) versionManager.listBranches.mockResolvedValueOnce(ids.map(branchOf));
    versionManager.createBranch.mockResolvedValue(branchOf('feature'));
    versionManager.removeBranch.mockResolvedValue(undefined);
    workingTree.importCommits.mockResolvedValue({
      ok: true,
      headCommitId: 'c',
      headRevision: 3,
      importedCount: 1,
      appliedCount: 1
    });
    workingTree.createBranchFromCommit.mockResolvedValue({ ok: true, branch: branchOf('hotfix') });
    const ids = () => (states.branchesState.phase === 'success' ? states.branchesState.value.map(b => b.id) : []);

    await commands.listBranches();
    expect(ids()).toEqual(['main']);
    await commands.createBranch('feature');
    expect(ids()).toEqual(['main', 'feature']);
    await commands.removeBranch('feature');
    expect(ids()).toEqual(['main']);
    await commands.switchBranch('main');
    await commands.importCommits([], {
      expectedBranch: { branchId: 'main', activationRevision: 1 },
      expectedHeadRevision: 2,
      expectedWorkingTreeRevision: 3
    });
    await commands.createBranchFromCommit('hotfix', 'c');
    expect(states.branchesState).toMatchObject({ phase: 'success' });
    expect(ids()).toEqual(['main', 'hotfix']);

    expect(versionManager.listBranches).toHaveBeenCalledTimes(6);
  });

  it('分支列表的重读失败进 branchesState，不把成功的命令变成失败', async () => {
    const { commands, states, versionManager } = createFixture();
    const failure = new Error('读不了分支表');
    versionManager.listBranches.mockResolvedValueOnce([branchOf('main')]).mockRejectedValueOnce(failure);
    versionManager.createBranch.mockResolvedValue(branchOf('feature'));

    await commands.listBranches();
    await expect(commands.createBranch('feature')).resolves.toEqual(branchOf('feature'));

    expect(states.createBranchState.phase).toBe('success');
    expect(states.branchesState).toEqual({ phase: 'error', error: failure });
  });
});

describe('分支汇总（US-330 AC#5 的命令层）', () => {
  it('branchSummary 原样交给 workingTree，结果进 branchSummaryState', async () => {
    const { commands, states, workingTree } = createFixture();
    const summary: WorkingTreeBranchSummary = {
      baseBranchId: 'main',
      branches: [
        { branchId: 'main', activated: true, headCommitId: 'c', headRevision: 1, entryCount: 0, ahead: 0, behind: 0 }
      ]
    };
    workingTree.branchSummary.mockResolvedValue(summary);

    await expect(commands.branchSummary('main')).resolves.toBe(summary);

    expect(workingTree.branchSummary).toHaveBeenCalledWith('main');
    expect(states.branchSummaryState).toEqual({ phase: 'success', value: summary });
  });
});

describe('导入到非激活分支（US-332 的命令层）', () => {
  it('结果进 importCommitsToBranchState；不重读当前分支的 status，读过分支列表的话重读', async () => {
    const { commands, states, workingTree, versionManager } = createFixture();
    const imported: CommitImportResult = {
      ok: true,
      headCommitId: 'c',
      headRevision: 3,
      importedCount: 1,
      appliedCount: 1
    };
    workingTree.importCommitsToBranch.mockResolvedValue(imported);
    versionManager.listBranches.mockResolvedValue([branchOf('main'), branchOf('work')]);
    await commands.listBranches();

    await expect(commands.importCommitsToBranch('main', [], { expectedHeadRevision: 2 })).resolves.toBe(imported);

    expect(workingTree.importCommitsToBranch).toHaveBeenCalledWith('main', [], { expectedHeadRevision: 2 });
    expect(states.importCommitsToBranchState).toEqual({ phase: 'success', value: imported });
    expect(workingTree.status).not.toHaveBeenCalled();
    expect(versionManager.listBranches).toHaveBeenCalledTimes(2);
  });
});
