/**
 * `useTeamPull` 的 React 绑定契约（US-322 AC#8、US-337 AC#9、US-338 AC#10、US-339 AC#9）：同一权限矩阵、同一组用户流程，服务端结果来自内存里的命令入口
 * （`@aiao/rx-plugin-team/testing`：真的领域引擎与处理函数，只有存储在内存里）。三端同名同断言、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-pull.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-pull.spec.ts`
 */
import { TeamPullClient, TeamPullSession, type TeamMergePolicy } from '@aiao/rx-plugin-team';
import { memoryTeamServer, teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { act, cleanup, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { useTeamPull } from '../index.js';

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
    reopen: false,
    approveAndMerge: false,
    enableAutoMerge: false,
    disableAutoMerge: false,
    refreshCandidate: false,
    edit: true,
    convertToDraft: true,
    markReady: false,
    retarget: true
  },
  [reviewer]: {
    generateCandidate: false,
    approve: true,
    requestChanges: true,
    dismiss: false,
    merge: false,
    close: false,
    reopen: false,
    approveAndMerge: false,
    enableAutoMerge: false,
    disableAutoMerge: false,
    refreshCandidate: false,
    edit: false,
    convertToDraft: false,
    markReady: false,
    retarget: false
  },
  [merger]: {
    generateCandidate: true,
    approve: true,
    requestChanges: true,
    dismiss: false,
    merge: false,
    close: true,
    reopen: false,
    approveAndMerge: true,
    enableAutoMerge: true,
    disableAutoMerge: false,
    refreshCandidate: false,
    edit: true,
    convertToDraft: true,
    markReady: false,
    retarget: false
  },
  [reader]: {
    generateCandidate: false,
    approve: false,
    requestChanges: false,
    dismiss: false,
    merge: false,
    close: false,
    reopen: false,
    approveAndMerge: false,
    enableAutoMerge: false,
    disableAutoMerge: false,
    refreshCandidate: false,
    edit: false,
    convertToDraft: false,
    markReady: false,
    retarget: false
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

/** US-338 AC#10：direct 档（零个审批阶段）。三端用例里一字不差。 */
const directPolicy: TeamMergePolicy = { stages: [], keepApprovals: false };

/** US-338 AC#10：一步送审与一键合并的请求（作者推的任务分支）。三端用例里一字不差。 */
const raise = { sourceRef: 'tasks/t', title: '新价目', expectedSourceHead: 't-1' };

/**
 * US-338 AC#10：工作台已登记（给了规则时管理员随即改规则）、主干已建，作者上传了一条任务分支，还没建 PR。三端用例里一字不差。
 */
async function raisedScenario(policy?: TeamMergePolicy) {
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
  const sessionOf = (userId: string, pullId: string | null = null) =>
    new TeamPullSession({ client: clientOf(userId), partition, pullId });
  return { server, sessionOf };
}

/** US-339 AC#9：价目表里的一条新增（`sku` 必填）。三端用例里一字不差。 */
const priceInsert = (unitId: string, entityId: string) => ({
  unitId,
  transactionId: null,
  namespace: 'public',
  entity: 'Price',
  entityId,
  operation: 'insert' as const,
  patch: { id: entityId, sku: entityId },
  inversePatch: null,
  origin: 'local' as const
});

/**
 * US-339 AC#9：在「作者建了 PR、生成了候选」之上，另一条任务分支经一步送审、批准并合并进主干（主干前进，PR 的候选随之过期），
 * 作者再从新主干头推一条接替分支 `tasks/t2`。三端用例里一字不差。
 */
async function lifecycleScenario() {
  const base = await scenario();
  const { server } = base;
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  const other = teamTestCommit({
    commitId: 'o-1',
    parentId: 'root',
    authorId: author,
    units: [priceInsert('u-o', 'p2')]
  });
  await server.upload(author, partition, { ref: 'tasks/o', expectedHead: null, commits: [other] });
  const raised = await clientOf(author).submit(partition, {
    sourceRef: 'tasks/o',
    title: '另一批',
    expectedSourceHead: 'o-1'
  });
  await clientOf(merger).approveAndMerge(partition, raised.pull.pullId, {
    candidateId: raised.candidate.candidateId,
    expectedRevision: 0,
    expectedSourceHead: raised.candidate.source,
    expectedTargetHead: raised.candidate.target
  });
  const trunk = server.database.ref(partition, 'main')?.head ?? '';
  const successor = teamTestCommit({
    commitId: 't2-1',
    parentId: trunk,
    authorId: author,
    units: [priceInsert('u-t2', 'p1')]
  });
  await server.upload(author, partition, { ref: 'tasks/t2', expectedHead: null, commits: [successor] });
  return base;
}

/** 一个还没读过的会话的状态（会话桩用）。 */
const idleSession = () =>
  new TeamPullSession({
    client: new TeamPullClient({ url: 'https://memory.team.test', accessToken: async () => null }),
    partition,
    pullId: 'pull'
  }).snapshot;

/** 以某名成员挂载：读一次 PR，交出渲染快照的读取。 */
async function mount(session: TeamPullSession) {
  const hook = renderHook(() => useTeamPull(session));
  await act(async () => {
    await session.refresh();
  });
  return { read: () => hook.result.current, unmount: hook.unmount };
}

afterEach(() => cleanup());

describe('useTeamPull（React）', () => {
  it('挂载当场就是当前快照：还没读到时入口全关', async () => {
    const { sessionOf } = await scenario();
    const { result } = renderHook(() => useTeamPull(sessionOf(reader)));
    expect(result.current.status).toBe('idle');
    expect(result.current.view).toBeNull();
    expect(result.current.can).toEqual(entries[reader]);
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
    await act(async () => {
      await expect(reading.generateCandidate()).rejects.toMatchObject({ code: 'forbidden' });
    });
    expect(read().error?.details).toEqual({ problem: 'needs_steer' });
    const merging = sessionOf(merger);
    const merged = await mount(merging);
    await act(async () => {
      await expect(merging.merge()).rejects.toMatchObject({ code: 'blocked' });
    });
    expect(merged.read().error?.details['reasons']).toEqual(['approvals_missing']);
    expect(merged.read().status).toBe('idle');
  });

  it('服务端结果：审核者批准、合并者合并之后，主干推进到合并提交，各端看到已合并', async () => {
    const { sessionOf, server } = await scenario();
    const reviewing = sessionOf(reviewer);
    await mount(reviewing);
    await act(async () => {
      await reviewing.approve();
    });
    const merging = sessionOf(merger);
    const { read } = await mount(merging);
    expect(read().can.merge).toBe(true);
    await act(async () => {
      await merging.merge();
    });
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
    await act(async () => {
      await reviewing.approve();
    });
    const legalSession = sessionOf(legal);
    const { read } = await mount(legalSession);
    expect(read().view?.stages).toEqual(stagedProgress);
    expect(read().can.approve).toBe(false);
    expect(read().blockers).toEqual(['approvals_missing']);
    await act(async () => {
      await expect(legalSession.approve()).rejects.toMatchObject({ code: 'blocked' });
    });
    expect(read().error?.details).toEqual({ reasons: ['stage_waiting'], waiting: ['finance'] });
  });

  it('US-338 AC#10 一步送审与一键合并：还没有 PR 的会话建出 PR 之后跟着它；需要审核的档位一键合并被拒（forbidden）', async () => {
    const guarded = await raisedScenario();
    const merging = guarded.sessionOf(merger);
    const refused = renderHook(() => useTeamPull(merging));
    await act(async () => {
      await expect(merging.mergeBranch(raise)).rejects.toMatchObject({ code: 'forbidden' });
    });
    expect(refused.result.current.error?.details).toEqual({ problem: 'review_required' });
    expect(refused.result.current.view).toBeNull();
    const submitting = guarded.sessionOf(author);
    const submitted = renderHook(() => useTeamPull(submitting));
    await act(async () => {
      await submitting.submit(raise);
    });
    expect(submitted.result.current.view?.pull).toMatchObject({ sourceRef: 'tasks/t', state: 'open', revision: 2 });
    expect(submitted.result.current.view?.candidate?.source).toBe('t-1');
    expect(submitted.result.current.can).toEqual(entries[author]);
    const plain = await raisedScenario(directPolicy);
    const landing = plain.sessionOf(merger);
    const landed = renderHook(() => useTeamPull(landing));
    await act(async () => {
      await landing.mergeBranch(raise);
    });
    expect(landed.result.current.view?.pull).toMatchObject({ state: 'merged', mergedBy: merger, autoMerge: null });
    expect(plain.server.database.ref(partition, 'main')?.head).toBe(landed.result.current.lastMerge?.mergeCommitId);
  });

  it('US-338 AC#10 自动合并：开启、关闭的入口与状态；最后一名审核者批准时以开启者的身份合并', async () => {
    const { sessionOf } = await raisedScenario();
    const { pull } = await sessionOf(author).submit(raise);
    const merging = sessionOf(merger, pull.pullId);
    const { read } = await mount(merging);
    expect(read().can).toMatchObject({ approveAndMerge: true, enableAutoMerge: true, disableAutoMerge: false });
    await act(async () => {
      await merging.setAutoMerge(true);
    });
    expect(read().view?.pull.autoMerge).toMatchObject({ enabledBy: merger, sourceHead: 't-1' });
    expect(read().can).toMatchObject({ enableAutoMerge: false, disableAutoMerge: true });
    await act(async () => {
      await merging.setAutoMerge(false);
    });
    expect(read().can).toMatchObject({ enableAutoMerge: true, disableAutoMerge: false });
    await act(async () => {
      await merging.setAutoMerge(true);
    });
    const reviewing = sessionOf(reviewer, pull.pullId);
    const reviewed = await mount(reviewing);
    await act(async () => {
      await reviewing.approve();
    });
    expect(reviewed.read().view?.pull).toMatchObject({ state: 'merged', mergedBy: merger, autoMerge: null });
    expect(reviewed.read().lastMerge?.mergeCommitId).toBe(reviewed.read().view?.pull.mergeCommitId);
  });

  it('US-338 AC#10 批准并合并：还有要求修改时被拒（blocked）、批准没记下；撤销之后成功', async () => {
    const { sessionOf } = await raisedScenario();
    const { pull } = await sessionOf(author).submit(raise);
    const requesting = sessionOf(finance, pull.pullId);
    await mount(requesting);
    await act(async () => {
      await requesting.requestChanges('再核对');
    });
    const merging = sessionOf(merger, pull.pullId);
    const { read } = await mount(merging);
    expect(read().can).toMatchObject({ approve: true, approveAndMerge: false });
    await act(async () => {
      await expect(merging.approveAndMerge()).rejects.toMatchObject({ code: 'blocked' });
    });
    expect(read().error?.details['reasons']).toEqual(['changes_requested']);
    expect(read().view?.reviews.map(review => review.reviewerId)).toEqual([finance]);
    const managing = sessionOf(admin, pull.pullId);
    await mount(managing);
    await act(async () => {
      await managing.dismiss(finance, '已当面核对');
    });
    await act(async () => {
      await merging.refresh();
    });
    expect(read().can.approveAndMerge).toBe(true);
    await act(async () => {
      await merging.approveAndMerge('看过了');
    });
    expect(read().view?.pull).toMatchObject({ state: 'merged', mergedBy: merger });
    expect(read().lastMerge?.pullId).toBe(pull.pullId);
  });

  it('US-339 AC#9 预览生命周期：审核者刷新过期的候选、作者改描述、转草稿、改指来源；入口与结果跟着服务端判定', async () => {
    const { sessionOf } = await lifecycleScenario();
    const reviewing = sessionOf(reviewer);
    const reviewed = await mount(reviewing);
    expect(reviewed.read().blockers).toEqual(['stale', 'approvals_missing']);
    expect(reviewed.read().can).toMatchObject({ refreshCandidate: true, approve: false, generateCandidate: false });
    await act(async () => {
      await reviewing.refreshCandidate();
    });
    expect(reviewed.read().view).toMatchObject({
      current: true,
      pull: { revision: 3 },
      candidate: { createdBy: reviewer }
    });
    expect(reviewed.read().can).toMatchObject({ refreshCandidate: false, approve: true });
    const authoring = sessionOf(author);
    const { read } = await mount(authoring);
    expect(read().can).toMatchObject({ edit: true, convertToDraft: true, markReady: false, retarget: true });
    await act(async () => {
      await authoring.edit({ description: '新价目的说明' });
    });
    expect(read().view?.pull).toMatchObject({ description: '新价目的说明', revision: 4 });
    await act(async () => {
      await authoring.setDraft(true);
    });
    expect(read().view?.pull).toMatchObject({ draft: true, revision: 5 });
    expect(read().blockers).toEqual(['draft', 'approvals_missing']);
    expect(read().can).toMatchObject({ convertToDraft: false, markReady: true, approve: false });
    await act(async () => {
      await authoring.retarget('tasks/t2');
    });
    expect(read().view).toMatchObject({ pull: { sourceRef: 'tasks/t2', revision: 6, draft: true }, candidate: null });
    expect(read().blockers).toEqual(['draft', 'no_candidate', 'approvals_missing']);
    const reading = sessionOf(reader);
    const refused = await mount(reading);
    await act(async () => {
      await expect(reading.retarget('tasks/t')).rejects.toMatchObject({ code: 'forbidden' });
    });
    expect(refused.read().error?.details).toEqual({ problem: 'needs_retarget' });
  });

  it('卸载后退订状态流', () => {
    const state$ = new BehaviorSubject(idleSession());
    const source = {
      state$,
      get snapshot() {
        return state$.value;
      }
    };
    const { unmount } = renderHook(() => useTeamPull(source));
    expect(state$.observed).toBe(true);
    unmount();
    expect(state$.observed).toBe(false);
  });
});
