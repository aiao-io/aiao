/**
 * 命令的去向（ADMIN-US-290 阶段 E2，构建计划 T33、T36、T38、T39、§4.1、§4.3、§4.4）：Admin 自己的十六种照旧发给命令入口，走平台的十三种经真的
 * 平台客户端与传输发到平台的内存命令入口（与 Node、Edge 两个入口同一个处理函数），所以路由、请求体的解析、幂等键与回执都是平台自己的；
 * 只有内存命令入口做不出的失败（断网、网关错误）与平台后续 P-E5 的 `transition` 用替身。
 */
import {
  TeamPullClient,
  type TeamCommitPartition,
  type TeamMergePolicy,
  type TeamPullClientOptions,
  type TeamPullView,
  type TeamSubmitResult
} from '@aiao/rx-plugin-team';
import { teamExtensionError, type TeamServerExtension } from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidateSummary, Command, Commit, PullRequest, Resolution } from '../model.js';
import { readFailure } from '../read-source.js';
import { deskMembers, priceUnit, TeamDesk } from '../server/team-server.testing.js';
import { adminCommandTypes, teamCommandTypes } from '../team-commands/families.js';
import { requestFingerprint, type TeamCommandRequest } from '../team-commands/request.js';
import { CommandRoute, type CommandRouteOptions, type TeamPullTransitionRequest } from './command-route.js';
import { sessionToken } from './session-token.js';

const { owner, reviewer, merger, admin } = deskMembers;
const base = '/collaboration-api';
const workspace = { teamId: 'acme', appId: 'admin', name: '价格表' };
const direct: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };
const oneStage: TeamMergePolicy = {
  stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};

/** 收到的一次请求：方法、分区之下的路径与请求体的原文。 */
interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: string | null;
}
/** 一次请求怎么答：交给平台的内存命令入口，或换成替身的回答。 */
type Answer = (deliver: () => Promise<Response>, sent: Sent) => Promise<Response>;

/** 平台后续 P-E5 合入之前的替身：`transition()` 的签名照构建计划；路由由 {@link Scene.transition} 答。 */
class TransitionClient extends TeamPullClient {
  constructor(private readonly own: TeamPullClientOptions) {
    super(own);
  }
  async transition(partition: TeamCommitPartition, pullId: string, request: TeamPullTransitionRequest) {
    const target = `${this.own.url}/teams/${partition.teamId}/apps/${partition.appId}/pulls/${pullId}/transition`;
    const headers = { authorization: `Bearer ${await this.own.accessToken()}`, 'content-type': 'application/json' };
    const response = await this.own.fetch!(target, { method: 'POST', headers, body: JSON.stringify(request) });
    return (await response.json()) as object;
  }
}

/** 请求体里的 `meta.admin`。 */
const metaOf = (input: object) => (Reflect.get(input, 'meta') as { admin?: Record<string, string> } | undefined)?.admin;

/** 一处取值冲突的 Admin 选择。 */
const pick = (key: string, choice: Resolution['choice'] = 'source'): Resolution => ({ key, choice });

/**
 * 一个工作台与发命令的一方。平台扩展是最小的替身：照阶段 E2 的约定，带 `meta.admin` 的命令由 `afterCommand` 交回 `{ admin, fingerprint }`。
 */
async function scene(options: { policy?: TeamMergePolicy; userId?: string } = {}) {
  const { policy = oneStage, userId = owner } = options;
  /** 拒绝下一条命令的 Admin 守卫。 */
  let refusal: Error | null = null;
  /** 执行过的 Admin 命令，按先后；重放不再执行。 */
  const executed: string[] = [];
  const extension: TeamServerExtension = {
    beforePullCommand: async (_context, { input }) => {
      if (refusal !== null && metaOf(input)) throw refusal;
    },
    beforeUpload: async () => {
      if (refusal !== null) throw refusal;
    },
    afterCommand: async (_context, event) => {
      const meta = metaOf(event.input);
      if (!meta) return;
      executed.push(meta['type']);
      return { output: { admin: { done: meta['type'], order: executed.length }, fingerprint: meta['fingerprint'] } };
    }
  };
  const desk = new TeamDesk({ extension });
  const root = await desk.open(policy);

  const sent: Sent[] = [];
  let answer: Answer = deliver => deliver();
  const transition = vi.fn((body: Record<string, unknown>) =>
    Response.json({ pullId: 'pr', extension: { admin: { done: metaOf(body)?.['type'] } } })
  );
  const prefix = `${base}/teams/acme/apps/admin/`;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const request: Sent = {
      method: init.method!,
      path: input.replace(prefix, ''),
      body: (init.body as string | undefined) ?? null
    };
    sent.push(request);
    const deliver = async () =>
      request.path.endsWith('/transition') ?
        transition(JSON.parse(request.body!) as Record<string, unknown>)
      : desk.server.fetch(input.replace(base, desk.server.url), init);
    return answer(deliver, request);
  });

  const context = { id: 'same' };
  const api = {
    base,
    command: vi.fn(async (_workspace: object, command: Command): Promise<Record<string, unknown>> => ({
      via: command.type
    }))
  };
  const reads = {
    receipt: vi.fn<CommandRouteOptions['reads']['receipt']>(async () => ({
      status: 'accepted',
      value: { via: 'admin' }
    })),
    refHead: vi.fn(async (_workspace: object, ref: string) => desk.head(ref)),
    pullRequest: vi.fn<CommandRouteOptions['reads']['pullRequest']>(async () => null),
    candidateSummary: vi.fn<CommandRouteOptions['reads']['candidateSummary']>(async () => {
      throw new Error('not expected');
    }),
    reviewBranch: vi.fn<CommandRouteOptions['reads']['reviewBranch']>(async () => {
      throw new Error('not expected');
    })
  };
  const token = vi.fn(async () => desk.server.tokenOf(userId));
  const waits: number[] = [];
  const route = new CommandRoute({
    api,
    reads,
    token,
    context: () => context.id,
    userId: () => userId,
    supabase: () => ({}) as never,
    pulls: client => new TransitionClient(client),
    wait: async ms => void waits.push(ms)
  });

  let operations = 0;
  /** 带幂等键的命令。 */
  const keyed = <T extends object>(command: T) =>
    ({ operationId: `admin-op-${++operations}`, ...command }) as unknown as Command;
  /** 所有者送审一条分支：交回变更请求与合并预览。 */
  const submitted = async (branch: string, pullId = `pr-${branch}`) => {
    const source = await desk.commit(owner, branch, [priceUnit('insert', `p-${branch}`, { name: branch, amount: 1 })]);
    return desk.post<TeamSubmitResult>(owner, 'pulls/submit', {
      pullId,
      sourceRef: `tasks/${branch}`,
      title: branch,
      expectedSourceHead: source
    });
  };
  /** 主干上先有一条记录、两边各改一次的变更请求：合并预览上有一处冲突。 */
  const conflicted = async () => {
    const seed = await desk.commit(merger, 'seed', [priceUnit('insert', 'price', { name: '底价', amount: 1 })]);
    const raised = await desk.post<TeamSubmitResult>(merger, 'pulls/submit', {
      pullId: 'pr-seed',
      sourceRef: 'tasks/seed',
      title: 'seed',
      expectedSourceHead: seed
    });
    const change = (amount: number) => [priceUnit('update', 'price', { amount }, { amount: 1 })];
    await approveAndMerge(raised);
    await desk.commit(owner, 'mine', change(2));
    const other = await desk.commit(merger, 'theirs', change(3));
    await approveAndMerge(
      await desk.post<TeamSubmitResult>(merger, 'pulls/submit', {
        pullId: 'pr-theirs',
        sourceRef: 'tasks/theirs',
        title: 'theirs',
        expectedSourceHead: other
      })
    );
    return desk.post<TeamSubmitResult>(owner, 'pulls/submit', {
      pullId: 'pr-mine',
      sourceRef: 'tasks/mine',
      title: 'mine',
      expectedSourceHead: desk.head('tasks/mine')
    });
  };
  /** 审核者批准，再由有合并权的人合并。 */
  const approveAndMerge = async ({ pull, candidate }: TeamSubmitResult) => {
    const { candidateId, source, target } = candidate;
    const at = `pulls/${pull.pullId}`;
    await desk.post(reviewer, `${at}/reviews`, { verdict: 'approve', candidateId, expectedRevision: 0 });
    await desk.post(merger, `${at}/merge`, { candidateId, expectedSourceHead: source, expectedTargetHead: target });
  };
  return {
    desk,
    root,
    route,
    api,
    reads,
    token,
    waits,
    sent,
    executed,
    transition,
    keyed,
    submitted,
    conflicted,
    /** 送审一条分支之前先清空请求记录。 */
    fresh: () => sent.splice(0),
    refuse: (error: Error | null) => (refusal = error),
    answerWith: (next: Answer) => (answer = next),
    switchContext: () => (context.id = 'other'),
    /** 发过的请求：`方法 路径`。 */
    calls: () => sent.map(({ method, path }) => `${method} ${path}`),
    posts: () => sent.filter(({ method }) => method === 'POST')
  };
}
type Scene = Awaited<ReturnType<typeof scene>>;

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    value => {
      throw new Error(`expected a failure, got ${JSON.stringify(value)}`);
    },
    (error: unknown) => error
  );
/** 断网：请求没有得到回应（`deliver` 与否由用例定）。 */
const lost = () => {
  throw new TypeError('Failed to fetch');
};
/** 平台没料到的错误：两个入口都答这一份。 */
const broken: Answer = async () => Response.json({ error: 'internal', message: 'x', details: {} }, { status: 500 });
/** 读取失败的说法（`read-source.ts`）：命令没有发出，或只是没有查到。 */
const unread = { code: 'unavailable', message: '读取工作台数据失败，请稍后重试' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('发到哪一边', () => {
  it('Admin 自己的十六种原样交给命令入口，结果原样交回；不发平台，也不先读什么', async () => {
    const { route, api, sent, reads } = await scene();
    expect(adminCommandTypes).toHaveLength(16);
    for (const type of adminCommandTypes) {
      const command = { type, operationId: 'op' } as unknown as Command;
      await expect(route.prepare(workspace, command)).resolves.toBeNull();
      await expect(route.send(workspace, command)).resolves.toEqual({ via: type });
      expect(api.command).toHaveBeenLastCalledWith(workspace, command);
    }
    expect(sent).toEqual([]);
    expect(reads.refHead).not.toHaveBeenCalled();
    expect(reads.pullRequest).not.toHaveBeenCalled();
  });

  /** 平台的一种命令：准备好状态，交回命令、发命令的人与规则另定时的写法，以及应当发出的请求。 */
  const rows: readonly {
    readonly type: string;
    readonly policy?: TeamMergePolicy;
    readonly userId?: string;
    readonly calls: readonly string[];
    readonly command: (scene: Scene) => Promise<Record<string, unknown>>;
  }[] = [
    {
      type: 'upload',
      calls: ['POST commits'],
      command: async ({ desk }) => {
        const head = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
        const commit = desk.draft(owner, 'a', head, [priceUnit('update', 'p', { amount: 2 }, { amount: null })]);
        const commits = [serializeCommitExchangeRecord(commit)];
        return { type: 'upload', taskId: 'a', expectedHead: head, commits, register: null };
      }
    },
    {
      type: 'pr',
      calls: ['POST pulls'],
      command: async ({ desk }) => {
        await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
        return { type: 'pr', id: 'pr-a', taskId: 'a', title: 'a', description: '', target: 'shared' };
      }
    },
    {
      type: 'submit',
      calls: ['POST pulls/submit'],
      command: async ({ desk }) => {
        const expectedSource = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
        return { type: 'submit', id: 'pr-a', taskId: 'a', title: 'a', description: '说明', expectedSource };
      }
    },
    {
      type: 'merge_branch',
      policy: direct,
      userId: merger,
      calls: ['POST pulls/merge-branch'],
      command: async ({ desk }) => {
        const expectedSource = await desk.commit(merger, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
        return { type: 'merge_branch', taskId: 'a', title: 'a', description: '', expectedSource };
      }
    },
    {
      type: 'pr_state',
      calls: ['GET pulls/pr-a', 'POST pulls/pr-a/transition'],
      command: async ({ submitted }) => {
        await submitted('a');
        return { type: 'pr_state', prId: 'pr-a', status: 'closed', expectedRevision: 7 };
      }
    },
    {
      type: 'candidate',
      calls: ['GET pulls/pr-mine', 'POST pulls/pr-mine/candidates'],
      command: async ({ conflicted }) => {
        await conflicted();
        return { type: 'candidate', prId: 'pr-mine', expectedRevision: 1, resolutions: [pick('price/amount')] };
      }
    },
    {
      type: 'review',
      userId: reviewer,
      calls: ['POST pulls/pr-a/reviews'],
      command: async ({ submitted }) => {
        const { candidateId, source } = (await submitted('a')).candidate;
        const decided = { decision: 'approve', reason: '', expectedRevision: 0 };
        return { type: 'review', prId: 'pr-a', candidateId, expectedSource: source, ...decided };
      }
    },
    {
      type: 'dismiss',
      userId: admin,
      calls: ['POST pulls/pr-a/reviews'],
      command: async ({ desk, submitted }) => {
        const { candidateId } = (await submitted('a')).candidate;
        const blocking = { verdict: 'request_changes', candidateId, reason: '价格不对', expectedRevision: 0 };
        await desk.post(reviewer, 'pulls/pr-a/reviews', blocking);
        return { type: 'dismiss', prId: 'pr-a', reviewerId: reviewer, reason: '已核对', expectedRevision: 1 };
      }
    },
    {
      type: 'merge',
      userId: merger,
      calls: ['POST pulls/pr-a/merge'],
      command: async ({ desk, submitted }) => {
        const { candidateId, source, target } = (await submitted('a')).candidate;
        await desk.post(reviewer, 'pulls/pr-a/reviews', { verdict: 'approve', candidateId, expectedRevision: 0 });
        return { type: 'merge', prId: 'pr-a', candidateId, expectedSource: source, expectedTarget: target };
      }
    },
    {
      type: 'approve_merge',
      userId: merger,
      calls: ['POST pulls/pr-a/approve-merge'],
      command: async ({ submitted }) => {
        const { candidateId, source, target } = (await submitted('a')).candidate;
        const heads = { expectedSource: source, expectedTarget: target };
        return { type: 'approve_merge', prId: 'pr-a', candidateId, ...heads, reason: '', expectedRevision: 0 };
      }
    },
    {
      type: 'auto_merge',
      userId: merger,
      calls: ['GET pulls/pr-a', 'POST pulls/pr-a/auto-merge'],
      command: async ({ submitted }) => {
        await submitted('a');
        return { type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 };
      }
    },
    {
      type: 'policy',
      userId: admin,
      calls: ['GET workbench', 'POST workbench/policy'],
      command: async () => ({ type: 'policy', stages: oneStage.stages, expectedVersion: 0 })
    }
  ];

  it.each(rows)('走平台的 $type：发到它的接口，只先读它要的，结果是扩展写进回执的 Admin 那一份', async row => {
    const at = await scene({ policy: row.policy, userId: row.userId });
    const command = at.keyed(await row.command(at));
    if (row.type === 'policy') {
      const { policyRevision } = await at.desk.get<{ policyRevision: number }>(admin, 'workbench');
      Object.assign(command, { expectedVersion: policyRevision });
    }
    await expect(at.route.send(workspace, command)).resolves.toMatchObject({ done: row.type });
    expect(at.calls()).toEqual(row.calls);
    expect(at.api.command).not.toHaveBeenCalled();
    const body = JSON.parse(at.posts()[0].body!) as { operationId: string; meta: { admin: Record<string, unknown> } };
    expect(body.operationId).toBe(command.operationId);
    expect(body.meta.admin).toMatchObject({ type: row.type, fingerprint: await requestFingerprint(command) });
  });

  it('上面的表加上数据模式正好是走平台的十三种；数据模式只由部署登记，一个请求都不发', async () => {
    expect([...rows.map(row => row.type), 'schema'].sort()).toEqual([...teamCommandTypes].sort());
    const { route, sent, keyed, api } = await scene({ userId: admin });
    const command = keyed({ type: 'schema', schema: { version: 2 }, expectedVersion: 1 });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'forbidden',
      message: '数据模式只由部署登记'
    });
    expect(sent).toEqual([]);
    expect(api.command).not.toHaveBeenCalled();
  });
});

describe('翻译之前先读的', () => {
  it('首次推送登记分支：先读云端有没有这条引用，没有时预期头是 null；已登记的分支不读', async () => {
    const { route, desk, root, reads, posts, keyed } = await scene();
    const first = desk.draft(owner, 'a', root, [priceUnit('insert', 'p', { name: 'a' })]);
    const register = { name: '调价', base: root };
    const command = keyed({
      type: 'upload',
      taskId: 'a',
      expectedHead: root,
      commits: [serializeCommitExchangeRecord(first)] as unknown as Commit[],
      register
    });
    await expect(route.send(workspace, command)).resolves.toMatchObject({ done: 'upload' });
    expect(reads.refHead).toHaveBeenCalledExactlyOnceWith(workspace, 'tasks/a');
    expect(JSON.parse(posts()[0].body!)).toMatchObject({ expectedHead: null, meta: { register } });
    expect(desk.head('tasks/a')).toBe(first.commitId);
  });

  it('送审自己打开着的草稿：读 Admin 的修订号与平台的修订号，原地转为待审核', async () => {
    const { route, desk, reads, transition, calls, keyed } = await scene();
    const expectedSource = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    await desk.post(owner, 'pulls', { pullId: 'pr-a', sourceRef: 'tasks/a', title: 'a', draft: true });
    const draft = { id: 'pr-a', taskId: 'a', status: 'draft', revision: 6 } as PullRequest;
    reads.pullRequest.mockResolvedValue(draft);
    const described = { title: '三季度', description: '说明' };
    const command = keyed({ type: 'submit', id: 'pr-a', taskId: 'a', ...described, expectedSource });
    await expect(route.send(workspace, command)).resolves.toEqual({ done: 'submit' });
    expect(reads.pullRequest).toHaveBeenCalledExactlyOnceWith(workspace, 'pr-a');
    expect(calls()).toEqual(['GET pulls/pr-a', 'POST pulls/pr-a/transition']);
    const { pull } = await desk.get<TeamPullView>(owner, 'pulls/pr-a');
    expect(transition).toHaveBeenCalledExactlyOnceWith({
      operationId: command.operationId,
      to: 'review',
      ...described,
      expectedRevision: pull.revision,
      expectedSourceHead: expectedSource,
      meta: {
        admin: { type: 'submit', fingerprint: await requestFingerprint(command), expectedSource, revision: 6 }
      }
    });
  });

  it.each([
    ['已关闭', { status: 'closed', taskId: 'a' }],
    ['已在审核', { status: 'review', taskId: 'a' }],
    ['是别的分支的草稿', { status: 'draft', taskId: 'other' }]
  ])('送审用的标识%s：不当作草稿，由平台裁决', async (_name, found) => {
    const { route, desk, reads, keyed, calls } = await scene();
    const expectedSource = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    reads.pullRequest.mockResolvedValue({ id: 'pr-a', revision: 1, ...found } as PullRequest);
    await route.send(
      workspace,
      keyed({ type: 'submit', id: 'pr-a', taskId: 'a', title: 'a', description: '', expectedSource })
    );
    expect(calls()).toEqual(['POST pulls/submit']);
  });

  it('冲突选择按读到的预览换成平台的写法；指向的位置不在预览里时不发出', async () => {
    const { route, conflicted, keyed, calls, posts, fresh } = await scene();
    await conflicted();
    const generate = { type: 'candidate', prId: 'pr-mine', expectedRevision: 1 };
    await expect(
      route.send(workspace, keyed({ ...generate, resolutions: [pick('gone/amount')] }))
    ).rejects.toMatchObject({ code: 'stale', message: '冲突位置已变化，请刷新预览' });
    expect(calls()).toEqual(['GET pulls/pr-mine']);
    fresh();
    await route.send(workspace, keyed({ ...generate, resolutions: [pick('price/amount', 'target')] }));
    expect(JSON.parse(posts()[0].body!)).toMatchObject({
      resolutions: [{ namespace: 'public', entity: 'Price', entityId: 'price', field: 'amount', choice: 'target' }]
    });
  });

  it('修改主干保护：写明了要不要保留批准，或没有审批阶段时，不读工作台', async () => {
    const { route, desk, keyed, calls } = await scene({ userId: admin });
    const { policyRevision } = await desk.get<{ policyRevision: number }>(admin, 'workbench');
    const kept = { type: 'policy', stages: oneStage.stages, keepApprovals: true, expectedVersion: policyRevision };
    await route.send(workspace, keyed(kept));
    await route.send(workspace, keyed({ type: 'policy', stages: [], expectedVersion: policyRevision + 1 }));
    expect(calls()).toEqual(['POST workbench/policy', 'POST workbench/policy']);
  });

  it('读不到时命令没有发出：按读取失败报，不按结果不确定的命令报', async () => {
    const { route, submitted, keyed, answerWith, posts, sent, waits } = await scene({ userId: merger });
    await submitted('a');
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 });
    const failures: Answer[] = [
      async () => lost(),
      async () => Response.json({ code: 'BOOT_ERROR' }, { status: 503 }),
      async () => new Response('<html>Bad Gateway</html>', { status: 502 })
    ];
    for (const failure of failures) {
      answerWith(failure);
      await expect(route.send(workspace, command)).rejects.toMatchObject({
        code: 'unavailable',
        message: '读取工作台数据失败，请稍后重试'
      });
    }
    // 读取与命令同一份重发规则：没有回应与 503 各读 4 次，502 只读一次
    expect(sent).toHaveLength(9);
    expect(waits).toHaveLength(6);
    expect(posts()).toEqual([]);
  });

  it('读的时候平台明确拒绝：照 Admin 的说法报，不发出', async () => {
    const { route, keyed, posts } = await scene({ userId: merger });
    const command = keyed({ type: 'auto_merge', prId: 'gone', enabled: true, expectedRevision: 1 });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'not_found',
      message: '变更请求不存在'
    });
    expect(posts()).toEqual([]);
  });

  it('读的期间换了账号或工作台：不再发出', async () => {
    const { route, submitted, keyed, answerWith, posts, switchContext } = await scene({ userId: merger });
    await submitted('a');
    answerWith(deliver => {
      switchContext();
      return deliver();
    });
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 });
    await expect(route.send(workspace, command)).rejects.toMatchObject({ code: 'cancelled', message: '上下文已切换' });
    expect(posts()).toEqual([]);
  });

  it('分两步发也一样：翻译期间换了账号或工作台，不交出请求，免得以新账号发出旧账号的命令', async () => {
    const { route, submitted, keyed, answerWith, posts, switchContext } = await scene({ userId: merger });
    await submitted('a');
    answerWith(deliver => {
      switchContext();
      return deliver();
    });
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 });
    await expect(route.prepare(workspace, command)).rejects.toMatchObject({
      code: 'cancelled',
      message: '上下文已切换'
    });
    expect(posts()).toEqual([]);
  });

  it.each([
    ['读到了', async () => null],
    ['新账号读不了', async () => Promise.reject(readFailure(401, undefined))]
  ])('首次推送读云端的引用时换了账号，%s：都只报已切换', async (_name, answer) => {
    const { route, desk, root, reads, keyed, sent, switchContext } = await scene();
    reads.refHead.mockImplementation(async () => {
      switchContext();
      return answer();
    });
    const first = desk.draft(owner, 'a', root, [priceUnit('insert', 'p', { name: 'a' })]);
    const commits = [serializeCommitExchangeRecord(first)];
    const register = { name: '调价', base: root };
    const command = keyed({ type: 'upload', taskId: 'a', expectedHead: root, commits, register });
    await expect(route.prepare(workspace, command)).rejects.toMatchObject({ code: 'cancelled' });
    expect(sent).toEqual([]);
  });

  it('读的时候平台内部错误（500）：也是读不到，不按结果不确定的命令报', async () => {
    const { route, submitted, keyed, answerWith, posts } = await scene({ userId: merger });
    await submitted('a');
    answerWith(broken);
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 });
    await expect(route.prepare(workspace, command)).rejects.toMatchObject(unread);
    expect(posts()).toEqual([]);
  });
});

describe('平台的拒绝换成 Admin 的', () => {
  it('扩展的拒绝：Admin 自己的错误码、说明与详情，只发一次', async () => {
    const { route, desk, keyed, refuse, posts } = await scene();
    const expectedSource = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    refuse(teamExtensionError('blocked', 'ext:sent_back', '还有退回修改没有处理', { reviews: [{ prId: 'pr-0' }] }));
    const command = keyed({ type: 'submit', id: 'pr-a', taskId: 'a', title: 'a', description: '', expectedSource });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'review',
      message: '还有退回修改没有处理',
      details: { reviews: [{ prId: 'pr-0' }] }
    });
    expect(posts()).toHaveLength(1);
  });

  it('读到之后别人先改了一次（并发）：版本已变化，现值是重读到的 Admin 修订号，不是平台的', async () => {
    const { route, desk, submitted, keyed, reads, answerWith } = await scene({ userId: merger });
    const { pull } = await submitted('a');
    answerWith(async (deliver, { method }) => {
      if (method === 'POST') {
        const title = { title: '改过', expectedRevision: pull.revision };
        await desk.post(owner, 'pulls/pr-a/edit', title);
      }
      return deliver();
    });
    reads.pullRequest.mockResolvedValue({ id: 'pr-a', revision: 9 } as PullRequest);
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 8 });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'stale',
      message: '版本已变化，请刷新后重试',
      details: { current: 9 }
    });
    expect(reads.pullRequest).toHaveBeenCalledExactlyOnceWith(workspace, 'pr-a');
  });

  it('批准一份有冲突的预览：冲突与检查从 Admin 的预览读一次，先报冲突', async () => {
    const { route, conflicted, keyed, reads } = await scene({ userId: reviewer });
    const { candidateId, source } = (await conflicted()).candidate;
    const preview = { id: candidateId, conflicts: [{ key: 'price/amount' }], checks: [] };
    reads.candidateSummary.mockResolvedValue(preview as unknown as CandidateSummary);
    const decided = { decision: 'approve', reason: '', expectedRevision: 0 };
    const command = keyed({ type: 'review', prId: 'pr-mine', candidateId, expectedSource: source, ...decided });
    await expect(route.send(workspace, command)).rejects.toMatchObject({ code: 'conflict' });
    expect(reads.candidateSummary).toHaveBeenCalledExactlyOnceWith(workspace, candidateId);
  });

  it('回避名单上的人批准：是哪一类按 Admin 的变更请求、预览与分支算', async () => {
    const { route, desk, keyed, reads } = await scene({ userId: merger });
    const head = await desk.commit(merger, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    const { candidate } = await desk.post<TeamSubmitResult>(merger, 'pulls/submit', {
      pullId: 'pr-a',
      sourceRef: 'tasks/a',
      title: 'a',
      expectedSourceHead: head
    });
    const { candidateId, source } = candidate;
    const own = { id: 'pr-a', taskId: 'a', authorId: merger, candidateId } as PullRequest;
    reads.pullRequest.mockResolvedValue(own);
    reads.candidateSummary.mockResolvedValue({ resolutions: [], actorId: merger } as unknown as CandidateSummary);
    reads.reviewBranch.mockResolvedValue({ ownerId: merger, pastOwners: [merger], versionAuthors: [merger] });
    const decided = { decision: 'approve', reason: '', expectedRevision: 0 };
    const command = keyed({ type: 'review', prId: 'pr-a', candidateId, expectedSource: source, ...decided });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'forbidden',
      message: '不能审核自己的变更请求'
    });
    expect(reads.reviewBranch).toHaveBeenCalledExactlyOnceWith(workspace, 'a');
  });

  it('修订号不符、重读现值时读不到：仍是确定的「版本已变化」，只是没有现值', async () => {
    const { route, desk, submitted, keyed, reads } = await scene({ userId: merger });
    const { pull } = await submitted('a');
    const command = keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 8 });
    const request = await route.prepare(workspace, command);
    await desk.post(owner, 'pulls/pr-a/edit', { title: '改过', expectedRevision: pull.revision });
    reads.pullRequest.mockRejectedValue(readFailure(0, undefined));
    const refused = await failureOf(route.send(workspace, command, request));
    expect(refused).toMatchObject({ code: 'stale', message: '版本已变化，请刷新后重试' });
    expect(refused).toHaveProperty('details', {});
  });

  /** 批准一条自己送审的变更请求：平台以回避拒绝，是哪一类要读 Admin 的变更请求才知道。 */
  const ownApproval = async ({ desk, keyed }: Scene) => {
    const head = await desk.commit(merger, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    const raised = { pullId: 'pr-a', sourceRef: 'tasks/a', title: 'a', expectedSourceHead: head };
    const { candidateId, source } = (await desk.post<TeamSubmitResult>(merger, 'pulls/submit', raised)).candidate;
    const decided = { decision: 'approve', reason: '', expectedRevision: 0 };
    return keyed({ type: 'review', prId: 'pr-a', candidateId, expectedSource: source, ...decided });
  };
  /** 批准一份有冲突的预览：平台只说不能批准，是冲突还是检查要读 Admin 的预览才知道。 */
  const conflictedApproval = async ({ conflicted, keyed }: Scene) => {
    const { candidateId, source } = (await conflicted()).candidate;
    const decided = { decision: 'approve', reason: '', expectedRevision: 0 };
    return keyed({ type: 'review', prId: 'pr-mine', candidateId, expectedSource: source, ...decided });
  };
  it.each([
    { name: '回避是哪一类', userId: merger, commandOf: ownApproval },
    { name: '是冲突还是检查', userId: reviewer, commandOf: conflictedApproval }
  ])('已经拒绝，$name 读不到：说明被拒绝、请刷新，不报成结果不确定', async ({ userId, commandOf }) => {
    const at = await scene({ userId });
    const command = await commandOf(at);
    for (const read of [at.reads.pullRequest, at.reads.candidateSummary])
      read.mockRejectedValue(readFailure(0, undefined));
    await expect(at.route.send(workspace, command)).rejects.toMatchObject({
      code: 'refused',
      message: '操作被拒绝，但没有读到原因，请刷新后重试'
    });
    expect(at.posts()).toHaveLength(1);
    expect(at.executed).toEqual([]);
  });

  it('已经拒绝、写详情时会话已失效：照会话失效报，由调用方退出登录', async () => {
    const at = await scene({ userId: merger });
    const command = await ownApproval(at);
    at.reads.pullRequest.mockRejectedValue(readFailure(401, undefined));
    await expect(at.route.send(workspace, command)).rejects.toMatchObject({
      code: 'unauthenticated',
      message: '会话已失效，请重新登录'
    });
  });

  it('推送时云端已有别的版本：分叉，带云端此刻的头', async () => {
    const { route, desk, keyed } = await scene();
    const head = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    const mine = desk.draft(owner, 'a', head, [priceUnit('update', 'p', { amount: 2 }, { amount: null })]);
    const remoteHead = await desk.commit(owner, 'a', [priceUnit('update', 'p', { amount: 3 }, { amount: null })]);
    const commits = [serializeCommitExchangeRecord(mine)];
    const command = keyed({ type: 'upload', taskId: 'a', expectedHead: head, commits, register: null });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'diverged',
      message: '此分支已分叉，请另存为新分支',
      details: { remoteHead }
    });
  });

  it('推送被扩展以分叉拒绝：带扩展给的云端头', async () => {
    const { route, desk, keyed, refuse } = await scene();
    const head = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    const mine = desk.draft(owner, 'a', head, [priceUnit('update', 'p', { amount: 2 }, { amount: null })]);
    refuse(teamExtensionError('conflict', 'ext:diverged', '此分支已分叉，请另存为新分支', { remoteHead: 'h9' }));
    const commits = [serializeCommitExchangeRecord(mine)];
    const command = keyed({ type: 'upload', taskId: 'a', expectedHead: head, commits, register: null });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'diverged',
      details: { remoteHead: 'h9' }
    });
  });

  it('同一个幂等键换了参数：拒绝，不当作重放', async () => {
    const { route, desk, keyed } = await scene();
    const expectedSource = await desk.commit(owner, 'a', [priceUnit('insert', 'p', { name: 'a' })]);
    const command = keyed({ type: 'submit', id: 'pr-a', taskId: 'a', title: 'a', description: '', expectedSource });
    await route.send(workspace, command);
    await expect(route.send(workspace, { ...command, title: 'b' } as Command)).rejects.toMatchObject({
      code: 'idempotency',
      message: '幂等键已绑定其他请求或参数'
    });
  });

  it('取不到会话：令牌函数自己的错误原样交出，没有请求', async () => {
    const { route, token, keyed, sent } = await scene();
    const signedOut = new Error('请重新登录');
    token.mockRejectedValue(signedOut);
    const command = keyed({ type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' });
    expect(await failureOf(route.send(workspace, command))).toBe(signedOut);
    expect(sent).toEqual([]);
  });

  it('平台的结果里没有 Admin 那一份：按内部错误报出，不拿平台自己的结果凑', async () => {
    const { route, keyed, answerWith } = await scene();
    answerWith(async () => Response.json({ pullId: 'pr', status: 'merged' }));
    const command = keyed({ type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'internal',
      message: '回执缺少 Admin 结果'
    });
  });
});

describe('没有收到结果：四次之后按结果不确定交给调用方', () => {
  let at: Scene;
  let command: Command;
  let stored: TeamCommandRequest;
  /** 平台执行了，回应丢在路上。 */
  const swallowed: Answer = async deliver => {
    await deliver();
    return lost();
  };
  beforeEach(async () => {
    at = await scene({ userId: merger });
    await at.submitted('a');
    command = at.keyed({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision: 1 });
    stored = (await at.route.prepare(workspace, command))!;
    at.fresh();
  });

  it('翻译好的请求交给发送就不再读、不再翻译；回应丢了自动重发，四次逐字节相同，平台只执行一次', async () => {
    at.answerWith(swallowed);
    await expect(at.route.send(workspace, command, stored)).rejects.toMatchObject({
      code: 'network',
      message: '网络中断：没有收到服务端的回应，可以按原请求重试'
    });
    expect(at.calls()).toEqual(Array(4).fill('POST pulls/pr-a/auto-merge'));
    expect(new Set(at.sent.map(({ body }) => body))).toEqual(new Set([JSON.stringify(stored.body)]));
    expect(at.waits).toEqual([500, 1000, 2000]);
    expect(at.executed).toEqual(['auto_merge']);
  });

  it('联网后确认结果：只查回执、不重发，交回当时的结果', async () => {
    at.answerWith(swallowed);
    await failureOf(at.route.send(workspace, command, stored));
    at.answerWith(deliver => deliver());
    at.fresh();
    await expect(at.route.receipt(workspace, command)).resolves.toEqual({
      status: 'accepted',
      value: { done: 'auto_merge', order: 1 }
    });
    expect(at.calls()).toEqual([`GET receipts/pulls/${command.operationId}`]);
    expect(at.executed).toEqual(['auto_merge']);
  });

  it('用户点重试：发存下的那一份，与第一次逐字节相同；平台的修订号早已前进，照样交回原来的结果', async () => {
    at.answerWith(swallowed);
    await failureOf(at.route.send(workspace, command, stored));
    at.answerWith(deliver => deliver());
    at.fresh();
    // 存进本机记录再读出来
    const kept = JSON.parse(JSON.stringify(stored)) as TeamCommandRequest;
    await expect(at.route.send(workspace, command, kept)).resolves.toEqual({ done: 'auto_merge', order: 1 });
    expect(at.sent).toEqual([{ method: 'POST', path: 'pulls/pr-a/auto-merge', body: JSON.stringify(stored.body) }]);
    expect(at.reads.pullRequest).not.toHaveBeenCalled();
    // 重新翻译一遍就不是同一个请求了：平台的修订号变了
    const again = (await at.route.prepare(workspace, command))!;
    expect(JSON.stringify(again.body)).not.toBe(JSON.stringify(stored.body));
    await expect(at.route.send(workspace, command, again)).rejects.toMatchObject({ code: 'idempotency' });
  });

  it('没有送到服务端：确认时没有回执，重试才执行', async () => {
    at.answerWith(async () => lost());
    await failureOf(at.route.send(workspace, command, stored));
    at.answerWith(deliver => deliver());
    await expect(at.route.receipt(workspace, command)).resolves.toEqual({ status: 'unknown' });
    expect(at.executed).toEqual([]);
    await expect(at.route.send(workspace, command, stored)).resolves.toMatchObject({ done: 'auto_merge' });
    expect(at.executed).toEqual(['auto_merge']);
  });

  it.each([
    ['暂时不可用（504）', () => new Response(null, { status: 504 }), 'unavailable', 4],
    ['网关的错误页（502）', () => new Response('<html>', { status: 502 }), 'uncertain', 1],
    ['2xx 但不是 JSON', () => new Response('<html>', { status: 200 }), 'uncertain', 1]
  ] as const)('%s', async (_name, reply, code, times) => {
    at.answerWith(async () => reply());
    await expect(at.route.send(workspace, command, stored)).rejects.toMatchObject({ code });
    expect(at.sent).toHaveLength(times);
  });

  it('推送也一样：四次逐字节相同，按上传的回执确认，按同一批版本重发交回原来的回执', async () => {
    const { desk, route, sent, fresh, answerWith, keyed } = at;
    const head = await desk.commit(merger, 'b', [priceUnit('insert', 'q', { name: 'b' })]);
    const next = desk.draft(merger, 'b', head, [priceUnit('update', 'q', { amount: 2 }, { amount: null })]);
    const commits = [serializeCommitExchangeRecord(next)];
    const upload = keyed({ type: 'upload', taskId: 'b', expectedHead: head, commits, register: null });
    answerWith(swallowed);
    await expect(route.send(workspace, upload)).rejects.toMatchObject({ code: 'network' });
    const bodies = new Set(sent.map(({ body }) => body));
    expect(sent).toHaveLength(4);
    expect(bodies.size).toBe(1);
    answerWith(deliver => deliver());
    fresh();
    const receipt = await route.receipt(workspace, upload);
    expect(receipt).toMatchObject({ status: 'accepted', value: { done: 'upload' } });
    // 推送不存请求：按本机的同一批版本再翻译一遍，与第一次逐字节相同
    await expect(route.send(workspace, upload)).resolves.toEqual(receipt.value);
    expect(at.calls()).toEqual([`GET receipts/commits/${upload.operationId}`, 'POST commits']);
    expect(bodies).toContain(at.posts()[0].body);
    expect(at.executed).toEqual(['upload']);
  });
});

describe('按幂等键查回执：到执行它的那一边查', () => {
  it('Admin 自己的查 Admin 的回执表，结果原样', async () => {
    const { route, reads, sent } = await scene();
    for (const type of ['thread', 'fork', 'succeed', 'rename_task']) {
      await expect(route.receipt(workspace, { type, operationId: 'op' })).resolves.toEqual({
        status: 'accepted',
        value: { via: 'admin' }
      });
      expect(reads.receipt).toHaveBeenLastCalledWith(workspace, 'op');
    }
    expect(sent).toEqual([]);
  });

  it('走平台的查平台：推送查上传的回执，其余查变更请求命令的回执；没有即没有收到', async () => {
    const { route, reads, calls, fresh } = await scene();
    for (const type of teamCommandTypes.filter(type => type !== 'schema')) {
      fresh();
      await expect(route.receipt(workspace, { type, operationId: 'op-1' })).resolves.toEqual({ status: 'unknown' });
      expect(calls()).toEqual([`GET receipts/${type === 'upload' ? 'commits' : 'pulls'}/op-1`]);
    }
    expect(reads.receipt).not.toHaveBeenCalled();
  });

  it('不留回执的命令（订阅、标记已读、登记数据模式）不发请求', async () => {
    const { route, reads, sent } = await scene();
    for (const type of ['subscribe', 'read_notice', 'schema'])
      await expect(route.receipt(workspace, { type, operationId: 'op' })).resolves.toEqual({ status: 'unknown' });
    expect(reads.receipt).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('修改主干保护的回执也在变更请求命令那一边', async () => {
    const { route, desk, keyed } = await scene({ userId: admin });
    const { policyRevision } = await desk.get<{ policyRevision: number }>(admin, 'workbench');
    const command = keyed({ type: 'policy', stages: [], expectedVersion: policyRevision });
    const value = await route.send(workspace, command);
    await expect(route.receipt(workspace, command)).resolves.toEqual({ status: 'accepted', value });
  });

  it('查不到服务端：按读取失败报，不当作没有收到；会话失效、换了账号各照原来的说法', async () => {
    const { route, answerWith, switchContext, sent } = await scene();
    const request = { type: 'merge', operationId: 'op' };
    answerWith(async () => lost());
    await expect(route.receipt(workspace, request)).rejects.toMatchObject({
      code: 'unavailable',
      message: '读取工作台数据失败，请稍后重试'
    });
    expect(sent).toHaveLength(4);
    answerWith(async () => Response.json({ error: 'unauthenticated', message: 'x', details: {} }, { status: 401 }));
    await expect(route.receipt(workspace, request)).rejects.toMatchObject({
      code: 'unauthenticated',
      message: '会话已失效，请重新登录'
    });
    answerWith(async () => {
      switchContext();
      return new Response(null, { status: 503 });
    });
    await expect(route.receipt(workspace, request)).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('查的时候平台内部错误（500）：也是读取失败，不按命令的内部错误报', async () => {
    const { route, answerWith } = await scene();
    answerWith(broken);
    await expect(route.receipt(workspace, { type: 'merge', operationId: 'op' })).rejects.toMatchObject(unread);
  });

  it('令牌已过期、连不上 Auth 换不了新的：按读取失败报，不当作会话失效（那会退出登录）；命令按暂时不可用报', async () => {
    const { route, token, keyed, sent } = await scene();
    const unreachable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 });
    const auth = { getSession: async () => ({ data: { session: null }, error: unreachable }) };
    token.mockImplementation(() => sessionToken({ auth } as never, owner));
    await expect(route.receipt(workspace, { type: 'merge', operationId: 'op' })).rejects.toMatchObject(unread);
    const command = keyed({ type: 'merge', prId: 'pr', candidateId: 'c', expectedSource: 's', expectedTarget: 't' });
    await expect(route.send(workspace, command)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试'
    });
    expect(sent).toEqual([]);
  });

  it('回执里没有 Admin 那一份：按内部错误报出', async () => {
    const { route, answerWith } = await scene();
    answerWith(async () => Response.json({ operationId: 'op', status: 'merged' }));
    await expect(route.receipt(workspace, { type: 'merge', operationId: 'op' })).rejects.toMatchObject({
      code: 'internal',
      message: '回执缺少 Admin 结果'
    });
  });
});
