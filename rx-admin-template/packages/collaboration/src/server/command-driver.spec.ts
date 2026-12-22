/**
 * 脚本发命令的驱动（ADMIN-US-290 阶段 E2，构建计划 §8、T55）：十三种走平台的命令各发到哪个接口、请求体是什么，其余照旧发到命令入口；平台的
 * 结果与拒绝换回命令入口的写法。请求是否合乎平台的解析由末尾一组核对：同一串命令经平台真的 HTTP 处理函数与进程内的引擎各走一遍。
 */
import type { TeamPullView, TeamWorkbench } from '@aiao/rx-plugin-team';
import { TeamCommitError, teamExtensionError, type TeamServerExtension } from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it, vi } from 'vitest';
import type { Command, Commit } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { adminCommandTypes } from '../team-commands/families.js';
import { requestFingerprint } from '../team-commands/request.js';
import { adminReplyOf, entryReads, entryRequestOf, type EntryRequest, type TeamStateReads } from './command-driver.js';
import { LocalCommands, type CommandExecutor } from './local-commands.js';
import { deskMembers, deskPartition, priceUnit, TeamDesk } from './team-server.testing.js';

const workspace = { teamId: 'acme', appId: 'admin' };
const scope = '/teams/acme/apps/admin';
const command = (data: Record<string, unknown>) => ({ operationId: 'op-1', ...data }) as unknown as Command;
/** 请求体的各键。 */
const fieldsOf = ({ body }: EntryRequest) => body as Record<string, unknown>;
const heads = { candidateId: 'k1', expectedSource: 'c1', expectedTarget: 'm1' };
const platformHeads = { candidateId: 'k1', expectedSourceHead: 'c1', expectedTargetHead: 'm1' };
const stage = { id: 'review', name: '审核', after: [], minimum: 1, reviewers: [] };

/** 平台上修订号是 7 的一条变更请求与保留批准的工作台；`calls` 记下读了什么。 */
function platform() {
  const calls: string[] = [];
  const reads: TeamStateReads = {
    pull: async pullId => {
      calls.push(`pull ${pullId}`);
      return { pull: { pullId, revision: 7 }, candidate: null } as unknown as TeamPullView;
    },
    workbench: async () => {
      calls.push('workbench');
      return { policy: { keepApprovals: true } } as unknown as TeamWorkbench;
    }
  };
  return { reads, calls };
}

/** 每种命令：Admin 的写法，平台的接口与请求体（`meta` 另查），以及发之前读了什么。 */
const translated: readonly {
  readonly data: Record<string, unknown>;
  readonly path: string;
  readonly body: Record<string, unknown>;
  readonly reads?: readonly string[];
}[] = [
  {
    data: { type: 'upload', register: null, taskId: 't1', expectedHead: 'm1', commits: [] },
    path: 'commits',
    body: { ref: 'tasks/t1', expectedHead: 'm1', commits: [] }
  },
  {
    data: { type: 'pr', id: 'p1', taskId: 't1', title: '标题', description: '说明', target: 'shared' },
    path: 'pulls',
    body: { pullId: 'p1', sourceRef: 'tasks/t1', title: '标题', description: '说明', draft: true }
  },
  {
    data: { type: 'submit', id: 'p1', taskId: 't1', title: '标题', description: '', expectedSource: 'c1' },
    path: 'pulls/submit',
    body: { pullId: 'p1', sourceRef: 'tasks/t1', title: '标题', description: '', expectedSourceHead: 'c1' }
  },
  {
    data: { type: 'merge_branch', taskId: 't1', title: '标题', description: '', expectedSource: 'c1' },
    path: 'pulls/merge-branch',
    body: { sourceRef: 'tasks/t1', title: '标题', description: '', expectedSourceHead: 'c1' }
  },
  {
    data: { type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 },
    path: 'pulls/p1/transition',
    body: { to: 'review', expectedRevision: 7 },
    reads: ['pull p1']
  },
  {
    data: { type: 'candidate', prId: 'p1', expectedRevision: 1, resolutions: [] },
    path: 'pulls/p1/candidates',
    body: { expectedRevision: 7, resolutions: [] },
    reads: ['pull p1']
  },
  {
    data: {
      type: 'review',
      prId: 'p1',
      candidateId: 'k1',
      expectedSource: 'c1',
      decision: 'approve',
      reason: '',
      expectedRevision: 2
    },
    path: 'pulls/p1/reviews',
    body: { verdict: 'approve', candidateId: 'k1', reason: '', expectedRevision: 2 }
  },
  {
    data: { type: 'dismiss', prId: 'p1', reviewerId: 'u2', reason: '已处理', expectedRevision: 2 },
    path: 'pulls/p1/reviews',
    body: { verdict: 'dismiss', reviewerId: 'u2', reason: '已处理', expectedRevision: 2 }
  },
  { data: { type: 'merge', prId: 'p1', ...heads }, path: 'pulls/p1/merge', body: platformHeads },
  {
    data: { type: 'approve_merge', prId: 'p1', ...heads, reason: '', expectedRevision: 0 },
    path: 'pulls/p1/approve-merge',
    body: { ...platformHeads, reason: '', expectedRevision: 0 }
  },
  {
    data: { type: 'auto_merge', prId: 'p1', enabled: true, expectedRevision: 3 },
    path: 'pulls/p1/auto-merge',
    body: { enabled: true, expectedRevision: 7 },
    reads: ['pull p1']
  },
  {
    data: { type: 'policy', stages: [stage], expectedVersion: 1 },
    path: 'workbench/policy',
    body: { expectedRevision: 1, policy: { stages: [stage], keepApprovals: true, mergeMethod: 'squash' } },
    reads: ['workbench']
  }
];

describe('命令发到执行它的那一边（ADMIN-US-290 E2，T55）', () => {
  it.each(translated)(
    '$data.type：平台的团队路由，请求体是平台的写法',
    async ({ data, path, body, reads: read = [] }) => {
      const { reads, calls } = platform();
      const sent = command(data);
      const request = await entryRequestOf(workspace, sent, reads);
      expect(request.path).toBe(`${scope}/${path}`);
      const { meta, ...rest } = fieldsOf(request);
      expect(rest).toEqual({ operationId: 'op-1', ...body });
      expect(meta).toMatchObject({ admin: { type: sent.type, fingerprint: await requestFingerprint(sent) } });
      expect(calls).toEqual(read);
    }
  );

  it.each(adminCommandTypes)('%s：照旧发到命令入口，命令原样，不读平台', async type => {
    const { reads, calls } = platform();
    const sent = command({ type, id: 'x' });
    expect(await entryRequestOf(workspace, sent, reads)).toEqual({
      path: '/workspaces/acme/admin/commands',
      body: sent
    });
    expect(calls).toEqual([]);
  });

  it('schema：会话里登记不了数据模式，没有请求', async () => {
    const { reads, calls } = platform();
    const register = (schema: unknown) => entryRequestOf(workspace, command({ type: 'schema', schema }), reads);
    await expect(register(assetSchema)).rejects.toMatchObject({ name: 'CollaborationError', code: 'forbidden' });
    // 清单格式不对时先报格式，与命令入口的先后相同
    await expect(register({})).rejects.toMatchObject({ name: 'CollaborationError', code: 'invalid' });
    expect(calls).toEqual([]);
  });

  it('没有阶段的主干保护不必读工作台', async () => {
    const { reads, calls } = platform();
    const open = command({ type: 'policy', stages: [], expectedVersion: 1 });
    expect((await entryRequestOf(workspace, open, reads)).body).toMatchObject({
      policy: { stages: [], keepApprovals: false, mergeMethod: 'squash' }
    });
    expect(calls).toEqual([]);
  });

  it('调用方已经知道平台的状态时照它的，不再读', async () => {
    const { reads, calls } = platform();
    const view = { pull: { pullId: 'p1', revision: 4 }, candidate: null } as unknown as TeamPullView;
    const data = command({ type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 });
    expect((await entryRequestOf(workspace, data, reads, { view })).body).toMatchObject({ expectedRevision: 4 });
    expect(calls).toEqual([]);
  });

  it('送审一条已有的草稿：调用方给出草稿的 Admin 修订号，平台的修订号照样先读', async () => {
    const { reads, calls } = platform();
    const data = command({
      type: 'submit',
      id: 'p1',
      taskId: 't1',
      title: '标题',
      description: '',
      expectedSource: 'c1'
    });
    const { path, body } = await entryRequestOf(workspace, data, reads, { draft: { revision: 3 } });
    expect(path).toBe(`${scope}/pulls/p1/transition`);
    expect(body).toMatchObject({ to: 'review', expectedRevision: 7, meta: { admin: { revision: 3 } } });
    expect(calls).toEqual(['pull p1']);
  });

  it('带登记信息的推送：不猜分支在平台上的头，调用方没有给就报错', async () => {
    const { reads } = platform();
    const register = { name: '分支', base: 'm1' };
    const data = command({ type: 'upload', register, taskId: 't1', expectedHead: 'm1', commits: [] });
    await expect(entryRequestOf(workspace, data, reads)).rejects.toThrow('refHead');
    expect((await entryRequestOf(workspace, data, reads, { refHead: null })).body).toMatchObject({
      expectedHead: null,
      meta: { register }
    });
  });

  it('翻译之前读平台被拒：换成 Admin 的错误，没有请求', async () => {
    const reads = entryReads(workspace, async () => ({
      status: 404,
      body: { error: 'not_found', message: '数据 PR 不存在', details: { pullId: 'p1' } }
    }));
    const data = command({ type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 });
    await expect(entryRequestOf(workspace, data, reads)).rejects.toMatchObject({
      name: 'CollaborationError',
      code: 'not_found'
    });
  });
});

describe('经入口读平台的状态', () => {
  it('变更请求与工作台各是一个 GET', async () => {
    const get = vi.fn(async (path: string) => ({ status: 200, body: { path } }));
    const reads = entryReads({ teamId: 'a b', appId: 'admin' }, get);
    expect(await reads.pull('p1')).toEqual({ path: '/teams/a%20b/apps/admin/pulls/p1' });
    expect(await reads.workbench()).toEqual({ path: '/teams/a%20b/apps/admin/workbench' });
  });

  it('不是平台的回应（网关、函数平台自己的）：按读到的状态与内容报错', async () => {
    const reads = entryReads(workspace, async () => ({ status: 502, body: { message: 'Bad Gateway' } }));
    await expect(reads.pull('p1')).rejects.toThrow('502 {"message":"Bad Gateway"}');
  });

  it('工作台没有登记：部署不完整，报错', async () => {
    const reads = entryReads(workspace, async () => ({ status: 200, body: null }));
    await expect(reads.workbench()).rejects.toThrow('acme/admin');
  });
});

describe('平台的回应换成命令入口的写法', () => {
  const merge = command({ type: 'merge', prId: 'p1', ...heads });
  const refused = (status: number, error: TeamCommitError) => ({
    status,
    body: { error: error.code, message: error.message, details: error.details }
  });

  it('成功：交出 Admin 的结果，调用方自己的几项（耗时）原样留着', () => {
    const body = { mergeCommitId: 'm2', extension: { admin: { mergeId: 'm2', head: 'm2' }, fingerprint: 'f' } };
    expect(adminReplyOf(merge, { status: 200, body, serverMs: 12 })).toEqual({
      status: 200,
      body: { mergeId: 'm2', head: 'm2' },
      serverMs: 12
    });
  });

  it('成功却没有 Admin 的结果：不拿平台的结果凑', () => {
    expect(() => adminReplyOf(merge, { status: 200, body: { mergeCommitId: 'm2' } })).toThrow('回执缺少 Admin 结果');
  });

  it('扩展的拒绝：Admin 的错误码、说明与详情，状态同命令入口', () => {
    const error = teamExtensionError('state', 'ext:exists', '合并请求已存在', { id: 'p1' });
    const reply = adminReplyOf(command({ type: 'pr', id: 'p1' }), refused(409, error));
    expect(reply).toMatchObject({ status: 409, body: { error: 'exists', message: '合并请求已存在' } });
  });

  it('平台自己的拒绝：按封闭的表换，404 在命令入口是 409', () => {
    const error = new TeamCommitError('not_found', '数据 PR 不存在', { pullId: 'p1' });
    expect(adminReplyOf(merge, refused(404, error))).toMatchObject({ status: 409, body: { error: 'not_found' } });
  });

  it.each([
    [401, 'unauthenticated', 'unauthenticated'],
    [403, 'forbidden', 'forbidden'],
    [503, 'unavailable', 'unavailable'],
    [500, 'internal', 'internal']
  ] as const)('%i %s：状态不变', (status, code, admin) => {
    const reply = adminReplyOf(merge, refused(status, new TeamCommitError(code, '说明')));
    expect(reply).toMatchObject({ status, body: { error: admin } });
  });

  it('详情要另读才写得出的拒绝：平台的原话原样，写明缺哪几项', () => {
    const error = new TeamCommitError('conflict', '版本已变化', { revision: 9 });
    const reply = adminReplyOf(command({ type: 'pr_state', prId: 'p1' }), refused(409, error));
    expect(reply).toEqual({
      status: 409,
      body: { error: 'conflict', message: '版本已变化', details: { revision: 9, unread: ['current'] } }
    });
  });

  it('不是平台的回应与 Admin 自己的命令：原样', () => {
    const gateway = { status: 546, body: { code: 'WORKER_LIMIT', message: 'CPU' } };
    expect(adminReplyOf(merge, gateway)).toBe(gateway);
    const own = { status: 409, body: { error: 'exists', message: '任务已存在', details: {} } };
    expect(adminReplyOf(command({ type: 'task', id: 't1' }), own)).toBe(own);
  });
});

/** 替 Admin 扩展的收尾：把平台交出的命令名与调用者当作 Admin 的结果。 */
const echo: TeamServerExtension = {
  beforePullCommand: async (_context, { name }) => {
    if (name === 'review') throw teamExtensionError('blocked', 'ext:review', '不能审核自己的改动', { by: 'guard' });
  },
  afterCommand: async (context, event) => ({
    output: {
      admin: {
        command: event.command,
        by: context.userId,
        ...(event.command === 'candidate' ? { candidateId: event.result.candidateId } : {})
      },
      fingerprint: 'f'
    }
  })
};
type Run = (data: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** 已经在平台上的分支（Admin 的 `task` 命令登记的）与接在它后面、还没推送的一个版本。 */
async function branched(desk: TeamDesk) {
  const head = await desk.commit(deskMembers.admin, 't1', [priceUnit('insert', 'price-1', { name: '甲' })]);
  const commit = desk.draft(deskMembers.admin, 't1', head, [priceUnit('insert', 'price-2', { name: '乙' })]);
  return { head, commit };
}

/** 一条分支从推送到合并：每一步都交回 Admin 的结果，中间的审核被扩展的守卫拒绝。 */
async function journey(desk: TeamDesk, run: Run) {
  const root = desk.head('shared');
  const { head, commit } = await branched(desk);
  const commits = [serializeCommitExchangeRecord(commit) as unknown as Commit];
  const seen = [await run({ type: 'policy', stages: [], expectedVersion: 1 })];
  const step = async (data: Record<string, unknown>) => seen.push(await run(data));
  await step({ type: 'upload', register: null, taskId: 't1', expectedHead: head, commits });
  await step({ type: 'pr', id: 'p1', taskId: 't1', title: '标题', description: '', target: 'shared' });
  await step({ type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 });
  await step({ type: 'candidate', prId: 'p1', expectedRevision: 1, resolutions: [] });
  const { candidateId } = seen[4];
  const versions = { candidateId, expectedSource: commit.commitId, expectedTarget: root };
  const verdict = { type: 'review', prId: 'p1', decision: 'approve', reason: '', expectedRevision: 0 };
  const rejected = await run({ ...verdict, candidateId, expectedSource: commit.commitId }).catch(
    (error: unknown) => error
  );
  await step({ type: 'merge', prId: 'p1', ...versions });
  return { seen: seen.map(({ command: name }) => name), rejected, trunk: desk.head('shared'), root };
}

describe('同一串命令经平台的处理函数与进程内的引擎', () => {
  const { teamId, appId } = deskPartition;
  const user = { id: deskMembers.admin, email: 'admin@example.test', verified: true };
  const steps = ['policy', 'upload', 'create', 'transition', 'candidate', 'merge'];
  const open = async () => {
    const desk = new TeamDesk({ extension: echo, regenerateOnPush: true });
    await desk.open();
    return desk;
  };
  const operationIds = () => {
    let next = 0;
    return (data: Record<string, unknown>) => ({ ...command(data), operationId: `op-j${++next}` }) as Command;
  };
  /** 经平台真的 HTTP 处理函数执行；被拒时抛出命令入口写法的应答体。 */
  const overHttp = (desk: TeamDesk): Run => {
    const named = operationIds();
    const headers = {
      authorization: `Bearer ${desk.server.tokenOf(user.id)}`,
      'content-type': 'application/json'
    };
    const answered = async (path: string, init: RequestInit) => {
      const response = await desk.server.fetch(`${desk.server.url}${path}`, { headers, ...init });
      return { status: response.status, body: (await response.json()) as unknown };
    };
    const reads = entryReads(deskPartition, path => answered(path, {}));
    return async data => {
      const sent = named(data);
      const { path, body } = await entryRequestOf(deskPartition, sent, reads);
      const reply = adminReplyOf(sent, await answered(path, { method: 'POST', body: JSON.stringify(body) }));
      if (reply.status !== 200) throw reply.body;
      return reply.body as Record<string, unknown>;
    };
  };
  /** 在进程内执行，Admin 自己的命令交给 `operation`。 */
  const inProcess = (desk: TeamDesk, operation: CommandExecutor['operation'] = vi.fn()) =>
    new LocalCommands({ repository: { operation }, database: desk.database, extension: echo });

  it('经 HTTP：请求合乎平台的解析，结果与拒绝都是 Admin 的写法', async () => {
    const desk = await open();
    const { seen, rejected, trunk, root } = await journey(desk, overHttp(desk));
    expect(seen).toEqual(steps);
    expect(rejected).toMatchObject({ error: 'review', message: '不能审核自己的改动', details: { by: 'guard' } });
    expect(trunk).not.toBe(root);
  });

  it('在进程内：同样的结果，拒绝以 CollaborationError 抛出；Admin 自己的命令交给仓储', async () => {
    const desk = await open();
    const named = operationIds();
    const operation = vi.fn(async () => ({ id: 't1' }));
    const local = inProcess(desk, operation);
    const run: Run = data => local.operation(user, teamId, appId, named(data));
    const { seen, rejected, trunk, root } = await journey(desk, run);
    expect(seen).toEqual(steps);
    expect(rejected).toMatchObject({
      name: 'CollaborationError',
      code: 'review',
      message: '不能审核自己的改动',
      details: { by: 'guard' }
    });
    expect(trunk).not.toBe(root);
    expect(operation).not.toHaveBeenCalled();
    const task = command({ type: 'task', id: 't1' });
    expect(await local.operation(user, teamId, appId, task)).toEqual({ id: 't1' });
    expect(operation).toHaveBeenCalledExactlyOnceWith(user, teamId, appId, task);
  });

  it('在进程内先准备再执行：翻译与读平台都在准备里，执行之前什么都没写', async () => {
    const desk = await open();
    const local = inProcess(desk);
    const { head, commit } = await branched(desk);
    const commits = [serializeCommitExchangeRecord(commit)];
    const upload = operationIds()({ type: 'upload', register: null, taskId: 't1', expectedHead: head, commits });
    const execute = await local.prepare(user, teamId, appId, upload);
    expect(desk.head('tasks/t1')).toBe(head);
    await execute();
    expect(desk.head('tasks/t1')).toBe(commit.commitId);
  });

  it('在进程内的选项同命令入口：退回修改的审核者失去审核权之后，他的退回修改不再拦住合并', async () => {
    const desk = await open();
    const { afterCommand } = echo;
    const local = new LocalCommands({
      repository: { operation: vi.fn() },
      database: desk.database,
      extension: { afterCommand }
    });
    const named = operationIds();
    const run = (data: Record<string, unknown>, id: string = user.id) =>
      local.operation({ ...user, id }, teamId, appId, named(data));
    const expectedTarget = desk.head('shared');
    const { head: expectedSource } = await branched(desk);
    await run({ type: 'policy', stages: [], expectedVersion: 1 });
    await run({ type: 'pr', id: 'p1', taskId: 't1', title: '标题', description: '', target: 'shared' });
    await run({ type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 });
    const { candidateId } = await run({ type: 'candidate', prId: 'p1', expectedRevision: 1, resolutions: [] });
    const verdict = { type: 'review', prId: 'p1', candidateId, expectedSource, expectedRevision: 0 };
    await run({ ...verdict, decision: 'request_changes', reason: '价格不对' }, deskMembers.reviewer);
    const merge = { type: 'merge', prId: 'p1', candidateId, expectedSource, expectedTarget };
    await expect(run(merge)).rejects.toMatchObject({
      code: 'review',
      message: '存在未解除的退回修改'
    });
    desk.database.member(teamId, deskMembers.reviewer, ['read']);
    expect(await run(merge)).toMatchObject({ command: 'merge' });
    expect(desk.head('shared')).not.toBe(expectedTarget);
  });

  /** 平台的解析就拒绝的命令：引擎的事务还没开始。 */
  const unparsable: readonly { readonly data: Record<string, unknown>; readonly message: string }[] = [
    {
      data: { type: 'policy', stages: [], keepApprovals: true, expectedVersion: 1 },
      message: '需要审核时才能开启保留批准'
    },
    {
      data: { type: 'dismiss', prId: 'p1', reviewerId: 'u2', reason: '', expectedRevision: 0 },
      message: '请求字段不合法'
    }
  ];
  /** 推送一个内容指纹与内容不符的版本。 */
  const tampered = async (desk: TeamDesk) => {
    const { head, commit } = await branched(desk);
    const commits = [{ ...serializeCommitExchangeRecord(commit), contentFingerprint: '0'.repeat(64) }];
    return { type: 'upload', register: null, taskId: 't1', expectedHead: head, commits };
  };
  /** 同一条命令两条路各被拒一次：进程内抛出的与 HTTP 交回的是同一个 Admin 错误。 */
  const refusedAlike = async (desk: TeamDesk, data: Record<string, unknown>, message: string) => {
    const answer = await overHttp(desk)(data).catch((error: unknown) => error);
    expect(answer).toMatchObject({ error: 'invalid', message });
    const { error: code, details } = answer as { error: string; details: Record<string, unknown> };
    const refused = inProcess(desk).operation(user, teamId, appId, command(data));
    await expect(refused).rejects.toMatchObject({ name: 'CollaborationError', code, message, details });
  };

  it.each(unparsable)('平台的解析拒绝 $data.type：进程内的错误与经 HTTP 的相同', async ({ data, message }) => {
    await refusedAlike(await open(), data, message);
  });

  it('平台的解析拒绝 upload（内容指纹不符）：进程内的错误与经 HTTP 的相同', async () => {
    const desk = await open();
    await refusedAlike(desk, await tampered(desk), '版本指纹与内容不一致');
  });

  it('平台的解析留在执行里：基准的计时包含逐个复算内容指纹', async () => {
    const desk = await open();
    const execute = await inProcess(desk).prepare(user, teamId, appId, command(await tampered(desk)));
    await expect(execute()).rejects.toMatchObject({ code: 'invalid', message: '版本指纹与内容不一致' });
  });
});
