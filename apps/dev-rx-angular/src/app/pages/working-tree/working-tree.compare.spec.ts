import { AiaoRx, WorktreeTableSet } from '@aiao/rx';
import type { CommitLogEntry, CommitLogPage, WorkingTreeQueryState, Worktree } from '@aiao/rx-plugin-working-tree';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorkingTreePage from './working-tree.page';

const harness = vi.hoisted(() => {
  const status = {
    branchId: 'main',
    activationRevision: 1,
    headRevision: 1,
    workingTreeRevision: 1,
    clean: false,
    entryCount: 1,
    restoring: false,
    conflicted: false,
    byOrigin: { remote_sync: 0 }
  };
  const comparison = (title: string) => ({
    fromBranchId: 'main',
    toBranchId: 'feature',
    entries: [
      {
        namespace: 'public',
        entity: 'Todo',
        entityId: 't1',
        operation: 'UPDATE',
        patch: { title: 'feature' },
        inversePatch: { title }
      }
    ]
  });
  const compareBranches = vi.fn<() => Promise<ReturnType<typeof comparison>>>();
  const commitEntry: CommitLogEntry = {
    commitId: 'commit-menu-base',
    parentIds: [],
    firstParentId: null,
    kind: 'normal',
    message: '菜单打开时的提交',
    authorId: 'author',
    createdAt: new Date('2026-11-14T00:00:00Z'),
    changeSetCount: 1
  };
  const history: { state: WorkingTreeQueryState<CommitLogPage> } = {
    state: { phase: 'empty', value: { branchId: 'main', headCommitId: null, entries: [], shallow: false } }
  };
  const tree = {
    isEnabledState: () => ({ phase: 'success', value: true }),
    statusState: () => ({ phase: 'success', value: status }),
    diffState: () => ({ phase: 'empty', value: { entries: [] } }),
    listCommitsState: () => history.state,
    isEnabled: vi.fn(async () => true),
    status: vi.fn(async () => status),
    diff: vi.fn(async () => ({ entries: [] })),
    listCommits: vi.fn(async () => ({ entries: [] })),
    checkBranchFromCommit: vi.fn(async () => ({ ok: true })),
    discard: vi.fn(async () => ({ ok: true, discardedCount: 1, workingTreeRevision: 2 })),
    commit: vi.fn(async () => ({ ok: true }))
  };
  return {
    tree,
    history,
    commitEntry,
    comparison,
    compareBranches,
    mountWorktree: vi.fn(async () => undefined),
    database: { versionManager: { compareBranches } }
  };
});

vi.mock('@aiao/rx-angular', () => ({
  useFindAll: () => ({
    value: () => [
      { id: 'main', activated: true, activeKey: '*active*' },
      { id: 'feature', activated: false, activeKey: null }
    ]
  })
}));
vi.mock('@aiao/rx-plugin-working-tree-angular', () => ({
  useWorkingTree: () => harness.tree,
  useWorktrees: () => ({
    mounted: () => WorktreeTableSet.MAIN,
    mount: harness.mountWorktree,
    list: vi.fn().mockResolvedValue([])
  })
}));

beforeEach(async () => {
  vi.clearAllMocks();
  harness.history.state = {
    phase: 'empty',
    value: { branchId: 'main', headCommitId: null, entries: [], shallow: false }
  };
  harness.tree.status.mockResolvedValue(harness.tree.statusState().value);
  harness.compareBranches.mockResolvedValue(harness.comparison('dirty'));
  await TestBed.configureTestingModule({
    imports: [WorkingTreePage],
    providers: [{ provide: AiaoRx, useValue: harness.database }]
  })
    .overrideComponent(WorkingTreePage, { set: { template: '', imports: [] } })
    .compileComponents();
});

afterEach(() => TestBed.resetTestingModule());

const openComparison = async (): Promise<WorkingTreePage> => {
  const fixture = TestBed.createComponent(WorkingTreePage);
  fixture.detectChanges();
  await fixture.whenStable();
  const page = fixture.componentInstance;
  page.compareWith('feature');
  await Promise.resolve();
  expect(page.$historyCompare()?.comparison).toEqual({ phase: 'success', value: harness.comparison('dirty') });
  return page;
};

describe('WorkingTreePage 的分支对比刷新', () => {
  it('commit 等待读凭证时禁止换挂，换挂在途时禁止 commit', async () => {
    const page = await openComparison();
    let finishCredentials: (status: ReturnType<typeof harness.tree.statusState>['value']) => void = () => undefined;
    harness.tree.status.mockReturnValueOnce(new Promise(resolve => (finishCredentials = resolve)));
    const committing = page.runCommit();
    await page.selectWorktree({ id: 'linked' } as Worktree);
    expect(harness.mountWorktree).not.toHaveBeenCalled();
    finishCredentials(harness.tree.statusState().value);
    await committing;
    expect(harness.tree.commit).toHaveBeenCalledTimes(1);

    let finishMount: () => void = () => undefined;
    harness.mountWorktree.mockReturnValueOnce(new Promise(resolve => (finishMount = () => resolve(undefined))));
    const mounting = page.selectWorktree({ id: 'linked' } as Worktree);
    await page.runCommit();
    expect(harness.tree.commit).toHaveBeenCalledTimes(1);
    finishMount();
    await mounting;
  });

  it('换挂检出位清除旧分支对比并重读 Changes 和 History', async () => {
    const page = await openComparison();
    await page.selectWorktree({ id: 'linked' } as Worktree);
    expect(harness.mountWorktree).toHaveBeenCalledWith('linked');
    expect(page.$historyCompare()).toBeNull();
    expect(page.$selectedCommitId()).toBeNull();
    expect(harness.tree.diff).toHaveBeenCalled();
    expect(harness.tree.listCommits).toHaveBeenCalled();
  });

  it('丢弃当前工作树后，保留对比分支并重读字段值', async () => {
    const page = await openComparison();
    harness.compareBranches.mockResolvedValue(harness.comparison('base'));
    await page.requestDiscard();
    await page.confirmRequest();

    expect(harness.tree.discard).toHaveBeenCalledOnce();
    expect(page.$historyCompare()).toEqual({
      branchId: 'feature',
      comparison: { phase: 'success', value: harness.comparison('base') }
    });
  });

  it('Fetch 会重新读取当前分支对比', async () => {
    const page = await openComparison();
    harness.compareBranches.mockResolvedValue(harness.comparison('base'));
    await page.runFetch();

    expect(page.$historyCompare()).toEqual({
      branchId: 'feature',
      comparison: { phase: 'success', value: harness.comparison('base') }
    });
  });

  it('Fetch 进行中清除对比，迟到的刷新不会重新打开它', async () => {
    const page = await openComparison();
    let finishStatus: (status: Awaited<ReturnType<typeof harness.tree.status>>) => void = () => undefined;
    harness.tree.status.mockReturnValueOnce(new Promise(resolve => (finishStatus = resolve)));
    const refreshing = page.runFetch();
    page.clearCompare();
    finishStatus(harness.tree.statusState().value);
    await refreshing;

    expect(page.$historyCompare()).toBeNull();
    expect(harness.compareBranches).toHaveBeenCalledTimes(1);
  });
});

describe('WorkingTreePage 的历史菜单快照', () => {
  it('菜单打开后历史进入重读，仍从原提交打开新建分支对话框', async () => {
    const fixture = TestBed.createComponent(WorkingTreePage);
    fixture.detectChanges();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    page.openCommitContextMenu({ target: harness.commitEntry, event: new MouseEvent('contextmenu') });
    harness.history.state = { phase: 'loading' };
    page.handleContextMenuSelect({ id: 'create-branch', label: 'Create branch from commit' });
    await Promise.resolve();
    expect(page.$createBranchDialog()?.base).toEqual({
      commitId: harness.commitEntry.commitId,
      summary: harness.commitEntry.message
    });
    expect(harness.tree.checkBranchFromCommit).toHaveBeenCalledExactlyOnceWith(harness.commitEntry.commitId);
  });
});
