/**
 * Admin 的守卫一处规则两处用（ADMIN-US-290 阶段 C，构建计划 C2、C4、T8）：从平台的形状加 Admin 附表翻出来的 `RuleState` 与引擎的
 * `Workspace` 在同一批场景上给出同样的守卫结果；守卫只读不写；守卫的第一个错误就是命令入口答的第一个错误。场景在内存里的整套服务端
 * （`AdminTestStack`）上建出来，被拒的情形逐条经平台的命令入口与常设扩展再跑一遍。
 */
import type { TeamCandidate, TeamPull, TeamReview } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Command,
  type Commit,
  type CommitMeta,
  type Identity,
  type Records,
  type Workspace
} from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import type { TeamCommand } from '../team-commands/families.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { seedMember } from './memory.testing.js';
import { quotaGuard } from './quota.js';
import {
  acceptedChain,
  carriesMergedMessage,
  ruleStateOf,
  teamGuards,
  type RuleSources,
  type RuleState
} from './team-rules.js';
import { teamSchemaOf } from './team-schema.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const jia = person('jia');
const ding = person('ding');
const yi = person('yi');
const geng = person('geng');
const bing = person('bing');
const viewer = person('viewer');
const gone = person('gone');

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 20),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});
const run = (space: AdminTestStack, actor: Identity, command: object) =>
  space.run(actor, { operationId: `op-${++serial}`, ...command } as Command, env());

/** 在分支上接着提交一个版本：新增或改一条分类。 */
async function push(space: AdminTestStack, actor: Identity, taskId: string, records: Records) {
  const task = space.state.tasks[taskId];
  const before = (await space.records(actor)).records;
  const content = { ...before, ...records };
  const commit: Commit = taskCommit({
    id: `c-${++serial}`,
    parent: task.head,
    authorId: actor.id,
    message: 'edit',
    changes: diffAssets(before, content)
  });
  await run(space, actor, { type: 'upload', taskId, expectedHead: task.head, commits: [commit], register: null });
}

/** 一条有版本的分支。 */
async function branch(space: AdminTestStack, actor: Identity, taskId: string, recordId: string) {
  await run(space, actor, { type: 'task', id: taskId, name: taskId, expectedHead: space.state.head });
  await push(space, actor, taskId, { [recordId]: { entity: 'AssetCategory', fields: { name: `分类 ${recordId}` } } });
}

/**
 * 场景：甲的 ta 在审核中（带一条必须处理的讨论），丁的 tb 是草稿，甲的 tc 被乙退回修改后撤回，甲的 td 已合并；另有一名停用的成员。
 */
async function scenario(): Promise<AdminTestStack> {
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const roles: [Identity, RoleId][] = [
    [jia, 'editor'],
    [ding, 'editor'],
    [yi, 'reviewer'],
    [geng, 'reviewer'],
    [bing, 'merger'],
    [viewer, 'viewer'],
    [gone, 'editor']
  ];
  for (const [user, role] of roles) seedMember(space.state, user, rolePresets[role]);
  space.state.members[gone.id].active = false;
  for (const [actor, taskId, recordId] of [
    [jia, 'td', 'c-d'],
    [jia, 'ta', 'c-a'],
    [ding, 'tb', 'c-b'],
    [jia, 'tc', 'c-c']
  ] as const)
    await branch(space, actor, taskId, recordId);
  const head = (taskId: string) => space.state.tasks[taskId].head;
  await run(space, jia, {
    type: 'submit',
    id: 'pd',
    taskId: 'td',
    title: 'd',
    description: '',
    expectedSource: head('td')
  });
  const pd = space.state.prs['pd'];
  await run(space, yi, {
    type: 'review',
    prId: 'pd',
    candidateId: pd.candidateId,
    expectedSource: head('td'),
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await run(space, bing, {
    type: 'merge',
    prId: 'pd',
    candidateId: pd.candidateId,
    expectedSource: head('td'),
    expectedTarget: space.state.candidates[pd.candidateId!].target
  });
  await run(space, jia, {
    type: 'submit',
    id: 'pa',
    taskId: 'ta',
    title: 'a',
    description: 'x',
    expectedSource: head('ta')
  });
  await run(space, yi, {
    type: 'thread',
    id: 'th-1',
    prId: 'pa',
    candidateId: null,
    recordId: null,
    field: null,
    body: '要处理',
    required: true,
    mentions: []
  });
  await run(space, ding, { type: 'pr', id: 'pb', taskId: 'tb', title: 'b', description: '', target: 'shared' });
  await run(space, jia, {
    type: 'submit',
    id: 'pc',
    taskId: 'tc',
    title: 'c',
    description: '',
    expectedSource: head('tc')
  });
  await run(space, yi, {
    type: 'review',
    prId: 'pc',
    candidateId: null,
    expectedSource: head('tc'),
    decision: 'request_changes',
    reason: '改一下',
    expectedRevision: 0
  });
  await run(space, jia, {
    type: 'pr_state',
    prId: 'pc',
    status: 'closed',
    expectedRevision: space.state.prs['pc'].revision
  });
  return space;
}

/** 工作台的状态翻成平台的形状加 Admin 的附表（{@link ruleStateOf} 的逆）。 */
function sourcesOf(state: Workspace): RuleSources {
  const iso = (at: number) => new Date(at).toISOString();
  const valid = Object.values(state.members).filter(member => member.active && member.permissions.includes('read'));
  const pulls: TeamPull[] = Object.values(state.prs).map(pr => ({
    pullId: pr.id,
    sourceRef: `tasks/${pr.taskId}`,
    title: pr.title,
    ...(pr.description === '' ? {} : { description: pr.description }),
    authorId: pr.authorId,
    state: pr.status === 'draft' || pr.status === 'review' ? 'open' : pr.status,
    ...(pr.status === 'draft' ? { draft: true as const } : {}),
    revision: pr.revision + 1,
    candidateId: pr.candidateId,
    mergeCommitId: null,
    mergedBy: null,
    autoMerge:
      pr.autoMerge === null ?
        null
      : {
          enabledBy: pr.autoMerge.by,
          generation: pr.autoMerge.generation,
          sourceHead: pr.autoMerge.source,
          enabledAt: iso(0)
        },
    createdAt: iso(0),
    updatedAt: iso(0)
  }));
  const candidates: TeamCandidate[] = Object.values(state.candidates).map(candidate => ({
    candidateId: candidate.id,
    pullId: candidate.prId,
    base: candidate.base,
    source: candidate.source,
    target: candidate.target,
    resolutions: [],
    conflicts: [],
    summary: { inserted: 0, updated: 0, deleted: 0 },
    digest: 'digest',
    findings: [],
    schemaVersion: candidate.schemaVersion,
    policyRevision: candidate.policyVersion,
    approvalBase: candidate.approvalBaseId ?? candidate.id,
    sourceAuthors: [],
    createdBy: candidate.actorId,
    createdAt: iso(candidate.at)
  }));
  const reviews: Record<string, TeamReview[]> = {};
  const reviewMeta: RuleSources['reviewMeta'] = {};
  state.reviews.forEach((review, index) => {
    (reviews[review.prId] ??= []).push({
      seq: index + 1,
      reviewerId: review.reviewerId,
      verdict: review.decision,
      candidateId: review.candidateId,
      generation: review.generation,
      dismissedReviewerId: review.dismissedReviewerId ?? null,
      reason: review.reason,
      createdAt: iso(review.at)
    });
    Object.assign(reviewMeta, {
      [`${review.prId}|${index + 1}`]: {
        id: review.id,
        source: review.source,
        revision: review.revision,
        stageId: review.stageId
      }
    });
  });
  return {
    workbench: {
      trunk: 'shared',
      schema: teamSchemaOf(state.schema),
      policy: {
        stages: state.policy.stages,
        keepApprovals: state.policy.keepApprovals === true,
        mergeMethod: 'squash'
      },
      policyRevision: state.policy.version
    },
    schema: state.schema,
    head: state.head,
    root: state.root,
    members: valid.map(member => ({
      userId: member.id,
      permissions: member.permissions,
      generation: member.generation,
      email: member.email
    })),
    tasks: Object.values(state.tasks).map(
      task => Object.fromEntries(Object.entries(task).filter(([key]) => key !== 'head')) as Omit<typeof task, 'head'>
    ),
    heads: Object.fromEntries(Object.values(state.tasks).map(task => [task.id, task.head])),
    pulls,
    pullMeta: Object.fromEntries(
      Object.values(state.prs).map(pr => [
        pr.id,
        { revision: pr.revision, candidateId: pr.candidateId, subscribers: pr.subscribers }
      ])
    ),
    candidates,
    candidateMeta: Object.fromEntries(
      Object.values(state.candidates).map(candidate => [
        candidate.id,
        {
          resolutions: candidate.resolutions,
          conflicts: candidate.conflicts,
          checks: candidate.checks,
          changes: candidate.changes,
          overrides: candidate.overrides
        }
      ])
    ),
    reviews,
    reviewMeta,
    threads: state.threads,
    quota: state.quota,
    usage: state.usage,
    memberUsage: state.memberUsage
  };
}

/** 工作台的状态里守卫读的那一部分（成员只留有效的）。 */
function projection(state: Workspace): RuleState {
  const members = Object.fromEntries(
    Object.values(state.members)
      .filter(member => member.active && member.permissions.includes('read'))
      .map(({ id, email, permissions, generation, active }) => [id, { id, email, permissions, generation, active }])
  );
  const {
    tasks,
    prs,
    candidates,
    reviews,
    threads,
    policy,
    schemaVersion,
    schema,
    head,
    root,
    quota,
    usage,
    memberUsage
  } = state;
  return {
    members,
    tasks,
    prs,
    candidates,
    reviews,
    threads,
    policy,
    schemaVersion,
    schema,
    head,
    root,
    quota,
    usage,
    memberUsage
  };
}

/** 一次守卫的结果：通过，或拒绝的码、说明与详情。 */
function outcome(work: () => unknown) {
  try {
    work();
    return 'pass';
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return { code: error.code, message: error.message, details: error.details };
  }
}

/** 每种走平台的命令通过与被拒的几种情形。 */
function cases(state: Workspace): [Identity, TeamCommand][] {
  const head = (taskId: string) => state.tasks[taskId].head;
  const pa = state.prs['pa'];
  const candidate = state.candidates[pa.candidateId!];
  const op = { operationId: 'op' };
  const stage = { id: 's1', name: '审核', minimum: 1, reviewers: [], after: [] };
  return [
    [jia, { ...op, type: 'upload', taskId: 'ta', expectedHead: head('ta'), commits: [], register: null }],
    [ding, { ...op, type: 'upload', taskId: 'ta', expectedHead: head('ta'), commits: [], register: null }],
    [jia, { ...op, type: 'upload', taskId: 'td', expectedHead: head('td'), commits: [], register: null }],
    [jia, { ...op, type: 'upload', taskId: 'ta', expectedHead: state.root, commits: [], register: null }],
    [jia, { ...op, type: 'upload', taskId: 'new', expectedHead: state.head, commits: [], register: null }],
    [
      jia,
      {
        ...op,
        type: 'upload',
        taskId: 'new',
        expectedHead: state.head,
        commits: [],
        register: { name: 'n', base: state.head, originBase: null }
      }
    ],
    [
      jia,
      {
        ...op,
        type: 'upload',
        taskId: 'new',
        expectedHead: state.root,
        commits: [],
        register: { name: 'n', base: state.head, originBase: null }
      }
    ],
    [
      viewer,
      {
        ...op,
        type: 'upload',
        taskId: 'new',
        expectedHead: state.head,
        commits: [],
        register: { name: 'n', base: state.head, originBase: null }
      }
    ],
    [jia, { ...op, type: 'pr', id: 'p-new', taskId: 'ta', title: 't', description: '', target: 'shared' }],
    [jia, { ...op, type: 'pr', id: 'p-new', taskId: 'td', title: 't', description: '', target: 'shared' }],
    [ding, { ...op, type: 'pr', id: 'pa', taskId: 'tb', title: 't', description: '', target: 'shared' }],
    [ding, { ...op, type: 'submit', id: 'pb', taskId: 'tb', title: 'b', description: '', expectedSource: head('tb') }],
    [
      ding,
      { ...op, type: 'submit', id: 'other', taskId: 'tb', title: 'b', description: '', expectedSource: head('tb') }
    ],
    [jia, { ...op, type: 'submit', id: 'pa', taskId: 'ta', title: 'a', description: '', expectedSource: head('ta') }],
    [jia, { ...op, type: 'submit', id: 'pc2', taskId: 'tc', title: 'c', description: '', expectedSource: state.root }],
    [jia, { ...op, type: 'merge_branch', taskId: 'ta', title: 'a', description: '', expectedSource: head('ta') }],
    [admin, { ...op, type: 'merge_branch', taskId: 'ta', title: 'a', description: '', expectedSource: head('ta') }],
    [jia, { ...op, type: 'pr_state', prId: 'pa', status: 'closed', expectedRevision: pa.revision }],
    [yi, { ...op, type: 'pr_state', prId: 'pa', status: 'closed', expectedRevision: pa.revision }],
    [jia, { ...op, type: 'pr_state', prId: 'pd', status: 'review', expectedRevision: state.prs['pd'].revision }],
    [jia, { ...op, type: 'pr_state', prId: 'pa', status: 'review', expectedRevision: pa.revision }],
    [jia, { ...op, type: 'pr_state', prId: 'pc', status: 'review', expectedRevision: 99 }],
    [jia, { ...op, type: 'pr_state', prId: 'pc', status: 'review', expectedRevision: state.prs['pc'].revision }],
    [jia, { ...op, type: 'candidate', prId: 'pa', expectedRevision: pa.revision, resolutions: [] }],
    [yi, { ...op, type: 'candidate', prId: 'pa', expectedRevision: pa.revision, resolutions: [] }],
    [viewer, { ...op, type: 'candidate', prId: 'pa', expectedRevision: pa.revision, resolutions: [] }],
    [ding, { ...op, type: 'candidate', prId: 'pb', expectedRevision: state.prs['pb'].revision, resolutions: [] }],
    [
      yi,
      {
        ...op,
        type: 'review',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: head('ta'),
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      jia,
      {
        ...op,
        type: 'review',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: head('ta'),
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      geng,
      {
        ...op,
        type: 'review',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: state.root,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      geng,
      {
        ...op,
        type: 'review',
        prId: 'pb',
        candidateId: null,
        expectedSource: head('tb'),
        decision: 'request_changes',
        reason: 'x',
        expectedRevision: 0
      }
    ],
    [
      geng,
      {
        ...op,
        type: 'review',
        prId: 'pa',
        candidateId: null,
        expectedSource: head('ta'),
        decision: 'request_changes',
        reason: ' ',
        expectedRevision: 0
      }
    ],
    [admin, { ...op, type: 'dismiss', prId: 'pc', reviewerId: yi.id, reason: '不必', expectedRevision: 1 }],
    [yi, { ...op, type: 'dismiss', prId: 'pc', reviewerId: yi.id, reason: '不必', expectedRevision: 1 }],
    [admin, { ...op, type: 'dismiss', prId: 'pa', reviewerId: yi.id, reason: '不必', expectedRevision: 0 }],
    [
      bing,
      {
        ...op,
        type: 'merge',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: candidate.target
      }
    ],
    [
      jia,
      {
        ...op,
        type: 'merge',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: candidate.target
      }
    ],
    [
      bing,
      {
        ...op,
        type: 'merge',
        prId: 'pa',
        candidateId: 'other',
        expectedSource: candidate.source,
        expectedTarget: candidate.target
      }
    ],
    [
      bing,
      {
        ...op,
        type: 'approve_merge',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: candidate.target,
        reason: '',
        expectedRevision: 0
      }
    ],
    [
      jia,
      {
        ...op,
        type: 'approve_merge',
        prId: 'pa',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: candidate.target,
        reason: '',
        expectedRevision: 0
      }
    ],
    [bing, { ...op, type: 'auto_merge', prId: 'pa', enabled: true, expectedRevision: pa.revision }],
    [bing, { ...op, type: 'auto_merge', prId: 'pa', enabled: false, expectedRevision: pa.revision }],
    [jia, { ...op, type: 'auto_merge', prId: 'pa', enabled: true, expectedRevision: pa.revision }],
    [admin, { ...op, type: 'policy', stages: [stage], expectedVersion: state.policy.version }],
    [admin, { ...op, type: 'policy', stages: [stage], expectedVersion: 0 }],
    [admin, { ...op, type: 'policy', stages: [], expectedVersion: state.policy.version, keepApprovals: true }],
    [
      admin,
      { ...op, type: 'policy', stages: [{ ...stage, reviewers: [jia.id] }], expectedVersion: state.policy.version }
    ],
    [jia, { ...op, type: 'policy', stages: [], expectedVersion: state.policy.version }],
    [admin, { ...op, type: 'schema', schema: state.schema, expectedVersion: state.schemaVersion }]
  ];
}

const registered = { onMain: true, originOnMain: true };

describe('RuleState 从平台的形状翻出来（T8）', () => {
  it('平台的工作台、引用、PR、候选、审核与成员加 Admin 的附表，翻出来就是引擎状态里守卫读的那一部分', async () => {
    const { state } = await scenario();
    expect(ruleStateOf(sourcesOf(state))).toEqual(projection(state));
    // 整套服务端的状态本身就由 `ruleStateOf()` 翻出来，不能只拿它核对自己：再按场景里的命令逐项写明它该是什么
    const { root, head, tasks } = state;
    const at = env().now;
    const previews = Object.fromEntries(Object.values(state.candidates).map(({ id, prId }) => [prId, id]));
    const request = { description: '', target: 'shared', revision: 0, candidateId: null, autoMerge: null };
    const [d, a] = [previews['pd'], previews['pa']];
    expect(state.prs).toEqual({
      pd: {
        ...request,
        id: 'pd',
        taskId: 'td',
        authorId: 'jia',
        title: 'd',
        status: 'merged',
        revision: 1,
        candidateId: d,
        subscribers: ['jia', 'yi']
      },
      pa: {
        ...request,
        id: 'pa',
        taskId: 'ta',
        authorId: 'jia',
        title: 'a',
        description: 'x',
        status: 'review',
        candidateId: a,
        subscribers: ['jia']
      },
      pb: { ...request, id: 'pb', taskId: 'tb', authorId: 'ding', title: 'b', status: 'draft', subscribers: ['ding'] },
      pc: {
        ...request,
        id: 'pc',
        taskId: 'tc',
        authorId: 'jia',
        title: 'c',
        status: 'closed',
        revision: 1,
        subscribers: ['jia', 'yi']
      }
    });
    const preview = (prId: string, taskId: string, recordId: string, target: string) => ({
      id: previews[prId],
      prId,
      base: root,
      source: tasks[taskId].head,
      target,
      schemaVersion: 1,
      policyVersion: 1,
      resolutions: [],
      conflicts: [],
      checks: [],
      actorId: 'jia',
      at,
      overrides: [],
      changes: diffAssets({}, { [recordId]: { entity: 'AssetCategory', fields: { name: `分类 ${recordId}` } } })
    });
    expect(Object.values(state.candidates)).toEqual([
      preview('pd', 'td', 'c-d', root),
      preview('pa', 'ta', 'c-a', head),
      preview('pc', 'tc', 'c-c', head)
    ]);
    const review = { id: expect.any(String), reviewerId: 'yi', stageId: '', generation: 1, revision: 1, at };
    expect(state.reviews).toEqual([
      { ...review, prId: 'pd', source: tasks['td'].head, candidateId: d, decision: 'approve', reason: '' },
      {
        ...review,
        prId: 'pc',
        source: tasks['tc'].head,
        candidateId: null,
        decision: 'request_changes',
        reason: '改一下'
      }
    ]);
    expect(state.policy).toEqual({
      version: 1,
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }]
    });
    expect(Object.keys(state.threads)).toEqual(['th-1']);
    expect(state.usage.versions).toBe(1);
    expect(state.memberUsage).toMatchObject({ jia: { versions: 3 }, ding: { versions: 1 } });
  });

  it('附表缺行、分支没有头、阶段没有标识、清单版本对不上：直接报错，不补默认值', async () => {
    const sources = sourcesOf((await scenario()).state);
    expect(() => ruleStateOf({ ...sources, pullMeta: {} })).toThrow(/pull/);
    expect(() => ruleStateOf({ ...sources, candidateMeta: {} })).toThrow(/candidate/);
    expect(() => ruleStateOf({ ...sources, reviewMeta: {} })).toThrow(/review/);
    expect(() => ruleStateOf({ ...sources, heads: {} })).toThrow(/branch/);
    const legacy = {
      ...sources.workbench,
      policy: { stages: [{ name: '旧', minimum: 1, reviewers: [] }], keepApprovals: false }
    };
    expect(() => ruleStateOf({ ...sources, workbench: legacy })).toThrow(/stage/);
    expect(() => ruleStateOf({ ...sources, schema: { ...sources.schema, schemaVersion: 9 } })).toThrow(/schema_meta/);
    const foreign = sources.pulls.map(pull => ({ ...pull, sourceRef: 'main' }));
    expect(() => ruleStateOf({ ...sources, pulls: foreign })).toThrow(/Admin branch/);
  });
});

describe('守卫：一处规则，两条路径（T8）', () => {
  it('每种上移命令通过与被拒的情形：引擎的 Workspace 与平台形状翻出的 RuleState 给出同样的结果', async () => {
    const space = await scenario();
    const fromPlatform = ruleStateOf(sourcesOf(space.state));
    const results = cases(space.state).map(([user, command]) => {
      const engine = outcome(() => teamGuards(space.state, user, command, registered));
      const platform = outcome(() => teamGuards(fromPlatform, user, command, registered));
      expect(platform, `${user.id} ${command.type}`).toEqual(engine);
      return engine;
    });
    // 情形覆盖了通过与各种拒绝
    expect(results.filter(result => result === 'pass').length).toBeGreaterThan(8);
    const codes = new Set(results.flatMap(result => (result === 'pass' ? [] : [result.code])));
    expect([...codes].sort()).toEqual([
      'diverged',
      'exists',
      'forbidden',
      'invalid',
      'not_found',
      'stale',
      'state',
      'thread'
    ]);
  });

  it('守卫只读：冻结的状态上照样判，状态一点没变', async () => {
    const space = await scenario();
    const state = ruleStateOf(sourcesOf(space.state));
    const frozen = structuredClone(state);
    const deepFreeze = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    };
    deepFreeze(frozen);
    for (const [user, command] of cases(space.state))
      expect(outcome(() => teamGuards(frozen, user, command, registered))).toEqual(
        outcome(() => teamGuards(state, user, command, registered))
      );
    expect(frozen).toEqual(state);
  });

  it('守卫预检的第一个错误就是现行引擎的第一个错误（被拒的情形逐条经引擎再跑一遍）', async () => {
    const space = await scenario();
    for (const [user, command] of cases(space.state)) {
      const guard = outcome(() => teamGuards(space.state, user, command, registered));
      if (guard === 'pass' || command.type === 'upload') continue;
      const engine = await run(space, user, command).then(
        () => 'pass',
        (error: unknown) => {
          if (!(error instanceof CollaborationError)) throw error;
          return { code: error.code, message: error.message, details: error.details };
        }
      );
      expect(engine, `${user.id} ${command.type}`).toEqual(guard);
    }
  });

  it('首次登记：起点或原起点不在主干上是 ancestry，预期头不是起点是 diverged', async () => {
    const space = await scenario();
    const register = { name: 'n', base: space.state.head, originBase: 'x' };
    const command: TeamCommand = {
      operationId: 'op',
      type: 'upload',
      taskId: 'new',
      expectedHead: space.state.head,
      commits: [],
      register
    };
    expect(outcome(() => teamGuards(space.state, jia, command, { onMain: false }))).toEqual({
      code: 'ancestry',
      message: '分支的起点不在主干的历史上',
      details: {}
    });
    expect(outcome(() => teamGuards(space.state, jia, command, { onMain: true, originOnMain: false }))).toEqual({
      code: 'ancestry',
      message: '分支的原起点不在主干的历史上或晚于起点',
      details: {}
    });
  });
});

describe('版本链与配额（beforeUpload 用的两项，T8）', () => {
  const base = 'base';
  const commit = (id: string, parent: string, authorId = jia.id, kind: Commit['kind'] = 'normal'): Commit => ({
    ...taskCommit({
      id,
      parent,
      authorId,
      message: id,
      changes: diffAssets({}, { [id]: { entity: 'AssetCategory', fields: { name: id } } })
    }),
    kind
  });
  const facts = { existing: new Map(), path: new Set([base]), content: {}, carriesMerged: false };
  const state = { schema: assetSchema };

  it('按现行的先后：普通版本、父链、同 ID 不同内容、作者、接管别的分支的版本；新版本按顺序交回', () => {
    expect(outcome(() => acceptedChain(state, jia, base, [], facts))).toMatchObject({ code: 'invalid' });
    expect(outcome(() => acceptedChain(state, jia, base, [commit('c1', base, jia.id, 'merge')], facts))).toMatchObject({
      code: 'invalid',
      message: '分支上的版本必须是普通版本'
    });
    expect(outcome(() => acceptedChain(state, jia, base, [commit('c1', 'other')], facts))).toMatchObject({
      code: 'ancestry',
      message: '版本的父链不连续'
    });
    expect(outcome(() => acceptedChain(state, jia, base, [commit('c1', base, ding.id)], facts))).toMatchObject({
      code: 'forbidden'
    });
    const known = commit('c1', base);
    const meta = (contentFingerprint: string): CommitMeta => ({
      id: known.commitId,
      parentIds: [...known.parentIds],
      kind: known.kind,
      authorId: known.authorId,
      message: known.message,
      createdAt: known.createdAt,
      contentFingerprint
    });
    const existing = new Map([[known.commitId, meta('other')]]);
    expect(outcome(() => acceptedChain(state, jia, base, [known], { ...facts, existing }))).toMatchObject({
      code: 'idempotency'
    });
    const same = new Map([[known.commitId, meta(known.contentFingerprint)]]);
    expect(outcome(() => acceptedChain(state, jia, base, [known], { ...facts, existing: same }))).toMatchObject({
      code: 'ancestry',
      message: '不能接管其他分支的版本'
    });
    const chain = [commit('c1', base), commit('c2', 'c1')];
    expect(acceptedChain(state, jia, base, chain, facts)).toEqual({ head: 'c2', fresh: chain });
    // 起点沿第一父链碰到压缩合并进主干的版本（原分支合并之后另存出的分支，D-45 第 1 项）：新版本以 ancestry 拒绝并写明出路
    expect(
      outcome(() => acceptedChain(state, jia, base, chain, { ...facts, content: null, carriesMerged: true }))
    ).toMatchObject({ code: 'ancestry', message: carriesMergedMessage });
    expect(
      acceptedChain(state, jia, base, chain, { ...facts, path: new Set([base, 'c1']), existing: same }).fresh
    ).toEqual([chain[1]]);
  });

  it('配额：存储、写入者的分支用量、主干版本数依次，超过即 limit', () => {
    const quota = { quota: { versions: 10, storage: 10_000 }, usage: { versions: 0, storage: 0 }, memberUsage: {} };
    const settings = { versions: 10, storage: 10_000, share: 20, historyHint: 1 };
    const commits = [commit('c1', base), commit('c2', 'c1'), commit('c3', 'c2')];
    expect(outcome(() => quotaGuard(quota, jia.id, commits, settings))).toEqual({
      code: 'limit',
      message: '超过工作台的配额',
      details: { item: 'member-versions', used: 0, quota: 2 }
    });
    expect(quotaGuard(quota, jia.id, commits.slice(0, 1), settings)).toEqual({
      versions: 10,
      storage: 10_000,
      memberVersions: 2,
      memberBytes: 2000
    });
  });
});
