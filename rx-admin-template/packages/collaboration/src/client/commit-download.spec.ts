import { TeamCommitError } from '@aiao/rx-plugin-team';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError } from '../model.js';
import { supabaseReadSource } from '../read-source.js';
import { CommitDownloads, downloadClient } from './commit-download.js';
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
  const client = downloadClient({ rpc } as never, '/collaboration-api');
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

  /**
   * 真实的 supabase-js 接到网关的一个回答上：下载的失败，以及同一个回答下其余读取（`supabaseReadSource()`）的失败。错误体的形状由
   * supabase-js 决定（不是 JSON 的响应体、网关自己的 JSON 都没有错误码），替身写不出这些形状。
   */
  async function failures(answer: () => Response) {
    const auth = createClient('https://project.supabase.test', 'public-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async () => answer() }
    });
    const caught = (error: unknown) => error;
    const downloading = new CommitDownloads(() => downloadClient(auth, '/collaboration-api'));
    return {
      download: await downloading.page(workspace, { branch: 'shared' }, null).catch(caught),
      read: await supabaseReadSource(auth).call('rx_team_commit_page', {}).catch(caught)
    };
  }
  const html = '<html><body><h1>502 Bad Gateway</h1></body></html>';
  const answered = (status: number, body: unknown) => () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

  it.each([
    ['502 的 HTML 页', answered(502, html)],
    ['504 的 JSON，没有错误码', answered(504, { message: 'The upstream server is timing out' })],
    ['503，响应体为空', answered(503, '')],
    ['200 的 HTML 页（代理或登录页）', answered(200, html)],
    ['500，语句超时', answered(500, { code: '57014', message: 'canceling statement due to statement timeout' })],
    ['400，不认识的 P0001', answered(400, { code: 'P0001', message: 'trunk_inconsistent' })],
    [
      '403，登录用户没有执行权限（部署漏了授权）',
      answered(403, { code: '42501', message: 'permission denied for function rx_team_commit_page' })
    ],
    [
      '没有收到响应',
      () => {
        throw new TypeError('Failed to fetch');
      }
    ]
  ])('读不到：%s，按暂不可用报出，与其余读取同一句，网关的原文不进提示', async (_name, answer) => {
    const { download, read } = await failures(answer);
    expect(download).toBeInstanceOf(CollaborationError);
    expect(download).toMatchObject({ code: 'unavailable', message: '读取工作台数据失败，请稍后重试' });
    expect(download).toEqual(read);
  });

  it.each([
    ['401，没有错误码（网关回绝）', answered(401, { message: 'Unauthorized' })],
    ['401 的 HTML 页', answered(401, html)],
    ['401，令牌没了退回匿名、没有执行权限', answered(401, { code: '42501', message: 'permission denied' })],
    ['401，JWT 过期', answered(401, { code: 'PGRST301', message: 'JWT expired' })],
    ['JWT 的声明不对（状态不是 401）', answered(400, { code: 'PGRST303', message: 'JWT claims invalid' })]
  ])('会话失效：%s，按重新登录报出，与其余读取同一句', async (_name, answer) => {
    const { download, read } = await failures(answer);
    expect(download).toBeInstanceOf(CollaborationError);
    expect(download).toMatchObject({ code: 'unauthenticated', message: '会话已失效，请重新登录' });
    expect(download).toEqual(read);
  });

  it('下载函数拒绝已知提交（真实响应 400、P0001、ancestry）：仍按本机副本需要重新载入报出，不当成暂不可用', async () => {
    const { download } = await failures(answered(400, { code: 'P0001', message: 'ancestry' }));
    expect(localCopyOf(download)).toMatchObject({ subkind: 'reload', cause: 'ancestry' });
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
