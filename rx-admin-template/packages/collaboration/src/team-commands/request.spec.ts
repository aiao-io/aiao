/**
 * Admin 命令翻成平台请求（ADMIN-US-290 阶段 E2，构建计划 T12、§4.3）：每种命令发到哪个接口、请求体有哪些字段、`meta.admin` 带什么，逐行
 * 钉住；要先读的平台状态缺了就报错，不猜。
 */
import { teamExtensionMetaLimit, type TeamPullView, type TeamWorkbench } from '@aiao/rx-plugin-team';
import {
  TeamCommitError,
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamCommitUpload,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand
} from '@aiao/rx-plugin-team/server';
import { memoryTeamServer, teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { describe, expect, it } from 'vitest';
import { withFingerprint } from '../commit.js';
import type { Command, Commit, Stage } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { refusalErrorOf } from './errors.js';
import { platformMetaTypes, teamCommandTypes, type TeamCommand, type TeamCommandType } from './families.js';
import {
  commandPrint,
  requestFingerprint,
  teamRequestOf,
  type TeamCommandRequest,
  type TeamRequestFacts
} from './request.js';

const operationId = 'op-1';
const commit = (commitId: string, parentId: string): Commit =>
  withFingerprint({
    commitId,
    parentIds: [parentId],
    kind: 'normal',
    message: '调价',
    authorId: 'u1',
    createdAt: '2026-12-01T00:00:00.000Z',
    units: [
      {
        namespace: 'shop',
        entity: 'Price',
        entityId: 'p1',
        operation: 'update',
        patch: { amount: 2 },
        inversePatch: { amount: 1 },
        unitId: 'unit-1',
        transactionId: null,
        origin: 'local'
      }
    ]
  });
const commits = [commit('c1', 'c0'), commit('c2', 'c1')];
const partition = { teamId: '00000000-0000-4000-8000-000000000001', appId: 'admin' };

/** 读到的平台 PR：平台的修订号是 4；预览上有一处没处理的冲突，另一处已经选过。 */
const view = {
  pull: { pullId: 'pr-1', revision: 4 },
  candidate: {
    conflicts: [{ namespace: 'shop', entity: 'Price', entityId: 'p1', field: 'amount', source: 1, target: 2 }],
    resolutions: [{ namespace: 'shop', entity: 'Product', entityId: 'q1', field: 'name', choice: 'source' }]
  }
} as unknown as TeamPullView;
const workbench = (keepApprovals: boolean) => ({ policy: { stages: [], keepApprovals } }) as unknown as TeamWorkbench;

/** 翻译一条命令：交回请求去掉 `meta` 之后的样子，与 `meta` 本身。 */
async function translated(command: TeamCommand, facts: TeamRequestFacts = {}) {
  const request = await teamRequestOf(command, facts);
  const { meta, ...body } = request.body;
  const { admin, ...register } = meta as { admin: Record<string, unknown> };
  const { fingerprint, ...extras } = admin;
  expect(fingerprint).toBe(await requestFingerprint(command));
  return { client: request.client, call: request.call, path: request.path, body, admin: extras, register };
}

/** 一段工作抛出的错误；没有抛为 `null`。 */
function thrownBy(work: () => unknown): unknown {
  try {
    work();
    return null;
  } catch (error) {
    return error;
  }
}

describe('推送', () => {
  const upload = {
    type: 'upload',
    operationId,
    taskId: 't1',
    expectedHead: 'c0',
    commits,
    register: null
  } satisfies TeamCommand;
  const sent = { client: 'commits', call: 'upload', path: 'commits' };

  it('已登记的分支：预期头照命令的，不带登记信息', async () => {
    expect(await translated(upload)).toEqual({
      ...sent,
      body: { operationId, ref: 'tasks/t1', expectedHead: 'c0', commits },
      admin: { type: 'upload' },
      register: {}
    });
  });

  const registering = { ...upload, register: { name: '调价', base: 'c0', originBase: null } } satisfies TeamCommand;

  it('登记分支：预期头是 null；引用正停在命令的预期头上（已经建好、还没有版本）才照命令的', async () => {
    const meta = { admin: { type: 'upload' }, register: { register: { name: '调价', base: 'c0' } } };
    const body = { operationId, ref: 'tasks/t1', commits };
    for (const [refHead, expectedHead] of [
      [null, null],
      ['c0', 'c0'],
      ['c2', null]
    ])
      expect(await translated(registering, { refHead }), String(refHead)).toEqual({
        ...sent,
        body: { ...body, expectedHead },
        ...meta
      });
    await expect(teamRequestOf(registering, {})).rejects.toThrow(/refHead/);
  });

  it('回应丢了之后重翻：读到的头已是这一批的最后一个版本，平台交回原来的回执；换一个幂等键即分叉，不覆盖', async () => {
    const server = memoryTeamServer({ extension: {} });
    const { teamId, appId } = partition;
    server.database.member(teamId, 'u1', ['read', 'edit']);
    const root = teamTestCommit({ commitId: 'c0', parentId: null, authorId: null });
    await server.upload('u1', partition, { ref: 'shared', expectedHead: null, commits: [root] });
    const send = async (command: TeamCommand, refHead: string | null) => {
      const { path, body } = await teamRequestOf(command, { refHead });
      const response = await server.fetch(`${server.url}/teams/${teamId}/apps/${appId}/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${server.tokenOf('u1')}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const first = await send(registering, null);
    expect(first).toMatchObject({ status: 200, body: { ref: 'tasks/t1', head: 'c2' } });
    expect(await send(registering, 'c2')).toEqual(first);
    expect(await send({ ...registering, operationId: 'op-2' }, 'c2')).toMatchObject({
      status: 409,
      body: { error: 'diverged', details: { head: 'c2' } }
    });
  });

  it('命令的预期头不是登记的起点：请求体照旧是 null，预期头写进 meta.admin；与起点相同时不带这一项', async () => {
    const elsewhere = { ...registering, expectedHead: 'c9' } satisfies TeamCommand;
    for (const refHead of [null, 'c2'])
      expect(await translated(elsewhere, { refHead }), String(refHead)).toMatchObject({
        body: { expectedHead: null },
        admin: { type: 'upload', expectedHead: 'c9' }
      });
    const stopped = await translated(elsewhere, { refHead: 'c9' });
    expect(stopped.body['expectedHead']).toBe('c9');
    expect(stopped.admin).toEqual({ type: 'upload' });
  });

  it('声明了原起点就带上它', async () => {
    const register = { name: '调价', base: 'c0', originBase: 'b0' };
    expect((await translated({ ...upload, register }, { refHead: null })).register).toEqual({ register });
  });
});

describe('建变更请求与送审', () => {
  const draft = { id: 'pr-1', taskId: 't1', title: '三季度报价', description: '说明' };
  const described = { sourceRef: 'tasks/t1', title: '三季度报价', description: '说明' };
  const submit = { type: 'submit', operationId, ...draft, expectedSource: 'c2' } satisfies TeamCommand;

  it('建草稿：标识由客户端给，合入目标进 meta', async () => {
    expect(await translated({ type: 'pr', operationId, ...draft, target: 'shared' })).toEqual({
      client: 'pulls',
      call: 'create',
      path: 'pulls',
      body: { operationId, pullId: 'pr-1', ...described, draft: true },
      admin: { type: 'pr', target: 'shared' },
      register: {}
    });
  });

  it('送审：没有打开着的草稿时一步建出待审核的', async () => {
    expect(await translated(submit, { draft: null })).toEqual({
      client: 'pulls',
      call: 'submit',
      path: 'pulls/submit',
      body: { operationId, pullId: 'pr-1', ...described, expectedSourceHead: 'c2' },
      admin: { type: 'submit', expectedSource: 'c2' },
      register: {}
    });
  });

  it('送审自己打开着的草稿：在平台上一步转为待审核，平台的修订号进请求体、Admin 的进 meta', async () => {
    expect(await translated(submit, { draft: { revision: 9 }, view })).toEqual({
      client: 'pulls',
      call: 'transition',
      path: 'pulls/pr-1/transition',
      body: {
        operationId,
        to: 'review',
        title: '三季度报价',
        description: '说明',
        expectedRevision: 4,
        expectedSourceHead: 'c2'
      },
      admin: { type: 'submit', expectedSource: 'c2', revision: 9 },
      register: {}
    });
  });

  it('不知道有没有草稿、或没读草稿在平台上的修订号：报错，不猜', async () => {
    await expect(teamRequestOf(submit, {})).rejects.toThrow(/draft/);
    await expect(teamRequestOf(submit, { draft: { revision: 9 } })).rejects.toThrow(/view/);
  });

  it('一键合并：不带变更请求的标识，由平台生成', async () => {
    const { id, ...branch } = draft;
    expect(id).toBe('pr-1');
    expect(await translated({ type: 'merge_branch', operationId, ...branch, expectedSource: 'c2' })).toEqual({
      client: 'pulls',
      call: 'mergeBranch',
      path: 'pulls/merge-branch',
      body: { operationId, ...described, expectedSourceHead: 'c2' },
      admin: { type: 'merge_branch', expectedSource: 'c2' },
      register: {}
    });
  });
});

describe('变更请求上的命令', () => {
  const pulls = (call: string, path: string) => ({ client: 'pulls', call, path, register: {} });
  const revised = { prId: 'pr-1', expectedRevision: 7 };

  it('改状态：一律经平台的 transition', async () => {
    for (const status of ['draft', 'review', 'closed'] as const)
      expect(await translated({ type: 'pr_state', operationId, ...revised, status }, { view })).toEqual({
        ...pulls('transition', 'pulls/pr-1/transition'),
        body: { operationId, to: status, expectedRevision: 4 },
        admin: { type: 'pr_state', revision: 7 }
      });
  });

  it('自动合并的开关', async () => {
    expect(await translated({ type: 'auto_merge', operationId, ...revised, enabled: true }, { view })).toEqual({
      ...pulls('autoMerge', 'pulls/pr-1/auto-merge'),
      body: { operationId, enabled: true, expectedRevision: 4 },
      admin: { type: 'auto_merge', revision: 7 }
    });
  });

  it('要平台修订号的命令没给读到的变更请求：报错', async () => {
    const commands: TeamCommand[] = [
      { type: 'pr_state', operationId, ...revised, status: 'closed' },
      { type: 'auto_merge', operationId, ...revised, enabled: false },
      { type: 'candidate', operationId, ...revised, resolutions: [] }
    ];
    for (const command of commands) await expect(teamRequestOf(command, {}), command.type).rejects.toThrow(/view/);
  });

  it('批准与退回修改：预期修订号是审核者自己的，原样；审核的那个分支头进 meta', async () => {
    const review = { type: 'review', operationId, ...revised, expectedSource: 'c2' } as const;
    expect(await translated({ ...review, decision: 'approve', candidateId: 'k1', reason: '' })).toEqual({
      ...pulls('review', 'pulls/pr-1/reviews'),
      body: { operationId, verdict: 'approve', candidateId: 'k1', reason: '', expectedRevision: 7 },
      admin: { type: 'review', expectedSource: 'c2' }
    });
    const sentBack = await translated({ ...review, decision: 'request_changes', candidateId: null, reason: '改价' });
    expect(sentBack.body).toEqual({
      operationId,
      verdict: 'request_changes',
      candidateId: null,
      reason: '改价',
      expectedRevision: 7
    });
  });

  it('批准没有带预览：与命令入口同一句「尚未生成最终合并预览，检查未通过」，不产生请求', async () => {
    const review = { type: 'review', operationId, ...revised, expectedSource: 'c2', reason: '' } as const;
    await expect(teamRequestOf({ ...review, decision: 'approve', candidateId: null }, {})).rejects.toEqual(
      expect.objectContaining({ code: 'candidate', message: '尚未生成最终合并预览，检查未通过', details: {} })
    );
  });

  it('撤销阻塞意见', async () => {
    expect(await translated({ type: 'dismiss', operationId, ...revised, reviewerId: 'u2', reason: '已处理' })).toEqual({
      ...pulls('review', 'pulls/pr-1/reviews'),
      body: { operationId, verdict: 'dismiss', reviewerId: 'u2', reason: '已处理', expectedRevision: 7 },
      admin: { type: 'dismiss' }
    });
  });

  it('合并，批准并合并', async () => {
    const heads = { prId: 'pr-1', candidateId: 'k1', expectedSource: 'c2', expectedTarget: 'm1' };
    const expected = { candidateId: 'k1', expectedSourceHead: 'c2', expectedTargetHead: 'm1' };
    expect(await translated({ type: 'merge', operationId, ...heads })).toEqual({
      ...pulls('merge', 'pulls/pr-1/merge'),
      body: { operationId, ...expected },
      admin: { type: 'merge' }
    });
    expect(
      await translated({ type: 'approve_merge', operationId, ...heads, reason: '好', expectedRevision: 2 })
    ).toEqual({
      ...pulls('approveAndMerge', 'pulls/pr-1/approve-merge'),
      body: { operationId, ...expected, reason: '好', expectedRevision: 2 },
      admin: { type: 'approve_merge' }
    });
  });

  it('变更请求的标识进路径之前转义', async () => {
    const command = { type: 'merge', operationId, prId: 'a/b', candidateId: 'k', expectedSource: 's' } as const;
    expect((await teamRequestOf({ ...command, expectedTarget: 't' }, {})).path).toBe('pulls/a%2Fb/merge');
  });
});

describe('生成合并预览的冲突选择', () => {
  const candidate = (key: string, choice: 'source' | 'custom', value?: number) =>
    ({
      type: 'candidate',
      operationId,
      prId: 'pr-1',
      expectedRevision: 7,
      resolutions: [{ key, choice, ...(value === undefined ? {} : { value }) }]
    }) satisfies TeamCommand;

  it('没有选择：请求体里是空的', async () => {
    const empty = { ...candidate('p1/amount', 'source'), resolutions: [] };
    expect(await translated(empty, { view: { ...view, candidate: null } })).toEqual({
      client: 'pulls',
      call: 'generateCandidate',
      path: 'pulls/pr-1/candidates',
      body: { operationId, expectedRevision: 4, resolutions: [] },
      admin: { type: 'candidate', revision: 7 },
      register: {}
    });
  });

  it('按当前预览里的冲突找到记录在平台上的位置；已经选过的那几处可以改选', async () => {
    const { body } = await translated(candidate('p1/amount', 'custom', 5), { view });
    expect(body['resolutions']).toEqual([
      { namespace: 'shop', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'custom', value: 5 }
    ]);
    const changed = await translated(candidate('q1/name', 'source'), { view });
    expect(changed.body['resolutions']).toEqual([
      { namespace: 'shop', entity: 'Product', entityId: 'q1', field: 'name', choice: 'source' }
    ]);
  });

  it('不在预览里的位置：stale「冲突位置已变化，请刷新预览」，不产生请求', async () => {
    const moved = expect.objectContaining({ code: 'stale', message: '冲突位置已变化，请刷新预览' });
    await expect(teamRequestOf(candidate('gone/amount', 'source'), { view })).rejects.toEqual(moved);
    await expect(
      teamRequestOf(candidate('p1/amount', 'source'), { view: { ...view, candidate: null } })
    ).rejects.toEqual(moved);
  });
});

describe('主干保护与数据模式', () => {
  const stages: Stage[] = [{ id: 's1', name: '初审', minimum: 1, reviewers: ['u2'], after: [] }];
  const policy = (extra: { stages?: Stage[]; keepApprovals?: boolean }) =>
    ({ type: 'policy', operationId, expectedVersion: 3, stages, ...extra }) satisfies TeamCommand;
  const kept = async (command: TeamCommand, facts: TeamRequestFacts = {}) =>
    ((await translated(command, facts)).body['policy'] as { keepApprovals: boolean }).keepApprovals;

  it('修改主干保护：阶段原样，合并方式固定是压缩合并', async () => {
    expect(await translated(policy({ keepApprovals: true }))).toEqual({
      client: 'pulls',
      call: 'setPolicy',
      path: 'workbench/policy',
      body: { operationId, expectedRevision: 3, policy: { stages, keepApprovals: true, mergeMethod: 'squash' } },
      admin: { type: 'policy' },
      register: {}
    });
  });

  it('没写保留批准：沿用读到的现值；没有阶段时一定是关，不用读', async () => {
    expect(await kept(policy({}), { workbench: workbench(true) })).toBe(true);
    expect(await kept(policy({}), { workbench: workbench(false) })).toBe(false);
    expect(await kept(policy({ keepApprovals: false }))).toBe(false);
    expect(await kept(policy({ stages: [] }))).toBe(false);
    await expect(teamRequestOf(policy({}), {})).rejects.toThrow(/workbench/);
  });

  it('写明的保留批准原样发，没有阶段时也一样：平台的解析拒绝，换回来是命令入口的「需要审核时才能开启保留批准」', async () => {
    const { body } = await translated(policy({ stages: [], keepApprovals: true }));
    expect(body['policy']).toEqual({ stages: [], keepApprovals: true, mergeMethod: 'squash' });
    const refused = thrownBy(() => parseTeamPolicyCommand(body));
    expect(refused).toBeInstanceOf(TeamCommitError);
    expect(refusalErrorOf(refused as TeamCommitError, { command: 'policy' })).toMatchObject({
      code: 'invalid',
      message: '需要审核时才能开启保留批准',
      details: {}
    });
  });

  it.each<[string, Stage[], string]>([
    ['标识重复', [stages[0], stages[0]], '审批阶段或人数无效'],
    ['人数为 0', [{ ...stages[0], minimum: 0 }], '审批阶段或人数无效'],
    ['人数超过 100', [{ ...stages[0], minimum: 101 }], '审批阶段或人数无效'],
    [
      '前置排在后面',
      [
        { ...stages[0], after: ['s2'] },
        { ...stages[0], id: 's2' }
      ],
      '审批前置阶段必须位于当前阶段之前'
    ]
  ])('阶段%s：与命令入口同一句 invalid，不产生请求', async (_name, wrong, message) => {
    await expect(teamRequestOf(policy({ stages: wrong, keepApprovals: false }), {})).rejects.toEqual(
      expect.objectContaining({ code: 'invalid', message, details: {} })
    );
  });

  it('会话里登记数据模式：forbidden「数据模式只由部署登记」，不产生请求', async () => {
    const schema = { ...assetSchema, schemaVersion: 2 };
    await expect(teamRequestOf({ type: 'schema', operationId, schema, expectedVersion: 1 }, {})).rejects.toEqual(
      expect.objectContaining({ code: 'forbidden', message: '数据模式只由部署登记' })
    );
  });

  it('清单格式不对：先于「只由部署登记」以 invalid 拒绝，与命令入口的解析同一句', async () => {
    for (const manifest of [{ schemaVersion: 2 }, { schemaVersion: 0, entities: assetSchema.entities }, {}]) {
      const schema = { type: 'schema', operationId, schema: manifest, expectedVersion: 1 };
      await expect(teamRequestOf(schema as unknown as TeamCommand, {}), JSON.stringify(manifest)).rejects.toEqual(
        expect.objectContaining({ code: 'invalid', message: '数据模式清单格式错误' })
      );
    }
  });
});

/** 每种走平台的命令一条，连同它要先读的。 */
const samples: Record<Exclude<TeamCommandType, 'schema'>, [TeamCommand, TeamRequestFacts]> = {
  upload: [{ type: 'upload', operationId, taskId: 't1', expectedHead: 'c0', commits, register: null }, {}],
  pr: [{ type: 'pr', operationId, id: 'pr-1', taskId: 't1', title: 't', description: '', target: 'shared' }, {}],
  submit: [
    { type: 'submit', operationId, id: 'pr-1', taskId: 't1', title: 't', description: '', expectedSource: 'c2' },
    { draft: null }
  ],
  merge_branch: [
    { type: 'merge_branch', operationId, taskId: 't1', title: 't', description: '', expectedSource: 'c2' },
    {}
  ],
  pr_state: [{ type: 'pr_state', operationId, prId: 'pr-1', status: 'closed', expectedRevision: 1 }, { view }],
  candidate: [{ type: 'candidate', operationId, prId: 'pr-1', expectedRevision: 1, resolutions: [] }, { view }],
  review: [
    {
      type: 'review',
      operationId,
      prId: 'pr-1',
      candidateId: 'k1',
      expectedSource: 'c2',
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    },
    {}
  ],
  dismiss: [{ type: 'dismiss', operationId, prId: 'pr-1', reviewerId: 'u2', reason: 'r', expectedRevision: 1 }, {}],
  merge: [
    { type: 'merge', operationId, prId: 'pr-1', candidateId: 'k1', expectedSource: 'c2', expectedTarget: 'm1' },
    {}
  ],
  approve_merge: [
    {
      type: 'approve_merge',
      operationId,
      prId: 'pr-1',
      candidateId: 'k1',
      expectedSource: 'c2',
      expectedTarget: 'm1',
      reason: '',
      expectedRevision: 0
    },
    {}
  ],
  auto_merge: [{ type: 'auto_merge', operationId, prId: 'pr-1', enabled: true, expectedRevision: 1 }, { view }],
  policy: [{ type: 'policy', operationId, stages: [], expectedVersion: 1 }, {}]
};

describe('请求与平台对得上', () => {
  /**
   * 平台的解析，按接口。这个分支上的平台还不收 PR 命令的 `meta`，也还没有 `transition`：去掉 `meta` 再交给解析，`transition` 不在这里核对。
   */
  const parsers: Record<string, ((body: unknown) => unknown) | undefined> = {
    upload: body => parseTeamCommitUpload(partition, body),
    create: parseTeamPullCreateCommand,
    submit: parseTeamSubmitCommand,
    mergeBranch: parseTeamSubmitCommand,
    generateCandidate: parseTeamCandidateCommand,
    review: parseTeamReviewCommand,
    merge: parseTeamMergeCommand,
    approveAndMerge: parseTeamApproveMergeCommand,
    autoMerge: parseTeamAutoMergeCommand,
    setPolicy: parseTeamPolicyCommand
  };
  const each = async (check: (request: TeamCommandRequest, type: TeamCommandType) => void) => {
    for (const [command, facts] of Object.values(samples)) check(await teamRequestOf(command, facts), command.type);
  };

  it('除数据模式之外每种走平台的命令都有一条样例', () => {
    expect(Object.keys(samples).sort()).toEqual(teamCommandTypes.filter(type => type !== 'schema').sort());
  });

  it('请求体过得了平台的解析，没有多余字段；幂等键就是 Admin 的，写在最前面', async () => {
    await each((request, type) => {
      expect(Object.keys(request.body)[0], type).toBe('operationId');
      expect(request.body['operationId'], type).toBe(operationId);
      const { meta, ...body } = JSON.parse(JSON.stringify(request.body)) as Record<string, unknown>;
      expect(meta, type).toMatchObject({ admin: { type } });
      const parse = parsers[request.call];
      if (parse === undefined) expect(request.call, type).toBe('transition');
      else expect(() => parse(request.call === 'upload' ? { ...body, meta } : body), type).not.toThrow();
    });
  });

  it('meta.admin.type 是那条平台命令认的（X6）', async () => {
    const names: Record<string, keyof typeof platformMetaTypes> = {
      create: 'create',
      submit: 'submit',
      mergeBranch: 'merge_branch',
      transition: 'transition',
      generateCandidate: 'candidate',
      review: 'review',
      merge: 'merge',
      approveAndMerge: 'approve_merge',
      autoMerge: 'auto_merge',
      setPolicy: 'policy'
    };
    await each((request, type) => {
      if (request.client === 'commits') return;
      expect(platformMetaTypes[names[request.call]] as readonly string[], type).toContain(type);
    });
  });

  it('同一条命令翻两次逐字节相同', async () => {
    for (const [command, facts] of Object.values(samples)) {
      const [first, second] = await Promise.all([teamRequestOf(command, facts), teamRequestOf(command, facts)]);
      expect(JSON.stringify(first), command.type).toBe(JSON.stringify(second));
    }
  });
});

describe('请求指纹', () => {
  const upload = (register: Extract<Command, { type: 'upload' }>['register']) =>
    ({ type: 'upload', operationId, taskId: 't1', expectedHead: 'c0', commits, register }) as const;

  it('是规范化文本的 SHA-256：64 位十六进制，键的先后不影响，内容不同就不同', async () => {
    const merge = { type: 'auto_merge', operationId, prId: 'pr-1', enabled: true, expectedRevision: 1 } as const;
    const { operationId: id, ...rest } = merge;
    const fingerprint = await requestFingerprint(merge);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await requestFingerprint({ ...rest, operationId: id })).toBe(fingerprint);
    expect(await requestFingerprint({ ...merge, enabled: false })).not.toBe(fingerprint);
  });

  it('规范化文本与 Admin 命令入口已经存下的回执逐字相同', () => {
    const command = { type: 'auto_merge', operationId, prId: 'pr-1', enabled: true, expectedRevision: 1 } as const;
    expect(commandPrint(command)).toBe(
      '{"enabled":true,"expectedRevision":1,"operationId":"op-1","prId":"pr-1","type":"auto_merge"}'
    );
    const prints = commits.map(
      ({ commitId, contentFingerprint }) =>
        `{"commitId":"${commitId}","contentFingerprint":${JSON.stringify(contentFingerprint)}}`
    );
    expect(commandPrint(upload({ name: '调价', base: 'c0', originBase: null }))).toBe(
      `{"commits":[${prints.join(',')}],"expectedHead":"c0","operationId":"op-1","register":{"base":"c0","name":"调价"},"taskId":"t1","type":"upload"}`
    );
  });

  it('推送只取版本的标识与内容指纹；没有声明原起点的两种写法是同一个请求', async () => {
    expect(commandPrint(upload(null))).not.toContain('unit-1');
    const plain = await requestFingerprint(upload({ name: '调价', base: 'c0' }));
    expect(await requestFingerprint(upload({ name: '调价', base: 'c0', originBase: null }))).toBe(plain);
    expect(await requestFingerprint(upload({ name: '调价', base: 'c0', originBase: 'b0' }))).not.toBe(plain);
  });

  it('装得进平台 meta 的 16 KiB：说明再长、版本再多，meta 都不随它变长', async () => {
    const long = { type: 'pr', operationId, id: 'pr-1', taskId: 't1', title: 't', target: 'shared' } as const;
    const { body } = await teamRequestOf({ ...long, description: '长'.repeat(10_000) }, {});
    expect(new TextEncoder().encode(JSON.stringify(body['meta'])).length).toBeLessThan(200);
  });

  it('登记的分支名撑过平台 meta 的上限时不产生请求，说明是名称太长；刚好装得下的照发、平台收下', async () => {
    const registering = (name: string) => teamRequestOf(upload({ name, base: 'c0' }), { refHead: null });
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    const rest = bytes((await registering('')).body['meta']);
    const longest = 'x'.repeat(teamExtensionMetaLimit - rest);
    const { body } = await registering(longest);
    expect(bytes(body['meta'])).toBe(teamExtensionMetaLimit);
    expect(parseTeamCommitUpload({ teamId: 'team', appId: 'app' }, body).meta).toEqual(body['meta']);
    for (const name of [`${longest}x`, '长'.repeat(6000)])
      await expect(registering(name)).rejects.toMatchObject({
        code: 'invalid',
        message: '分支名称太长，请改短后再推送'
      });
  });
});
