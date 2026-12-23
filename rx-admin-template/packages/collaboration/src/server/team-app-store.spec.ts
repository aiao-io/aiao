/**
 * 钩子用的 Admin 存储在阶段 E2 新增的写法（ADMIN-US-290 构建计划 §3.3、X20、X27，T17）：`pull_meta` 的原子写法（加一、比较交换、加订阅者）、
 * 通知、审计、重新打开讨论、版本行与广播、一次尝试里共用的暂存，以及钩子里用的加载器与写回。内存与 PostgreSQL 两份实现；PostgreSQL 的
 * 真实读写与并发在 `team-storage.integration.spec.ts`，这里核对语句的形状与落空时的错误。
 */
import type { TeamReviewResult, TeamSubmitResult } from '@aiao/rx-plugin-team';
import { pgTeamBoundDatabase, type TeamHookReads, type TeamSqlExecutor } from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import { describe, expect, it } from 'vitest';
import { receiptRetentionMs, type Member, type Notice, type Thread, type WorkspaceSignal } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { PgWorkspaceLoader, PgWorkspaceWriter } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { stateChanges, type AuditEntry } from './state-changes.js';
import {
  adminKey,
  emptyAdminState,
  memoryAdminExtension,
  pgAdminAppStore,
  type AdminAppState,
  type AdminAppStore
} from './team-app-store.js';
import { noUsage } from './team-finish.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, deskPartition, TeamDesk } from './team-server.testing.js';
import { sideDataExtension } from './team-side-data.testing.js';

const { owner, reviewer, admin } = deskMembers;
const key = (...rest: readonly (string | number)[]) => adminKey(deskPartition, ...rest);
const context = { actorId: owner, operationId: 'op', quota: defaultQuota };

const notice = (id: string, userId: string): Notice => ({
  id,
  userId,
  prId: 'pr-a',
  threadId: null,
  candidateId: null,
  read: false,
  at: 1000,
  kind: 'change-request',
  details: {}
});
const entry = (id: string): AuditEntry => ({
  event: { id, actorId: owner, action: 'review', operationId: `op-${id}`, at: 1000, details: { prId: 'pr-a' } },
  prId: 'pr-a',
  threadId: null
});
const thread = (id: string, patch: Partial<Thread> = {}): Thread => ({
  id,
  prId: 'pr-a',
  candidateId: 'c-1',
  recordId: 'r-1',
  field: null,
  required: true,
  resolved: true,
  resolvedCandidateId: 'c-1',
  revision: 2,
  comments: [{ id: `${id}-1`, authorId: owner, body: 'why', deleted: false, revision: 0, at: 900 }],
  ...patch
});
const signal: Omit<WorkspaceSignal, 'revision'> = { kinds: ['prs', 'audit'], prIds: ['pr-a'], noticeUserIds: [] };

/** 只有两条 PR 附表与工作台行的内存状态，与挂在它上面的可写存储。 */
function memory() {
  const state = emptyAdminState();
  state.workbenches[key()] = {
    root: 'root',
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 }
  };
  state.pullMeta[key('pr-a')] = { revision: 3, candidateId: 'c-1', subscribers: [owner] };
  state.pullMeta[key('pr-b')] = { revision: 0, candidateId: null, subscribers: [owner] };
  const store = memoryAdminExtension(state).attach(state, {} as TeamHookReads, 'write');
  return { state, store };
}

describe('内存：pull_meta 的原子写法（X20）', () => {
  it('bumpPullMeta 给每条 PR 的修订号加一，订阅者不动；不给 candidateId 时当前预览不动，给 null 清掉，给标识换成它', async () => {
    const { state, store } = memory();
    await store.bumpPullMeta(deskPartition, ['pr-a', 'pr-b', 'pr-a'], {});
    expect(state.pullMeta[key('pr-a')]).toEqual({ revision: 4, candidateId: 'c-1', subscribers: [owner] });
    expect(state.pullMeta[key('pr-b')]).toEqual({ revision: 1, candidateId: null, subscribers: [owner] });
    await store.bumpPullMeta(deskPartition, ['pr-b'], { candidateId: 'c-2' });
    await store.bumpPullMeta(deskPartition, ['pr-a'], { candidateId: null });
    expect(state.pullMeta[key('pr-a')]).toEqual({ revision: 5, candidateId: null, subscribers: [owner] });
    expect(state.pullMeta[key('pr-b')]).toEqual({ revision: 2, candidateId: 'c-2', subscribers: [owner] });
  });

  it('bumpPullMeta 遇到没有附表的 PR 按内部错误失败，不补默认值', async () => {
    const { store } = memory();
    await expect(store.bumpPullMeta(deskPartition, ['pr-a', 'gone'], {})).rejects.toThrow('gone has no pull_meta');
  });

  it('casPullRevision 按预期的修订号比较交换：对得上加一并交回 true；对不上交回 false、什么都不写', async () => {
    const { state, store } = memory();
    const before = structuredClone(state.pullMeta);
    expect(await store.casPullRevision(deskPartition, 'pr-a', 2, { candidateId: null })).toBe(false);
    expect(await store.casPullRevision(deskPartition, 'gone', 0, {})).toBe(false);
    expect(state.pullMeta).toEqual(before);
    expect(await store.casPullRevision(deskPartition, 'pr-a', 3, {})).toBe(true);
    expect(state.pullMeta[key('pr-a')]).toEqual({ revision: 4, candidateId: 'c-1', subscribers: [owner] });
    expect(await store.casPullRevision(deskPartition, 'pr-a', 4, { candidateId: 'c-9' })).toBe(true);
    expect(state.pullMeta[key('pr-a')]).toMatchObject({ revision: 5, candidateId: 'c-9' });
  });

  it('addSubscriber 只追加还没订阅的人，不动修订号与当前预览；没有附表按内部错误失败', async () => {
    const { state, store } = memory();
    await store.addSubscriber(deskPartition, 'pr-a', reviewer);
    await store.addSubscriber(deskPartition, 'pr-a', reviewer);
    expect(state.pullMeta[key('pr-a')]).toEqual({ revision: 3, candidateId: 'c-1', subscribers: [owner, reviewer] });
    await expect(store.addSubscriber(deskPartition, 'gone', reviewer)).rejects.toThrow('gone has no pull_meta');
  });

  it('removeSubscriber 只移走这一个人，没订阅的不变，不动修订号与当前预览；没有附表按内部错误失败', async () => {
    const { state, store } = memory();
    await store.addSubscriber(deskPartition, 'pr-a', reviewer);
    await store.removeSubscriber(deskPartition, 'pr-a', owner);
    await store.removeSubscriber(deskPartition, 'pr-a', owner);
    expect(state.pullMeta[key('pr-a')]).toEqual({ revision: 3, candidateId: 'c-1', subscribers: [reviewer] });
    await expect(store.removeSubscriber(deskPartition, 'gone', reviewer)).rejects.toThrow('gone has no pull_meta');
  });
});

describe('内存：通知、审计、讨论与版本行（X27）', () => {
  it('insertNotifications 与 insertAudit 按顺序追加；reopenThreads 重新打开讨论并加一，解决时的预览留着', async () => {
    const { state, store } = memory();
    await store.insertNotifications(deskPartition, [notice('n-1', owner)]);
    await store.insertNotifications(deskPartition, [notice('n-2', reviewer)]);
    await store.insertAudit(deskPartition, [entry('a-1'), entry('a-2')]);
    expect(state.notifications[key()].map(item => item.id)).toEqual(['n-1', 'n-2']);
    expect(state.audit[key()]).toEqual([entry('a-1'), entry('a-2')]);
    state.threads[key('th-1')] = thread('th-1');
    await store.reopenThreads(deskPartition, ['th-1']);
    expect(state.threads[key('th-1')]).toEqual(thread('th-1', { resolved: false, revision: 3 }));
    await expect(store.reopenThreads(deskPartition, ['gone'])).rejects.toThrow('gone');
  });

  it('bumpVersion 修订号加一、累加审计条数、记下广播并交回新的修订号；没有工作台按内部错误失败', async () => {
    const { state, store } = memory();
    expect(await store.bumpVersion(deskPartition, { auditCount: 2, signal })).toBe(1);
    expect(await store.bumpVersion(deskPartition, { auditCount: 1, signal })).toBe(2);
    expect(state.version[key()]).toEqual({ revision: 2, auditCount: 3 });
    expect(state.broadcasts[key()]).toEqual([
      { revision: 1, ...signal },
      { revision: 2, ...signal }
    ]);
    await expect(store.bumpVersion({ teamId: 'acme', appId: 'other' }, { auditCount: 0, signal })).rejects.toThrow(
      'The workspace version of acme/other is missing'
    );
  });
});

describe('内存：新建变更请求的附表', () => {
  it('来源分支的头相符才写；移动了交回 false、什么都不写。只读的存储不能锁分支', async () => {
    const state = emptyAdminState();
    const heads: Record<string, string> = { 'tasks/a': 'v-1' };
    const reads = {
      readHead: async (_partition: unknown, ref: string) => heads[ref] ?? null
    } as unknown as TeamHookReads;
    const store = memoryAdminExtension(state).attach(state, reads, 'write');
    const meta = { revision: 0, candidateId: null, subscribers: [owner] };
    await store.holdBranch(deskPartition, 'tasks/a');
    expect(await store.createPullMeta(deskPartition, 'pr', meta, { ref: 'tasks/a', head: 'v-0' })).toBe(false);
    expect(state.pullMeta).toEqual({});
    expect(await store.createPullMeta(deskPartition, 'pr', meta, { ref: 'tasks/a', head: 'v-1' })).toBe(true);
    expect(state.pullMeta[key('pr')]).toEqual(meta);
    const readOnly = memoryAdminExtension(state).attach(state, reads, 'read');
    await expect(readOnly.holdBranch(deskPartition, 'tasks/a')).rejects.toThrow('holdBranch() takes a lock');
  });
});

/** 一个装了 Admin 扩展与 Admin 存储的工作台，成员行照平台的成员表写进 Admin 的成员视图。 */
async function adminDesk(now?: () => number) {
  const database = new MemoryTeamDatabase<AdminAppStore, AdminAppState>({
    extension: memoryAdminExtension(emptyAdminState())
  });
  const desk = new TeamDesk<AdminAppStore, AdminAppState>({
    database,
    extension: sideDataExtension({ quota: { versions: 1000, storage: 10_000_000, share: 50, historyHint: 1000 } }),
    regenerateOnPush: true,
    onlyActiveReviewersBlock: true,
    schema: teamSchemaOf(assetSchema),
    now
  });
  const root = await desk.open({
    stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
    keepApprovals: false,
    mergeMethod: 'squash'
  });
  const state = desk.database.state.extension;
  state.workbenches[key()] = {
    root,
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 }
  };
  state.schemas[key(1)] = assetSchema;
  const member = (id: string, permissions: Member['permissions']): Member => ({
    id,
    email: `${id}@example.test`,
    permissions,
    generation: 1,
    active: true
  });
  state.members[key(owner)] = member(owner, ['read', 'edit', 'comment']);
  state.members[key(reviewer)] = member(reviewer, ['read', 'comment', 'review']);
  state.members[key(admin)] = member(admin, ['read', 'edit', 'comment', 'review', 'merge', 'manage']);
  return { desk, root, admin: () => desk.database.state.extension };
}

/** 登记分支 `a`（一条分类）、送审 `pr-a`、审核者退回修改；交回候选。 */
async function reviewed(desk: Awaited<ReturnType<typeof adminDesk>>['desk'], root: string) {
  const commit = desk.draft(owner, 'a', root, [
    {
      unitId: 'u-1',
      transactionId: null,
      namespace: 'assets',
      entity: 'AssetCategory',
      entityId: 'r-1',
      operation: 'insert',
      patch: { name: 'a' },
      inversePatch: null,
      origin: 'local'
    }
  ]);
  await desk.push(owner, 'tasks/a', null, [commit], { register: { name: 'a', base: root, originBase: null } });
  const { candidate } = await desk.post<TeamSubmitResult>(owner, 'pulls/submit', {
    pullId: 'pr-a',
    sourceRef: 'tasks/a',
    title: 'a',
    expectedSourceHead: commit.commitId
  });
  await desk.post<TeamReviewResult>(reviewer, 'pulls/pr-a/reviews', {
    verdict: 'request_changes',
    candidateId: candidate.candidateId,
    expectedRevision: 0,
    reason: 'fix it'
  });
  return { head: commit.commitId, candidate };
}

describe('内存：钩子里用的加载器与写回', () => {
  it('loader 读出引擎的形状：工作台、成员、变更请求、预览、审核、讨论、通知与回执，与 PostgreSQL 的加载器同一份翻译', async () => {
    const { desk, root, admin: state } = await adminDesk();
    const { head, candidate } = await reviewed(desk, root);
    state().threads[key('th-1')] = thread('th-1', { candidateId: candidate.candidateId });
    state().threads[key('th-2')] = thread('th-2', { required: false });
    state().notifications[key()] = [notice('n-1', owner)];
    state().receipts[key('op-9')] = {
      operationId: 'op-9',
      actorId: owner,
      fingerprint: 'f',
      value: {},
      at: receiptRetentionMs
    };
    const loaded = await desk.database.transaction(async (_store, app) => {
      const loader = app.write().loader(deskPartition);
      expect(await loader.workbench()).toBe(true);
      await loader.lockTeam();
      await loader.lockMembers([owner]);
      await loader.sharedRef('share');
      await loader.task('a', 'update');
      await loader.task('gone', 'none');
      expect(await loader.lockTaskPrs('a')).toEqual(['pr-a']);
      await loader.lockPullMeta('pr-a');
      await loader.candidates([candidate.candidateId]);
      await loader.approvalBases('pr-a', [candidate.candidateId]);
      await loader.reviewsFor(['pr-a', 'pr-a']);
      await loader.requiredThreads(['a']);
      await loader.notification('n-1', owner);
      await loader.notification('n-1', reviewer);
      expect(await loader.receipt('op-9', 2 * receiptRetentionMs)).toBe(true);
      expect(await loader.receipt('op-9', 2 * receiptRetentionMs + 1)).toBe(false);
      expect(await loader.threadPr('th-2')).toBe('pr-a');
      expect(await loader.threadPr('gone')).toBeUndefined();
      expect(await loader.prTask('pr-a')).toBe('a');
      expect(await loader.prTask('gone')).toBeUndefined();
      return loader.state;
    });
    expect(loaded).toMatchObject({
      schemaVersion: 1,
      head: root,
      root,
      policy: { stages: [{ id: 'review', minimum: 1 }] },
      members: { [reviewer]: { email: `${reviewer}@example.test`, permissions: ['read', 'comment', 'review'] } },
      tasks: { a: { id: 'a', ownerId: owner, base: root, head, versionAuthors: [owner], succeededBy: null } },
      prs: { 'pr-a': { taskId: 'a', status: 'review', revision: 0, candidateId: candidate.candidateId } },
      approvalBases: { [candidate.candidateId]: {} },
      reviews: [{ prId: 'pr-a', reviewerId: reviewer, decision: 'request_changes', source: head, revision: 1 }],
      receipts: { 'op-9': { fingerprint: 'f' } }
    });
    expect(loaded.memberUsage[owner].versions).toBe(1);
    expect(loaded.candidates[candidate.candidateId].changes).toHaveLength(1);
    expect(Object.keys(loaded.tasks)).toEqual(['a']);
    expect(Object.keys(loaded.threads)).toEqual(['th-1']);
    expect(loaded.notifications.map(item => item.id)).toEqual(['n-1']);
  });

  it('loader 的其余读法：按分支读变更请求与审核、按变更请求读讨论与审核、来源链；没有工作台交回 false', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    state().threads[key('th-2')] = thread('th-2', { required: false });
    await desk.database.transaction(async (_store, app) => {
      const loader = app.read().loader(deskPartition);
      expect(await loader.workbench()).toBe(true);
      await loader.taskPrs(['a']);
      await loader.taskReviews(['a']);
      expect(Object.keys(loader.state.prs)).toEqual(['pr-a']);
      expect(loader.state.reviews).toHaveLength(1);
      await loader.prReviews('pr-a');
      expect(loader.state.reviews).toHaveLength(1);
      await loader.prThreads('pr-a');
      expect(Object.keys(loader.state.threads)).toEqual(['th-2']);
      expect(await loader.taskLineage('a')).toEqual(['a']);
      expect(await loader.taskLineage('gone')).toEqual([]);
      expect(await app.read().loader({ teamId: 'acme', appId: 'other' }).workbench()).toBe(false);
    });
  });

  it('loader 读一条分支几条变更请求上的审核记录，按写入的先后排：建变更请求的先后、记下的时刻都不作数', async () => {
    // 命令入口在取锁之前记下时刻，等锁的两条审核因此可以后写的记着更早的时刻；几台服务端的时钟也不会完全一致
    let time = 9000;
    const { desk, root } = await adminDesk(() => time);
    const { head } = await reviewed(desk, root);
    const { pull } = await desk.get<{ pull: { revision: number } }>(owner, 'pulls/pr-a');
    await desk.post(owner, 'pulls/pr-a/close', { expectedRevision: pull.revision });
    time = 1000;
    const next = await desk.post<TeamSubmitResult>(owner, 'pulls/submit', {
      pullId: 'pr-b',
      sourceRef: 'tasks/a',
      title: 'b',
      expectedSourceHead: head
    });
    await desk.post<TeamReviewResult>(reviewer, 'pulls/pr-b/reviews', {
      verdict: 'approve',
      candidateId: next.candidate.candidateId,
      expectedRevision: 0,
      reason: ''
    });
    await desk.database.transaction(async (_store, app) => {
      const loader = app.read().loader(deskPartition);
      const read = [
        () => loader.taskReviews(['a']),
        () => loader.reviewsFor(['pr-a', 'pr-b']),
        () => loader.reviewsFor(['pr-b', 'pr-a'])
      ];
      for (const reviews of read) {
        await reviews();
        expect(loader.state.reviews.map(review => [review.prId, review.decision, review.at])).toEqual([
          ['pr-a', 'request_changes', 9000],
          ['pr-b', 'approve', 1000]
        ]);
      }
    });
  });

  it('只读模式的 loader 照 PostgreSQL 拒绝取锁的读法：锁变更请求、锁 pull_meta、带锁读引用与分支；不取锁的读法照常', async () => {
    const { desk, root } = await adminDesk();
    const { head } = await reviewed(desk, root);
    await desk.database.transaction(async (_store, app) => {
      const loader = app.read().loader(deskPartition);
      await loader.workbench();
      const before = structuredClone(loader.state);
      const locking: readonly (() => Promise<unknown>)[] = [
        () => loader.lockPrs(['pr-a']),
        () => loader.lockTaskPrs('a'),
        () => loader.lockPullMeta('pr-a'),
        () => loader.sharedRef('share'),
        () => loader.sharedRef('update'),
        () => loader.task('a', 'share'),
        () => loader.task('a', 'update')
      ];
      for (const read of locking) await expect(read()).rejects.toThrow(TypeError);
      expect(loader.state).toEqual(before);
      await loader.lockTeam();
      await loader.lockMembers([owner]);
      await loader.sharedRef('none');
      await loader.task('a', 'none');
      await loader.prs(['pr-a']);
      expect(loader.state).toMatchObject({ head: root, tasks: { a: { head } }, prs: { 'pr-a': { taskId: 'a' } } });
    });
  });

  it('loader 读分支：登记行与引用只有一样在说明数据已损坏，按内部错误失败，同 PostgreSQL；两样都没有才是分支不存在', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    const read = (id: string) =>
      desk.database.transaction(async (_store, app) => {
        const loader = app.write().loader(deskPartition);
        await loader.task(id, 'update');
        return Object.keys(loader.state.tasks);
      });
    expect(await read('a')).toEqual(['a']);
    expect(await read('gone')).toEqual([]);
    // 有引用没有登记行（钩子忘了 registerTask），再是有登记行没有引用
    const { [key('a')]: row } = state().tasks;
    delete state().tasks[key('a')];
    await expect(read('a')).rejects.toThrow('Task a in acme/admin lacks its registration or its ref');
    state().tasks[key('b')] = { ...row, id: 'b' };
    await expect(read('b')).rejects.toThrow('Task b in acme/admin lacks its registration or its ref');
  });

  it('writer 写回 Admin 自己的行：分支状态、订阅者、讨论与评论、通知已读、审计、回执、用量，最后版本行与广播；重读与引擎的结果一致', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    state().threads[key('th-1')] = thread('th-1');
    state().notifications[key()] = [notice('n-1', owner)];
    const load = async (store: AdminAppStore) => {
      const loader = store.loader(deskPartition);
      await loader.workbench();
      await loader.task('a', 'none');
      await loader.prs(['pr-a']);
      await loader.prThreads('pr-a');
      await loader.notification('n-1', owner);
      return loader.state;
    };
    const after = await desk.database.transaction(async (_store, app) => {
      const before = await load(app.write());
      const next = structuredClone(before);
      Object.assign(next.tasks['a'], { name: '改名', stateRevision: 1, stateChangedAt: 5, stateChangedBy: owner });
      next.tasks['a'].versionAuthors.push(reviewer);
      next.prs['pr-a'].subscribers.push(reviewer);
      Object.assign(next.threads['th-1'], { resolved: false, revision: 3 });
      next.threads['th-1'].comments[0].body = 'edited';
      next.threads['th-1'].comments.push({ ...thread('x').comments[0], id: 'th-1-2' });
      next.threads['th-3'] = thread('th-3');
      next.notifications[0].read = true;
      next.notifications.push(notice('n-2', reviewer));
      next.audit.push({ ...entry('a-1').event });
      next.receipts['op-1'] = { operationId: 'op-1', actorId: owner, fingerprint: 'f', value: {}, at: 7 };
      next.memberUsage[owner].versions += 1;
      next.usage.storage += 10;
      next.revision += 1;
      await app.write().writer(deskPartition, context).save(stateChanges(before, next), noEffects(), 1000);
      return next;
    });
    const again = await desk.database.transaction(async (_store, app) => load(app.read()));
    expect(again).toEqual({ ...after, notifications: [after.notifications[0]], audit: [], receipts: {}, revision: 0 });
    expect(state().notifications[key()].map(item => [item.id, item.read])).toEqual([
      ['n-1', true],
      ['n-2', false]
    ]);
    expect(state().audit[key()].map(item => item.event.id)).toEqual(['a-1']);
    expect(Object.keys(state().receipts)).toEqual([key('op-1')]);
    expect(state().version[key()]).toEqual({ revision: 1, auditCount: 1 });
    expect(state().broadcasts[key()]).toEqual([
      {
        revision: 1,
        kinds: ['tasks', 'prs', 'details', 'notices', 'audit'],
        prIds: ['pr-a'],
        noticeUserIds: [owner, reviewer].sort()
      }
    ]);
  });

  it('writer 对 pull_meta 只写命令自己改了的：读过之后别人先提交的订阅者、取消与修订号都在', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    const opened = state().pullMeta[key('pr-a')];
    await desk.database.transaction(async (_store, app) => {
      const store = app.write();
      const loader = store.loader(deskPartition);
      await loader.workbench();
      await loader.prs(['pr-a']);
      const next = structuredClone(loader.state);
      next.prs['pr-a'].subscribers.push(admin);
      next.revision += 1;
      await store.addSubscriber(deskPartition, 'pr-a', reviewer);
      await store.removeSubscriber(deskPartition, 'pr-a', owner);
      await store.bumpPullMeta(deskPartition, ['pr-a'], { candidateId: 'c-other' });
      await store.writer(deskPartition, context).save(stateChanges(loader.state, next), noEffects(), 1000);
    });
    expect(opened.subscribers).toEqual([owner]);
    expect(state().pullMeta[key('pr-a')]).toEqual({
      revision: opened.revision + 1,
      candidateId: 'c-other',
      subscribers: [reviewer, admin]
    });
  });

  it('writer 的比较交换与配额同 PostgreSQL：状态修订号对不上以 stale 拒绝；越过上限以 limit 拒绝；越过 80% 给管理员写「用量接近上限」', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    const write = (change: (next: Awaited<ReturnType<typeof loadOf>>) => void, effects = noEffects(), now = 1000) =>
      desk.database.transaction(async (_store, app) => {
        const before = await loadOf(app.write());
        const next = structuredClone(before);
        change(next);
        next.revision += 1;
        const changes = stateChanges(before, next);
        await app.write().writer(deskPartition, context).save(changes, effects, now);
      });
    const loadOf = async (store: AdminAppStore) => {
      const loader = store.loader(deskPartition);
      await loader.workbench();
      await loader.task('a', 'none');
      return loader.state;
    };
    const used = state().workbenches[key()].usage.storage;
    const cap = { versions: 10, storage: used + 5, memberVersions: 1, memberBytes: 1e9 };
    await expect(write(next => void (next.usage.storage += 6), { ...noEffects(), quota: cap })).rejects.toMatchObject({
      code: 'limit',
      details: { item: 'storage', used, quota: used + 5 }
    });
    await expect(
      write(next => void (next.memberUsage[owner].versions += 1), { ...noEffects(), quota: cap })
    ).rejects.toMatchObject({ code: 'limit', details: { item: 'member-versions', used: 1, quota: 1 } });
    await desk.database.transaction(async (_store, app) => {
      const before = await loadOf(app.write());
      const next = structuredClone(before);
      Object.assign(next.tasks['a'], { name: 'b', stateRevision: 1 });
      const changes = stateChanges(before, next);
      changes.states['a'].from = 7;
      await expect(app.write().writer(deskPartition, context).save(changes, noEffects(), 1)).rejects.toMatchObject({
        code: 'stale'
      });
    });
    expect(state().broadcasts[key()]).toBeUndefined();
    await write(next => void (next.usage.versions += 8), {
      ...noEffects(),
      limits: { versions: 10, storage: 10_000_000 }
    });
    expect(state().notifications[key()]).toEqual([
      expect.objectContaining({
        userId: admin,
        kind: 'quota-near-limit',
        details: { item: 'versions', used: 8, quota: 10 }
      })
    ]);
    expect(state().broadcasts[key()]).toEqual([{ revision: 1, kinds: ['notices'], prIds: [], noticeUserIds: [admin] }]);
    // 有界清理：过期的回执随写事务删掉，没过期的留着
    for (const [id, at] of [
      ['old', 0],
      ['new', receiptRetentionMs]
    ] as const)
      state().receipts[key(id)] = { operationId: id, actorId: owner, fingerprint: 'f', value: {}, at };
    await write(() => undefined, noEffects(), receiptRetentionMs + 1);
    expect(Object.keys(state().receipts)).toEqual([key('new')]);
  });

  it('writer 不写平台的行：新分支要写引用、改了平台持有的字段（含改指来源），内存里按内部错误处理，什么都不写', async () => {
    const { desk, root, admin: state } = await adminDesk();
    await reviewed(desk, root);
    const before = structuredClone(state());
    await desk.database.transaction(async (_store, app) => {
      const loader = app.write().loader(deskPartition);
      await loader.workbench();
      await loader.task('a', 'none');
      await loader.prs(['pr-a']);
      const writer = app.write().writer(deskPartition, context);
      const branched = structuredClone(loader.state);
      branched.tasks['b'] = { ...branched.tasks['a'], id: 'b' };
      await expect(writer.save(stateChanges(loader.state, branched), noEffects(), 1)).rejects.toThrow('platform rows');
      const retitled = structuredClone(loader.state);
      retitled.prs['pr-a'].title = 'other';
      await expect(writer.save(stateChanges(loader.state, retitled), noEffects(), 1)).rejects.toThrow('platform rows');
      const moved = { ...structuredClone(loader.state), head: 'elsewhere' };
      await expect(writer.save(stateChanges(loader.state, moved), noEffects(), 1)).rejects.toThrow('trunk');
    });
    expect(state()).toEqual(before);
  });

  it('只读模式：读得到，写即抛 TypeError；暂存在同一个事务的读与写之间共用、照样能写，下一个事务是新的', async () => {
    const { desk } = await adminDesk();
    const first = await desk.database.transaction(async (_store, app) => {
      await expect(app.read().bumpVersion(deskPartition, { auditCount: 0, signal })).rejects.toThrow(TypeError);
      const scratch = app.read().scratch();
      expect(scratch).toEqual({ before: null, rules: null });
      const loader = app.read().loader(deskPartition);
      await loader.workbench();
      scratch.before = loader.state;
      expect(app.write().scratch().before).toBe(loader.state);
      return 'done';
    });
    expect(first).toBe('done');
    await desk.database.transaction(async (_store, app) => {
      expect(app.write().scratch().before).toBeNull();
    });
  });
});

/** 记下每条语句与参数的执行器，按 SQL 片段应答；没有登记的语句按「没有行」应答。 */
function recording(answers: readonly (readonly [fragment: string, rows: Record<string, unknown>[]])[] = []) {
  const statements: { sql: string; params: readonly unknown[] }[] = [];
  const sql: TeamSqlExecutor = {
    query: async (text, params = []) => {
      statements.push({ sql: text, params });
      const rows = answers.find(([fragment]) => text.includes(fragment))?.[1] ?? [];
      return { rows, rowCount: rows.length };
    }
  };
  return { sql, statements };
}

describe('PostgreSQL：语句的形状与落空时的错误（X20、X27）', () => {
  it('bumpPullMeta 一条语句按标识的顺序锁行再加一；命中的行数对不上按内部错误失败；没有 PR 时不发语句', async () => {
    const { sql, statements } = recording([['UPDATE admin_private.pull_meta', [{}, {}]]]);
    const store = pgAdminAppStore(sql);
    await store.bumpPullMeta(deskPartition, [], {});
    expect(statements).toEqual([]);
    await store.bumpPullMeta(deskPartition, ['b', 'a', 'b'], {});
    await store.bumpPullMeta(deskPartition, ['b', 'a'], { candidateId: null });
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toMatch(/ORDER BY pull_id FOR UPDATE[\s\S]*SET revision = m\.revision \+ 1/);
    expect(statements.map(statement => statement.params)).toEqual([
      ['acme', 'admin', ['b', 'a'], false, null],
      ['acme', 'admin', ['b', 'a'], true, null]
    ]);
    await expect(store.bumpPullMeta(deskPartition, ['a'], {})).rejects.toThrow('has no pull_meta');
  });

  it('新建变更请求的附表：先一条语句共享锁住来源分支，再一条核对它的头并写；头移动了交回 false，不与锁合成一条', async () => {
    const source = { ref: 'tasks/a', head: 'v-1' };
    const meta = { revision: 0, candidateId: 'c-1', subscribers: [owner] };
    const hit = recording([['INSERT INTO admin_private.pull_meta', [{}]]]);
    const store = pgAdminAppStore(hit.sql);
    await store.holdBranch(deskPartition, 'tasks/a');
    expect(await store.createPullMeta(deskPartition, 'pr', meta, source)).toBe(true);
    expect(hit.statements.map(statement => statement.sql)).toEqual([
      expect.stringContaining('pg_advisory_xact_lock_shared'),
      expect.stringMatching(/FROM rx_team\.refs r[\s\S]*r\.ref = \$7 AND r\.head = \$8/)
    ]);
    expect(hit.statements[1].params).toEqual(['acme', 'admin', 'pr', 0, 'c-1', [owner], 'tasks/a', 'v-1']);
    expect(await pgAdminAppStore(recording().sql).createPullMeta(deskPartition, 'pr', meta, source)).toBe(false);
  });

  it('casPullRevision 按预期的修订号更新，没有命中交回 false', async () => {
    const hit = recording([['UPDATE admin_private.pull_meta', [{}]]]);
    expect(await pgAdminAppStore(hit.sql).casPullRevision(deskPartition, 'a', 3, { candidateId: 'c' })).toBe(true);
    expect(hit.statements[0].sql).toContain('AND revision = $4');
    expect(hit.statements[0].params).toEqual(['acme', 'admin', 'a', 3, true, 'c']);
    expect(await pgAdminAppStore(recording().sql).casPullRevision(deskPartition, 'a', 3, {})).toBe(false);
  });

  it('写过的 pull_meta 锁到事务结束，再读时交回写下的那一行、不发语句；没写过的、写完又改了订阅者的照旧去读', async () => {
    const row = { pull_id: 'a', revision: 4, candidate_id: 'c', subscribers: ['u'] };
    const read = { ...row, pull_id: 'b', revision: 9 };
    const { sql, statements } = recording([
      ['UPDATE admin_private.pull_meta', [row]],
      ['INSERT INTO admin_private.pull_meta', [{}]],
      ['SELECT pull_id, revision', [read]]
    ]);
    const store = pgAdminAppStore(sql);
    const written = { revision: 4, candidateId: 'c', subscribers: ['u'] };
    const created = { revision: 0, candidateId: null, subscribers: ['v'] };
    await store.casPullRevision(deskPartition, 'a', 3, { candidateId: 'c' });
    await store.createPullMeta(deskPartition, 'new', created, { ref: 'tasks/a', head: 'v-1' });
    expect(await store.pullMeta(deskPartition, ['a', 'new'])).toEqual({ a: written, new: created });
    expect(statements).toHaveLength(2);
    expect(await store.pullMeta(deskPartition, ['a', 'b'])).toEqual({ a: written, b: { ...written, revision: 9 } });
    expect(statements.at(-1)?.params).toEqual(['acme', 'admin', ['b']]);
    await store.bumpPullMeta(deskPartition, ['a'], {});
    expect(await store.pullMeta(deskPartition, ['a'])).toEqual({ a: written });
    expect(statements).toHaveLength(4);
    await store.addSubscriber(deskPartition, 'a', 'w');
    await store.pullMeta(deskPartition, ['a']);
    expect(statements.at(-1)?.params).toEqual(['acme', 'admin', ['a']]);
    // 没有命中的什么都没写，不留下
    const missed = recording();
    const other = pgAdminAppStore(missed.sql);
    await other.casPullRevision(deskPartition, 'a', 3, {});
    expect(await other.pullMeta(deskPartition, ['a'])).toEqual({});
    expect(missed.statements).toHaveLength(2);
  });

  it('addSubscriber 一条 array_append，已订阅的不重复；没有附表按内部错误失败', async () => {
    const hit = recording([['UPDATE admin_private.pull_meta', [{}]]]);
    await pgAdminAppStore(hit.sql).addSubscriber(deskPartition, 'a', 'u');
    expect(hit.statements[0].sql).toMatch(/= ANY \(subscribers\)[\s\S]*array_append\(subscribers, \$4\)/);
    await expect(pgAdminAppStore(recording().sql).addSubscriber(deskPartition, 'a', 'u')).rejects.toThrow(
      'a has no pull_meta'
    );
  });

  it('removeSubscriber 一条 array_remove；没有附表按内部错误失败', async () => {
    const hit = recording([['UPDATE admin_private.pull_meta', [{}]]]);
    await pgAdminAppStore(hit.sql).removeSubscriber(deskPartition, 'a', 'u');
    expect(hit.statements).toHaveLength(1);
    expect(hit.statements[0].sql).toContain('SET subscribers = array_remove(subscribers, $4)');
    expect(hit.statements[0].params).toEqual(['acme', 'admin', 'a', 'u']);
    await expect(pgAdminAppStore(recording().sql).removeSubscriber(deskPartition, 'a', 'u')).rejects.toThrow(
      'a has no pull_meta'
    );
  });

  it('通知、审计与重新打开讨论：没有行时不发语句；讨论没有全部命中按内部错误失败', async () => {
    const { sql, statements } = recording();
    const store = pgAdminAppStore(sql);
    await store.insertNotifications(deskPartition, []);
    await store.insertAudit(deskPartition, []);
    await store.reopenThreads(deskPartition, []);
    expect(statements).toEqual([]);
    await store.insertNotifications(deskPartition, [notice('n-1', owner)]);
    await store.insertAudit(deskPartition, [entry('a-1')]);
    expect(statements.map(statement => statement.sql)).toEqual([
      expect.stringContaining('INSERT INTO admin_private.notifications'),
      expect.stringContaining('INSERT INTO public.admin_audit')
    ]);
    await expect(store.reopenThreads(deskPartition, ['th-1'])).rejects.toThrow('th-1');
    expect(statements[2].sql).toContain('SET resolved = false, revision = revision + 1');
  });

  it('bumpVersion 只发一条语句：版本行加一并在同一条语句里广播，交回新的修订号；版本行不在按内部错误失败', async () => {
    const { sql, statements } = recording([['UPDATE public.admin_workspace_versions', [{ revision: '8' }]]]);
    expect(await pgAdminAppStore(sql).bumpVersion(deskPartition, { auditCount: 2, signal })).toBe(8);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain('admin_private.broadcast($1, $2');
    expect(statements[0].params).toEqual(['acme', 'admin', 2, JSON.stringify(signal)]);
    await expect(
      pgAdminAppStore(recording().sql).bumpVersion(deskPartition, { auditCount: 0, signal })
    ).rejects.toThrow('The workspace version of acme/admin is missing');
  });

  it('writeFinish 只发一条语句：没有的段不写进去，版本行排在最后、要等前面各段写够了才改；没有写够按内部错误失败', async () => {
    const writes = {
      previews: [],
      reviews: [],
      subscribers: [{ pullId: 'a', userIds: ['u', 'v'] }],
      reopened: [],
      notices: [notice('n-1', owner)],
      audit: [],
      accrued: noUsage(),
      quota: { versions: null, storage: null },
      nearAt: { versions: 1, storage: 1 },
      nearLimit: () => [],
      signal: () => signal
    };
    const row = { written: { subscribed: 1, noticed: 1 }, revision: '8', versions: '0', storage: '0', crossed: false };
    const hit = recording([['UPDATE public.admin_workspace_versions', [row]]]);
    expect(await pgAdminAppStore(hit.sql).writeFinish(deskPartition, writes)).toBeNull();
    expect(hit.statements).toHaveLength(1);
    const { sql } = hit.statements[0];
    expect(sql).toMatch(
      /admin_private\.pull_meta[\s\S]*admin_private\.notifications[\s\S]*FROM subscribed\) = 1[\s\S]*admin_workspace_versions[\s\S]*FROM noticed\) = 1/
    );
    expect(sql).not.toMatch(/admin_private\.(threads|member_usage)|public\.admin_audit/);
    const short = recording([
      ['UPDATE public.admin_workspace_versions', [{ ...row, written: { subscribed: 1, noticed: 0 }, revision: null }]]
    ]);
    await expect(pgAdminAppStore(short.sql).writeFinish(deskPartition, writes)).rejects.toThrow(
      'the finish wrote 0 of 1 rows: noticed'
    );
  });

  it('writeFinish 把新预览与新审核的附表写在最前面，同在一条语句里；内存的存储写下的相同', async () => {
    const preview = { resolutions: [], conflicts: [], checks: [], changes: [], overrides: [] };
    const review = { id: 'r-1', source: 'v-1', revision: 1, stageId: '' };
    const writes = {
      previews: [{ candidateId: 'c-9', meta: preview }],
      reviews: [{ pullId: 'pr-a', seq: 7, meta: review }],
      subscribers: [{ pullId: 'pr-a', userIds: [reviewer] }],
      reopened: [],
      notices: [],
      audit: [],
      accrued: noUsage(),
      quota: { versions: null, storage: null },
      nearAt: { versions: 1, storage: 1 },
      nearLimit: () => [],
      signal: () => signal
    };
    const written = { previewed_0: 1, review_0: 1, subscribed: 1 };
    const row = { written, revision: '8', versions: '0', storage: '0', crossed: false };
    const hit = recording([['UPDATE public.admin_workspace_versions', [row]]]);
    expect(await pgAdminAppStore(hit.sql).writeFinish(deskPartition, writes)).toBeNull();
    expect(hit.statements).toHaveLength(1);
    expect(hit.statements[0].sql).toMatch(
      /INSERT INTO admin_private\.candidate_meta[\s\S]*INSERT INTO admin_private\.review_meta[\s\S]*UPDATE admin_private\.pull_meta/
    );
    const { state, store } = memory();
    expect(await store.writeFinish(deskPartition, writes)).toBeNull();
    expect(state.candidateMeta[key('c-9')]).toEqual(preview);
    expect(state.reviewMeta[key('pr-a', 7)]).toEqual(review);
    expect(state.pullMeta[key('pr-a')].subscribers).toEqual([owner, reviewer]);
  });

  it('loader 与 writer 绑在同一个执行器上：平台交给钩子的执行器就够用，只读的那一个读得到、引用锁与写都被拒', async () => {
    const { sql, statements } = recording();
    const scratch = { before: null, rules: null };
    const database = pgTeamBoundDatabase(sql, executor => pgAdminAppStore(executor, scratch));
    await database.transaction(async (_store, app) => {
      expect(app.write().writer(deskPartition, context)).toBeInstanceOf(PgWorkspaceWriter);
      const loader = app.read().loader(deskPartition);
      expect(loader).toBeInstanceOf(PgWorkspaceLoader);
      expect(await loader.workbench()).toBe(false);
      await expect(loader.sharedRef('share')).rejects.toMatchObject({ name: 'TeamReadOnlyViolation' });
      await expect(loader.task('a', 'update')).rejects.toMatchObject({ name: 'TeamReadOnlyViolation' });
      await expect(loader.lockPrs(['pr-a'])).rejects.toMatchObject({ name: 'TeamReadOnlyViolation' });
      await expect(app.read().addSubscriber(deskPartition, 'a', 'u')).rejects.toMatchObject({
        name: 'TeamReadOnlyViolation'
      });
      // 一次尝试里读与写两种存储共用交进来的暂存
      expect(app.read().scratch()).toBe(scratch);
      expect(app.write().scratch()).toBe(scratch);
    });
    expect(statements.some(statement => statement.sql.includes('FROM admin_private.workspaces w'))).toBe(true);
  });

  it('没有交进暂存的存储照常读写，取暂存按内部错误失败：不悄悄各建一份，前一个钩子存下的不会到后一个钩子手里变成空的', async () => {
    const { sql } = recording([['UPDATE admin_private.pull_meta', [{}]]]);
    await pgTeamBoundDatabase(sql, executor => pgAdminAppStore(executor)).transaction(async (_store, app) => {
      await app.write().addSubscriber(deskPartition, 'a', 'u');
      expect(() => app.read().scratch()).toThrow('one scratch per attempt');
      expect(() => app.write().scratch()).toThrow('one scratch per attempt');
    });
  });
});
