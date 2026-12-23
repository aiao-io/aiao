/**
 * `useTeamReviewInbox` 的 Angular 绑定契约（US-342 AC#7：经三端跑 AC#4）：同一权限矩阵、同一个场景，服务端结果来自内存里的命令入口
 * （`@aiao/rx-plugin-team/testing`：真的领域引擎与处理函数，只有存储在内存里）。三端同名同断言、逐条对齐：
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-review-inbox.spec.ts`
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-review-inbox.spec.ts`
 */
import { TeamPullClient, TeamReviewInbox, type TeamMergePolicy } from '@aiao/rx-plugin-team';
import { memoryTeamServer, teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { useTeamReviewInbox, type TeamReviewInboxSource } from '../index';

const partition = { teamId: 'acme', appId: 'prices' };
const admin = 'aaaaaaaa-0000-4000-8000-000000000001';
const author = 'aaaaaaaa-0000-4000-8000-000000000002';
const reviewer = 'aaaaaaaa-0000-4000-8000-000000000003';
/** 丙：持有 edit 与 review（能建自己的 PR，也能审别人的）。三端用例里一字不差。 */
const carol = 'aaaaaaaa-0000-4000-8000-000000000008';

/** 同一权限矩阵：三端用例里一字不差。 */
const matrix: Record<string, string[]> = {
  [admin]: ['read', 'edit', 'comment', 'review', 'merge', 'manage'],
  [author]: ['read', 'edit'],
  [reviewer]: ['read', 'review'],
  [carol]: ['read', 'edit', 'review']
};

/** US-342 AC#4 的规则：业务（审核者）与法务（丙），法务等业务。三端用例里一字不差。 */
const stagedPolicy: TeamMergePolicy = {
  stages: [
    { id: 'business', name: '业务', minimum: 1, reviewers: [reviewer], after: [] },
    { id: 'legal', name: '法务', minimum: 1, reviewers: [carol], after: ['business'] }
  ],
  keepApprovals: false
};

/**
 * US-342 AC#4：丙能批准的（业务已批）、已批准的（业务与丙都批了）、被回避的（丙自己建的）、在等前置的（业务没批）打开 PR 各一个。
 * 内存里的命令入口（真的引擎与处理函数），每个请求都记进 `requests`。三端用例里一字不差。
 */
async function scenario() {
  const server = memoryTeamServer();
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const requests: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return server.fetch(input, init);
  };
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: server.url, fetch, accessToken: async () => server.tokenOf(userId) });
  const schema = {
    version: 1,
    entities: [{ namespace: 'public', entity: 'Price', fields: [{ name: 'sku', required: true }] }]
  };
  await clientOf(admin).registerSchema(partition, { schema });
  await clientOf(admin).setPolicy(partition, { expectedRevision: 1, policy: stagedPolicy });
  const root = teamTestCommit({ commitId: 'root', parentId: null, authorId: null });
  await server.upload(author, partition, { ref: 'main', expectedHead: null, commits: [root] });
  const raise = async (userId: string, name: string) => {
    const unit = {
      unitId: `u-${name}`,
      transactionId: null,
      namespace: 'public',
      entity: 'Price',
      entityId: name,
      operation: 'insert' as const,
      patch: { id: name, sku: name },
      inversePatch: null,
      origin: 'local' as const
    };
    const task = teamTestCommit({ commitId: `${name}-1`, parentId: 'root', authorId: userId, units: [unit] });
    await server.upload(userId, partition, { ref: `tasks/${name}`, expectedHead: null, commits: [task] });
    const pull = await clientOf(userId).create(partition, { sourceRef: `tasks/${name}`, title: name });
    const candidate = await clientOf(userId).generateCandidate(partition, pull.pullId, {
      expectedRevision: pull.revision,
      resolutions: []
    });
    return { pullId: pull.pullId, candidateId: candidate.candidateId };
  };
  const approve = (userId: string, raised: { pullId: string; candidateId: string }) =>
    clientOf(userId).review(partition, raised.pullId, {
      verdict: 'approve',
      candidateId: raised.candidateId,
      expectedRevision: 0
    });
  const ready = await raise(author, 'ready');
  await approve(reviewer, ready);
  const approved = await raise(author, 'approved');
  await approve(reviewer, approved);
  await approve(carol, approved);
  const own = await raise(carol, 'own');
  await approve(reviewer, own);
  const waiting = await raise(author, 'waiting');
  const inboxOf = (userId: string) => new TeamReviewInbox({ client: clientOf(userId), partition });
  return { clientOf, inboxOf, requests, ids: { ready, approved, own, waiting } };
}

/** 一个还没读过的收件箱（桩用）：请求都没有会话。三端用例里一字不差。 */
const idleInbox = () =>
  new TeamReviewInbox({
    client: new TeamPullClient({ url: 'https://memory.team.test', accessToken: async () => null }),
    partition
  });

/** 在一个注入上下文里挂载：交出各字段当前值的读取与卸载。 */
function attach(inbox: TeamReviewInboxSource) {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  const resource = runInInjectionContext(injector, () => useTeamReviewInbox(inbox));
  const read = () => ({ status: resource.status(), items: resource.items(), error: resource.error() });
  return { read, unmount: () => injector.destroy() };
}

describe('useTeamReviewInbox（Angular）', () => {
  it('挂载当场就是当前快照：还没读到时 items 为 null、状态 idle', () => {
    const { read } = attach(idleInbox());
    expect(read()).toEqual({ status: 'idle', items: null, error: null });
  });

  it('US-342 AC#4 / AC#7 丙的收件箱只有「能批准、尚未批准」的那个，入口与逐个读 PR 的一致；整个收件箱一次请求', async () => {
    const { clientOf, inboxOf, requests, ids } = await scenario();
    const inbox = inboxOf(carol);
    const { read } = attach(inbox);
    const before = requests.length;
    await inbox.refresh();
    expect(requests.slice(before)).toEqual(['GET https://memory.team.test/teams/acme/apps/prices/inbox']);
    expect(read().status).toBe('idle');
    expect(read().items?.map(item => item.pull.pullId)).toEqual([ids.ready.pullId]);
    const views = [];
    for (const raised of [ids.ready, ids.approved, ids.own, ids.waiting])
      views.push(await clientOf(carol).read(partition, raised.pullId));
    expect(read().items?.[0]).toEqual({ pull: views[0].pull, can: views[0].viewer.can });
    expect(views.map(view => view.viewer.can.approve)).toEqual([true, true, false, false]);
    expect(views[1].stages.find(stage => stage.id === 'legal')?.approverIds).toEqual([carol]);
  });

  it('拒绝语义：没有会话时读取被拒（unauthenticated），错误进状态、items 仍为 null', async () => {
    const inbox = idleInbox();
    const { read } = attach(inbox);
    await expect(inbox.refresh()).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(read().status).toBe('idle');
    expect(read().items).toBeNull();
    expect(read().error?.code).toBe('unauthenticated');
  });

  it('卸载即退订', () => {
    const state$ = new BehaviorSubject(idleInbox().snapshot);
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
