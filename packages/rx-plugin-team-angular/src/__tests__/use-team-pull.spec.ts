/**
 * `useTeamPull` 的 Angular 绑定契约（US-322 AC#8、US-337 AC#9）：同一权限矩阵、同一组用户流程，服务端结果来自内存里的命令入口
 * （`@aiao/rx-plugin-team/testing`：真的领域引擎与处理函数，只有存储在内存里）。三端同名同断言、逐条对齐：
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-pull.spec.ts`
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-pull.spec.ts`
 */
import { TeamPullClient, TeamPullSession, type TeamMergePolicy } from '@aiao/rx-plugin-team';
import { memoryTeamServer, teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { useTeamPull, type TeamPullSource } from '../index';

const partition = { teamId: 'acme', appId: 'prices' };
const author = 'aaaaaaaa-0000-4000-8000-000000000002';
const reviewer = 'aaaaaaaa-0000-4000-8000-000000000003';
const merger = 'aaaaaaaa-0000-4000-8000-000000000004';
const reader = 'aaaaaaaa-0000-4000-8000-000000000006';
const admin = 'aaaaaaaa-0000-4000-8000-000000000001';

/** US-337 AC#9：业务与财务两个阶段的指定审核人之外，另有财务与法务两名只带 review 的成员。三端用例里一字不差。 */
const finance = 'aaaaaaaa-0000-4000-8000-000000000005';
const legal = 'aaaaaaaa-0000-4000-8000-000000000007';

/** US-337 AC#9 的规则：业务与财务并行，法务等两者都凑齐。三端用例里一字不差。 */
const stagedPolicy: TeamMergePolicy = {
  stages: [
    { id: 'business', name: '业务', minimum: 1, reviewers: [reviewer], after: [] },
    { id: 'finance', name: '财务', minimum: 1, reviewers: [finance], after: [] },
    { id: 'legal', name: '法务', minimum: 1, reviewers: [legal], after: ['business', 'finance'] }
  ],
  keepApprovals: false
};

/** 业务凑齐之后的阶段进度：标识、前置与在等的阶段。三端用例里一字不差。 */
const stagedProgress = [
  { id: 'business', name: '业务', minimum: 1, after: [], approverIds: [reviewer], complete: true, waiting: [] },
  { id: 'finance', name: '财务', minimum: 1, after: [], approverIds: [], complete: false, waiting: [] },
  {
    id: 'legal',
    name: '法务',
    minimum: 1,
    after: ['business', 'finance'],
    approverIds: [],
    complete: false,
    waiting: ['finance']
  }
];

/** 同一权限矩阵：三端用例里一字不差。 */
const matrix: Record<string, string[]> = {
  [admin]: ['read', 'edit', 'comment', 'review', 'merge', 'manage'],
  [author]: ['read', 'edit'],
  [reviewer]: ['read', 'review'],
  [merger]: ['read', 'edit', 'review', 'merge'],
  [reader]: ['read'],
  [finance]: ['read', 'review'],
  [legal]: ['read', 'review']
};

/** 每名成员在「作者建了 PR、生成了候选」之后看到的入口：三端用例里一字不差。 */
const entries = {
  [author]: {
    generateCandidate: true,
    approve: false,
    requestChanges: false,
    dismiss: false,
    merge: false,
    close: true,
    reopen: false
  },
  [reviewer]: {
    generateCandidate: false,
    approve: true,
    requestChanges: true,
    dismiss: false,
    merge: false,
    close: false,
    reopen: false
  },
  [merger]: {
    generateCandidate: true,
    approve: true,
    requestChanges: true,
    dismiss: false,
    merge: false,
    close: true,
    reopen: false
  },
  [reader]: {
    generateCandidate: false,
    approve: false,
    requestChanges: false,
    dismiss: false,
    merge: false,
    close: false,
    reopen: false
  }
};

/**
 * 内存里的命令入口（真的引擎与处理函数）：工作台已登记（给了规则时管理员随即改规则）、主干已建，作者上传了一条任务分支、
 * 建了 PR 并生成了候选。
 */
async function scenario(policy?: TeamMergePolicy) {
  const server = memoryTeamServer();
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  const schema = {
    version: 1,
    entities: [{ namespace: 'public', entity: 'Price', fields: [{ name: 'sku', required: true }] }]
  };
  await clientOf(admin).registerSchema(partition, { schema });
  if (policy) await clientOf(admin).setPolicy(partition, { expectedRevision: 1, policy });
  const root = teamTestCommit({ commitId: 'root', parentId: null, authorId: null });
  await server.upload(author, partition, { ref: 'main', expectedHead: null, commits: [root] });
  const unit = {
    unitId: 'u-1',
    transactionId: null,
    namespace: 'public',
    entity: 'Price',
    entityId: 'p1',
    operation: 'insert' as const,
    patch: { id: 'p1', sku: 'A' },
    inversePatch: null,
    origin: 'local' as const
  };
  const task = teamTestCommit({ commitId: 't-1', parentId: 'root', authorId: author, units: [unit] });
  await server.upload(author, partition, { ref: 'tasks/t', expectedHead: null, commits: [task] });
  const pull = await clientOf(author).create(partition, { sourceRef: 'tasks/t', title: '新价目' });
  await clientOf(author).generateCandidate(partition, pull.pullId, {
    expectedRevision: pull.revision,
    resolutions: []
  });
  const sessionOf = (userId: string) =>
    new TeamPullSession({ client: clientOf(userId), partition, pullId: pull.pullId });
  return { server, sessionOf };
}

/** 一个还没读过的会话的状态（会话桩用）。 */
const idleSession = () =>
  new TeamPullSession({
    client: new TeamPullClient({ url: 'https://memory.team.test', accessToken: async () => null }),
    partition,
    pullId: 'pull'
  }).snapshot;

/** 在一个注入上下文里挂载：交出各字段当前值的读取与卸载。 */
function attach(session: TeamPullSource) {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  const resource = runInInjectionContext(injector, () => useTeamPull(session));
  const read = () => ({
    status: resource.status(),
    view: resource.view(),
    can: resource.can(),
    blockers: resource.blockers(),
    lastMerge: resource.lastMerge(),
    error: resource.error()
  });
  return { read, unmount: () => injector.destroy() };
}

/** 以某名成员挂载：读一次 PR，交出各字段当前值的读取。 */
async function mount(session: TeamPullSession) {
  const mounted = attach(session);
  await session.refresh();
  return mounted;
}

describe('useTeamPull（Angular）', () => {
  it('挂载当场就是当前快照：还没读到时入口全关', async () => {
    const { sessionOf } = await scenario();
    const { read } = attach(sessionOf(reader));
    expect(read().status).toBe('idle');
    expect(read().view).toBeNull();
    expect(read().can).toEqual(entries[reader]);
  });

  it('同一权限矩阵的入口：作者、审核者、合并者与只读成员各自看到的入口', async () => {
    const { sessionOf } = await scenario();
    for (const userId of [author, reviewer, merger, reader]) {
      const { read } = await mount(sessionOf(userId));
      expect(read().can).toEqual(entries[userId as keyof typeof entries]);
      expect(read().blockers).toEqual(['approvals_missing']);
    }
  });

  it('拒绝语义：只读成员生成候选被拒（forbidden），缺批准时合并被拒（blocked），错误进状态', async () => {
    const { sessionOf } = await scenario();
    const reading = sessionOf(reader);
    const { read } = await mount(reading);
    await expect(reading.generateCandidate()).rejects.toMatchObject({ code: 'forbidden' });
    expect(read().error?.details).toEqual({ problem: 'needs_steer' });
    const merging = sessionOf(merger);
    const merged = await mount(merging);
    await expect(merging.merge()).rejects.toMatchObject({ code: 'blocked' });
    expect(merged.read().error?.details['reasons']).toEqual(['approvals_missing']);
    expect(merged.read().status).toBe('idle');
  });

  it('服务端结果：审核者批准、合并者合并之后，主干推进到合并提交，各端看到已合并', async () => {
    const { sessionOf, server } = await scenario();
    const reviewing = sessionOf(reviewer);
    await mount(reviewing);
    await reviewing.approve();
    const merging = sessionOf(merger);
    const { read } = await mount(merging);
    expect(read().can.merge).toBe(true);
    await merging.merge();
    expect(read().lastMerge?.trunk).toBe('main');
    expect(server.database.ref(partition, 'main')?.head).toBe(read().lastMerge?.mergeCommitId);
    const authoring = await mount(sessionOf(author));
    expect(authoring.read().view?.pull.state).toBe('merged');
    expect(authoring.read().blockers).toEqual(['closed']);
    expect(authoring.read().can).toEqual({ ...entries[reader] });
  });

  it('US-337 AC#9 阶段进度带标识、前置与在等的阶段：业务凑齐之后，法务在等财务，批准被拒（blocked）', async () => {
    const { sessionOf } = await scenario(stagedPolicy);
    const reviewing = sessionOf(reviewer);
    await mount(reviewing);
    await reviewing.approve();
    const legalSession = sessionOf(legal);
    const { read } = await mount(legalSession);
    expect(read().view?.stages).toEqual(stagedProgress);
    expect(read().can.approve).toBe(false);
    expect(read().blockers).toEqual(['approvals_missing']);
    await expect(legalSession.approve()).rejects.toMatchObject({ code: 'blocked' });
    expect(read().error?.details).toEqual({ reasons: ['stage_waiting'], waiting: ['finance'] });
  });

  it('卸载后退订状态流', () => {
    const state$ = new BehaviorSubject(idleSession());
    const source = {
      state$,
      get snapshot() {
        return state$.value;
      }
    };
    const { unmount } = attach(source);
    expect(state$.observed).toBe(true);
    unmount();
    expect(state$.observed).toBe(false);
  });
});
