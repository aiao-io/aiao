/**
 * US-336 客户端：下载的页带压缩合并的候选引用（`TeamCommitClient.download` 的 `squashes`），`TeamCommitSync` 拉主干时据它落地——
 * 主干的提交导入本机的主干分支（当前分支不是它时导入非激活分支），被合并的本机分支没有未推送修改且是当前分支时切回主干，
 * 落地结果写明哪条本机分支已合并、有没有未推送修改、有没有切回主干。工作树与传输是桩；真设备上的同一组场景见
 * `stack/squash.stack.spec.ts` 的 AC#2、#3。
 */
import type {
  CommitBranchImportOptions,
  CommitExportOptions,
  CommitExportPage,
  CommitImportOptions,
  CommitImportResult,
  WorkingTreeBranchSummary,
  WorkingTreeBranchSummaryEntry,
  WorkingTreeStatus
} from '@aiao/rx-plugin-working-tree';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError, type TeamCommitPartition } from '../commit-protocol.js';
import { TeamCommitSync, type TeamCommitLandingOptions } from '../commit-sync.js';
import { TeamCommitClient, type TeamCommitDownloadRequest, type TeamCommitPage } from '../commits.js';
import type { TeamSquashMerge } from '../pull-protocol.js';
import { acme, bob, noteCommit } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';

/** 主干上的压缩合并版本（单父，父是主干上的前一个版本）。 */
const squashCommit = noteCommit('m1', 'root', bob, 'merged');
const squashed: TeamSquashMerge = {
  commitId: 'm1',
  pullId: 'pull-1',
  candidateId: 'cand-1',
  sourceRef: 'tasks/t',
  sourceHead: 't-3'
};

/** 一条本机分支的汇总行。 */
const entry = (
  branchId: string,
  patch: Partial<WorkingTreeBranchSummaryEntry> = {}
): WorkingTreeBranchSummaryEntry => ({
  branchId,
  activated: false,
  headCommitId: null,
  headRevision: 0,
  entryCount: 0,
  ahead: 0,
  behind: 0,
  ...patch
});

/** 桩工作树：激活分支、各分支的汇总可设，导入（激活分支与非激活分支）与切换都记下来。 */
class FakeTree {
  active = 'task-t';
  branches: WorkingTreeBranchSummaryEntry[] = [];
  readonly imports: { commits: readonly CommitExchangeRecord[]; options: CommitImportOptions }[] = [];
  readonly branchImports: {
    branchId: string;
    commits: readonly CommitExchangeRecord[];
    options: CommitBranchImportOptions;
  }[] = [];
  readonly switches: string[] = [];
  rejectImports = false;

  async status(): Promise<WorkingTreeStatus> {
    return {
      branchId: this.active,
      activationRevision: 1,
      headRevision: 3,
      workingTreeRevision: 5
    } as WorkingTreeStatus;
  }

  async exportCommits(_options: CommitExportOptions = {}): Promise<CommitExportPage> {
    return { branchId: this.active, headCommitId: null, headRevision: 0, commits: [] };
  }

  async importCommits(
    commits: readonly CommitExchangeRecord[],
    options: CommitImportOptions
  ): Promise<CommitImportResult> {
    this.imports.push({ commits, options });
    return this.#result(commits);
  }

  async importCommitsToBranch(
    branchId: string,
    commits: readonly CommitExchangeRecord[],
    options: CommitBranchImportOptions
  ): Promise<CommitImportResult> {
    this.branchImports.push({ branchId, commits, options });
    return this.#result(commits);
  }

  async branchSummary(baseBranchId: string): Promise<WorkingTreeBranchSummary> {
    return {
      baseBranchId,
      branches: this.branches.map(item => ({ ...item, activated: item.branchId === this.active }))
    };
  }

  async switchBranch(branchId: string): Promise<void> {
    this.switches.push(branchId);
    this.active = branchId;
  }

  #result(commits: readonly CommitExchangeRecord[]): CommitImportResult {
    if (this.rejectImports) return { ok: false, reason: 'head_moved' } as unknown as CommitImportResult;
    return {
      ok: true,
      headCommitId: commits[commits.length - 1].commitId,
      headRevision: 9,
      importedCount: commits.length,
      appliedCount: commits.length
    };
  }
}

/** 桩传输：下载按脚本交出页。 */
class FakeTransport {
  readonly downloads: TeamCommitDownloadRequest[] = [];
  pages: TeamCommitPage[] = [];

  async upload(): Promise<never> {
    throw new Error('no upload in these cases');
  }

  async download(_partition: TeamCommitPartition, request: TeamCommitDownloadRequest): Promise<TeamCommitPage> {
    this.downloads.push(request);
    const page = this.pages.shift();
    if (!page) throw new Error('no more pages');
    return page;
  }
}

/** 本机：主干分支 `main` 停在根上，任务分支 `task-t` 推到 `tasks/t`、服务端的头是 t-3。 */
function setup(task: Partial<WorkingTreeBranchSummaryEntry> = { headCommitId: 't-3' }) {
  const tree = new FakeTree();
  tree.branches = [entry('main', { headCommitId: 'root', headRevision: 4 }), entry('task-t', task)];
  const transport = new FakeTransport();
  transport.pages = [{ head: 'm1', more: false, remaining: 1, commits: [squashCommit], squashes: [squashed] }];
  const checkout = {
    importCommitsToBranch: tree.importCommitsToBranch.bind(tree),
    branchSummary: tree.branchSummary.bind(tree),
    switchBranch: tree.switchBranch.bind(tree)
  };
  const sync = new TeamCommitSync({ client: transport, partition: acme, workingTree: tree, checkout });
  return { tree, transport, sync };
}

const landing: TeamCommitLandingOptions = {
  trunkBranch: 'main',
  branches: [{ branchId: 'task-t', ref: 'tasks/t', remoteHead: 't-3' }]
};
const merged = { branchId: 'task-t', ref: 'tasks/t', pullId: 'pull-1', candidateId: 'cand-1', commitId: 'm1' };

describe('TeamCommitClient.download：页里的压缩合并（US-336）', () => {
  function client(data: Record<string, unknown>) {
    const supabase = new FakeSupabase();
    supabase.next = { data, error: null };
    return new TeamCommitClient({ supabase: supabase.client, url: 'https://x.test', accessToken: async () => 't' });
  }
  const page = { head: 'm1', more: false, remaining: 1, commits: [serializeCommitExchangeRecord(squashCommit)] };

  it('服务端带 squashes 时原样交出；不带时页上也不带这一项', async () => {
    expect(
      await client({ ...page, squashes: [squashed] }).download(acme, { ref: 'main', afterCommitId: 'root' })
    ).toEqual({
      head: 'm1',
      more: false,
      remaining: 1,
      commits: [squashCommit],
      squashes: [squashed]
    });
    const plain = await client(page).download(acme, { ref: 'main', afterCommitId: 'root' });
    expect(plain).not.toHaveProperty('squashes');
  });

  it.each([
    ['不是数组', { ...squashed }],
    ['缺字段', [{ ...squashed, sourceHead: undefined }]],
    ['空字符串', [{ ...squashed, pullId: '' }]]
  ])('squashes %s：两端协议不一致，internal', async (_name, squashes) => {
    const error: unknown = await client({ ...page, squashes })
      .download(acme, { ref: 'main', afterCommitId: 'root' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'internal', details: { problem: 'invalid_squash' } });
  });
});

describe('TeamCommitSync.pull 带 landing：落地压缩合并（US-336 AC#3）', () => {
  it('作者停在来源分支上、没有未推送修改：主干导入非激活的主干分支，切回主干，落地结果写明已合并、已切回', async () => {
    const { tree, sync } = setup();
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(result).toEqual({
      ok: true,
      head: 'm1',
      imported: 1,
      landing: { branchId: 'main', merged: [{ ...merged, sourceHead: 't-3', unpushed: false, returned: true }] }
    });
    expect(tree.imports).toEqual([]);
    expect(tree.branchImports).toEqual([
      { branchId: 'main', commits: [squashCommit], options: { expectedHeadRevision: 4 } }
    ]);
    expect(tree.switches).toEqual(['main']);
    expect(sync.snapshot.lastPull).toEqual(result);
  });

  it('另一台设备在来源分支上还有未提交的修改：不切换、修改留在分支上，落地结果写明还有未推送修改', async () => {
    const { tree, sync } = setup({ headCommitId: 't-3', entryCount: 2 });
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(result).toMatchObject({
      ok: true,
      head: 'm1',
      landing: { branchId: 'task-t', merged: [{ ...merged, unpushed: true, returned: false }] }
    });
    expect(tree.branchImports).toHaveLength(1);
    expect(tree.switches).toEqual([]);
  });

  it('分支上有没推送的提交（本机头不是服务端的头）：同样算未推送修改，不切换', async () => {
    const { tree, sync } = setup({ headCommitId: 't-4' });
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(result).toMatchObject({ landing: { branchId: 'task-t', merged: [{ unpushed: true, returned: false }] } });
    expect(tree.switches).toEqual([]);
  });

  it('当前分支就是主干分支：导入当前分支，不切换；被合并的本机分支照样标为已合并', async () => {
    const { tree, sync } = setup();
    tree.active = 'main';
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(result).toMatchObject({
      landing: { branchId: 'main', merged: [{ ...merged, unpushed: false, returned: false }] }
    });
    expect(tree.imports.map(item => item.commits)).toEqual([[squashCommit]]);
    expect(tree.branchImports).toEqual([]);
    expect(tree.switches).toEqual([]);
  });

  it('压缩合并的来源引用对不上本机分支：只快进主干分支，落地结果里没有已合并的分支', async () => {
    const { tree, sync } = setup();
    const result = await sync.pull({
      ref: 'main',
      afterCommitId: 'root',
      landing: { trunkBranch: 'main', branches: [{ branchId: 'task-u', ref: 'tasks/u', remoteHead: null }] }
    });
    expect(result).toMatchObject({ ok: true, head: 'm1', landing: { branchId: 'task-t', merged: [] } });
    expect(tree.switches).toEqual([]);
  });

  it('本机拒绝导入：停在那里，不切换，不交落地结果', async () => {
    const { tree, sync } = setup();
    tree.rejectImports = true;
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root', landing });
    expect(result).toMatchObject({ ok: false, reason: 'import_rejected', head: 'root', imported: 0 });
    expect(result).not.toHaveProperty('landing');
    expect(tree.switches).toEqual([]);
  });

  it('没给本机的分支操作（checkout）就要落地：在下载之前就报错', async () => {
    const tree = new FakeTree();
    const transport = new FakeTransport();
    const sync = new TeamCommitSync({ client: transport, partition: acme, workingTree: tree });
    await expect(sync.pull({ ref: 'main', afterCommitId: 'root', landing })).rejects.toThrow(/checkout/);
    expect(transport.downloads).toEqual([]);
    expect(sync.snapshot.error).toBeInstanceOf(Error);
  });

  it('不带 landing 的拉取与之前相同：导入当前分支，结果不带 landing', async () => {
    const { tree, sync } = setup();
    const result = await sync.pull({ ref: 'main', afterCommitId: 'root' });
    expect(result).toEqual({ ok: true, head: 'm1', imported: 1 });
    expect(tree.imports).toHaveLength(1);
    expect(tree.branchImports).toEqual([]);
  });
});
