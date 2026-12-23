import type {
  CommitExportOptions,
  CommitExportPage,
  CommitImportOptions,
  CommitImportResult,
  WorkingTreeStatus
} from '@aiao/rx-plugin-working-tree';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError, type TeamCommitPartition } from '../commit-protocol.js';
import { TeamCommitSync, type TeamCommitSyncState } from '../commit-sync.js';
import type {
  TeamCommitDownloadRequest,
  TeamCommitPage,
  TeamCommitUploadRequest,
  TeamCommitUploadResult
} from '../commits.js';
import { acme, alice, chainOf, noteCommit, rootCommit, sealed } from './commit-fixtures.js';

/** 桩工作树：导出交出给定的提交，导入按脚本作答，`status()` 的三个捕获位随导入次数变。 */
class FakeWorkingTree {
  exported: readonly CommitExchangeRecord[] = [];
  readonly exports: CommitExportOptions[] = [];
  readonly imports: { commits: readonly CommitExchangeRecord[]; options: CommitImportOptions }[] = [];
  importResult: (commits: readonly CommitExchangeRecord[]) => CommitImportResult = commits => ({
    ok: true,
    headCommitId: commits[commits.length - 1].commitId,
    headRevision: this.imports.length,
    importedCount: commits.length,
    appliedCount: commits.length
  });

  async status(): Promise<WorkingTreeStatus> {
    return {
      branchId: 'main',
      activationRevision: 1,
      headRevision: this.imports.length,
      workingTreeRevision: 7
    } as WorkingTreeStatus;
  }

  async exportCommits(options: CommitExportOptions = {}): Promise<CommitExportPage> {
    this.exports.push(options);
    return { branchId: 'main', headCommitId: null, headRevision: 0, commits: this.exported };
  }

  async importCommits(
    commits: readonly CommitExchangeRecord[],
    options: CommitImportOptions
  ): Promise<CommitImportResult> {
    this.imports.push({ commits, options });
    return this.importResult(commits);
  }
}

/** 桩传输：上传与下载按脚本作答，记下请求。 */
class FakeTransport {
  readonly uploads: { partition: TeamCommitPartition; request: TeamCommitUploadRequest }[] = [];
  readonly downloads: TeamCommitDownloadRequest[] = [];
  uploadResults: TeamCommitUploadResult[] = [];
  pages: TeamCommitPage[] = [];

  async upload(partition: TeamCommitPartition, request: TeamCommitUploadRequest): Promise<TeamCommitUploadResult> {
    this.uploads.push({ partition, request });
    const last = request.commits[request.commits.length - 1].commitId;
    return (
      this.uploadResults.shift() ?? {
        ok: true,
        receipt: { ref: request.ref, head: last, revision: this.uploads.length, created: request.commits.length }
      }
    );
  }

  async download(_partition: TeamCommitPartition, request: TeamCommitDownloadRequest): Promise<TeamCommitPage> {
    this.downloads.push(request);
    const page = this.pages.shift();
    if (!page) throw new Error('no more pages');
    return page;
  }
}

function setup(bodyLimit?: number) {
  const workingTree = new FakeWorkingTree();
  const transport = new FakeTransport();
  const sync = new TeamCommitSync({ client: transport, partition: acme, workingTree, bodyLimit });
  return { workingTree, transport, sync };
}

describe('TeamCommitSync.push：导出、分批上传、按预期头推进', () => {
  it('导出预期头之后的提交，一批上传；操作 ID 由内容决定（重试即同一个）', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.exported = chainOf('c2', alice, 2, 'a');
    expect(await sync.push({ ref: 'tasks/x', expectedHead: 'c2' })).toEqual({
      ok: true,
      head: 'a2',
      uploaded: 2,
      created: 2
    });
    expect(workingTree.exports).toEqual([{ afterCommitId: 'c2' }]);
    const [{ partition, request }] = transport.uploads;
    expect(partition).toEqual(acme);
    expect(request).toMatchObject({ ref: 'tasks/x', expectedHead: 'c2', commits: workingTree.exported });
    expect(request.operationId).toMatch(/^[0-9a-f]{64}$/);
    await sync.push({ ref: 'tasks/x', expectedHead: 'c2' });
    expect(transport.uploads[1].request.operationId).toBe(request.operationId);
  });

  it('引用还不存在：导出整条历史；另存为新分支：从分叉点之后导出、预期头为 null', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.exported = [rootCommit(), ...chainOf('root', alice, 1, 'c')];
    await sync.push({ ref: 'tasks/x', expectedHead: null });
    workingTree.exported = chainOf('c1', alice, 1, 'a');
    await sync.push({ ref: 'tasks/x-2', expectedHead: null, since: 'c1' });
    expect(workingTree.exports).toEqual([{}, { afterCommitId: 'c1' }]);
    expect(transport.uploads.map(upload => upload.request.expectedHead)).toEqual([null, null]);
  });

  it('没有要上传的：不发请求，头不变', async () => {
    const { transport, sync } = setup();
    expect(await sync.push({ ref: 'tasks/x', expectedHead: 'c2' })).toEqual({
      ok: true,
      head: 'c2',
      uploaded: 0,
      created: 0
    });
    expect(transport.uploads).toHaveLength(0);
  });

  it('超过 100 个提交或请求体上限：分批，后一批的预期头是前一批的新头', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.exported = chainOf('c2', alice, 150, 'a');
    await sync.push({ ref: 'tasks/x', expectedHead: 'c2' });
    expect(transport.uploads.map(({ request }) => [request.expectedHead, request.commits.length])).toEqual([
      ['c2', 100],
      ['a100', 50]
    ]);
    const small = setup(4 * 1024);
    small.workingTree.exported = chainOf('c2', alice, 12, 'b');
    await small.sync.push({ ref: 'tasks/x', expectedHead: 'c2' });
    expect(small.transport.uploads.length).toBeGreaterThan(1);
    expect(small.transport.uploads.flatMap(({ request }) => request.commits)).toEqual(small.workingTree.exported);
  });

  it('单个提交就超过请求体上限：limit，什么都不传', async () => {
    const { workingTree, transport, sync } = setup(4 * 1024);
    const huge = noteCommit('h1', 'c2', alice);
    workingTree.exported = [sealed({ ...huge, units: [{ ...huge.units[0], patch: { title: 'x'.repeat(9000) } }] })];
    const error: unknown = await sync.push({ ref: 'tasks/x', expectedHead: 'c2' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({ code: 'limit', details: { problem: 'commit_too_large', commitId: 'h1' } });
    expect(transport.uploads).toHaveLength(0);
    expect(sync.snapshot.error).toBe(error);
  });

  it('AC#3 别人先推进了：diverged，带回当前头', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.exported = chainOf('c2', alice, 1, 'a');
    transport.uploadResults = [{ ok: false, reason: 'diverged', head: 'b1' }];
    expect(await sync.push({ ref: 'tasks/x', expectedHead: 'c2' })).toEqual({
      ok: false,
      reason: 'diverged',
      head: 'b1',
      uploaded: 0
    });
    expect(sync.snapshot.lastPush).toEqual({ ok: false, reason: 'diverged', head: 'b1', uploaded: 0 });
  });

  it('上一次其实已经传上去一段（回执丢了）：服务端的头是自己的提交，从它之后接着传', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.exported = chainOf('c2', alice, 3, 'a');
    transport.uploadResults = [{ ok: false, reason: 'diverged', head: 'a2' }];
    expect(await sync.push({ ref: 'tasks/x', expectedHead: 'c2' })).toEqual({
      ok: true,
      head: 'a3',
      uploaded: 3,
      created: 1
    });
    expect(
      transport.uploads.map(({ request }) => [request.expectedHead, request.commits.map(c => c.commitId)])
    ).toEqual([
      ['c2', ['a1', 'a2', 'a3']],
      ['a2', ['a3']]
    ]);
  });
});

describe('TeamCommitSync.pull：按页下载、逐页导入', () => {
  it('一页页导入到当前分支，捕获位取自导入前的 status()；下一页从上一页的最后一个提交之后', async () => {
    const { workingTree, transport, sync } = setup();
    const [root, c1, c2] = [rootCommit(), ...chainOf('root', alice, 2, 'c')];
    transport.pages = [
      { head: 'c2', more: true, remaining: 3, commits: [root, c1] },
      { head: 'c2', more: false, remaining: 1, commits: [c2] }
    ];
    expect(await sync.pull({ ref: 'tasks/x', afterCommitId: null, pageSize: 2 })).toEqual({
      ok: true,
      head: 'c2',
      imported: 3
    });
    expect(transport.downloads).toEqual([
      { ref: 'tasks/x', afterCommitId: null, limit: 2 },
      { ref: 'tasks/x', afterCommitId: 'c1', limit: 2 }
    ]);
    expect(workingTree.imports.map(({ commits, options }) => [commits, options])).toEqual([
      [
        [root, c1],
        {
          expectedBranch: { branchId: 'main', activationRevision: 1 },
          expectedHeadRevision: 0,
          expectedWorkingTreeRevision: 7
        }
      ],
      [
        [c2],
        {
          expectedBranch: { branchId: 'main', activationRevision: 1 },
          expectedHeadRevision: 1,
          expectedWorkingTreeRevision: 7
        }
      ]
    ]);
  });

  it('没有新提交：不导入，头是服务端此刻的头', async () => {
    const { workingTree, transport, sync } = setup();
    transport.pages = [{ head: 'c2', more: false, remaining: 0, commits: [] }];
    expect(await sync.pull({ ref: 'tasks/x', afterCommitId: 'c2' })).toEqual({ ok: true, head: 'c2', imported: 0 });
    expect(transport.downloads[0].limit).toBe(100);
    expect(workingTree.imports).toHaveLength(0);
  });

  it('本机拒绝导入（如工作树有未提交改动）：停在那一页，带回导入的结果', async () => {
    const { workingTree, transport, sync } = setup();
    workingTree.importResult = () => ({ ok: false, reason: 'dirty_working_tree' });
    transport.pages = [{ head: 'c1', more: false, remaining: 1, commits: chainOf('root', alice, 1, 'c') }];
    expect(await sync.pull({ ref: 'tasks/x', afterCommitId: 'root' })).toEqual({
      ok: false,
      reason: 'import_rejected',
      rejection: { ok: false, reason: 'dirty_working_tree' },
      head: 'root',
      imported: 0
    });
  });
});

describe('TeamCommitSync：状态流', () => {
  it('推送与拉取排队执行；状态流交出进行中、上一次的结果与错误', async () => {
    const { workingTree, transport, sync } = setup();
    const seen: TeamCommitSyncState['status'][] = [];
    const subscription = sync.state$.subscribe(state => seen.push(state.status));
    workingTree.exported = chainOf('c2', alice, 1, 'a');
    transport.pages = [{ head: 'a1', more: false, remaining: 0, commits: [] }];
    const pushed = sync.push({ ref: 'tasks/x', expectedHead: 'c2' });
    const pulled = sync.pull({ ref: 'tasks/x', afterCommitId: 'a1' });
    const failing = sync.pull({ ref: 'tasks/y', afterCommitId: null }).catch((caught: unknown) => caught);
    await Promise.all([pushed, pulled, failing]);
    subscription.unsubscribe();
    expect(seen).toEqual(['idle', 'pushing', 'idle', 'pulling', 'idle', 'pulling', 'idle']);
    expect(sync.snapshot).toMatchObject({
      status: 'idle',
      lastPush: { ok: true, head: 'a1' },
      lastPull: { ok: true, head: 'a1', imported: 0 }
    });
    expect(sync.snapshot.error).toBeInstanceOf(Error);
  });
});
