import { TeamCommitClient, TeamCommitError } from '@aiao/rx-plugin-team';
import { describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError } from '../model.js';
import { CommitDownloads } from './commit-download.js';
import { localCopyOf } from './local-copy-repair.js';

/**
 * 从平台的提交交换下载（ADMIN-US-290 阶段 E2）：平台客户端是真的，只替换它用的 `supabase.rpc()`，断言送出的参数、交回的一页，
 * 以及平台的错误换成 Admin 今天的说法。
 */
const workspace = { teamId: 'team', appId: 'assets' };
const root = taskCommit({ id: 'v1', parent: 'v0', authorId: 'user', message: '一', changes: [] });
const page = { head: 'v2', more: true, remaining: 2, commits: [root] };

/** 平台客户端的下载接到给定的 rpc 结果上。 */
function downloads(result: { data: unknown; error: { message: string; code: string } | null }) {
  const rpc = vi.fn(async () => result);
  const client = new TeamCommitClient({ supabase: { rpc } as never, url: '/collaboration' });
  return { rpc, client: new CommitDownloads(() => client) };
}

describe('从平台的提交交换下载一页（ADMIN-US-290 阶段 E2）', () => {
  it('主干读引用 shared、任务分支读 tasks/<标识>，只送一个已知提交；从头开始时送 null', async () => {
    const { rpc, client } = downloads({ data: page, error: null });
    await client.page(workspace, { branch: 'shared' }, null);
    await client.page(workspace, { taskId: 't' }, 'v0');
    const sent = { p_team_id: 'team', p_app_id: 'assets', p_limit: 100 };
    expect(rpc.mock.calls).toEqual([
      ['rx_team_commit_page', { ...sent, p_ref: 'shared', p_after: null }],
      ['rx_team_commit_page', { ...sent, p_ref: 'tasks/t', p_after: 'v0' }]
    ]);
  });

  it('提交经平台严格解析（时间还原成 Date），剩余数与压缩合并原样带上', async () => {
    const squash = { commitId: 'v1', pullId: 'pr', candidateId: 'c1', sourceRef: 'tasks/t', sourceHead: 's1' };
    const { client } = downloads({ data: { ...page, squashes: [squash] }, error: null });
    const found = await client.page(workspace, { branch: 'shared' }, 'v0');
    expect(found).toMatchObject({ head: 'v2', more: true, remaining: 2, squashes: [squash] });
    expect(found.commits.map(commit => [commit.commitId, commit.createdAt instanceof Date])).toEqual([['v1', true]]);
  });

  it('已知提交不在这条分支的第一父链上：按本机副本需要重新载入报出，写明是哪个提交；主干与任务分支相同', async () => {
    const { client, rpc } = downloads({ data: null, error: { message: 'ancestry', code: 'P0001' } });
    for (const branch of [{ branch: 'shared' }, { taskId: 't' }] as const) {
      const error: unknown = await client.page(workspace, branch, 'gone').catch((failure: unknown) => failure);
      expect(error).toMatchObject({ code: 'local-copy', message: '本机副本与云端对不上，需要重新载入' });
      expect(localCopyOf(error)).toEqual({
        subkind: 'reload',
        cause: 'ancestry',
        branchId: null,
        commitId: 'gone',
        entryCount: null
      });
    }
    // 不改从头再读一遍
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('不是可读成员（平台交回 null）按没有操作权限拒绝；分支不存在（头为 null）按不存在拒绝', async () => {
    await expect(
      downloads({ data: null, error: null }).client.page(workspace, { branch: 'shared' }, null)
    ).rejects.toMatchObject({ code: 'forbidden', message: '当前用户没有操作权限' });
    const missing = { head: null, more: false, remaining: 0, commits: [] };
    await expect(
      downloads({ data: missing, error: null }).client.page(workspace, { taskId: 't' }, null)
    ).rejects.toMatchObject({ code: 'not_found', message: '分支不存在' });
  });

  it('会话失效（JWT 错误，或令牌没了退回匿名、没有执行权限）按重新登录报出，其余读取失败按暂不可用', async () => {
    const failing = (code: string) =>
      downloads({ data: null, error: { message: 'x', code } }).client.page(workspace, { branch: 'shared' }, null);
    for (const code of ['PGRST301', 'PGRST302', 'PGRST303', '42501'])
      await expect(failing(code), code).rejects.toMatchObject({
        code: 'unauthenticated',
        message: '会话已失效，请重新登录'
      });
    for (const code of ['', '57014', 'P0001'])
      await expect(failing(code), code).rejects.toMatchObject({
        code: 'unavailable',
        message: '读取工作台数据失败，请稍后重试'
      });
  });

  it('记录格式不对时平台的错误原样抛出，不当成暂不可用；不是平台给出的失败原样抛出', async () => {
    const malformed = downloads({ data: { ...page, commits: [{ commitId: 'v1' }] }, error: null }).client;
    await expect(malformed.page(workspace, { branch: 'shared' }, null)).rejects.toBeInstanceOf(TeamCommitError);
    const unconfigured = new CommitDownloads(() => {
      throw new CollaborationError('configuration', '认证未配置');
    });
    await expect(unconfigured.page(workspace, { branch: 'shared' }, null)).rejects.toMatchObject({
      code: 'configuration'
    });
  });
});
