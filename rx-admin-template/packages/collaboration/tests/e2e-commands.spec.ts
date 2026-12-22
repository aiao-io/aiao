import type { TeamMergePolicy, TeamPullView } from '@aiao/rx-plugin-team';
import type { APIRequestContext, Page, Request, Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, exchangeRows } from '../e2e/support/api.js';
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
import { teamCall, tokenCaller, type TeamCaller } from '../e2e/support/team-commands.js';
import { taskCommit } from '../src/commit.testing.js';
import { candidateSummary, locatedIssues } from '../src/derive.js';
import { type Command, type Identity, type QuotaSettings, type Records, type Stage } from '../src/model.js';
import { rolePresets } from '../src/roles.js';
import { assetSchema, diffAssets } from '../src/schema.testing.js';
import { commitStoreOf, directPolicy, headOf, loadedState, reviewPolicy } from '../src/server/admin-desk.testing.js';
import { Labels, relabel } from '../src/server/command-golden.testing.js';
import { commandHandler } from '../src/server/handler.js';
import { MemoryWorkspace, seedMember } from '../src/server/memory.testing.js';
import { defaultQuota } from '../src/server/quota.js';
import { adminKey } from '../src/server/team-app-store.js';
import { adminEntry } from '../src/server/team-entry.testing.js';
import { adminRefusal, extensionAdminCodes } from '../src/server/team-errors.js';
import { completeResult } from '../src/server/team-finish.testing.js';
import { deskMembers, deskPartition, trunkRef } from '../src/server/team-server.testing.js';
import { teamCommandTypes } from '../src/team-commands/families.js';
import { requestFingerprint, taskRef } from '../src/team-commands/request.js';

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

  it('rx_team_commit_page：是版本下载', () => {
    expect(downloadRoutes.test(rpcUrl('rx_team_commit_page'))).toBe(true);
    expect(isDownload(request(rpcUrl('rx_team_commit_page')))).toBe(true);
  });

  it.each([rpcUrl('admin_commit_history'), rpcUrl('rx_team_commit_page_of'), platform('commits'), adminCommands])(
    '%s：不是版本下载',
    url => {
      expect(downloadRoutes.test(url)).toBe(false);
      expect(isDownload(request(url))).toBe(false);
    }
  );

  it('改写每页的版本数：只换 p_limit，其余参数原样', async () => {
    const page = route(rpcUrl('rx_team_commit_page'), { p_ref: 'shared', p_after: 'a', p_limit: 100 });
    await rewriteDownloadLimit(page.route, 1);
    expect(page.continued()).toEqual({ p_ref: 'shared', p_after: 'a', p_limit: 1 });
  });

  it('下载从哪个已知版本接着读：p_after 是一个版本，或没有', () => {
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

// ———————————————————————————————————— 走平台的命令（teamCall） ————————————————————————————————————

const { owner, colleague, reviewer, second, merger, admin } = deskMembers;
/** 不是成员的账号。 */
const stranger = 'u-stranger';
/** 只读成员。 */
const viewer = 'u-viewer';
const base = '/collaboration-api';
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });

type Reply = Awaited<ReturnType<typeof teamCall>>;
type Sent = Record<string, unknown>;
/**
 * 旧的命令入口（Admin 自己的引擎，ADMIN-US-290 阶段 E2 的 E2-10 起不再执行走平台的命令）对下面每个用例依次发出的命令的回答：用例的全名到状态与
 * 正文，标识与时刻换成占位（{@link placeholders}）。在 f3e76ca4 上经旧入口录下一次，此后不再重录：它是走平台的命令与旧入口回答相同的依据，
 * 有意的差异要在用例里写明。
 */
const recorded = JSON.parse(readFileSync(new URL('./e2e-commands.recorded.json', import.meta.url), 'utf8')) as Record<
  string,
  Reply[]
>;
/** 同一段历史的一边：旧的命令入口，或平台的命令入口。 */
interface Side {
  /** 发一条命令，交回状态与正文，服务端生成的标识与时刻换成占位 */
  send(userId: string, command: Sent, operationId: string): Promise<Reply>;
  /** 主干或一条分支此刻的头；还没有这条分支为 null */
  head(ref: string): string | null;
  /** 一条变更请求当前的合并预览与它的两个版本 */
  preview(prId: string): Promise<{ candidateId: string; expectedSource: string; expectedTarget: string }>;
}
/** 换成占位：各边服务端生成的标识按出现的先后编号，两边因此同名。 */
function placeholders(root: string) {
  const labels = new Labels();
  labels.set(root, '<root>');
  const generated = (value: unknown): void => {
    if (typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(value)) labels.next('id', value);
    if (value === null || typeof value !== 'object') return;
    for (const [, item] of Object.entries(value).sort(([a], [b]) => (a < b ? -1 : Number(a > b)))) generated(item);
  };
  return ({ status, body }: Reply): Reply => {
    generated(body);
    return { status, body: relabel(body, labels, new Set()) as Sent };
  };
}

/** 旧的命令入口：同一个处理函数，后面是内存工作台的引擎。 */
function oldEntry(policy: TeamMergePolicy, quota: QuotaSettings): { side: Side; engine: MemoryWorkspace } {
  const env = () => ({ now: Date.now(), id: () => randomUUID() });
  const { teamId, appId } = deskPartition;
  const seed = { teamId, appId, name: '资产', bootstrapKey: 'seed', admin: person(admin), schema: assetSchema };
  const engine = MemoryWorkspace.create(seed, env(), { quota });
  engine.state.policy = { version: 1, stages: structuredClone(policy.stages) as Stage[] };
  for (const id of [owner, colleague]) seedMember(engine.state, person(id), rolePresets.editor);
  for (const id of [reviewer, second]) seedMember(engine.state, person(id), rolePresets.reviewer);
  seedMember(engine.state, person(merger), rolePresets.merger);
  seedMember(engine.state, person(viewer), rolePresets.viewer);
  const handler = commandHandler({
    repository: { operation: (user, _team, _app, command) => engine.run(user, command, env()) },
    identities: { verify: async token => person(token) },
    origins: [],
    publicConfig: { supabaseUrl: 'http://localhost', supabaseKey: 'anon', quota: defaultQuota },
    onError: error => void console.error(error)
  });
  const named = placeholders(engine.state.root);
  const side: Side = {
    send: async (userId, command, operationId) => {
      const response = await handler(
        new Request(`http://localhost${base}/workspaces/${teamId}/${appId}/commands`, {
          method: 'POST',
          headers: { authorization: `Bearer ${userId}`, 'content-type': 'application/json' },
          body: JSON.stringify({ ...command, operationId })
        })
      );
      return named({ status: response.status, body: (await response.json()) as Sent });
    },
    head: ref =>
      ref === trunkRef ? engine.state.head : (engine.state.tasks[ref.slice('tasks/'.length)]?.head ?? null),
    preview: async prId => {
      const { id, source, target } = engine.state.candidates[engine.state.prs[prId].candidateId!];
      return { candidateId: id, expectedSource: source, expectedTarget: target };
    }
  };
  return { side, engine };
}

/** 发到平台的一次请求。 */
interface Posted {
  readonly method: string;
  readonly path: string;
  readonly body: string | null;
}
/** 平台的命令入口，经 {@link teamCall} 发；只读投影的几样从内存里照同样的规则读出来。 */
async function platformEntry(policy: TeamMergePolicy, quota: QuotaSettings = defaultQuota) {
  const entry = await adminEntry({ policy, quota });
  const { desk, root, state } = entry;
  desk.database.member(deskPartition.teamId, viewer, rolePresets.viewer);
  const { email } = person(viewer);
  const permissions = [...rolePresets.viewer];
  state().members[adminKey(deskPartition, viewer)] = { id: viewer, email, permissions, generation: 1, active: true };
  const posted: Posted[] = [];
  /** 换掉下一次请求的回答。 */
  const answers: ((deliver: () => Promise<Response>) => Promise<Response>)[] = [];
  const prefix = `${base}/teams/${deskPartition.teamId}/apps/${deskPartition.appId}/`;
  /** 只读投影只给成员看。 */
  const visible = <T>(userId: string, value: T): T | null =>
    Object.hasOwn(state().members, adminKey(deskPartition, userId)) ? value : null;
  const callerOf = (userId: string): TeamCaller => ({
    userId,
    base,
    fetcher: async (input, init) => {
      const url = String(input);
      expect(url.startsWith(prefix), url).toBe(true);
      posted.push({ method: init!.method!, path: url.slice(prefix.length), body: (init!.body as string) ?? null });
      const headers = new Headers(init!.headers);
      headers.set('authorization', `Bearer ${desk.server.tokenOf(userId)}`);
      const deliver = () => desk.server.fetch(url.replace(base, desk.server.url), { ...init, headers });
      const answer = init!.method === 'POST' ? answers.shift() : undefined;
      return answer === undefined ? deliver() : answer(deliver);
    },
    reads: {
      receipt: async () => {
        throw new Error('teamCall does not look up receipts');
      },
      refHead: async (_workspace, ref) => visible(userId, desk.head(ref)),
      pullRequest: async (_workspace, prId) => {
        const { prs } = await loadedState(desk, loader => loader.prs([prId]));
        return visible(userId, prs[prId] ?? null);
      },
      candidateSummary: async (_workspace, id) =>
        candidateSummary((await loadedState(desk, loader => loader.candidates([id]))).candidates[id]),
      reviewBranch: async (_workspace, taskId) => {
        const { tasks } = await loadedState(desk, loader => loader.task(taskId, 'none'));
        const { ownerId, pastOwners, versionAuthors } = tasks[taskId];
        return { ownerId, pastOwners, versionAuthors };
      },
      issueRecords: async (_workspace, source, ids, unique = []) => {
        const shared = { head: headOf(desk, trunkRef), root };
        const query = { schema: assetSchema, ids, unique };
        return { schema: assetSchema, ...(await locatedIssues(await commitStoreOf(desk), shared, source, query)) };
      }
    }
  });
  const audit = () => state().audit[adminKey(deskPartition)] ?? [];
  const named = placeholders(root);
  const side: Side = {
    send: async (userId, command, operationId) => {
      const before = audit().length;
      const { status, body } = await teamCall(callerOf(userId), deskPartition, { ...command, operationId });
      // 平台的结果里主干保护只留修订号，全文在这条命令的审计里：补上再比，另外的差异都看得见
      const written = audit().slice(before);
      const complete = status === 200 && written.length > 0;
      return named({
        status,
        body:
          complete ?
            completeResult(
              body,
              written.map(({ event }) => event)
            )
          : body
      });
    },
    head: ref => desk.head(ref),
    preview: async prId => {
      const { candidate } = await desk.get<TeamPullView>(admin, `pulls/${prId}`);
      return {
        candidateId: candidate!.candidateId,
        expectedSource: candidate!.source,
        expectedTarget: candidate!.target
      };
    }
  };
  return { ...entry, side, callerOf, posted, answers, posts: () => posted.filter(({ method }) => method === 'POST') };
}

/** 一条命令：各边的版本标识不同，按那一边此刻的状态写。 */
type Written = (side: Side) => Sent | Promise<Sent>;
/** 两边同一段历史：同样的人发同样的命令，状态与正文都要相同。 */
async function twins(policy: TeamMergePolicy = reviewPolicy, quota: QuotaSettings = defaultQuota) {
  const old = oldEntry(policy, quota);
  const now = await platformEntry(policy, quota);
  unread = [...(recorded[expect.getState().currentTestName!] ?? [])];
  /** 发一次，与录下的那一份比对；`operationId` 不给时每次新的。 */
  const both = async (userId: string, written: Written, operationId = randomUUID()): Promise<Reply> => {
    const expected = nextRecorded();
    expect(await old.side.send(userId, await written(old.side), operationId)).toEqual(expected);
    const received = await now.side.send(userId, await written(now.side), operationId);
    expect(received).toEqual(expected);
    return received;
  };
  /** 铺垫：两边都要成功。 */
  const done = async (userId: string, written: Written): Promise<Sent> => {
    const { status, body } = await both(userId, written);
    expect(status, JSON.stringify(body)).toBe(200);
    return body;
  };
  return { old, now, both, done };
}
type Twins = Awaited<ReturnType<typeof twins>>;

/** 当前用例里还没用到的录下的回答；用例结束时要正好用完。 */
let unread: Reply[] = [];
function nextRecorded(): Reply {
  const reply = unread.shift();
  if (reply === undefined) throw new Error('no recorded reply of the old command entry is left for this test');
  return reply;
}

let versions = 0;
/** 用例里推送的版本从 101 起编号，与单独跑哪几条、先后无关；收集用例时写下的（下面的表）在这之前。 */
beforeEach(() => {
  versions = 100;
});
/** 推送：分支还没有时登记它，起点是主干头；`before` 与 `after` 是分支头与新版本的内容。两边的版本标识相同。 */
function push(userId: string, branch: string, before: Records, after: Records): Written {
  const id = `${branch}-v${++versions}`;
  return side => {
    const head = side.head(taskRef(branch));
    const parent = head ?? side.head(trunkRef)!;
    return {
      type: 'upload',
      taskId: branch,
      expectedHead: parent,
      commits: [taskCommit({ id, parent, authorId: userId, message: branch, changes: diffAssets(before, after) })],
      register: head === null ? { name: branch, base: parent } : null
    };
  };
}
/** 写明版本标识、作者、父版本与登记信息的上传：绕过界面的用例这样发，内容是一条新的分类。 */
const uploading =
  (
    taskId: string,
    from: (side: Side) => string,
    {
      id = `${taskId}-v${++versions}`,
      author = owner,
      register = false
    }: { id?: string; author?: string; register?: boolean }
  ): Written =>
  side => {
    const parent = from(side);
    const changes = diffAssets({}, { z1: category('别处') });
    const commits = [taskCommit({ id, parent, authorId: author, message: '别处', changes })];
    return {
      type: 'upload',
      taskId,
      expectedHead: parent,
      commits,
      register: register ? { name: taskId, base: parent } : null
    };
  };
const trunkHead = (side: Side): string => side.head(trunkRef)!;
const headA = (side: Side): string => side.head(taskRef('a'))!;
const described = (branch: string) => ({ taskId: branch, title: branch, description: '说明' });
const submit =
  (branch: string): Written =>
  side => ({
    type: 'submit',
    id: `pr-${branch}`,
    ...described(branch),
    expectedSource: side.head(taskRef(branch))
  });
const mergeBranch =
  (branch: string): Written =>
  side => ({ type: 'merge_branch', ...described(branch), expectedSource: side.head(taskRef(branch)) });
const review =
  (decision: 'approve' | 'request_changes', expectedRevision = 0): Written =>
  async side => {
    const { candidateId, expectedSource } = await side.preview('pr-a');
    return { type: 'review', prId: 'pr-a', candidateId, expectedSource, decision, reason: '看过了', expectedRevision };
  };
/** 没有带预览的批准：应用不会发，绕过界面的用例会。 */
const blindApproval =
  (changed: Sent = {}): Written =>
  async side => ({ ...(await review('approve')(side)), candidateId: null, ...changed });
const merge: Written = async side => ({ type: 'merge', prId: 'pr-a', ...(await side.preview('pr-a')) });
const approveMerge =
  (branch: string): Written =>
  async side => ({
    type: 'approve_merge',
    prId: `pr-${branch}`,
    ...(await side.preview(`pr-${branch}`)),
    reason: '',
    expectedRevision: 0
  });
const prState =
  (status: 'draft' | 'review' | 'closed', expectedRevision: number): Written =>
  () => ({ type: 'pr_state', prId: 'pr-a', status, expectedRevision });
const autoMerge =
  (enabled: boolean, expectedRevision: number): Written =>
  () => ({ type: 'auto_merge', prId: 'pr-a', enabled, expectedRevision });
const candidate =
  (resolutions: readonly Sent[], expectedRevision = 0): Written =>
  () => ({ type: 'candidate', prId: 'pr-a', expectedRevision, resolutions });

const category = (name: string, description = '说明') => ({ entity: 'AssetCategory', fields: { name, description } });
/** 两个有先后的审批阶段，各指定一人。 */
const stagedPolicy: TeamMergePolicy = {
  ...reviewPolicy,
  stages: [
    { id: 'first', name: '初审', minimum: 1, reviewers: [reviewer], after: [] },
    { id: 'second', name: '复核', minimum: 1, reviewers: [second], after: ['first'] }
  ]
};
const start: Records = { c1: category('电脑'), c2: category('配件') };

/** 送审一条干净的变更请求 `pr-a`。 */
async function submitted({ done }: Twins) {
  await done(owner, push(owner, 'a', {}, start));
  await done(owner, submit('a'));
}
/** 主干上有 {@link start}，`pr-a` 与主干在 `c1` 的说明上冲突；提交它的人有合并权，能批准别人的。 */
async function conflicted({ done }: Twins) {
  await done(owner, push(owner, 'seed', {}, start));
  await done(owner, submit('seed'));
  await done(merger, approveMerge('seed'));
  await done(owner, push(owner, 'a', start, { ...start, c1: category('电脑', '甲') }));
  await done(owner, push(owner, 'trunk', start, { ...start, c1: category('电脑', '乙') }));
  await done(owner, submit('trunk'));
  await done(merger, approveMerge('trunk'));
  await done(owner, submit('a'));
}
/** 经分支 `branch` 把主干从 `before` 改成 `after`。 */
async function landed({ done }: Twins, branch: string, before: Records, after: Records) {
  await done(owner, push(owner, branch, before, after));
  await done(owner, submit(branch));
  await done(merger, approveMerge(branch));
}
/** `pr-a` 把 {@link start} 改成 `mine` 送审时还没有冲突，主干随后才改成 `theirs`：两边的冲突不在存下的预览里。 */
async function conflictedLater(at: Twins, mine: Records, theirs: Records) {
  await landed(at, 'seed', {}, start);
  await at.done(owner, push(owner, 'a', start, mine));
  await at.done(owner, submit('a'));
  await landed(at, 'trunk', start, theirs);
}
/** {@link conflictedLater}，冲突在 `c1` 的说明上。 */
const describedLater = (at: Twins) =>
  conflictedLater(at, { ...start, c1: category('电脑', '甲') }, { ...start, c1: category('电脑', '乙') });

/** `pr-a` 与主干没有冲突，但有一条分类的名称是空白：合并后的检查不通过。 */
async function unchecked({ done }: Twins) {
  await done(owner, push(owner, 'a', {}, { ...start, d1: category('  ') }));
  await done(owner, submit('a'));
}
/** `a` 已合并进主干。 */
async function mergedAlready(at: Twins) {
  await submitted(at);
  await at.done(merger, approveMerge('a'));
}

afterEach(() => {
  vi.unstubAllGlobals();
  expect(unread.splice(0)).toEqual([]);
});

/**
 * 这里比的正文，平台一边已经从审计里补上了主干保护的全文（{@link platformEntry} 的 `send`）：`teamCall()` 交给用例的比命令入口少这几项，
 * 少的是哪几项由「交给用例的正文」一条钉住。
 */
describe('走平台的命令（e2e 支持层的 teamCall）：与命令入口交回的状态、正文相同', () => {
  /** 每种命令成功的一遍：铺垫，再是谁发的哪几条。 */
  const accepted: readonly {
    readonly type: string;
    readonly policy?: TeamMergePolicy;
    readonly run: (at: Twins) => Promise<void>;
  }[] = [
    {
      type: 'upload',
      run: async ({ done }) => {
        await submitted({ done } as Twins);
        const body = await done(owner, push(owner, 'a', start, { ...start, c1: category('电脑', '改过') }));
        expect(body).toMatchObject({ taskId: 'a', preview: { prId: 'pr-a', conflictCount: 0 } });
      }
    },
    {
      type: 'pr',
      run: async ({ done }) => {
        await done(owner, push(owner, 'a', {}, start));
        await done(owner, () => ({ type: 'pr', id: 'pr-a', ...described('a'), target: 'shared' }));
      }
    },
    {
      type: 'submit',
      run: async at => {
        await submitted(at);
        await at.done(owner, push(owner, 'b', {}, { b1: category('显示器') }));
        await at.done(owner, () => ({ type: 'pr', id: 'pr-b', ...described('b'), target: 'shared' }));
        // 送审一条草稿：原地转为待审核
        expect(await at.done(owner, submit('b'))).toMatchObject({ prId: 'pr-b', revision: 1 });
      }
    },
    {
      type: 'merge_branch',
      policy: directPolicy,
      run: async ({ done }) => {
        await done(merger, push(merger, 'a', {}, start));
        await done(merger, mergeBranch('a'));
      }
    },
    {
      type: 'pr_state',
      run: async at => {
        await submitted(at);
        await at.done(owner, prState('draft', 0));
        await at.done(owner, prState('closed', 1));
        await at.done(owner, prState('review', 2));
      }
    },
    {
      type: 'candidate',
      run: async at => {
        await conflicted(at);
        await at.done(owner, candidate([{ key: 'c1/description', choice: 'source' }]));
        await at.done(owner, candidate([{ key: 'c1/description', choice: 'custom', value: '丙' }], 1));
      }
    },
    {
      type: 'review',
      run: async at => {
        await submitted(at);
        await at.done(reviewer, review('request_changes'));
        await at.done(reviewer, review('approve', 1));
      }
    },
    {
      type: 'dismiss',
      run: async at => {
        await submitted(at);
        await at.done(reviewer, review('request_changes'));
        const dismiss = { type: 'dismiss', prId: 'pr-a', reviewerId: reviewer, reason: '已核对', expectedRevision: 1 };
        await at.done(admin, () => dismiss);
      }
    },
    {
      type: 'merge',
      run: async at => {
        await submitted(at);
        await at.done(reviewer, review('approve'));
        await at.done(merger, merge);
      }
    },
    {
      type: 'approve_merge',
      run: async at => {
        await submitted(at);
        await at.done(merger, approveMerge('a'));
      }
    },
    {
      type: 'auto_merge',
      run: async at => {
        await submitted(at);
        await at.done(merger, autoMerge(true, 0));
        await at.done(merger, autoMerge(false, 1));
        await at.done(merger, autoMerge(true, 2));
        // 满足条件的批准触发自动合并
        expect(await at.done(reviewer, review('approve'))).toHaveProperty('autoMerged');
      }
    },
    {
      type: 'policy',
      run: async ({ now, done }) => {
        await done(admin, () => ({ type: 'policy', stages: [], expectedVersion: 1 }));
        await done(admin, () => ({ type: 'policy', stages: reviewPolicy.stages, expectedVersion: 2 }));
        // 有审批阶段、没写要不要保留批准：先读一次工作台
        expect(now.posted.map(({ method, path }) => `${method} ${path}`)).toEqual([
          'POST workbench/policy',
          'GET workbench',
          'POST workbench/policy'
        ]);
      }
    }
  ];

  it.each(accepted)('$type：成功的结果相同，都发到平台的路由', async ({ type, policy, run }) => {
    const at = await twins(policy);
    await run(at);
    const types = at.now.posts().map(({ path, body }) => commandTypeIn(platform(path), JSON.parse(body!)));
    expect(types).toContain(type);
  });

  it('不开页面的用例的那一串：建草稿、转为待审核、改主干保护、重新生成预览再合并，各步的结果相同', async () => {
    const { done } = await twins();
    await done(admin, push(admin, 'a', {}, start));
    await done(admin, () => ({ type: 'pr', id: 'pr-a', ...described('a'), target: 'shared' }));
    await done(admin, prState('review', 0));
    await done(admin, () => ({ type: 'policy', stages: [], expectedVersion: 1 }));
    await done(admin, candidate([], 1));
    await done(admin, merge);
  });

  it('预览生成之后主干才改了同一处：冲突还不在预览里，带着选择重新生成照样成功，选择写着记录真正的位置；再发一次是同一个请求', async () => {
    const at = await twins();
    await describedLater(at);
    at.now.posted.length = 0;
    const again = randomUUID();
    const choice = { key: 'c1/description', choice: 'target' };
    const first = await at.both(merger, candidate([choice]), again);
    expect(first).toMatchObject({ status: 200, body: { revision: 1 } });
    expect(await at.both(merger, candidate([choice]), again)).toEqual(first);
    const [sent, replayed] = at.now.posts();
    expect(replayed).toEqual(sent);
    const command = { ...(await candidate([choice])(at.now.side)), operationId: again } as unknown as Command;
    const placed = { namespace: 'assets', entity: 'AssetCategory', entityId: 'c1', field: 'description' };
    expect(JSON.parse(sent.body!)).toMatchObject({
      resolutions: [{ ...placed, choice: 'target' }],
      meta: { admin: { fingerprint: await requestFingerprint(command) } }
    });
    const { candidate: preview } = await at.now.desk.get<TeamPullView>(admin, 'pulls/pr-a');
    expect(preview).toMatchObject({ conflicts: [], resolutions: [{ ...placed, choice: 'target' }] });
  });

  it.each([{ choice: 'custom', value: '手填' }, { choice: 'target' }, { choice: 'source' }])(
    '冲突基线（e2e/support/conflict.ts）的那一串之后，合并者带着选择 $choice 生成预览：结果相同',
    async choice => {
      const { done } = await twins();
      const at = (branch: string) => ({ prId: `pr-${branch}`, expectedRevision: 0 });
      const branched = async (userId: string, branch: string, before: Records, after: Records) => {
        await done(userId, push(userId, branch, before, after));
        await done(userId, () => ({ type: 'pr', id: `pr-${branch}`, ...described(branch), target: 'shared' }));
        await done(userId, () => ({ type: 'pr_state', status: 'review', ...at(branch) }));
      };
      const approvedAndMerged = async (branch: string) => {
        await done(merger, () => ({ type: 'candidate', ...at(branch), expectedRevision: 1, resolutions: [] }));
        await done(reviewer, async side => {
          const { candidateId, expectedSource } = await side.preview(`pr-${branch}`);
          return { type: 'review', ...at(branch), candidateId, expectedSource, decision: 'approve', reason: '' };
        });
        await done(merger, async side => ({
          type: 'merge',
          prId: `pr-${branch}`,
          ...(await side.preview(`pr-${branch}`))
        }));
      };
      await branched(merger, 'seed', {}, start);
      await approvedAndMerged('seed');
      await branched(owner, 'a', start, { ...start, c1: category('电脑', '编辑者') });
      await branched(merger, 'counted', start, { ...start, c1: category('电脑', '合并者') });
      await approvedAndMerged('counted');
      const body = await done(merger, candidate([{ key: 'c1/description', ...choice }], 1));
      expect(body).toMatchObject({ revision: 2 });
    }
  );

  const withoutFirst: Records = { c2: start['c2'] };
  const changedFirst: Records = { ...start, c1: category('电脑', '改过') };
  it.each([
    { name: '分支删掉、主干改了的那条', mine: withoutFirst, theirs: changedFirst },
    { name: '分支改了、主干删掉的那条', mine: changedFirst, theirs: withoutFirst }
  ])('预览里还没有的整条记录的冲突，$name：按哪一边、手动给出整条、删掉，结果都相同', async ({ mine, theirs }) => {
    const at = await twins();
    await conflictedLater(at, mine, theirs);
    const whole = { key: 'c1/$record', choice: 'custom', value: category('电脑', '手填') };
    await at.done(merger, candidate([whole]));
    for (const [index, choice] of [
      { choice: 'source' },
      { choice: 'target' },
      { choice: 'custom', value: null }
    ].entries())
      await at.done(merger, candidate([{ key: 'c1/$record', ...choice }], index + 1));
  });

  it('预览里已经列着的一处与主干随后又改出来的一处一起选：结果相同', async () => {
    const at = await twins();
    const listed: Records = { ...start, c1: category('电脑', '乙') };
    await landed(at, 'seed', {}, start);
    await at.done(owner, push(owner, 'a', start, { c1: category('电脑', '甲'), c2: category('配件', '甲') }));
    await landed(at, 'trunk', start, listed);
    expect(await at.done(owner, submit('a'))).toMatchObject({ conflictCount: 1 });
    await landed(at, 'again', listed, { ...listed, c2: category('配件', '乙') });
    const choices = [
      { key: 'c1/description', choice: 'source' },
      { key: 'c2/description', choice: 'target' }
    ];
    await at.done(owner, candidate(choices));
  });

  it('交给用例的正文：合并的主干保护只有修订号与要不要保留批准，改主干保护没有之前的阶段；其余与命令入口相同', async () => {
    const at = await twins();
    await submitted(at);
    /** 同一条命令：命令入口的正文，与 `teamCall()` 原样交回、没有补全的正文。 */
    const bodies = async (userId: string, written: Written) => {
      const operationId = randomUUID();
      const entry = nextRecorded();
      expect(await at.old.side.send(userId, await written(at.old.side), operationId)).toEqual(entry);
      const command = { ...(await written(at.now.side)), operationId };
      const given = await teamCall(at.now.callerOf(userId), deskPartition, command);
      expect([entry.status, given.status]).toEqual([200, 200]);
      return { entry: entry.body, given: given.body };
    };
    const merged = await bodies(merger, approveMerge('a'));
    expect(merged.entry['policy']).toEqual({ version: 1, stages: reviewPolicy.stages });
    expect(merged.given['policy']).toEqual({ version: 1 });
    expect(Object.keys(merged.given).sort()).toEqual(Object.keys(merged.entry).sort());
    const { entry, given } = await bodies(admin, () => ({ type: 'policy', stages: [], expectedVersion: 1 }));
    const { previousStages, ...rest } = entry;
    expect(previousStages).toEqual(reviewPolicy.stages);
    expect(given).toEqual(rest);
  });

  it('上面的表加上数据模式正好是走平台的十三种；数据模式只由部署登记，两边同样拒绝', async () => {
    expect([...accepted.map(({ type }) => type), 'schema']).toEqual([...teamCommandTypes]);
    const { both, now } = await twins();
    const reply = await both(admin, () => ({ type: 'schema', schema: assetSchema, expectedVersion: 1 }));
    expect(reply).toEqual({
      status: 403,
      body: { error: 'forbidden', message: '数据模式只由部署登记', details: {} }
    });
    expect(now.posted).toEqual([]);
  });
});

describe('走平台的命令被拒与重放（e2e 支持层的 teamCall）：与命令入口交回的状态、正文相同', () => {
  /** 送审了 `pr-a` 之后每种命令的一条合格的写法，换谁发都是同一条。 */
  const wellFormed: Readonly<Record<string, Written>> = {
    'upload（登记新分支）': push(owner, 'n', {}, { n1: category('新') }),
    'upload（已有的分支）': push(owner, 'a', start, { ...start, c1: category('改过') }),
    pr: () => ({ type: 'pr', id: 'pr-n', ...described('a'), target: 'shared' }),
    submit: side => ({ type: 'submit', id: 'pr-n', ...described('a'), expectedSource: side.head('tasks/a') }),
    merge_branch: mergeBranch('a'),
    pr_state: prState('closed', 0),
    candidate: candidate([]),
    'candidate（指向不明的位置）': candidate([{ key: 'bypass/$record', choice: 'source' }]),
    review: review('approve'),
    'review（批准却没有带预览）': blindApproval(),
    dismiss: () => ({ type: 'dismiss', prId: 'pr-a', reviewerId: second, reason: '已核对', expectedRevision: 0 }),
    merge,
    approve_merge: approveMerge('a'),
    auto_merge: autoMerge(true, 0),
    policy: () => ({ type: 'policy', stages: reviewPolicy.stages, expectedVersion: 1 })
  };
  const wellFormedNames = Object.keys(wellFormed);

  it.each(wellFormedNames)('%s：不是成员的账号，一样以没有权限拒绝；先要读平台状态的几种也是', async name => {
    const at = await twins();
    await submitted(at);
    const reply = await at.both(stranger, wellFormed[name]);
    expect(reply).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  });

  it.each(wellFormedNames)('%s：只读成员越权，一样拒绝', async name => {
    const at = await twins();
    await submitted(at);
    const reply = await at.both(viewer, wellFormed[name]);
    expect(reply).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  });

  /** 审核者能做的：审核，与刷新已过期的预览（还没过期时另有一句，见下面的表）。 */
  const reviewing = ['review', 'review（批准却没有带预览）', 'candidate'];
  it.each(wellFormedNames.filter(name => !reviewing.includes(name)))(
    '%s：只有审核权限的成员越权，一样拒绝',
    async name => {
      const at = await twins();
      await submitted(at);
      const reply = await at.both(reviewer, wellFormed[name]);
      expect(reply).toMatchObject({ status: 403, body: { error: 'forbidden' } });
    }
  );

  it.each([
    'merge_branch',
    'review',
    'review（批准却没有带预览）',
    'dismiss',
    'merge',
    'approve_merge',
    'auto_merge',
    'policy'
  ])('%s：编辑者对自己的分支越权，一样拒绝', async name => {
    const at = await twins();
    await submitted(at);
    const reply = await at.both(owner, wellFormed[name]);
    expect(reply).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  });

  const gone = { prId: 'gone', candidateId: 'gone', expectedSource: 'gone' };
  /** 其余的拒绝：谁在什么状态上发了哪条。 */
  const refusals: readonly {
    readonly name: string;
    readonly policy?: TeamMergePolicy;
    readonly quota?: QuotaSettings;
    readonly setup?: (at: Twins) => Promise<unknown>;
    readonly userId: string;
    readonly command: Written;
    readonly reply: { readonly status: number; readonly body: Sent };
  }[] = [
    {
      name: '改状态的修订号过期：现值是 Admin 的修订号',
      userId: owner,
      command: prState('closed', 7),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '生成预览的修订号过期：先于冲突位置',
      setup: conflicted,
      userId: owner,
      command: candidate([{ key: 'c1/description', choice: 'source' }], 7),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '生成预览的修订号过期，冲突选择又指向不明的位置：照样先报修订号',
      userId: owner,
      command: candidate([{ key: 'gone/name', choice: 'source' }], 7),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '冲突选择指向不明的位置',
      userId: owner,
      command: candidate([{ key: 'gone/name', choice: 'source' }]),
      reply: { status: 409, body: { error: 'stale', message: '冲突位置已变化，请刷新预览' } }
    },
    {
      name: '预览里还没有的冲突：审核者不能带着选择刷新',
      setup: describedLater,
      userId: reviewer,
      command: candidate([{ key: 'c1/description', choice: 'source' }]),
      reply: { status: 403, body: { error: 'forbidden' } }
    },
    {
      name: '预览里还没有的冲突：修订号过期先于它',
      setup: describedLater,
      userId: merger,
      command: candidate([{ key: 'c1/description', choice: 'source' }], 7),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '预览里还没有的冲突，与一条不存在的记录一起选',
      setup: describedLater,
      userId: merger,
      command: candidate([
        { key: 'c1/description', choice: 'source' },
        { key: 'gone/name', choice: 'source' }
      ]),
      reply: { status: 409, body: { error: 'stale', message: '冲突位置已变化，请刷新预览' } }
    },
    {
      name: '记录在两边都有，选的那个字段没有冲突',
      setup: describedLater,
      userId: merger,
      command: candidate([{ key: 'c2/description', choice: 'source' }]),
      reply: { status: 409, body: { error: 'stale', message: '冲突位置已变化，请刷新预览' } }
    },
    {
      name: '记录在，选的不是平台认的字段名',
      setup: describedLater,
      userId: merger,
      command: candidate([{ key: 'c1/_description', choice: 'source' }]),
      reply: { status: 409, body: { error: 'stale', message: '冲突位置已变化，请刷新预览' } }
    },
    {
      name: '自动合并的修订号过期',
      userId: merger,
      command: autoMerge(true, 7),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '审核的修订号过期',
      userId: reviewer,
      command: review('approve', 3),
      reply: { status: 409, body: { error: 'stale' } }
    },
    {
      name: '有审核权的人批准自己发起的变更请求',
      setup: async ({ done }) => {
        await done(merger, push(merger, 'a', {}, start));
        await done(merger, submit('a'));
      },
      userId: merger,
      command: review('approve'),
      reply: { status: 403, body: { error: 'forbidden', message: '不能审核自己的变更请求' } }
    },
    {
      name: '没有带预览的批准：不是审核人选的先以没有资格拒绝',
      setup: async ({ done }) => {
        await done(merger, push(merger, 'a', {}, start));
        await done(merger, submit('a'));
      },
      userId: merger,
      command: blindApproval(),
      reply: { status: 403, body: { error: 'forbidden', message: '不能审核自己的变更请求' } }
    },
    {
      name: '没有带预览的批准：来源版本过期',
      userId: reviewer,
      command: blindApproval({ expectedSource: 'gone' }),
      reply: { status: 409, body: { error: 'stale' } }
    },
    {
      name: '没有带预览的批准：审核的修订号过期',
      userId: reviewer,
      command: blindApproval({ expectedRevision: 3 }),
      reply: { status: 409, body: { error: 'stale', details: { current: 0 } } }
    },
    {
      name: '没有带预览的批准：别的都对，缺的是预览',
      userId: reviewer,
      command: blindApproval(),
      reply: { status: 409, body: { error: 'candidate', message: '尚未生成最终合并预览，检查未通过' } }
    },
    {
      name: '主干保护的版本过期',
      userId: admin,
      command: () => ({ type: 'policy', stages: [], expectedVersion: 9 }),
      reply: { status: 409, body: { error: 'stale' } }
    },
    {
      name: '送审的来源版本不是分支头',
      setup: ({ done }) => done(owner, push(owner, 'a', {}, start)),
      userId: owner,
      command: () => ({ type: 'submit', id: 'pr-a', ...described('a'), expectedSource: 'gone' }),
      reply: { status: 409, body: { error: 'stale' } }
    },
    {
      name: '主干前进之后合并：预览已过期',
      setup: async at => {
        await submitted(at);
        await at.done(reviewer, review('approve'));
        await at.done(owner, push(owner, 'b', {}, { b1: category('显示器') }));
        await at.done(owner, submit('b'));
        await at.done(merger, approveMerge('b'));
      },
      userId: merger,
      command: merge,
      reply: { status: 409, body: { error: 'stale' } }
    },
    {
      name: '推送时云端已有别的版本：分叉，带云端此刻的头',
      userId: owner,
      command: side => {
        const parent = side.head(trunkRef)!;
        const changes = diffAssets({}, { z1: category('别处') });
        const commits = [taskCommit({ id: 'fork-1', parent, authorId: owner, message: '别处', changes })];
        return { type: 'upload', taskId: 'a', expectedHead: parent, commits, register: null };
      },
      reply: { status: 409, body: { error: 'diverged' } }
    },
    {
      name: '登记的分支已经在云端：分叉',
      userId: owner,
      command: side => {
        const parent = side.head(trunkRef)!;
        const changes = diffAssets({}, { z1: category('别处') });
        const commits = [taskCommit({ id: 'fork-2', parent, authorId: owner, message: '别处', changes })];
        const register = { name: 'a', base: parent };
        return { type: 'upload', taskId: 'a', expectedHead: parent, commits, register };
      },
      reply: { status: 409, body: { error: 'diverged' } }
    },
    {
      name: '还没有人批准就合并',
      userId: merger,
      command: merge,
      reply: { status: 409, body: { error: 'approval' } }
    },
    {
      name: '批准一份有冲突的预览',
      setup: conflicted,
      userId: reviewer,
      command: review('approve'),
      reply: { status: 409, body: { error: 'conflict' } }
    },
    {
      name: '批准一份检查不通过的预览',
      setup: unchecked,
      userId: reviewer,
      command: review('approve'),
      reply: { status: 409, body: { error: 'checks' } }
    },
    {
      name: '合并一份有冲突的预览',
      setup: conflicted,
      userId: merger,
      command: merge,
      reply: { status: 409, body: { error: 'conflict' } }
    },
    {
      name: '合并一份检查不通过的预览',
      setup: unchecked,
      userId: merger,
      command: merge,
      reply: { status: 409, body: { error: 'checks' } }
    },
    {
      name: '后一个阶段的审核人抢在前一个阶段之前批准',
      policy: stagedPolicy,
      userId: second,
      command: review('approve'),
      reply: { status: 409, body: { error: 'stage', message: '前置审批阶段尚未完成' } }
    },
    {
      name: '不在任何阶段名单里的人批准',
      policy: stagedPolicy,
      userId: merger,
      command: review('approve'),
      reply: { status: 403, body: { error: 'forbidden', message: '你不在任何审批阶段的审核人名单里' } }
    },
    {
      name: '推送到别人的分支',
      userId: colleague,
      command: uploading('a', headA, { author: colleague }),
      reply: { status: 403, body: { error: 'forbidden' } }
    },
    {
      name: '推送到别人的分支，还带着登记信息',
      userId: colleague,
      command: async side => ({
        ...(await uploading('a', headA, { author: colleague })(side)),
        register: { name: 'a', base: trunkHead(side) }
      }),
      reply: { status: 403, body: { error: 'forbidden' } }
    },
    {
      name: '以不在主干历史上的版本为起点登记分支',
      userId: colleague,
      command: uploading('off', headA, { author: colleague, register: true }),
      reply: { status: 409, body: { error: 'ancestry', message: '分支的起点不在主干的历史上' } }
    },
    {
      name: '版本的作者写成别人',
      userId: colleague,
      command: uploading('forged', trunkHead, { author: owner, register: true }),
      reply: { status: 403, body: { error: 'forbidden' } }
    },
    {
      name: '已上传过的版本标识配上不同的内容',
      setup: ({ done }) => done(owner, uploading('b', trunkHead, { id: 'taken', register: true })),
      userId: owner,
      command: async side => {
        const changes = diffAssets({}, { z2: category('不同的内容') });
        const parent = trunkHead(side);
        const commits = [taskCommit({ id: 'taken', parent, authorId: owner, message: '不同的内容', changes })];
        return { type: 'upload', taskId: 'c', expectedHead: parent, commits, register: { name: 'c', base: parent } };
      },
      reply: { status: 409, body: { error: 'idempotency' } }
    },
    {
      name: '一个版本都不带的推送',
      userId: owner,
      command: side => ({ type: 'upload', register: null, taskId: 'a', expectedHead: headA(side), commits: [] }),
      reply: { status: 409, body: { error: 'invalid' } }
    },
    {
      name: '推送到不存在的分支',
      userId: owner,
      command: uploading('gone', trunkHead, {}),
      reply: { status: 409, body: { error: 'not_found' } }
    },
    {
      name: '推送到已合并的分支',
      setup: mergedAlready,
      userId: owner,
      command: uploading('a', headA, {}),
      reply: { status: 409, body: { error: 'state', message: '此分支已合并，请新建分支' } }
    },
    {
      name: '以已合并的分支为起点登记',
      setup: mergedAlready,
      userId: owner,
      command: uploading('b', headA, { register: true }),
      reply: { status: 409, body: { error: 'ancestry', message: '分支的起点不在主干的历史上' } }
    },
    {
      name: '重开已合并的变更请求',
      setup: mergedAlready,
      userId: owner,
      command: prState('review', 1),
      reply: { status: 409, body: { error: 'state', message: '已合并的变更请求不能重开' } }
    },
    {
      name: '推送超出本人的份额',
      quota: { ...defaultQuota, versions: 5, share: 20 },
      userId: owner,
      command: uploading('b', trunkHead, { register: true }),
      reply: { status: 409, body: { error: 'limit', details: { item: 'member-versions', used: 1, quota: 1 } } }
    },
    {
      name: '主干版本数已达配额时推送',
      quota: { ...defaultQuota, versions: 1, share: 100 },
      setup: mergedAlready,
      userId: colleague,
      command: uploading('b', trunkHead, { author: colleague, register: true }),
      reply: { status: 409, body: { error: 'limit', details: { item: 'versions', used: 1, quota: 1 } } }
    },
    {
      name: '审核者刷新一份还没过期的预览',
      userId: reviewer,
      command: candidate([]),
      reply: { status: 409, body: { error: 'state', message: '合并预览仍是当前的，不需要刷新' } }
    },
    {
      name: '需要审核时一键合并自己的分支',
      setup: ({ done }) => done(merger, push(merger, 'a', {}, start)),
      userId: merger,
      command: mergeBranch('a'),
      reply: { status: 409, body: { error: 'state', message: '主干保护需要审核，请先送审' } }
    },
    ...(
      [
        ['pr_state', owner, prState('closed', 0)],
        ['candidate', owner, candidate([])],
        ['candidate（带冲突选择）', owner, candidate([{ key: 'c1/name', choice: 'source' }])],
        ['auto_merge', merger, autoMerge(true, 0)],
        ['review', reviewer, () => ({ type: 'review', ...gone, decision: 'approve', reason: '', expectedRevision: 0 })],
        [
          'dismiss',
          admin,
          () => ({ type: 'dismiss', prId: 'gone', reviewerId: reviewer, reason: '好', expectedRevision: 1 })
        ],
        ['merge', merger, () => ({ type: 'merge', ...gone, expectedTarget: 'gone' })]
      ] as const
    ).map(([type, userId, command]) => ({
      name: `${type}：没有这条变更请求`,
      userId,
      command: async (side: Side) => ({ ...(await command(side)), prId: 'gone' }),
      reply: { status: 409, body: { error: 'not_found' } }
    })),
    {
      name: '多带一个字段：审核不收阶段标识',
      userId: reviewer,
      command: async side => ({ ...(await review('approve')(side)), stageId: 'review' }),
      reply: { status: 409, body: { error: 'invalid', message: '请求字段不合法' } }
    },
    {
      name: '审批阶段的人数是 0',
      userId: admin,
      command: () => ({ type: 'policy', stages: [{ ...reviewPolicy.stages[0], minimum: 0 }], expectedVersion: 1 }),
      reply: { status: 409, body: { error: 'invalid' } }
    },
    {
      name: '审批阶段的人数是 101',
      userId: admin,
      command: () => ({ type: 'policy', stages: [{ ...reviewPolicy.stages[0], minimum: 101 }], expectedVersion: 1 }),
      reply: { status: 409, body: { error: 'invalid' } }
    },
    {
      name: '阶段的审核人没有审核权限',
      userId: admin,
      command: () => ({
        type: 'policy',
        stages: [{ ...reviewPolicy.stages[0], reviewers: [owner] }],
        expectedVersion: 1
      }),
      reply: { status: 409, body: { error: 'invalid' } }
    },
    {
      name: '取值没有的键照 JSON 去掉，不算多带',
      userId: owner,
      command: () => ({ type: 'pr_state', prId: 'pr-a', status: 'closed', expectedRevision: 7, note: undefined }),
      reply: { status: 409, body: { error: 'stale' } }
    }
  ];

  it.each(refusals)('$name', async ({ policy, quota, setup = submitted, userId, command, reply }) => {
    const at = await twins(policy, quota);
    await setup(at);
    const received = await at.both(userId, command);
    expect(received).toMatchObject(reply);
  });

  it('没有带预览的批准被拒：审核没有被记下，之后按原来的修订号照样能批准', async () => {
    const at = await twins();
    await submitted(at);
    expect(await at.both(reviewer, blindApproval())).toMatchObject({ status: 409, body: { error: 'candidate' } });
    await at.done(reviewer, review('approve', 0));
  });

  it('修订号过期：用例给的原样到了服务端，只发一次', async () => {
    const at = await twins();
    await submitted(at);
    at.now.posted.length = 0;
    await at.both(owner, prState('closed', 7));
    const [sent, ...rest] = at.now.posts();
    expect(rest).toEqual([]);
    expect(JSON.parse(sent.body!)).toMatchObject({ meta: { admin: { type: 'pr_state', revision: 7 } } });
  });

  it('一键合并因冲突被拒：总数与逐处的位置', async () => {
    const { both, done } = await twins(directPolicy);
    const land = async (branch: string, before: Records, after: Records) => {
      await done(admin, push(admin, branch, before, after));
      await done(admin, mergeBranch(branch));
    };
    await land('seed', {}, start);
    const mine = { ...start, c1: category('电脑 丙', '丙'), c2: category('配件', '丙') };
    await done(merger, push(merger, 'a', start, mine));
    await land('trunk', start, { ...start, c1: category('电脑 甲', '甲') });
    expect(await both(merger, mergeBranch('a'))).toEqual({
      status: 409,
      body: {
        error: 'conflict',
        message: '与主干有同字段冲突：先更新分支，再合并到主干',
        details: {
          conflictCount: 2,
          conflicts: [
            { recordId: 'c1', field: 'description', entity: 'AssetCategory', title: '电脑 丙' },
            { recordId: 'c1', field: 'name', entity: 'AssetCategory', title: '电脑 丙' }
          ]
        }
      }
    });
  });

  it('一键合并因检查被拒：总数、逐处的位置与说明，含取值重复', async () => {
    const { both, done } = await twins(directPolicy);
    await done(admin, push(admin, 'seed', {}, start));
    await done(admin, mergeBranch('seed'));
    await done(merger, push(merger, 'a', start, { ...start, d1: category('  '), d2: category('电脑') }));
    const reply = await both(merger, mergeBranch('a'));
    expect(reply).toMatchObject({ status: 409, body: { error: 'checks', details: { checkCount: 2 } } });
  });

  it('同一个幂等键再发一次：请求逐字节相同，不再读平台的状态，交回原来的结果；中间状态变过、平台的修订号早已前进也一样', async () => {
    const at = await twins();
    await submitted(at);
    at.now.posted.length = 0;
    const again = randomUUID();
    const first = await at.both(owner, prState('draft', 0), again);
    expect(first.status).toBe(200);
    await at.done(owner, prState('review', 1));
    await at.done(owner, prState('closed', 2));
    expect(await at.both(owner, prState('draft', 0), again)).toEqual(first);
    expect(at.now.posted.map(({ method }) => method)).toEqual(['GET', 'POST', 'GET', 'POST', 'GET', 'POST', 'POST']);
    expect(at.now.posted.at(-1)).toEqual(at.now.posts()[0]);
  });

  it('首次推送登记分支再发一次：不因分支已经在云端而换了请求，交回原来的结果', async () => {
    const at = await twins();
    const again = randomUUID();
    const command = push(owner, 'a', {}, start);
    const frozen = new Map<Side, Sent>();
    for (const side of [at.old.side, at.now.side]) frozen.set(side, await command(side));
    const first = await at.both(owner, side => frozen.get(side)!, again);
    expect(first.status).toBe(200);
    expect(await at.both(owner, side => frozen.get(side)!, again)).toEqual(first);
    const [sent, replayed] = at.now.posts();
    expect(replayed).toEqual(sent);
  });

  it('被拒的命令再发一次：还是同一个请求，还是那句拒绝', async () => {
    const at = await twins();
    await submitted(at);
    at.now.posted.length = 0;
    const again = randomUUID();
    const first = await at.both(owner, prState('closed', 7), again);
    expect(await at.both(owner, prState('closed', 7), again)).toEqual(first);
    const [sent, replayed] = at.now.posts();
    expect(replayed).toEqual(sent);
  });

  it('同一个幂等键换了参数：重新翻译，由服务端按幂等键拒绝', async () => {
    const at = await twins();
    await submitted(at);
    const again = randomUUID();
    await at.both(owner, prState('draft', 0), again);
    const reply = await at.both(owner, prState('closed', 1), again);
    expect(reply).toMatchObject({ status: 409, body: { error: 'idempotency' } });
  });

  it('两条同时发：各拿各的结果与拒绝；同一条同时发两次只翻译一次、只执行一次', async () => {
    const { side, callerOf, posted, posts } = await platformEntry(reviewPolicy);
    const one = (userId: string, command: Sent) =>
      teamCall(callerOf(userId), deskPartition, { operationId: randomUUID(), ...command });
    await one(owner, await push(owner, 'a', {}, start)(side));
    await one(owner, await submit('a')(side));
    posted.length = 0;
    const [stale, forbidden, enabled] = await Promise.all([
      one(owner, await prState('closed', 7)(side)),
      one(reviewer, await autoMerge(true, 0)(side)),
      one(merger, await autoMerge(true, 0)(side))
    ]);
    expect(stale).toMatchObject({ status: 409, body: { error: 'stale' } });
    expect(forbidden).toMatchObject({ status: 403, body: { error: 'forbidden' } });
    expect(enabled.status).toBe(200);

    posted.length = 0;
    const twice = { ...(await autoMerge(false, 1)(side)), operationId: randomUUID() };
    const [left, right] = await Promise.all([one(merger, twice), one(merger, twice)]);
    expect(left).toEqual(right);
    expect(left.status).toBe(200);
    expect(posted.map(({ method }) => method)).toEqual(['GET', 'POST', 'POST']);
    expect(posts()[1]).toEqual(posts()[0]);
  });
});

describe('走平台的命令没有得到服务端的裁决（e2e 支持层的 teamCall）', () => {
  /** 送审了 `pr-a` 的平台，与关闭它的那条命令。 */
  async function closing() {
    const now = await platformEntry(reviewPolicy);
    const caller = now.callerOf(owner);
    const call = (command: Sent) => teamCall(caller, deskPartition, { operationId: randomUUID(), ...command });
    await call(await push(owner, 'a', {}, start)(now.side));
    await call(await submit('a')(now.side));
    now.posted.length = 0;
    return { ...now, close: async () => call(await prState('closed', 0)(now.side)) };
  }

  it.each([
    [503, 'unavailable'],
    [500, 'internal']
  ] as const)('用例注入的 %i：命令只发一次，交回命令入口同一份错误', async (status, error) => {
    const { answers, close, posts } = await closing();
    const injected = { error, message: '服务暂时不可用，请稍后按原请求重试', details: {} };
    answers.push(async () => Response.json(injected, { status, headers: { 'Retry-After': '1' } }));
    expect(await close()).toEqual({ status, body: injected });
    expect(posts()).toHaveLength(1);
    // 注入用完，下一条照常
    expect(await close()).toMatchObject({ status: 200 });
  });

  it.each([502, 503])('网关自己的 %i（不是平台的错误形状）：状态与正文原样，不重发', async status => {
    const { answers, close, posts } = await closing();
    answers.push(async () => Response.json({ message: 'An invalid response was received' }, { status }));
    expect(await close()).toEqual({ status, body: { message: 'An invalid response was received' } });
    expect(posts()).toHaveLength(1);
  });

  it('正文不是 JSON：带上命令、状态码与正文开头报错', async () => {
    const { answers, close } = await closing();
    answers.push(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(close()).rejects.toThrow('命令 pr_state 返回 502，正文不是 JSON：<html>Bad Gateway</html>');
  });

  it('没有收到响应：抛出原来的错误，命令不重发', async () => {
    const { answers, close, posts } = await closing();
    const failure = new TypeError('Failed to fetch');
    answers.push(() => Promise.reject(failure));
    await expect(close()).rejects.toBe(failure);
    expect(posts()).toHaveLength(1);
  });

  it('会话失效：登录已失效', async () => {
    const now = await platformEntry(reviewPolicy);
    now.answers.push(async () =>
      Response.json({ error: 'unauthenticated', message: '请登录', details: {} }, { status: 401 })
    );
    const command = { ...(await push(owner, 'a', {}, start)(now.side)), operationId: randomUUID() };
    const reply = await teamCall(now.callerOf(owner), deskPartition, command);
    expect(reply).toMatchObject({ status: 401, body: { error: 'unauthenticated' } });
  });
});

describe('api() 与已部署目标的请求上下文各把命令发到哪里（e2e 支持层）', () => {
  const stack = { supabaseUrl: 'http://127.0.0.1:54321', supabaseKey: 'anon' };
  /** 令牌里只有用户标识的假 JWT。 */
  const tokenOf = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

  /** 平台的命令入口，加上收 Admin 命令、成员 RPC 与只读投影的替身；记下每个请求。 */
  async function network(userId: string) {
    const { desk, side } = await platformEntry(reviewPolicy);
    const requests: string[] = [];
    const answer = async (url: string, init: { method?: string; headers: Headers; body?: BodyInit | null }) => {
      const path = url.replace(stack.supabaseUrl, '');
      requests.push(`${init.method ?? 'GET'} ${path.split('?')[0]}`);
      expect(init.headers.get('authorization')).toBe(`Bearer ${tokenOf(userId)}`);
      // 分支与变更请求都还没有：首次推送、一步送审
      if (/^\/rest\/v1\/(?:rx_team_refs|admin_prs)\?/.test(path)) return Response.json([]);
      if (path === '/rest/v1/rpc/rx_team_leave') return Response.json({ left: true });
      if (path.endsWith('/commands')) return Response.json({ received: JSON.parse(init.body as string) as Sent });
      init.headers.set('authorization', `Bearer ${desk.server.tokenOf(userId)}`);
      return desk.server.fetch(url.replace(base, desk.server.url), init);
    };
    return { requests, answer, side };
  }

  it('api()：走平台的发到团队路由、读取经页面的会话，Admin 自己的照旧发到命令入口、原样，成员与邀请发 RPC', async () => {
    const { requests, answer, side } = await network(owner);
    const stored = {
      'admin-collaboration-auth:x': JSON.stringify({ access_token: tokenOf(owner), user: person(owner) }),
      'admin-collaboration-config:x': JSON.stringify(stack)
    };
    vi.stubGlobal(
      'localStorage',
      Object.defineProperty({ ...stored }, 'getItem', { value: (key: keyof typeof stored) => stored[key] })
    );
    vi.stubGlobal('fetch', (input: string, init: RequestInit = {}) =>
      answer(input, { method: init.method, headers: new Headers(init.headers), body: init.body })
    );
    // 页面里执行的函数就在本进程里执行：地址相对于页面，会话在 localStorage 里
    const page = { evaluate: async (run: (args: unknown) => unknown, args: unknown) => run(args) } as unknown as Page;

    expect(await api(page, deskPartition, await push(owner, 'a', {}, start)(side))).toMatchObject({ status: 200 });
    expect(await api(page, deskPartition, await submit('a')(side))).toMatchObject({
      status: 200,
      body: { prId: 'pr-a', revision: 0 }
    });
    const subscribe = { type: 'subscribe', prId: 'pr-a', subscribed: true };
    expect(await api(page, deskPartition, subscribe, 'given')).toEqual({
      status: 200,
      body: { received: { ...subscribe, operationId: 'given' } }
    });
    expect(await api(page, deskPartition, { type: 'leave' })).toMatchObject({ status: 200 });
    expect(requests).toEqual([
      'GET /rest/v1/rx_team_refs',
      `POST ${base}/teams/acme/apps/admin/commits`,
      'GET /rest/v1/admin_prs',
      `POST ${base}/teams/acme/apps/admin/pulls/submit`,
      `POST ${base}/workspaces/acme/admin/commands`,
      'POST /rest/v1/rpc/rx_team_leave'
    ]);
  });

  it('tokenCaller()：命令与读取都经请求上下文、带账号的令牌，用户标识取自令牌', async () => {
    const { requests, answer, side } = await network(owner);
    const sent: Buffer[] = [];
    const context = {
      fetch: async (url: string, { method, headers, data }: { method: string; headers: Sent; data?: Buffer }) => {
        if (data !== undefined) sent.push(data);
        const written = new Headers(headers as Record<string, string>);
        const response = await answer(url, { method, headers: written, body: data?.toString('utf8') });
        const text = await response.text();
        return { status: () => response.status, headers: () => ({}), text: async () => text };
      }
    } as unknown as APIRequestContext;
    const caller = tokenCaller(context, tokenOf(owner), stack);
    expect(caller.userId).toBe(owner);
    const call = (command: Sent) => teamCall(caller, deskPartition, { ...command, operationId: randomUUID() });
    expect(await call(await push(owner, 'a', {}, start)(side))).toMatchObject({ status: 200 });
    expect(await call(await submit('a')(side))).toMatchObject({ status: 200 });
    expect(await call(await merge(side))).toMatchObject({ status: 403, body: { error: 'forbidden' } });
    expect(requests.at(-1)).toBe(`POST ${base}/teams/acme/apps/admin/pulls/pr-a/merge`);
    // 请求体按字节给，不由请求上下文重新编排
    expect(sent.every(data => Buffer.isBuffer(data))).toBe(true);
  });
});
