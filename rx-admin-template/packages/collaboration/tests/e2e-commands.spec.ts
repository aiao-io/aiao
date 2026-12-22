import type { Page, Request, Route } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { exchangeRows } from '../e2e/support/api.js';
import {
  commandRoutes,
  commandTypeIn,
  commandTypeOf,
  downloadKnown,
  downloadRoutes,
  fulfillCommandError,
  isCollaborationWrite,
  isDownload,
  receiptRoutes,
  rewriteDownloadLimit,
  uploadBodyOf,
  type CommandErrorCode
} from '../e2e/support/commands.js';
import { adminRefusal, extensionAdminCodes } from '../src/server/team-errors.js';

/**
 * 全栈用例的命令支持层（`e2e/support/commands.ts`，ADMIN-US-290 阶段 E2，D-49 第 3 项，待产品负责人确认）：客户端改发平台的团队路由
 * （`/collaboration-api/teams/…`）前后，用例拦截、记录与注入失败的写法是同一套。这里核对两种地址都认得、读取不算命令、两种请求体读出同样的
 * 命令类型与上传内容、注入的失败在两种地址上各是那一侧服务端的形状。
 */
const origin = 'http://127.0.0.1:4200';
const adminCommands = `${origin}/collaboration-api/workspaces/team-1/app-1/commands`;
const platform = (path: string) => `${origin}/collaboration-api/teams/team-1/apps/app-1/${path}`;
const rpcUrl = (fn: string) => `http://127.0.0.1:54321/rest/v1/rpc/${fn}`;

/** 平台的写路由：命令入口收 POST 的全部地址（`packages/rx-plugin-team/src/server/commit-handler.ts`）。 */
const platformWrites = [
  'commits',
  'pulls',
  'pulls/submit',
  'pulls/merge-branch',
  'pulls/pr-1/candidates',
  'pulls/pr-1/reviews',
  'pulls/pr-1/merge',
  'pulls/pr-1/close',
  'pulls/pr-1/reopen',
  'pulls/pr-1/approve-merge',
  'pulls/pr-1/auto-merge',
  'pulls/pr-1/edit',
  'pulls/pr-1/draft',
  'pulls/pr-1/retarget',
  'pulls/pr-1/transition',
  'workbench/policy',
  'workbench/schema'
];
/** 只收 GET、不与写路由同址的读取：发命令之前的预读、合并预览的分页、回执、列表与审计。 */
const platformReads = [
  'pulls/pr-1',
  'pulls/pr-1/candidates/candidate-1',
  'pulls/pr-1/candidates/candidate-1?cursor=c&limit=50',
  'pull-page?state=open',
  'inbox',
  'audit?kind=commit',
  'workbench',
  'receipts/commits/op-1',
  'receipts/pulls/op-1'
];

const request = (url: string, body: unknown = null, method = 'POST') =>
  ({ url: () => url, method: () => method, postDataJSON: () => body }) as unknown as Request;

interface Fulfilled {
  status: number;
  contentType: string;
  headers: Record<string, string>;
  body: string;
}
/** 记下 `fulfill` 与 `continue` 收到的参数的假路由。 */
function route(url: string, body: unknown = null) {
  const answers: Fulfilled[] = [];
  const sent: { postData: string }[] = [];
  const fake = {
    request: () => request(url, body),
    fulfill: async (options: Fulfilled) => void answers.push(options),
    continue: async (options: { postData: string }) => void sent.push(options)
  } as unknown as Route;
  return {
    route: fake,
    fulfilled: () => ({ ...answers[0]!, body: JSON.parse(answers[0]!.body) as Record<string, unknown> }),
    continued: () => JSON.parse(sent[0]!.postData) as Record<string, unknown>
  };
}

describe('命令的地址（e2e 支持层）', () => {
  it.each([adminCommands, ...platformWrites.map(platform)])('%s：POST 是命令', url => {
    expect(commandRoutes.test(url)).toBe(true);
    expect(isCollaborationWrite(request(url))).toBe(true);
    expect(isCollaborationWrite(request(url, null, 'GET'))).toBe(false);
  });

  it.each([
    ...platformReads.map(platform),
    `${origin}/collaboration-api/workspaces/team-1/app-1/health`,
    `${origin}/commands`,
    rpcUrl('rx_team_invite')
  ])('%s：不是命令，拦截与计数都不碰它', url => {
    expect(commandRoutes.test(url)).toBe(false);
    expect(isCollaborationWrite(request(url))).toBe(false);
  });
});

describe('命令类型与上传内容（e2e 支持层）', () => {
  it('旧入口按请求体的 type；平台路由按 meta.admin.type；没带 meta 的上传按地址', () => {
    expect(commandTypeOf(request(adminCommands, { type: 'merge_branch', operationId: 'op' }))).toBe('merge_branch');
    expect(commandTypeOf(request(adminCommands, { type: 'upload', operationId: 'op' }))).toBe('upload');
    const submit = { operationId: 'op', meta: { admin: { type: 'submit', fingerprint: 'f' } } };
    expect(commandTypeOf(request(platform('pulls/submit'), submit))).toBe('submit');
    expect(commandTypeOf(request(platform('pulls/pr-1/transition'), { meta: { admin: { type: 'pr' } } }))).toBe('pr');
    expect(commandTypeOf(request(platform('commits'), { operationId: 'op', meta: { register: {} } }))).toBe('upload');
    expect(commandTypeOf(request(platform('commits'), { operationId: 'op' }))).toBe('upload');
  });

  it('不是命令的请求、没有请求体与没有写明类型的命令：没有类型', () => {
    expect(commandTypeOf(request(platform('pulls/pr-1'), null, 'GET'))).toBeUndefined();
    expect(commandTypeOf(request(rpcUrl('rx_team_invite'), { type: 'upload' }))).toBeUndefined();
    expect(commandTypeOf(request(adminCommands))).toBeUndefined();
    expect(commandTypeOf(request(platform('pulls'), { operationId: 'op' }))).toBeUndefined();
  });

  it('只有地址与请求体时（请求记录）给出同样的类型', () => {
    expect(commandTypeIn(adminCommands, { type: 'comment' })).toBe('comment');
    expect(commandTypeIn(platform('commits'), {})).toBe('upload');
    expect(commandTypeIn(rpcUrl('admin_shared_records'), { type: 'comment' })).toBeUndefined();
  });

  it('两种上传读出同样的幂等键与版本标识', () => {
    const commits = [{ commitId: 'c1', units: [] }, { commitId: 'c2' }];
    const expected = { operationId: 'op', commits: [{ commitId: 'c1' }, { commitId: 'c2' }] };
    const old = { type: 'upload', operationId: 'op', taskId: 't', expectedHead: 'h', commits };
    expect(uploadBodyOf(request(adminCommands, old))).toEqual(expected);
    const current = {
      operationId: 'op',
      ref: 'tasks/t',
      expectedHead: 'h',
      commits,
      meta: { admin: { type: 'upload' } }
    };
    expect(uploadBodyOf(request(platform('commits'), current))).toEqual(expected);
  });

  it('不是上传的命令：报错，不当成空的上传', () => {
    expect(() => uploadBodyOf(request(adminCommands, { type: 'submit', operationId: 'op' }))).toThrow('不是上传命令');
  });
});

describe('注入的失败（e2e 支持层）', () => {
  const failure = (error: CommandErrorCode) => ({ error, message: '说明', details: { remoteHead: 'h' } });

  it.each([
    ['stale', 409],
    ['forbidden', 403],
    ['unauthenticated', 401],
    ['unavailable', 503],
    ['internal', 500]
  ] as const)('旧入口的 %s：Admin 的错误形状，状态 %i', async (error, status) => {
    const target = route(adminCommands);
    await fulfillCommandError(target.route, failure(error));
    expect(target.fulfilled()).toMatchObject({ status, contentType: 'application/json', body: failure(error) });
    expect(target.fulfilled().body).toEqual(failure(error));
  });

  it.each(extensionAdminCodes)('平台路由的 %s：与 Admin 扩展的拒绝同一个错误码、说明与详情', async code => {
    const target = route(platform('commits'));
    await fulfillCommandError(target.route, failure(code));
    const refusal = adminRefusal(code, '说明', { remoteHead: 'h' });
    expect(target.fulfilled().body).toEqual({
      error: refusal.code,
      message: refusal.message,
      details: refusal.details
    });
  });

  // 平台命令入口的状态表（commit-handler.ts 的 statusOf）
  it.each([
    ['stale', 409],
    ['checks', 409],
    ['forbidden', 403],
    ['invalid', 400],
    ['not_found', 404],
    ['limit', 413]
  ] as const)('平台路由的 %s：平台的状态 %i', async (error, status) => {
    const target = route(platform('pulls/submit'));
    await fulfillCommandError(target.route, failure(error));
    expect(target.fulfilled()).toMatchObject({ status, contentType: 'application/json' });
  });

  it.each([
    ['unauthenticated', 401],
    ['unavailable', 503],
    ['internal', 500]
  ] as const)('平台路由的 %s：两边同名，不加 ext: 前缀，状态 %i', async (error, status) => {
    const target = route(platform('commits'));
    await fulfillCommandError(target.route, failure(error));
    expect(target.fulfilled().status).toBe(status);
    expect(target.fulfilled().body).toEqual(failure(error));
  });

  it.each([adminCommands, platform('commits')])('%s：只有 unavailable 带 Retry-After；不给详情即空对象', async url => {
    const unavailable = route(url);
    await fulfillCommandError(unavailable.route, { error: 'unavailable', message: '说明' });
    expect(unavailable.fulfilled().headers).toEqual({ 'Retry-After': '1' });
    expect(unavailable.fulfilled().body['details']).toEqual({});
    const internal = route(url);
    await fulfillCommandError(internal.route, { error: 'internal', message: '说明' });
    expect(internal.fulfilled().headers).toEqual({});
  });
});

describe('回执与版本下载（e2e 支持层）', () => {
  it.each([
    'http://127.0.0.1:54321/rest/v1/admin_receipts?operation_id=eq.op&select=result',
    platform('receipts/commits/op-1'),
    platform('receipts/pulls/op-1')
  ])('%s：是回执查询', url => expect(receiptRoutes.test(url)).toBe(true));

  it.each([adminCommands, platform('commits'), platform('pulls/pr-1'), rpcUrl('rx_team_commit_page')])(
    '%s：不是回执查询',
    url => expect(receiptRoutes.test(url)).toBe(false)
  );

  it.each(['admin_commit_exchange', 'rx_team_commit_page'])('%s：是版本下载', fn => {
    expect(downloadRoutes.test(rpcUrl(fn))).toBe(true);
    expect(isDownload(request(rpcUrl(fn)))).toBe(true);
  });

  it.each([rpcUrl('admin_commit_history'), rpcUrl('rx_team_commit_page_of'), platform('commits'), adminCommands])(
    '%s：不是版本下载',
    url => {
      expect(downloadRoutes.test(url)).toBe(false);
      expect(isDownload(request(url))).toBe(false);
    }
  );

  it('改写每页的版本数：只换 p_limit，其余参数原样', async () => {
    const old = route(rpcUrl('admin_commit_exchange'), { p_ref: 'shared', p_known: ['a'], p_limit: 200 });
    await rewriteDownloadLimit(old.route, 1);
    expect(old.continued()).toEqual({ p_ref: 'shared', p_known: ['a'], p_limit: 1 });
    const current = route(rpcUrl('rx_team_commit_page'), { p_ref: 'shared', p_after: 'a', p_limit: 100 });
    await rewriteDownloadLimit(current.route, 1);
    expect(current.continued()).toEqual({ p_ref: 'shared', p_after: 'a', p_limit: 1 });
  });

  it('下载从哪些已知版本接着读：p_known 原样，p_after 是一个版本或没有', () => {
    expect(downloadKnown(request(rpcUrl('admin_commit_exchange'), { p_known: [] }))).toEqual([]);
    expect(downloadKnown(request(rpcUrl('admin_commit_exchange'), { p_known: ['a', 'b'] }))).toEqual(['a', 'b']);
    expect(downloadKnown(request(rpcUrl('rx_team_commit_page'), { p_after: null }))).toEqual([]);
    expect(downloadKnown(request(rpcUrl('rx_team_commit_page'), { p_after: 'a' }))).toEqual(['a']);
  });

  it('绕过界面读一页版本：调平台的读取函数，状态与正文原样（读不到的账号得到 NULL）', async () => {
    const calls: unknown[] = [];
    const evaluate = async (...[, args]: unknown[]) => {
      calls.push(args);
      return { status: 200, text: 'null' };
    };
    const page = { evaluate } as unknown as Page;
    const stack = { supabaseUrl: 'http://127.0.0.1:54321', supabaseKey: 'key' };
    const workspace = { teamId: 'team-1', appId: 'app-1' };
    const reply = await exchangeRows(page, stack, workspace, { ref: 'shared', after: 'root', limit: 100 });
    expect(reply).toEqual({ status: 200, body: null });
    expect(calls).toEqual([
      {
        url: 'http://127.0.0.1:54321',
        key: 'key',
        fn: 'rx_team_commit_page',
        args: { p_team_id: 'team-1', p_app_id: 'app-1', p_ref: 'shared', p_after: 'root', p_limit: 100 }
      }
    ]);
  });
});
