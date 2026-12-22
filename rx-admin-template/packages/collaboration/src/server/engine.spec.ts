import { describe, expect, it } from 'vitest';
import { taskCommit, unitsOf } from '../commit.testing.js';
import { candidateSummary } from '../derive.js';
import {
  CollaborationError,
  type Command,
  type Commit,
  type HistoryQuery,
  type Identity,
  type Permission,
  type Records,
  type Workspace
} from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace, seedMember, setMember } from './memory.testing.js';
import { auditPage } from './reference.testing.js';
import { blockers, progress, reviewRevision } from './team-rules.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
const reviewer: Identity = { id: 'reviewer', email: 'reviewer@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
/** 每份状态所在的工作台：状态不含提交与共享记录，它们存在平台里。 */
const spaces = new WeakMap<Workspace, AdminTestStack | MemoryWorkspace>();
const space = (state: Workspace) => spaces.get(state)!;
/** 建一个空工作台：缺省走平台的命令入口与常设扩展，`Kind` 是只跑引擎的那一种时不经平台。 */
const create = (Kind: typeof AdminTestStack | typeof MemoryWorkspace = AdminTestStack) => {
  const workspace = Kind.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  spaces.set(workspace.state, workspace);
  return workspace.state;
};
const act = (
  state: Workspace,
  command: Omit<Command, 'operationId'> | Record<string, unknown>,
  actor = admin,
  operationId = `operation-${++serial}`
) => space(state).run(actor, { ...command, operationId } as Command, env());
/** 共享分支当前的全部记录。 */
const shared = async (state: Workspace) => (await space(state).records(admin)).records;
/** 一个提交（含任务提交与合并提交）的完整记录。 */
const contentOf = async (state: Workspace, id: string) => (await space(state).commit(admin, id)).records;
/** 相对父提交内容的整单提交：把「这个提交之后的记录」换算成字段级变更并封上指纹。 */
async function commit(
  state: Workspace,
  id: string,
  parent: string,
  after: Records,
  message = 'Assets',
  authorId = admin.id
): Promise<Commit> {
  return taskCommit({ id, parent, authorId, message, changes: diffAssets(await contentOf(state, parent), after) });
}
/** 审核者以合并者加入（成员与邀请动作 ADMIN-US-290 阶段 M 起由平台执行，引擎用例直接写成员行）。 */
function invite(state: Workspace) {
  seedMember(state, reviewer, rolePresets.merger);
}
const records = (price = 100, categoryId = 'category') => ({
  category: { entity: 'AssetCategory' as const, fields: { name: 'Computers' } },
  asset: { entity: 'Asset' as const, fields: { name: 'Laptop', categoryId, purchasePrice: price } }
});
async function ready(state: Workspace, suffix = '1', price = 100) {
  await act(state, { type: 'task', id: `task${suffix}`, name: 'Update assets', expectedHead: state.head });
  await act(state, {
    type: 'upload',
    register: null,
    taskId: `task${suffix}`,
    expectedHead: state.head,
    commits: [await commit(state, `commit${suffix}`, state.head, records(price))]
  });
  await act(state, {
    type: 'pr',
    id: `pr${suffix}`,
    taskId: `task${suffix}`,
    title: 'Asset update',
    description: '',
    target: 'shared'
  });
  await act(state, { type: 'pr_state', prId: `pr${suffix}`, status: 'review', expectedRevision: 0 });
  await act(state, { type: 'candidate', prId: `pr${suffix}`, expectedRevision: 1, resolutions: [] });
  return state.candidates[state.prs[`pr${suffix}`].candidateId!];
}
/** 主干前进之后重新生成合并预览：冲突选择只能针对当前预览里列出的冲突。 */
const refresh = (state: Workspace, prId: string) =>
  act(state, { type: 'candidate', prId, expectedRevision: state.prs[prId].revision, resolutions: [] });
function approve(state: Workspace, prId: string, candidateId: string, actor = reviewer, expectedRevision = 0) {
  return act(
    state,
    {
      type: 'review',
      prId,
      candidateId,
      expectedSource: state.candidates[candidateId].source,
      decision: 'approve',
      reason: '',
      expectedRevision
    },
    actor
  );
}
describe('初始化不泄露初始化密钥', () => {
  it('审计事件不含初始化密钥：成员可经审计投影读到每一条审计', () => {
    const key = `bootstrap-key-${crypto.randomUUID()}`;
    const workspace = AdminTestStack.create(
      { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: key, admin, schema: assetSchema },
      env()
    );
    expect(workspace.state.audit).toHaveLength(1);
    expect(JSON.stringify(workspace.state.audit)).not.toContain(key);
  });
});

describe('authoritative collaboration transactions', () => {
  it('bootstraps an empty workspace; uninvited users cannot read or claim admin', async () => {
    const state = create();
    expect(await shared(state)).toEqual({});
    // 共享分支从初始化写下的 baseline 根起步：头就是根
    expect(state.head).toBe(state.root);
    await expect(space(state).summary(reviewer)).rejects.toThrow(/权限/);
    await expect(act(state, { type: 'task', id: 'x', name: 'x', expectedHead: state.root }, reviewer)).rejects.toThrow(
      /权限/
    );
  });
  it('does not keep commits or shared records in the persisted workspace state', async () => {
    const state = create();
    await ready(state);
    expect(state).not.toHaveProperty('commits');
    expect(state).not.toHaveProperty('records');
  });
  it('retries preserve the original receipt after the remote head advances, without accepting a fork or forged authors', async () => {
    const state = create();
    await act(state, { type: 'task', id: 't', name: 't', expectedHead: state.root });
    const command = {
      type: 'upload',
      register: null,
      taskId: 't',
      expectedHead: state.root,
      commits: [await commit(state, 'a', state.root, records(), 'first')]
    };
    await act(state, command, admin, 'upload');
    await act(state, {
      ...command,
      expectedHead: 'a',
      commits: [await commit(state, 'b', 'a', records(110), 'first')]
    });
    expect((await act(state, command, admin, 'upload'))['head']).toBe('a');
    expect(state.tasks.t.head).toBe('b');
    await expect(
      act(state, { ...command, commits: [await commit(state, 'c', state.root, records(), 'first')] })
    ).rejects.toThrow(/分叉/);
    await expect(
      act(state, {
        ...command,
        expectedHead: 'b',
        commits: [await commit(state, 'c', 'b', records(120), 'first', reviewer.id)]
      })
    ).rejects.toThrow(/作者/);
    await expect(act(state, { ...command, expectedHead: 'changed' }, admin, 'upload')).rejects.toThrow(/幂等/);
  });
  it('binds approval and the only shared write to the exact candidate; successful retries do not merge twice', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toThrow(/批准/);
    await approve(state, 'pr1', candidate.id);
    const receipt = await act(state, merge, admin, 'merge');
    expect((await shared(state))['asset'].fields['purchasePrice']).toBe(100);
    expect(state.prs.pr1.status).toBe('merged');
    expect(await act(state, merge, admin, 'merge')).toEqual(receipt);
    expect(state.audit.filter(event => event.action === 'merge')).toHaveLength(1);
  });
  it('keeps request-changes blockers through new candidates and no-approval policies; requires explicit audited dismissal', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'review',
        expectedSource: 'commit1',
        prId: 'pr1',
        candidateId: candidate.id,
        decision: 'request_changes',
        reason: 'Wrong price',
        expectedRevision: 0
      },
      reviewer
    );
    await act(state, { type: 'policy', stages: [], expectedVersion: 1 });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    const current = state.prs.pr1.candidateId!;
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: current,
      expectedSource: 'commit1',
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toThrow(/退回修改/);
    // 撤销阻塞意见要 manage 与 review，且调用者不在排除名单上（ADMIN-US-263）：由不是作者的第二名管理员撤销
    const boss: Identity = { id: 'boss', email: 'boss@example.test', verified: true };
    state.members[boss.id] = { ...boss, permissions: [...rolePresets.admin], generation: 1, active: true };
    await act(
      state,
      {
        type: 'dismiss',
        prId: 'pr1',
        reviewerId: reviewer.id,
        reason: 'Reviewed with owner',
        expectedRevision: 1
      },
      boss
    );
    await act(state, merge);
    expect(state.audit.some(event => event.action === 'dismiss')).toBe(true);
  });
  it('从事务的历史基准核对批准，历史预览正文未载入时也能完成前置阶段（ADMIN-US-264）', async () => {
    const state = create();
    invite(state);
    const original = await ready(state);
    await approve(state, 'pr1', original.id);
    const current = { ...original, id: 'third-preview', approvalBaseId: original.id };
    const loaded: Workspace = {
      ...state,
      policy: { ...state.policy, keepApprovals: true },
      candidates: { [current.id]: current },
      approvalBases: { 'second-preview': { approvalBaseId: original.id } },
      reviews: state.reviews.map(review => ({ ...review, candidateId: 'second-preview' }))
    };
    expect(progress(loaded, state.prs.pr1, current)).toMatchObject([
      { approved: 1, approverIds: [reviewer.id], complete: true }
    ]);
  });

  it('does not revive an approval when review permission is revoked and regranted', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await approve(state, 'pr1', candidate.id);
    setMember(state, reviewer.id, ['read']);
    setMember(state, reviewer.id, ['read', 'review']);
    await expect(
      act(state, {
        type: 'merge',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: 'commit1',
        expectedTarget: state.root
      })
    ).rejects.toThrow(/批准/);
  });
  it('changing 120 to 999 creates a new candidate even though the source commit is unchanged', async () => {
    const state = create();
    invite(state);
    let c = await ready(state);
    await approve(state, 'pr1', c.id);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: c.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    });
    const base = state.head;
    await ready(state, '2', 120);
    c = await ready(state, '3', 110);
    await approve(state, 'pr3', c.id);
    await act(state, {
      type: 'merge',
      prId: 'pr3',
      candidateId: c.id,
      expectedSource: 'commit3',
      expectedTarget: base
    });
    await refresh(state, 'pr2');
    await act(state, {
      type: 'candidate',
      prId: 'pr2',
      expectedRevision: state.prs.pr2.revision,
      resolutions: [{ key: 'asset/purchasePrice', choice: 'source' }]
    });
    const c1 = state.prs.pr2.candidateId!;
    await approve(state, 'pr2', c1);
    await act(state, {
      type: 'candidate',
      prId: 'pr2',
      expectedRevision: state.prs.pr2.revision,
      resolutions: [{ key: 'asset/purchasePrice', choice: 'custom', value: 999 }]
    });
    const c2 = state.prs.pr2.candidateId!;
    expect(c2).not.toBe(c1);
    await expect(
      act(state, {
        type: 'merge',
        prId: 'pr2',
        candidateId: c2,
        expectedSource: 'commit2',
        expectedTarget: state.head
      })
    ).rejects.toThrow(/批准/);
    expect((await space(state).candidate(admin, c1)).records['asset'].fields['purchasePrice']).toBe(120);
    expect((await space(state).candidate(admin, c2)).records['asset'].fields['purchasePrice']).toBe(999);
  });
  it('checks the final merged result for uniqueness, references and types, and does not mutate shared data on failure', async () => {
    const state = create();
    const c = await ready(state);
    const before = await shared(state);
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'task1',
      expectedHead: 'commit1',
      commits: [await commit(state, 'dangling', 'commit1', records(100, 'missing'))]
    });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    expect(state.candidates[state.prs.pr1.candidateId!].checks).not.toHaveLength(0);
    await expect(approve(state, 'pr1', c.id, admin)).rejects.toThrow();
    expect(await shared(state)).toEqual(before);
  });
});

describe('governance, discussion and identity regressions', () => {
  it('records source-bound change requests before a candidate exists and keeps them blocking the next candidate', async () => {
    const state = create();
    invite(state);
    await ready(state);
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'closed', expectedRevision: state.prs.pr1.revision });
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'review', expectedRevision: state.prs.pr1.revision });
    const review = {
      type: 'review',
      prId: 'pr1',
      candidateId: null,
      expectedSource: 'commit1',
      decision: 'request_changes',
      reason: 'Review scope first',
      expectedRevision: 0
    };
    await expect(act(state, { ...review, expectedSource: 'outdated' }, reviewer)).rejects.toThrow(/版本/);
    await expect(act(state, { ...review, decision: 'approve' }, reviewer)).rejects.toThrow(/合并预览/);
    await act(state, review, reviewer);
    expect(state.reviews[0]).toMatchObject({ candidateId: null, source: 'commit1', decision: 'request_changes' });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    const candidateId = state.prs.pr1.candidateId!;
    const merge = { type: 'merge', prId: 'pr1', candidateId, expectedSource: 'commit1', expectedTarget: state.root };
    await expect(act(state, merge)).rejects.toThrow(/退回修改/);
    await approve(state, 'pr1', candidateId, reviewer, 1);
    await act(state, merge);
    expect(state.prs.pr1.status).toBe('merged');
  });
  it('forking preserves the immutable local chain and leaves the original task and PR untouched', async () => {
    const state = create();
    const candidate = await ready(state);
    const original = structuredClone(state.prs.pr1);
    await act(state, {
      type: 'fork',
      id: 'fork',
      name: 'Fork',
      taskId: 'task1',
      expectedHead: state.root,
      commits: [await commit(state, 'local', state.root, records(999), 'Local fork')]
    });
    expect(state.tasks.task1.head).toBe(candidate.source);
    expect(state.tasks.fork.head).toBe('local');
    expect(state.prs.pr1).toEqual(original);
    expect((await space(state).commit(admin, 'local')).authorId).toBe('admin');
    await act(state, {
      type: 'pr',
      id: 'fork-pr',
      taskId: 'fork',
      title: 'Fork review',
      description: '',
      target: 'shared'
    });
    expect(state.prs['fork-pr'].taskId).toBe('fork');
    expect(state.tasks.fork.originTaskId).toBe('task1');
    expect(state.prs.pr1).toEqual(original);
  });
  it('required threads block merging even with a valid approval; notifications are scoped to their recipients', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await approve(state, 'pr1', candidate.id);
    await act(
      state,
      {
        type: 'thread',
        id: 'thread',
        prId: 'pr1',
        candidateId: candidate.id,
        recordId: 'asset',
        field: 'purchasePrice',
        body: 'Check amount',
        required: true,
        mentions: ['admin']
      },
      reviewer
    );
    expect((await space(state).summary(admin)).notifications.length).toBeGreaterThan(0);
    // 审核者只有请求审核时那一条被请求审核（ADMIN-US-262 步骤三），没有自己发起讨论的通知
    expect((await space(state).summary(reviewer)).notifications.map(notice => notice.kind)).toEqual([
      'review-requested'
    ]);
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toThrow(/讨论/);
    await act(state, { type: 'resolve_thread', threadId: 'thread', resolved: true, expectedRevision: 0 }, reviewer);
    await act(state, merge);
    expect((await shared(state))['asset'].fields['purchasePrice']).toBe(100);
  });
  it('comments are owned, revision checked and safely tombstoned; positions cannot reference other PRs', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'thread',
        id: 't',
        prId: 'pr1',
        candidateId: candidate.id,
        recordId: null,
        field: null,
        body: '<script>bad()</script>',
        required: false,
        mentions: []
      },
      reviewer
    );
    const comment = state.threads.t.comments[0];
    await expect(
      act(state, {
        type: 'edit_comment',
        threadId: 't',
        commentId: comment.id,
        body: 'hijacked',
        deleted: false,
        expectedRevision: 0
      })
    ).rejects.toThrow(/自己/);
    await act(
      state,
      { type: 'edit_comment', threadId: 't', commentId: comment.id, body: '', deleted: true, expectedRevision: 0 },
      reviewer
    );
    expect(state.threads.t.comments[0].body).toBe('');
    expect(state.threads.t.comments[0].deleted).toBe(true);
    // 评论正文不进审计（ADMIN-US-259 AC#9）：删除之后全员可读的审计里也没有原文
    expect(state.audit.some(event => Object.hasOwn(event.details, 'body'))).toBe(false);
    expect(JSON.stringify(state.audit)).not.toContain('bad()');
    await act(state, { type: 'reply', threadId: 't', body: 'Follow-up', mentions: ['reviewer'] });
    const notification = state.notifications.find(n => n.userId === 'reviewer')!;
    await expect(act(state, { type: 'read_notice', id: notification.id })).rejects.toThrow(/通知/);
    await act(state, { type: 'read_notice', id: notification.id }, reviewer);
    expect(state.notifications.find(n => n.id === notification.id)?.read).toBe(true);
    await expect(
      act(state, {
        type: 'thread',
        id: 'bad',
        prId: 'pr1',
        candidateId: candidate.id,
        recordId: 'other',
        field: null,
        body: 'No',
        required: false,
        mentions: []
      })
    ).rejects.toThrow(/记录/);
  });
  it('anchors a discussion to records and fields that exist in the candidate, the source or the target only', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    const thread = (id: string, recordId: string, field: string | null) =>
      act(
        state,
        {
          type: 'thread',
          id,
          prId: 'pr1',
          candidateId: candidate.id,
          recordId,
          field,
          body: 'Look',
          required: false,
          mentions: []
        },
        reviewer
      );
    await thread('record', 'asset', null);
    await thread('field', 'asset', 'purchasePrice');
    await expect(thread('no-field', 'asset', 'purchaseDate')).rejects.toThrow(/字段/);
    await expect(thread('no-record', 'ghost', null)).rejects.toThrow(/记录/);
    await expect(thread('inherited', 'toString', null)).rejects.toThrow(/记录/);
  });
  it('removing a member changes only the membership: online state is no longer engine state (ADMIN-US-219)', async () => {
    const state = create();
    invite(state);
    await ready(state);
    expect(state).not.toHaveProperty('presence');
    const before = structuredClone(state);
    setMember(state, 'reviewer', []);
    await act(state, { type: 'subscribe', prId: 'pr1', subscribed: true });
    expect(state.members['reviewer']).toMatchObject({ active: false, permissions: [], generation: 2 });
    expect(Object.keys(state).sort()).toEqual(Object.keys(before).sort());
  });
  it('multi-stage approval enforces ordering and stage membership and retains blockers', async () => {
    const state = create();
    invite(state);
    // ADMIN-US-263 起每名审核者的批准只计入一个阶段：两个阶段各要一名审核者
    const second = { id: 'second', email: 'second@example.test', verified: true };
    state.members[second.id] = { ...state.members[reviewer.id], id: second.id, email: second.email };
    const outsider = { id: 'outsider', email: 'outsider@example.test', verified: true };
    state.members[outsider.id] = { ...state.members[reviewer.id], id: outsider.id, email: outsider.email };
    await act(state, {
      type: 'policy',
      expectedVersion: 1,
      stages: [
        { id: 'first', name: 'First', minimum: 1, reviewers: ['reviewer'], after: [] },
        { id: 'second', name: 'Second', minimum: 1, reviewers: ['second'], after: ['first'] }
      ]
    });
    const candidate = await ready(state);
    const review = {
      type: 'review',
      expectedSource: 'commit1',
      prId: 'pr1',
      candidateId: candidate.id,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    };
    // 只在第二阶段合格的人在第一阶段完成之前批准：被拒，写明在等第一阶段
    await expect(act(state, review, second)).rejects.toMatchObject({
      code: 'stage',
      message: '前置审批阶段尚未完成',
      details: { waiting: [{ id: 'first', name: 'First' }] }
    });
    // 不在任何阶段名单里：批准与退回修改都以无权限拒绝
    await expect(act(state, review, outsider)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(act(state, { ...review, decision: 'request_changes', reason: 'No' }, outsider)).rejects.toMatchObject({
      code: 'forbidden',
      message: '你不在任何审批阶段的审核人名单里'
    });
    await act(state, review, reviewer);
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toThrow(/批准/);
    // 同一人再批准一次不会让第二阶段完成
    await act(state, { ...review, expectedRevision: 1 }, reviewer);
    await expect(act(state, merge)).rejects.toMatchObject({
      code: 'approval',
      details: {
        stages: [
          expect.objectContaining({ id: 'first', approverIds: ['reviewer'], complete: true }),
          expect.objectContaining({ id: 'second', approverIds: [], complete: false })
        ]
      }
    });
    await act(state, review, second);
    await act(state, merge);
    expect(state.prs.pr1.status).toBe('merged');
    // 审核行不记阶段：归入是推导
    expect(state.reviews.map(item => item.stageId)).toEqual(['', '', '']);
  });
  it('closing and reopening cannot reuse a green candidate; stale review revisions never overwrite newer decisions', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await approve(state, 'pr1', candidate.id);
    await expect(approve(state, 'pr1', candidate.id)).rejects.toThrow(/版本/);
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'closed', expectedRevision: state.prs.pr1.revision });
    expect(state.prs.pr1.candidateId).toBeNull();
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'review', expectedRevision: state.prs.pr1.revision });
    // 重新打开在同一事务里生成新的合并预览（ADMIN-US-262）：不是关闭前那一份，关闭前的批准不计入新预览
    const reopened = state.prs.pr1.candidateId!;
    expect(reopened).not.toBe(candidate.id);
    expect(state.candidates[reopened]).toMatchObject({ prId: 'pr1', source: candidate.source });
    await expect(
      act(state, {
        type: 'merge',
        prId: 'pr1',
        candidateId: reopened,
        expectedSource: candidate.source,
        expectedTarget: state.root
      })
    ).rejects.toThrow(/批准/);
    await expect(
      act(state, {
        type: 'merge',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: state.root
      })
    ).rejects.toThrow(/过期/);
    expect(state.reviews).toHaveLength(1);
  });
  it('persists PR intent and its explicit shared target, rejects alternate write targets', async () => {
    const state = create();
    await ready(state);
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'closed', expectedRevision: state.prs.pr1.revision });
    await act(state, {
      type: 'pr',
      id: 'intent',
      taskId: 'task1',
      title: 'Replace laptops',
      description: 'Approved procurement scope',
      target: 'shared'
    });
    expect(state.prs.intent).toMatchObject({ description: 'Approved procurement scope', target: 'shared' });
    expect(state.head).toBe(state.root);
    await expect(
      act(state, {
        type: 'pr',
        id: 'invalid-target',
        taskId: 'task1',
        title: 'Invalid',
        description: '',
        target: 'other'
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    // 平台的请求里没有目标：合并只进主干。写着别的目标的请求在读状态之前就被拒，什么都不写
    expect(Object.keys(state.prs)).toEqual(['pr1', 'intent']);
  });

  it('reopens resolved required threads only when the anchored result changes in a new candidate', async () => {
    const state = create();
    invite(state);
    const first = await ready(state);
    await act(
      state,
      {
        type: 'thread',
        id: 'required',
        prId: 'pr1',
        candidateId: first.id,
        recordId: 'asset',
        field: 'purchasePrice',
        body: 'Check cost',
        required: true,
        mentions: []
      },
      reviewer
    );
    await act(state, { type: 'resolve_thread', threadId: 'required', resolved: true, expectedRevision: 0 }, reviewer);
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    expect(state.threads.required.resolved).toBe(true);
    // 审核中的变更请求随上传在同一事务里重新生成合并预览（ADMIN-US-262）：锚定的价格变了，讨论在这次上传里重新打开
    const outcome = await act(state, {
      type: 'upload',
      register: null,
      taskId: 'task1',
      expectedHead: 'commit1',
      commits: [await commit(state, 'new-price', 'commit1', records(999), 'Revised price')]
    });
    expect(state.threads.required.resolved).toBe(false);
    expect(state.threads.required.candidateId).toBe(first.id);
    expect(outcome['preview']).toMatchObject({ prId: 'pr1', reopenedThreads: ['required'] });
    expect(state.threads.required.revision).toBe(2);
    // 已经重新打开的讨论不会再被同样的结果打开第二次
    expect(
      (await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] }))[
        'reopenedThreads'
      ]
    ).toEqual([]);
    await act(state, { type: 'resolve_thread', threadId: 'required', resolved: true, expectedRevision: 2 }, reviewer);
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    expect(state.threads.required.resolved).toBe(true);
  });
});

describe('cross-feature acceptance boundaries', () => {
  it('preserves each reviewer blocker and required thread until its own authorized resolution', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    const second = { id: 'second', email: 'second@example.test', verified: true };
    state.members[second.id] = { ...state.members[reviewer.id], id: second.id, email: second.email };
    await act(
      state,
      {
        type: 'review',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        decision: 'request_changes',
        reason: 'Verify cost',
        expectedRevision: 0
      },
      reviewer
    );
    await approve(state, 'pr1', candidate.id, second);
    await act(
      state,
      {
        type: 'thread',
        id: 'required',
        prId: 'pr1',
        candidateId: candidate.id,
        recordId: 'asset',
        field: 'purchasePrice',
        body: 'Check total',
        required: true,
        mentions: []
      },
      reviewer
    );
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toThrow(/退回修改/);
    await expect(
      act(
        state,
        { type: 'dismiss', prId: 'pr1', reviewerId: reviewer.id, reason: 'Override', expectedRevision: 1 },
        second
      )
    ).rejects.toThrow(/权限/);
    await approve(state, 'pr1', candidate.id, reviewer, 1);
    await expect(act(state, merge)).rejects.toThrow(/讨论/);
    await act(state, { type: 'resolve_thread', threadId: 'required', resolved: true, expectedRevision: 0 }, reviewer);
    await act(state, merge);
    expect(state.prs.pr1.status).toBe('merged');
    expect(state.reviews.filter(r => r.decision === 'request_changes')).toHaveLength(1);
  });
  it('enforces independent parallel stages, distinct approval counts and assigned reviewer permissions', async () => {
    const state = create();
    invite(state);
    const add = (id: string) => {
      state.members[id] = { ...state.members[reviewer.id], id, email: `${id}@example.test` };
      return { id, email: `${id}@example.test`, verified: true };
    };
    const second = add('second');
    const third = add('third');
    const outsider = add('outsider');
    // ADMIN-US-263：一人只计一个阶段，「会签」两人与「风险」一人要三名不同的审核者；风险只认 second
    await act(state, {
      type: 'policy',
      expectedVersion: 1,
      stages: [
        { id: 'cost', name: 'Cost', minimum: 2, reviewers: [reviewer.id, second.id, third.id], after: [] },
        { id: 'risk', name: 'Risk', minimum: 1, reviewers: [second.id], after: [] }
      ]
    });
    const candidate = await ready(state);
    const review = {
      type: 'review',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    };
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    };
    const counted = () =>
      Object.fromEntries(
        progress(state, state.prs.pr1, state.candidates[candidate.id]).map(stage => [stage.id, stage.approverIds])
      );
    // 不在任何阶段名单里的审核者：被拒，审核记录不变
    await expect(act(state, review, outsider)).rejects.toMatchObject({ code: 'forbidden' });
    expect(state.reviews).toEqual([]);
    await act(state, review, reviewer);
    // 同一人批准两次只算一人
    await act(state, { ...review, expectedRevision: 1 }, reviewer);
    expect(counted()).toEqual({ cost: [reviewer.id], risk: [] });
    await expect(act(state, merge)).rejects.toThrow(/批准/);
    await act(state, review, third);
    expect(counted()).toEqual({ cost: [reviewer.id, third.id], risk: [] });
    await expect(act(state, merge)).rejects.toThrow(/批准/);
    // 会签已满：second 的批准计入只认他的风险阶段（两个名单都有他时，没满的阶段里先取靠前的）
    await act(state, review, second);
    expect(counted()).toEqual({ cost: [reviewer.id, third.id], risk: [second.id] });
    await act(state, merge);
    expect(state.prs.pr1.status).toBe('merged');
  });
  it('rejects stale concurrent candidates, missing ancestry and post-merge writes without rewriting history', async () => {
    const state = create();
    invite(state);
    const original = await ready(state);
    const make = { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] };
    await act(state, make);
    await expect(act(state, make)).rejects.toThrow(/版本/);
    const candidate = state.candidates[state.prs.pr1.candidateId!];
    expect(state.candidates[original.id]).toEqual(original);
    // 接在云端没有的版本后面：找不到它的来历，不收
    const stray = taskCommit({
      id: 'stray',
      parent: 'missing',
      authorId: admin.id,
      message: 'Stray',
      changes: diffAssets({}, records(500))
    });
    const onto = { type: 'upload', register: null, taskId: 'task1', expectedHead: candidate.source };
    await expect(act(state, { ...onto, commits: [stray] })).rejects.toMatchObject({ code: 'ancestry' });
    expect(state.tasks.task1.head).toBe(candidate.source);
    await approve(state, 'pr1', candidate.id);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    });
    const before = structuredClone(state);
    await expect(
      act(state, { type: 'pr_state', prId: 'pr1', status: 'draft', expectedRevision: state.prs.pr1.revision })
    ).rejects.toThrow(/合并/);
    await expect(
      act(state, {
        type: 'upload',
        register: null,
        taskId: 'task1',
        expectedHead: candidate.source,
        commits: [await commit(state, 'late', candidate.source, records(500), 'Late edit')]
      })
    ).rejects.toThrow(/合并/);
    expect(state).toEqual(before);
    // 从已合并的分支另存出的分支带着合并过的版本，与主干之间没有可信的共同起点：不能送审，不建变更请求
    await act(state, {
      type: 'fork',
      id: 'copy',
      name: 'Copy',
      taskId: 'task1',
      expectedHead: candidate.source,
      commits: [await commit(state, 'copy1', candidate.source, records(500))]
    });
    const submit = { type: 'submit', id: 'pr-copy', taskId: 'copy', title: 'Copy', description: '' };
    await expect(act(state, { ...submit, expectedSource: 'copy1' })).rejects.toMatchObject({ code: 'ancestry' });
    expect(Object.keys(state.prs)).toEqual(['pr1']);
  });
});

/** 执行读取并返回错误码；没有抛错时返回 `none`，用来断言授权与未知 ID。 */
const codeOf = async (work: () => Promise<unknown> | unknown) => {
  try {
    await work();
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
};
/** 已合并一次的工作区：共享分支有头提交，候选与提交的内容都不为空。 */
async function merged() {
  const state = create();
  invite(state);
  const candidate = await ready(state);
  await approve(state, 'pr1', candidate.id);
  await act(state, {
    type: 'merge',
    prId: 'pr1',
    candidateId: candidate.id,
    expectedSource: 'commit1',
    expectedTarget: state.root
  });
  return { state, candidate };
}

describe('workspace summary', () => {
  it('lists commits as metadata only and candidates without records, keeping merge links and review facts', async () => {
    const { state, candidate } = await merged();
    const summary = await space(state).summary(reviewer);
    expect(summary).not.toHaveProperty('records');
    // 提交元数据不在摘要里，改由提交历史分页按分支读取
    expect(summary).not.toHaveProperty('commits');
    expect(summary.head).toBe(state.head);
    const shared = await space(state).history(reviewer, { branch: 'shared' });
    const task = await space(state).history(reviewer, { taskId: 'task1' });
    expect(task).toEqual({
      commits: [
        {
          id: 'commit1',
          parentIds: [state.root],
          kind: 'normal',
          authorId: 'admin',
          message: 'Assets',
          createdAt: expect.any(String)
        }
      ],
      nextBefore: null
    });
    // 压缩合并（ADMIN-US-275）：合并版本唯一的父是合并时的主干头（这里是根），不以任务头为父，带合并预览；根本身不列在历史里
    expect(shared).toEqual({
      commits: [
        {
          id: state.head,
          parentIds: [state.root],
          kind: 'normal',
          authorId: 'admin',
          message: 'Merge Asset update',
          createdAt: expect.any(String),
          candidateId: candidate.id
        }
      ],
      nextBefore: null
    });
    for (const item of [...shared.commits, ...task.commits]) {
      expect(item).not.toHaveProperty('records');
      expect(item).not.toHaveProperty('changes');
      expect(item).not.toHaveProperty('units');
      expect(item).not.toHaveProperty('contentFingerprint');
    }
    // 请求审核时生成了一份、随后又手动生成了一份（ADMIN-US-262 之后请求审核即生成预览），合并的是后一份
    expect(Object.keys(summary.candidates)).toEqual(Object.keys(state.candidates));
    expect(Object.keys(summary.candidates)).toContain(candidate.id);
    expect(summary.candidates[candidate.id]).not.toHaveProperty('records');
    expect(summary.candidates[candidate.id]).not.toHaveProperty('changes');
    expect(summary.candidates[candidate.id]).toEqual(candidateSummary(state.candidates[candidate.id]));
    expect(summary.reviews).toEqual(state.reviews);
    expect(summary.governance).toEqual([
      {
        prId: 'pr1',
        blockers: [],
        threads: [],
        requests: [],
        stages: [{ id: 'review', name: '审核', minimum: 1, approved: 1, approverIds: ['reviewer'], complete: true }],
        // 来源分支的当前所有者与两份审核资格名单（ADMIN-US-254）
        branch: { ownerId: 'admin', pastOwners: ['admin'], versionAuthors: ['admin'] }
      }
    ]);
  });
  it('keeps conflicts and checks in the candidate summary so views can show them without loading content', async () => {
    const state = create();
    await ready(state);
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'task1',
      expectedHead: 'commit1',
      commits: [await commit(state, 'dangling', 'commit1', records(100, 'missing'))]
    });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    const current = state.candidates[state.prs.pr1.candidateId!];
    const summary = (await space(state).summary(admin)).candidates[current.id];
    expect(summary.checks).not.toHaveLength(0);
    expect(summary.checks).toEqual(current.checks);
    expect(summary.conflicts).toEqual(current.conflicts);
    expect(summary.resolutions).toEqual(current.resolutions);
    expect(summary).toMatchObject({ source: 'dangling', target: state.root, base: state.root, prId: 'pr1' });
  });
  it('does not grow with the number of records in a commit', async () => {
    const state = create();
    await act(state, { type: 'task', id: 'big', name: 'Big', expectedHead: state.root });
    const rows = Object.fromEntries(
      Array.from({ length: 1000 }, (_, index) => [
        `c${index}`,
        { entity: 'AssetCategory' as const, fields: { name: `Category ${index} with a reasonably long name` } }
      ])
    );
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'big',
      expectedHead: state.root,
      commits: [await commit(state, 'huge', state.root, rows, 'Huge')]
    });
    expect(JSON.stringify(rows).length).toBeGreaterThan(50_000);
    expect(JSON.stringify(await space(state).summary(admin)).length).toBeLessThan(4_000);
    // 数据模式清单是治理字段里体积固定的一部分（按版本存一份），不随记录增长，单独计
    expect(JSON.stringify({ ...state, schema: null }).length).toBeLessThan(6_000);
  });
  it('returns the latest 50 audit events in chronological order together with the total count', async () => {
    const state = create();
    for (let index = 0; index < 60; index++)
      await act(state, { type: 'task', id: `task-${index}`, name: `Task ${index}`, expectedHead: state.root });
    const summary = await space(state).summary(admin);
    expect(state.audit).toHaveLength(61);
    expect(summary.auditCount).toBe(61);
    expect(summary.audit).toHaveLength(50);
    expect(summary.audit).toEqual(state.audit.slice(-50));
    expect(summary.audit.at(-1)?.details['id']).toBe('task-59');
  });
  it('returns the whole audit trail when it is shorter than the summary window', async () => {
    const state = create();
    invite(state);
    const summary = await space(state).summary(admin);
    expect(summary.auditCount).toBe(state.audit.length);
    expect(summary.audit).toEqual(state.audit);
  });
  it('keeps notifications private to their recipient', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    const thread = {
      type: 'thread',
      id: 'mention',
      prId: 'pr1',
      candidateId: candidate.id,
      recordId: null,
      field: null,
      body: 'Ping',
      required: false,
      mentions: ['admin']
    };
    await act(state, thread, reviewer);
    await act(state, { type: 'reply', threadId: 'mention', body: 'Ping back', mentions: ['reviewer'] });
    const forAdmin = (await space(state).summary(admin)).notifications;
    const forReviewer = (await space(state).summary(reviewer)).notifications;
    expect(forAdmin).not.toHaveLength(0);
    expect(forReviewer).not.toHaveLength(0);
    expect(forAdmin.every(notice => notice.userId === 'admin')).toBe(true);
    expect(forReviewer.every(notice => notice.userId === 'reviewer')).toBe(true);
  });
});

describe('on-demand reads', () => {
  it('serves shared records with their head, and full commit and candidate content, to readers', async () => {
    const { state, candidate } = await merged();
    const workspace = space(state);
    expect(await workspace.records(reviewer)).toEqual({ head: state.head, records: records(100) });
    expect((await workspace.records(reviewer)).records['asset'].fields['purchasePrice']).toBe(100);
    // 提交内容带着它自身相对第一父的单元：任务提交是上传的单元，合并提交是这次合并对共享数据的改动。合并提交的单元由平台合成：
    // 标识各不相同，同一次合并共用一个事务标识
    const units = unitsOf(diffAssets({}, records(100)), 'commit1');
    const { changes: landed } = await workspace.commit(reviewer, state.head);
    expect(new Set(landed.map(unit => unit.unitId)).size).toBe(units.length);
    expect(new Set(landed.map(unit => unit.transactionId)).size).toBe(1);
    expect(await workspace.commit(reviewer, 'commit1')).toEqual({
      id: 'commit1',
      parentIds: [state.root],
      kind: 'normal',
      authorId: 'admin',
      message: 'Assets',
      createdAt: expect.any(String),
      changes: units,
      records: records(100)
    });
    expect(await workspace.commit(reviewer, state.head)).toEqual({
      id: state.head,
      parentIds: [state.root],
      kind: 'normal',
      authorId: 'admin',
      message: 'Merge Asset update',
      createdAt: expect.any(String),
      candidateId: candidate.id,
      changes: units.map(unit => ({ ...unit, unitId: expect.any(String), transactionId: expect.any(String) })),
      records: records(100)
    });
    // 共享分支根：没有父、没有作者、没有单元，内容为空记录
    expect(await workspace.commit(reviewer, state.root)).toMatchObject({
      parentIds: [],
      kind: 'baseline',
      authorId: null,
      changes: [],
      records: {}
    });
    expect(await workspace.candidate(reviewer, candidate.id)).toEqual({
      ...candidateSummary(state.candidates[candidate.id]),
      records: records(100)
    });
    expect((await workspace.candidate(reviewer, candidate.id)).records['category']).toEqual(records().category);
  });
  it('serves an empty shared branch before the first merge', async () => {
    const state = create();
    expect(await space(state).records(admin)).toEqual({ head: state.root, records: {} });
  });
  it('answers unknown, inherited and cross-kind ids with not_found', async () => {
    const { state, candidate } = await merged();
    for (const id of ['missing', 'constructor', '__proto__', 'toString', candidate.id])
      expect(await codeOf(() => space(state).commit(admin, id)), `commit ${id}`).toBe('not_found');
    for (const id of ['missing', 'constructor', '__proto__', 'commit1', state.head])
      expect(await codeOf(() => space(state).candidate(admin, id)), `candidate ${id}`).toBe('not_found');
  });
  it('requires an active, verified member with read permission for every read', async () => {
    const { state, candidate } = await merged();
    const stranger: Identity = { id: 'stranger', email: 'stranger@example.test', verified: true };
    const reads = (user: Identity) => [
      () => space(state).records(user),
      () => space(state).commit(user, 'commit1'),
      () => space(state).candidate(user, candidate.id),
      () => auditPage(state, user, {})
    ];
    for (const read of reads(admin)) expect(await codeOf(read)).toBe('none');
    for (const read of reads(stranger)) expect(await codeOf(read)).toBe('forbidden');
    for (const read of reads({ ...admin, verified: false })) expect(await codeOf(read)).toBe('forbidden');
    setMember(state, reviewer.id, []);
    for (const read of reads(reviewer)) expect(await codeOf(read)).toBe('forbidden');
  });
  it('returns copies so callers cannot alter workspace state or later reads', async () => {
    const { state, candidate } = await merged();
    (await space(state).records(admin)).records['asset'].fields['purchasePrice'] = 1;
    (await space(state).commit(admin, 'commit1')).records['asset'].fields['purchasePrice'] = 2;
    (await space(state).candidate(admin, candidate.id)).records['asset'].fields['purchasePrice'] = 3;
    auditPage(state, admin, {}).events[0].details['type'] = 'tampered';
    expect((await shared(state))['asset'].fields['purchasePrice']).toBe(100);
    expect((await contentOf(state, 'commit1'))['asset'].fields['purchasePrice']).toBe(100);
    expect((await space(state).candidate(admin, candidate.id)).records['asset'].fields['purchasePrice']).toBe(100);
    expect(state.audit.at(-1)?.details['type']).toBe('merge');
  });
});

describe('不写审计的命令（ADMIN-US-259 步骤一）', () => {
  it('订阅与标记通知已读不追加审计，回执、修订号与通知照常；同一幂等键重发原样返回、不多写任何东西', async () => {
    const state = create();
    invite(state);
    await ready(state);
    await act(
      state,
      {
        type: 'thread',
        id: 't1',
        prId: 'pr1',
        candidateId: null,
        recordId: null,
        field: null,
        body: 'Ping',
        required: false,
        mentions: ['reviewer']
      },
      admin
    );
    const notice = state.notifications.find(item => item.userId === 'reviewer')!;
    const audited = state.audit.length;
    const revision = state.revision;
    await act(state, { type: 'subscribe', prId: 'pr1', subscribed: true }, reviewer, 'subscribe-op');
    await act(state, { type: 'read_notice', id: notice.id }, reviewer, 'read-op');
    expect(state.audit).toHaveLength(audited);
    expect(state.audit.some(event => event.action === 'subscribe' || event.action === 'read_notice')).toBe(false);
    expect(state.revision).toBe(revision + 2);
    expect(state.receipts['subscribe-op']?.actorId).toBe('reviewer');
    expect(state.receipts['read-op']?.actorId).toBe('reviewer');
    expect(state.prs['pr1'].subscribers).toContain('reviewer');
    expect(state.notifications.find(item => item.id === notice.id)?.read).toBe(true);
    // 重放：回执原样返回，审计、修订号都不动
    await act(state, { type: 'subscribe', prId: 'pr1', subscribed: true }, reviewer, 'subscribe-op');
    await act(state, { type: 'read_notice', id: notice.id }, reviewer, 'read-op');
    expect(state.audit).toHaveLength(audited);
    expect(state.revision).toBe(revision + 2);
    // 其余命令照旧各追加一条
    await act(state, { type: 'reply', threadId: 't1', body: 'Seen', mentions: [] }, reviewer);
    expect(state.audit).toHaveLength(audited + 1);
    expect(state.audit.at(-1)?.action).toBe('reply');
  });
});

describe('audit pages', () => {
  /** 两个 PR、各一条讨论线程的工作区，含邀请、任务、上传等与 PR 无关的事件。 */
  async function discussed() {
    const state = create();
    invite(state);
    const first = await ready(state);
    const second = await ready(state, '2');
    const thread = (id: string, prId: string, candidateId: string) =>
      act(
        state,
        {
          type: 'thread',
          id,
          prId,
          candidateId,
          recordId: null,
          field: null,
          body: `Discuss ${id}`,
          required: false,
          mentions: []
        },
        reviewer
      );
    await thread('t1', 'pr1', first.id);
    await thread('t2', 'pr2', second.id);
    await act(state, { type: 'reply', threadId: 't1', body: 'Reply 1', mentions: [] });
    await act(state, { type: 'reply', threadId: 't2', body: 'Reply 2', mentions: [] });
    await act(state, { type: 'resolve_thread', threadId: 't1', resolved: true, expectedRevision: 1 }, reviewer);
    return state;
  }
  const actions = (events: { action: string }[]) => events.map(event => event.action);
  it('pages newest first and chains pages through nextBefore until the log is exhausted', async () => {
    const state = await discussed();
    const seen: string[] = [];
    let before: string | undefined;
    let pages = 0;
    do {
      const page = auditPage(state, admin, { before, limit: 4 });
      expect(page.events.length).toBeGreaterThan(0);
      expect(page.events.length).toBeLessThanOrEqual(4);
      seen.push(...page.events.map(event => event.id));
      before = page.nextBefore ?? undefined;
      pages++;
    } while (before);
    expect(pages).toBe(Math.ceil(state.audit.length / 4));
    expect(seen).toEqual(state.audit.map(event => event.id).reverse());
  });
  it('sets nextBefore to the oldest returned event only while older events remain', async () => {
    const state = await discussed();
    const total = state.audit.length;
    const all = auditPage(state, admin, { limit: 100 });
    expect(all.events).toHaveLength(total);
    expect(all.nextBefore).toBeNull();
    const exact = auditPage(state, admin, { limit: total });
    expect(exact.nextBefore).toBeNull();
    const partial = auditPage(state, admin, { limit: total - 1 });
    expect(partial.nextBefore).toBe(state.audit[1].id);
    expect(partial.events.at(-1)?.id).toBe(state.audit[1].id);
    expect(auditPage(state, admin, { before: state.audit[0].id }).events).toEqual([]);
    expect(auditPage(state, admin, { before: state.audit[0].id }).nextBefore).toBeNull();
  });
  it('defaults to 50 events and returns the stored events unchanged', async () => {
    const state = create();
    for (let index = 0; index < 60; index++)
      await act(state, { type: 'task', id: `task-${index}`, name: `Task ${index}`, expectedHead: state.root });
    const page = auditPage(state, admin, {});
    expect(page.events).toHaveLength(50);
    expect(page.events[0]).toEqual(state.audit.at(-1));
    expect(page.nextBefore).toBe(state.audit.at(-50)?.id);
    const rest = auditPage(state, admin, { before: page.nextBefore! });
    expect(rest.events).toHaveLength(state.audit.length - 50);
    expect(rest.nextBefore).toBeNull();
  });
  it('filters by thread with the same rule the discussion history used on the client', async () => {
    const state = await discussed();
    expect(actions(auditPage(state, admin, { threadId: 't1' }).events)).toEqual(['resolve_thread', 'reply', 'thread']);
    expect(actions(auditPage(state, admin, { threadId: 't2' }).events)).toEqual(['reply', 'thread']);
    expect(auditPage(state, admin, { threadId: 'unknown' })).toEqual({ events: [], nextBefore: null });
    const paged = auditPage(state, admin, { threadId: 't1', limit: 1 });
    expect(actions(paged.events)).toEqual(['resolve_thread']);
    expect(paged.nextBefore).toBe(paged.events[0].id);
    expect(actions(auditPage(state, admin, { threadId: 't1', limit: 1, before: paged.nextBefore! }).events)).toEqual([
      'reply'
    ]);
  });
  it('filters by pull request, including its threads, and excludes unrelated events', async () => {
    const state = await discussed();
    const first = auditPage(state, admin, { prId: 'pr1' });
    expect(actions(first.events)).toEqual(['resolve_thread', 'reply', 'thread', 'candidate', 'pr_state', 'pr']);
    expect(first.nextBefore).toBeNull();
    const second = auditPage(state, admin, { prId: 'pr2' });
    expect(actions(second.events)).toEqual(['reply', 'thread', 'candidate', 'pr_state', 'pr']);
    expect(first.events.some(event => second.events.includes(event))).toBe(false);
    expect(auditPage(state, admin, { prId: 'pr1', threadId: 't2' }).events).toEqual([]);
    expect(actions(auditPage(state, admin, { prId: 'pr1', threadId: 't1' }).events)).toEqual([
      'resolve_thread',
      'reply',
      'thread'
    ]);
  });
  it('pages across a filter even when the cursor event itself does not match it', async () => {
    const state = await discussed();
    const cursor = state.audit.at(-1)!;
    expect(cursor.action).toBe('resolve_thread');
    const page = auditPage(state, admin, { before: cursor.id, prId: 'pr2' });
    expect(actions(page.events)).toEqual(['reply', 'thread', 'candidate', 'pr_state', 'pr']);
  });
  it('rejects an unknown cursor and a limit outside 1 to 100', async () => {
    const state = await discussed();
    expect(await codeOf(() => auditPage(state, admin, { before: 'missing' }))).toBe('not_found');
    for (const limit of [0, -1, 101, 1.5, Number.NaN])
      expect(await codeOf(() => auditPage(state, admin, { limit }))).toBe('invalid');
    expect(await codeOf(() => auditPage(state, admin, { limit: 1 }))).toBe('none');
    expect(await codeOf(() => auditPage(state, admin, { limit: 100 }))).toBe('none');
  });
});

describe('评审修复：成员、审批、审计与历史的边界', () => {
  /**
   * 第二名管理者：默认只有查看与成员管理权限，没有合并与审核权限。邀请只接受预设角色（ADMIN-US-245），
   * 这种自定义组合直接写进成员表——升级前经自定义邀请加入的成员，或管理员事后调整出来的成员，就是这个样子。
   */
  async function manager(state: Workspace, permissions: Permission[] = ['read', 'manage']) {
    const user: Identity = { id: 'manager', email: 'manager@example.test', verified: true };
    state.members[user.id] = { id: user.id, email: user.email, permissions, generation: 1, active: true };
    return user;
  }
  /** 审核人对 pr1 的当前候选要求修改，随后改成免审批策略并重新生成候选：合并只剩阻塞意见这一道门。 */
  async function blocked(state: Workspace) {
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'review',
        expectedSource: 'commit1',
        prId: 'pr1',
        candidateId: candidate.id,
        decision: 'request_changes',
        reason: 'Wrong price',
        expectedRevision: 0
      },
      reviewer
    );
    await act(state, { type: 'policy', stages: [], expectedVersion: 1 });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    return {
      type: 'merge',
      prId: 'pr1',
      candidateId: state.prs.pr1.candidateId!,
      expectedSource: 'commit1',
      expectedTarget: state.root
    };
  }

  it('要求修改的审核人被移除或失去审核权后，阻塞意见随之失效，与批准的失效规则对称', async () => {
    for (const change of [['read'], []] as Permission[][]) {
      // 平台自己另计退回修改，不看审核人此刻还能不能审核，合并因此仍被拦住（`admin-stack.spec.ts` 的「已知缺口」）：
      // 两边的规则定成一份之前，这一条只跑引擎
      const state = create(MemoryWorkspace);
      invite(state);
      const merge = await blocked(state);
      await expect(act(state, merge)).rejects.toThrow(/退回修改/);
      setMember(state, reviewer.id, change);
      expect((await space(state).summary(admin)).governance[0].blockers, JSON.stringify(change)).toEqual([]);
      expect(
        await codeOf(() =>
          act(state, { type: 'dismiss', prId: 'pr1', reviewerId: reviewer.id, reason: 'Left', expectedRevision: 1 })
        )
      ).toBe('state');
      await act(state, merge);
      expect(state.prs.pr1.status, JSON.stringify(change)).toBe('merged');
    }
  });
  it('仍有审核权的审核人的阻塞意见在授权代次变化后照样生效', async () => {
    const state = create();
    invite(state);
    const merge = await blocked(state);
    setMember(state, reviewer.id, ['read', 'review']);
    await expect(act(state, merge)).rejects.toThrow(/退回修改/);
  });
  it('撤掉阶段指定审核人的审核权限照常生效（移除成员不受审批策略阻挡）；卡住的阶段由合并报出，改审批策略即可解开', async () => {
    const state = create();
    invite(state);
    await act(state, {
      type: 'policy',
      expectedVersion: 1,
      stages: [{ id: 'cost', name: 'Cost', minimum: 1, reviewers: [reviewer.id], after: [] }]
    });
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'review',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      },
      reviewer
    );
    setMember(state, reviewer.id, ['read']);
    expect(state.members[reviewer.id]).toMatchObject({ permissions: ['read'], generation: 2 });
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    };
    await expect(act(state, merge)).rejects.toMatchObject({
      code: 'approval',
      details: { stages: [expect.objectContaining({ id: 'cost', approved: 0, complete: false })] }
    });
    // 指定审核人已不能审核：policy 命令不允许再把他列进阶段；管理者改成免审批（或换审核人）后重新生成候选即可合并
    expect(
      await codeOf(() =>
        act(state, {
          type: 'policy',
          expectedVersion: 2,
          stages: [{ id: 'cost', name: 'Cost', minimum: 1, reviewers: [reviewer.id], after: [] }]
        })
      )
    ).toBe('invalid');
    await act(state, { type: 'policy', expectedVersion: 2, stages: [] });
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions: [] });
    await act(state, { ...merge, candidateId: state.prs.pr1.candidateId! });
    expect(state.prs.pr1.status).toBe('merged');
  });
  it('审批策略拒绝重复阶段、越界或非整数人数、引用自身或后置阶段、没有审核权限或不存在的审核人', async () => {
    const state = create();
    invite(state);
    const lead = await manager(state);
    const stage = { id: 'a', name: 'A', minimum: 1, reviewers: [] as string[], after: [] as string[] };
    const invalid = [
      [stage, { ...stage }],
      [{ ...stage, minimum: 0 }],
      [{ ...stage, minimum: 101 }],
      [{ ...stage, minimum: 1.5 }],
      [{ ...stage, after: ['a'] }],
      [
        { ...stage, after: ['b'] },
        { ...stage, id: 'b' }
      ],
      [{ ...stage, reviewers: [lead.id] }],
      [{ ...stage, reviewers: ['ghost'] }]
    ];
    for (const stages of invalid)
      expect(
        await codeOf(() => act(state, { type: 'policy', stages, expectedVersion: 1 })),
        JSON.stringify(stages)
      ).toBe('invalid');
    expect(state.policy.version).toBe(1);
    await act(state, {
      type: 'policy',
      expectedVersion: 1,
      stages: [stage, { ...stage, id: 'b', minimum: 100, reviewers: [reviewer.id], after: ['a'] }]
    });
    expect(state.policy.version).toBe(2);
  });
  it('候选的审计详情只记冲突选择的条数，不收录选择内容：审计不随单次合并的改动量增长', async () => {
    const { state } = await merged();
    await ready(state, '2', 120);
    const third = await ready(state, '3', 110);
    await approve(state, 'pr3', third.id);
    await act(state, {
      type: 'merge',
      prId: 'pr3',
      candidateId: third.id,
      expectedSource: 'commit3',
      expectedTarget: state.head
    });
    await refresh(state, 'pr2');
    const bulky = 'x'.repeat(5000);
    await act(state, {
      type: 'candidate',
      prId: 'pr2',
      expectedRevision: state.prs.pr2.revision,
      resolutions: [{ key: 'asset/purchasePrice', choice: 'custom', value: bulky }]
    });
    const event = state.audit.at(-1)!;
    expect(event.action).toBe('candidate');
    expect(event.details).not.toHaveProperty('resolutions');
    expect(event.details).toMatchObject({ prId: 'pr2', resolutionCount: 1 });
    expect(JSON.stringify(event.details).length).toBeLessThan(500);
    // 选择内容完整保留在候选里，审计结果里的候选 ID 足以定位
    const stored = state.candidates[state.prs.pr2.candidateId!];
    expect(stored.resolutions).toEqual([{ key: 'asset/purchasePrice', choice: 'custom', value: bulky }]);
  });
  it('内存工作区的写回与数据库事务一样原子：写回时比较交换失败，提交、共享记录、键索引与状态都保持原样', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await approve(state, 'pr1', candidate.id);
    const stack = space(state) as AdminTestStack;
    const records = await shared(state);
    const index = stack.store.indexRows();
    const before = structuredClone(state);
    const stored = structuredClone(stack.database.state);
    const merge = {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.head
    };
    // 合并先写合并提交与主干内容，再比较交换主干的引用；此后还有变更请求、审计、Admin 的附表与回执
    for (const step of ['writeRef', 'updatePull', 'insertAudit', 'writePullReceipt'] as const) {
      stack.database.failOn(step);
      await expect(act(state, merge, admin, 'merge'), step).rejects.toMatchObject({ code: 'internal' });
      expect(stack.database.state, step).toEqual(stored);
      expect(await shared(state), step).toEqual(records);
      expect(stack.store.indexRows(), step).toEqual(index);
      expect(state, step).toEqual(before);
    }
    await act(state, merge, admin, 'merge');
    expect(state.prs.pr1.status).toBe('merged');
  });
  it('合并结果相对共享分支的变更超过单个提交的变更数上限时拒绝生成候选，不合成超限的合并提交', async () => {
    const state = create();
    invite(state);
    const categories = (prefix: string, count: number): Records =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `${prefix}${index}`,
          { entity: 'AssetCategory' as const, fields: { name: `${prefix} ${index}` } }
        ])
      );
    /** 从共享头开一个任务，按顺序提交给出的各份记录，建 PR；返回请求审核的命令（请求审核即生成合并预览，ADMIN-US-262）。 */
    async function proposed(id: string, steps: Records[]) {
      await act(state, { type: 'task', id, name: id, expectedHead: state.head });
      let parent = state.head;
      for (const [index, after] of steps.entries()) {
        const next = await commit(state, `${id}-${index}`, parent, after);
        await act(state, { type: 'upload', register: null, taskId: id, expectedHead: parent, commits: [next] });
        parent = next.commitId;
      }
      await act(state, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
      return { type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 };
    }
    // 共享分支先有 5001 条记录；随后的任务删掉它们并另建 5000 条：存活记录没有超限，变更却有 10001 项
    await act(state, await proposed('seed', [categories('old', 5001)]));
    const seeded = state.candidates[state.prs['seed'].candidateId!];
    await approve(state, 'seed', seeded.id);
    await act(state, {
      type: 'merge',
      prId: 'seed',
      candidateId: seeded.id,
      expectedSource: seeded.source,
      expectedTarget: state.root
    });
    // 请求审核要在同一事务里生成合并预览：超限时整条命令被拒，变更请求仍是草稿、没有预览；单独生成同样被拒
    const request = await proposed('wipe', [{}, categories('new', 5000)]);
    expect(await codeOf(() => act(state, request))).toBe('limit');
    expect(state.prs['wipe']).toMatchObject({ status: 'draft', candidateId: null, revision: 0 });
    expect(
      await codeOf(() => act(state, { type: 'candidate', prId: 'wipe', expectedRevision: 0, resolutions: [] }))
    ).toBe('limit');
    expect(state.prs['wipe'].candidateId).toBeNull();
  }, 60_000);
  it('提交历史的游标必须在所查的分支上：别的分支上的提交按不存在拒绝，不静默返回无关提交', async () => {
    const { state } = await merged();
    const base = state.head;
    await act(state, { type: 'task', id: 'next', name: 'Next', expectedHead: base });
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'next',
      expectedHead: base,
      commits: [await commit(state, 'n1', base, records(300))]
    });
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'next',
      expectedHead: 'n1',
      commits: [await commit(state, 'n2', 'n1', records(400))]
    });
    const history = (query: HistoryQuery) => space(state).history(admin, query);
    expect((await history({ taskId: 'next', before: 'n2' })).commits.map(item => item.id)).toEqual(['n1']);
    expect(await history({ branch: 'shared', before: base })).toEqual({ commits: [], nextBefore: null });
    const offBranch: [HistoryQuery, string][] = [
      [{ taskId: 'next', before: base }, '任务分支上传共享分支的提交'],
      [{ taskId: 'next', before: state.root }, '任务分支上传根'],
      [{ taskId: 'task1', before: 'n2' }, '任务分支上传另一个任务的提交'],
      [{ branch: 'shared', before: 'n2' }, '共享分支上传任务提交'],
      [{ branch: 'shared', before: 'commit1' }, '共享分支上传已合并的任务提交']
    ];
    for (const [query, label] of offBranch) expect(await codeOf(() => history(query)), label).toBe('not_found');
  });
});

describe('批准由服务端归入阶段、后续阶段可以审核了与排除名单（ADMIN-US-263 步骤二）', () => {
  /** 审批阶段：缺省各需 1 人、不指定审核人、没有前置。 */
  const stage = (id: string, reviewers: string[] = [], after: string[] = [], minimum = 1) => ({
    id,
    name: id,
    minimum,
    reviewers,
    after
  });
  const who = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
  /** 直接写进成员表的成员（缺省是审核者预设）。 */
  const join = (state: Workspace, id: string, permissions: readonly Permission[] = rolePresets.reviewer) => {
    state.members[id] = { id, email: `${id}@example.test`, permissions: [...permissions], generation: 1, active: true };
    return who(id);
  };
  /** 管理员（作者）发起的 pr1，甲、乙、丙与 `extra` 是审核者；主干保护是给定的多级审批。 */
  async function staged(stages: ReturnType<typeof stage>[], extra: string[] = []) {
    const state = create();
    for (const id of ['jia', 'yi', 'bing', ...extra]) join(state, id);
    await act(state, { type: 'policy', expectedVersion: 1, stages });
    const candidate = await ready(state);
    return { state, candidate };
  }
  type Staged = Awaited<ReturnType<typeof staged>>;
  /** `id` 批准 pr1 的当前预览，审核修订号取他此刻的。 */
  const approveAs = ({ state, candidate }: Staged, id: string) =>
    approve(state, 'pr1', candidate.id, who(id), reviewRevision(state, 'pr1', id));
  /** 各阶段计入的审核者。 */
  const counted = ({ state, candidate }: Staged) =>
    Object.fromEntries(
      progress(state, state.prs.pr1, state.candidates[candidate.id]).map(item => [item.id, item.approverIds])
    );
  const merge = ({ state, candidate }: Staged) => ({
    type: 'merge',
    prId: 'pr1',
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: state.root
  });
  /** 第 `from` 条之后写下的通知，按收件人列出类别。 */
  const written = (state: Workspace, from: number) => {
    const kinds: Record<string, string[]> = {};
    for (const notice of state.notifications.slice(from)) (kinds[notice.userId] ??= []).push(notice.kind);
    return kinds;
  };

  it('approvals are assigned to stages by the server: configurations one to four (ADMIN-US-263 AC#4)', async () => {
    // 配置一：两个阶段有先后、都不指定审核人
    const one = await staged([stage('first'), stage('second', [], ['first'])]);
    await approveAs(one, 'jia');
    expect(counted(one)).toEqual({ first: ['jia'], second: [] });
    await approveAs(one, 'jia');
    expect(counted(one)).toEqual({ first: ['jia'], second: [] });
    await expect(act(one.state, merge(one))).rejects.toMatchObject({ code: 'approval' });
    await approveAs(one, 'yi');
    expect(counted(one)).toEqual({ first: ['jia'], second: ['yi'] });
    await act(one.state, merge(one));
    expect(one.state.prs.pr1.status).toBe('merged');

    // 配置二：第一阶段只指定甲，第二阶段在它之后、只指定丙
    const two = await staged([stage('first', ['jia']), stage('second', ['bing'], ['first'])]);
    await expect(approveAs(two, 'bing')).rejects.toMatchObject({
      code: 'stage',
      details: { waiting: [{ id: 'first', name: 'first' }] }
    });
    expect(two.state.reviews).toEqual([]);
    const before = two.state.notifications.length;
    await approveAs(two, 'jia');
    expect(two.state.notifications.slice(before)).toContainEqual(
      expect.objectContaining({
        userId: 'bing',
        kind: 'stage-ready',
        prId: 'pr1',
        details: { actorId: 'jia', stageId: 'second' }
      })
    );
    await approveAs(two, 'bing');
    expect(counted(two)).toEqual({ first: ['jia'], second: ['bing'] });

    // 配置三：两个阶段并行，第二阶段只指定甲
    const three = await staged([stage('first'), stage('second', ['jia'])]);
    await approveAs(three, 'jia');
    expect(counted(three)).toEqual({ first: [], second: ['jia'] });
    await approveAs(three, 'yi');
    expect(counted(three)).toEqual({ first: ['yi'], second: ['jia'] });

    // 配置四：两个阶段有先后，第二阶段只指定甲
    const four = await staged([stage('first'), stage('second', ['jia'], ['first'])]);
    const policy = structuredClone(four.state.policy);
    await approveAs(four, 'jia');
    expect(counted(four)).toEqual({ first: ['jia'], second: [] });
    // 乙的批准被接受、暂不计入：第一阶段已满
    await approveAs(four, 'yi');
    expect(four.state.reviews.at(-1)).toMatchObject({ reviewerId: 'yi', decision: 'approve', stageId: '' });
    expect(counted(four)).toEqual({ first: ['jia'], second: [] });
    await expect(act(four.state, merge(four))).rejects.toMatchObject({ code: 'approval' });
    await approveAs(four, 'jia');
    expect(counted(four)).toEqual({ first: ['yi'], second: ['jia'] });
    expect(four.state.policy).toEqual(policy);
    await act(four.state, merge(four));
    expect(four.state.prs.pr1.status).toBe('merged');
  });

  it('a review that carries a stage id is rejected as invalid and nothing is written', async () => {
    const value = await staged([stage('first'), stage('second', [], ['first'])]);
    const { state, candidate } = value;
    /** 同命令入口：先按请求格式解析，再交给引擎。 */
    const send = async (command: Record<string, unknown>) =>
      space(state).run(who('jia'), parseCommand({ ...command, operationId: `operation-${++serial}` }), env());
    const approval = {
      type: 'review',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    };
    const snapshot = () =>
      structuredClone({
        reviews: state.reviews,
        revision: state.revision,
        audit: state.audit.length,
        notices: state.notifications.length
      });
    const before = snapshot();
    for (const stageId of ['second', 'first'])
      await expect(send({ ...approval, stageId })).rejects.toMatchObject({ code: 'invalid' });
    expect(snapshot()).toEqual(before);
    // 去掉阶段标识的同一条批准照常受理，由服务端归入第一阶段
    await send(approval);
    expect(counted(value)).toEqual({ first: ['jia'], second: [] });
  });

  it('前置阶段完成时给后续阶段的合格审核者各写一条后续阶段可以审核了，作者、已计入的人与操作者不收', async () => {
    const value = await staged(
      [stage('first', ['jia', 'ding'], [], 2), stage('second', [], ['first']), stage('third', ['bing'], ['first'])],
      ['ding']
    );
    const { state } = value;
    join(state, 'viewer', rolePresets.viewer);
    join(state, 'gone');
    state.members['gone'].active = false;
    // 第一阶段还差一人：没有阶段因此可以审核
    let from = state.notifications.length;
    await approveAs(value, 'jia');
    expect(written(state, from)).toEqual({ admin: ['change-request'] });
    // 丁的批准使第一阶段完成，第二、三阶段同时可以审核：乙、丙各一条（丙两个阶段都合格，只写一条，取靠前的第二阶段）；作者（管理员）、
    // 已计入的甲、操作者丁、只读成员与已停用的成员都不收；作者照旧收订阅者的通用通知，甲给出过结论、是订阅者（ADMIN-US-263 AC#8），同样收
    from = state.notifications.length;
    await approveAs(value, 'ding');
    expect(written(state, from)).toEqual({
      admin: ['change-request'],
      jia: ['change-request'],
      yi: ['stage-ready'],
      bing: ['stage-ready']
    });
    expect(state.notifications.slice(from).filter(notice => notice.kind === 'stage-ready')).toEqual([
      expect.objectContaining({
        userId: 'yi',
        prId: 'pr1',
        threadId: null,
        candidateId: value.candidate.id,
        details: { actorId: 'ding', stageId: 'second' }
      }),
      expect.objectContaining({ userId: 'bing', details: { actorId: 'ding', stageId: 'second' } })
    ]);
    // 之后的批准没有让新的阶段可以审核：不再写；订阅者（作者与给出过结论的甲、丁）收通用通知
    from = state.notifications.length;
    await approveAs(value, 'yi');
    expect(written(state, from)).toEqual({
      admin: ['change-request'],
      jia: ['change-request'],
      ding: ['change-request']
    });
  });

  /**
   * 管理员的 pr2（采购价 120）与 pr3（110）从同一个主干版本出发，pr3 先合并：pr2 的合并预览在采购价上有冲突，由合并者 reviewer（不是
   * 作者）手动填写 999 生成当前预览。返回这份预览。
   */
  async function manualPreview(state: Workspace) {
    invite(state);
    const first = await ready(state);
    await approve(state, 'pr1', first.id);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: first.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    });
    const base = state.head;
    await ready(state, '2', 120);
    const third = await ready(state, '3', 110);
    await approve(state, 'pr3', third.id);
    await act(state, {
      type: 'merge',
      prId: 'pr3',
      candidateId: third.id,
      expectedSource: 'commit3',
      expectedTarget: base
    });
    await refresh(state, 'pr2');
    await act(
      state,
      {
        type: 'candidate',
        prId: 'pr2',
        expectedRevision: state.prs.pr2.revision,
        resolutions: [{ key: 'asset/purchasePrice', choice: 'custom', value: 999 }]
      },
      reviewer
    );
    const preview = state.candidates[state.prs.pr2.candidateId!];
    expect(preview).toMatchObject({ actorId: reviewer.id, conflicts: [] });
    return preview;
  }
  /** 对 pr2 当前预览的审核：结论与原因，审核修订号取 `actor` 此刻的。 */
  const decide = (state: Workspace, actor: Identity, decision: 'approve' | 'request_changes', reason = '') => {
    const preview = state.candidates[state.prs.pr2.candidateId!];
    return act(
      state,
      {
        type: 'review',
        prId: 'pr2',
        candidateId: preview.id,
        expectedSource: preview.source,
        decision,
        reason,
        expectedRevision: reviewRevision(state, 'pr2', actor.id)
      },
      actor
    );
  };
  /** 按所选重新生成 pr2 的合并预览。 */
  const regenerate = (state: Workspace, actor: Identity, choice: 'custom' | 'target') =>
    act(
      state,
      {
        type: 'candidate',
        prId: 'pr2',
        expectedRevision: state.prs.pr2.revision,
        resolutions: [{ key: 'asset/purchasePrice', choice, ...(choice === 'custom' ? { value: 998 } : {}) }]
      },
      actor
    );

  it('在当前合并预览上手动填写过取值的人不能批准它、照常可以退回修改；预览换成只做二选一的那一份之后照常批准（C05 修订第 ① 项第四类）', async () => {
    const state = create();
    await manualPreview(state);
    const reviews = structuredClone(state.reviews);
    await expect(decide(state, reviewer, 'approve')).rejects.toMatchObject({
      code: 'forbidden',
      message: '你在当前合并预览上手动填写过取值，不能批准它'
    });
    expect(state.reviews).toEqual(reviews);
    // 退回修改只拒第一至三类：第四类照常可给
    await decide(state, reviewer, 'request_changes', '价格再核对');
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: reviewer.id, decision: 'request_changes' });
    // 别人只做了二选一，生成新的预览：第四类只对那一份预览，reviewer 照常批准
    await regenerate(state, admin, 'target');
    await decide(state, reviewer, 'approve');
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: reviewer.id, decision: 'approve' });
  });

  it('回避名单上的人不能撤销阻塞意见：持有 manage 与 review 的作者、在当前合并预览上手动填写过取值的人（C05 修订第 ⑥ 项）', async () => {
    const state = create();
    await manualPreview(state);
    const critic = join(state, 'critic');
    await decide(state, critic, 'request_changes', '价格再核对');
    const dismiss = (actor: Identity) =>
      act(
        state,
        {
          type: 'dismiss',
          prId: 'pr2',
          reviewerId: critic.id,
          reason: '已当面确认',
          expectedRevision: reviewRevision(state, 'pr2', critic.id)
        },
        actor
      );
    const untouched = () => structuredClone({ reviews: state.reviews, revision: state.revision });
    // 作者（初始管理员，六项俱全）
    let before = untouched();
    await expect(dismiss(admin)).rejects.toMatchObject({
      code: 'forbidden',
      message: '不能撤销自己变更请求上的阻塞意见'
    });
    expect(untouched()).toEqual(before);
    // 第二名管理员在当前预览上手动填写了取值
    const boss = join(state, 'boss', rolePresets.admin);
    await regenerate(state, boss, 'custom');
    before = untouched();
    await expect(dismiss(boss)).rejects.toMatchObject({
      code: 'forbidden',
      message: '你在当前合并预览上手动填写过取值，不能撤销阻塞意见'
    });
    expect(untouched()).toEqual(before);
    // 作者把预览换成只做二选一的一份：第二名管理员不再在排除名单上，可以撤销
    await regenerate(state, admin, 'target');
    await dismiss(boss);
    expect(state.reviews.at(-1)).toMatchObject({
      reviewerId: boss.id,
      dismissedReviewerId: critic.id,
      decision: 'dismiss',
      stageId: ''
    });
  });

  it('撤销阻塞意见的回避按这条分支上的各条变更请求判定：退回修改记在已撤回的那一条上，在同一分支接着发起的那一条的当前预览上手动填写过取值的人照样不能撤销（C05 修订第 ⑥ 项）', async () => {
    const state = create();
    await manualPreview(state);
    const critic = join(state, 'critic');
    await decide(state, critic, 'request_changes', '价格再核对');
    // 作者撤回 pr2，在同一条分支上另发起 pr2b 送审；退回修改按分支延续，照样拦着 pr2b（ADMIN-US-262 AC#13）
    await act(state, { type: 'pr_state', prId: 'pr2', status: 'closed', expectedRevision: state.prs.pr2.revision });
    await act(state, {
      type: 'pr',
      id: 'pr2b',
      taskId: 'task2',
      title: 'Asset update',
      description: '',
      target: 'shared'
    });
    await act(state, { type: 'pr_state', prId: 'pr2b', status: 'review', expectedRevision: state.prs.pr2b.revision });
    const boss = join(state, 'boss', rolePresets.admin);
    const preview = (choice: 'custom' | 'target', actor: Identity) =>
      act(
        state,
        {
          type: 'candidate',
          prId: 'pr2b',
          expectedRevision: state.prs.pr2b.revision,
          resolutions: [{ key: 'asset/purchasePrice', choice, ...(choice === 'custom' ? { value: 998 } : {}) }]
        },
        actor
      );
    await preview('custom', boss);
    expect(state.candidates[state.prs.pr2b.candidateId!]).toMatchObject({ actorId: boss.id, conflicts: [] });
    expect(blockers(state, 'pr2b').map(review => review.reviewerId)).toEqual([critic.id]);
    const dismiss = () =>
      act(
        state,
        {
          type: 'dismiss',
          prId: 'pr2',
          reviewerId: critic.id,
          reason: '已当面确认',
          expectedRevision: reviewRevision(state, 'pr2', critic.id)
        },
        boss
      );
    const before = structuredClone({ reviews: state.reviews, revision: state.revision });
    await expect(dismiss()).rejects.toMatchObject({
      code: 'forbidden',
      message: '你在当前合并预览上手动填写过取值，不能撤销阻塞意见'
    });
    expect(structuredClone({ reviews: state.reviews, revision: state.revision })).toEqual(before);
    expect(blockers(state, 'pr2b').map(review => review.reviewerId)).toEqual([critic.id]);
    // 作者把 pr2b 的预览换成只做二选一的一份：boss 不再在这条分支的任何排除名单上，可以在 pr2 上撤销，pr2b 随之解除
    await preview('target', admin);
    await dismiss();
    expect(blockers(state, 'pr2b')).toEqual([]);
  });
});

describe('被提及、被退回修改与已合并的通知分类（ADMIN-US-263 AC#8）', () => {
  const member = (state: Workspace, id: string, permissions: readonly Permission[]): Identity => {
    state.members[id] = { id, email: `${id}@example.test`, permissions: [...permissions], generation: 1, active: true };
    return { id, email: `${id}@example.test`, verified: true };
  };
  /** 第 `from` 条之后写下的通知，按收件人列出类别。 */
  const written = (state: Workspace, from: number) => {
    const kinds: Record<string, string[]> = {};
    for (const notice of state.notifications.slice(from)) (kinds[notice.userId] ??= []).push(notice.kind);
    return kinds;
  };

  it('被提及、被退回修改、已合并分别发给被提及人与作者及来源分支当前所有者；给出结论的审核者成为订阅者；同一事件对同一人只写一条，不通知操作者，载荷不含记录内容（ADMIN-US-263 AC#8）', async () => {
    const state = create();
    const jia = member(state, 'jia', rolePresets.reviewer);
    const ding = member(state, 'ding', rolePresets.editor);
    member(state, 'viewer', rolePresets.viewer);
    member(state, 'gone', rolePresets.reviewer);
    state.members['gone'].active = false;
    const candidate = await ready(state);
    // 来源分支的当前所有者与作者不同（ADMIN-US-254 的移交交付之前直接改写分支行模拟）；他持有合并权
    const owner = member(state, 'owner', rolePresets.merger);
    state.tasks['task1'].ownerId = owner.id;
    const body = 'Laptop 的采购价要再核一下';
    // 发起讨论并提及：有效且有查看权的被提及人各一条「被提及」（带讨论标识与发起人）；操作者自己、已停用的成员与不是成员的标识不写；
    // 作者是订阅者、没被提及，照旧收「有新动态」
    let from = state.notifications.length;
    await act(
      state,
      {
        type: 'thread',
        id: 'thread',
        prId: 'pr1',
        candidateId: candidate.id,
        recordId: 'asset',
        field: 'purchasePrice',
        body,
        required: false,
        mentions: ['ding', 'viewer', 'gone', 'stranger', 'jia']
      },
      jia
    );
    expect(written(state, from)).toEqual({ ding: ['mentioned'], viewer: ['mentioned'], admin: ['change-request'] });
    expect(state.notifications.slice(from).filter(notice => notice.kind === 'mentioned')).toEqual([
      expect.objectContaining({ userId: 'ding', prId: 'pr1', threadId: 'thread', details: { actorId: 'jia' } }),
      expect.objectContaining({ userId: 'viewer', prId: 'pr1', threadId: 'thread', details: { actorId: 'jia' } })
    ]);
    // 回复里提及作者：他既是订阅者又被提及，只收「被提及」
    from = state.notifications.length;
    await act(state, { type: 'reply', threadId: 'thread', body: '我去确认', mentions: ['admin'] }, ding);
    expect(written(state, from)).toEqual({ admin: ['mentioned'] });
    // 退回修改：作者与来源分支的当前所有者各一条「被退回修改」，写明退回人；退回人成为订阅者；作者不再另收「有新动态」
    from = state.notifications.length;
    await act(
      state,
      {
        type: 'review',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        decision: 'request_changes',
        reason: '采购价不对',
        expectedRevision: 0
      },
      jia
    );
    expect(written(state, from)).toEqual({ admin: ['returned'], owner: ['returned'] });
    expect(state.notifications.slice(from).map(notice => notice.details)).toEqual([
      { actorId: 'jia' },
      { actorId: 'jia' }
    ]);
    expect(state.prs['pr1'].subscribers).toEqual(['admin', 'jia']);
    // 之后的回复：给出过结论的审核者作为订阅者收「有新动态」
    from = state.notifications.length;
    await act(state, { type: 'reply', threadId: 'thread', body: '已改好', mentions: [] }, ding);
    expect(written(state, from)).toEqual({ admin: ['change-request'], jia: ['change-request'] });
    // 批准：不写「被退回修改」，订阅者不重复
    from = state.notifications.length;
    await approve(state, 'pr1', candidate.id, jia, 1);
    expect(written(state, from)).toEqual({ admin: ['change-request'] });
    expect(state.prs['pr1'].subscribers).toEqual(['admin', 'jia']);
    // 来源分支的所有者合并：作者收「已合并」，写明合并人；合并人自己不收；订阅的审核者收「有新动态」
    from = state.notifications.length;
    const merged = await act(
      state,
      {
        type: 'merge',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: state.root
      },
      owner
    );
    expect(merged).toMatchObject({ mergedBy: 'owner', prId: 'pr1' });
    expect(written(state, from)).toEqual({ admin: ['merged'], jia: ['change-request'] });
    expect(state.notifications.slice(from).find(notice => notice.kind === 'merged')).toMatchObject({
      userId: 'admin',
      prId: 'pr1',
      threadId: null,
      details: { mergedBy: 'owner' }
    });
    // 载荷只有标识与操作者：通知里没有记录取值、评论正文与退回原因
    const payload = JSON.stringify(state.notifications);
    for (const content of ['Laptop', body, '我去确认', '采购价不对']) expect(payload).not.toContain(content);
  });

  it('同一事件对同一人只写一条：被退回修改与已合并的收件人就是作者与来源分支所有者时只各写一条，作者合并时不收「已合并」', async () => {
    const state = create();
    const jia = member(state, 'jia', rolePresets.reviewer);
    const candidate = await ready(state);
    // 作者就是来源分支的所有者：退回修改只写一条
    let from = state.notifications.length;
    await act(
      state,
      {
        type: 'review',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        decision: 'request_changes',
        reason: '再看看',
        expectedRevision: 0
      },
      jia
    );
    expect(written(state, from)).toEqual({ admin: ['returned'] });
    await approve(state, 'pr1', candidate.id, jia, 1);
    // 作者自己合并：作者是操作者，不收「已合并」；订阅的审核者收「有新动态」
    from = state.notifications.length;
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    });
    expect(written(state, from)).toEqual({ jia: ['change-request'] });
  });

  it('第三人合并（作者与来源分支所有者不同、合并人是另一名成员）：作者与所有者各收一条「已合并」写明合并人，合并人不收', async () => {
    const state = create();
    const jia = member(state, 'jia', rolePresets.reviewer);
    const candidate = await ready(state);
    const owner = member(state, 'owner', rolePresets.editor);
    state.tasks['task1'].ownerId = owner.id;
    const bing = member(state, 'bing', rolePresets.merger);
    await approve(state, 'pr1', candidate.id, jia, 0);
    const from = state.notifications.length;
    const merged = await act(
      state,
      {
        type: 'merge',
        prId: 'pr1',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        expectedTarget: state.root
      },
      bing
    );
    expect(merged).toMatchObject({ mergedBy: 'bing', prId: 'pr1' });
    // 作者（订阅者）只收「已合并」、不另收「有新动态」；所有者不是订阅者，同样收「已合并」；订阅的审核者收「有新动态」
    expect(written(state, from)).toEqual({ admin: ['merged'], owner: ['merged'], jia: ['change-request'] });
    expect(
      state.notifications
        .slice(from)
        .filter(notice => notice.kind === 'merged')
        .map(notice => [notice.userId, notice.threadId, notice.details])
    ).toEqual([
      ['admin', null, { mergedBy: 'bing' }],
      ['owner', null, { mergedBy: 'bing' }]
    ]);
  });
});

describe('审计详情：按命令的白名单与写入时的快照（ADMIN-US-259 步骤三）', () => {
  const snapshots = (state: Workspace, from = 0) =>
    state.audit.slice(from).map(event => [event.action, event.details['snapshot']]);
  const last = (state: Workspace, action: string) => state.audit.filter(event => event.action === action).at(-1)!;

  it('每条事件都带操作者写入时的脱敏邮箱，初始化也一样；完整邮箱不进审计', async () => {
    const state = create();
    invite(state);
    await act(state, { type: 'task', id: 'task1', name: 'Update assets', expectedHead: state.head }, reviewer);
    expect(snapshots(state)).toEqual([
      ['bootstrap', { actor: 'a***@example.test' }],
      ['task', { actor: 'r***@example.test', branch: 'Update assets' }]
    ]);
    expect(state.audit[0].details).toEqual({
      initialAdminId: admin.id,
      protection: 'review',
      snapshot: { actor: 'a***@example.test' }
    });
    const serialized = JSON.stringify(state.audit);
    for (const email of [admin.email, reviewer.email]) expect(serialized).not.toContain(email);
  });

  it('撤销阻塞意见记下阻塞意见被撤销的审核者的脱敏邮箱（角色调整与移出的快照由平台成员表上的触发器写，见金样用例）', async () => {
    const state = create();
    invite(state);
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'review',
        expectedSource: 'commit1',
        prId: 'pr1',
        candidateId: candidate.id,
        decision: 'request_changes',
        reason: 'Wrong price',
        expectedRevision: 0
      },
      reviewer
    );
    const boss: Identity = { id: 'boss', email: 'Boss@example.test', verified: true };
    state.members[boss.id] = { ...boss, permissions: [...rolePresets.admin], generation: 1, active: true };
    await act(
      state,
      { type: 'dismiss', prId: 'pr1', reviewerId: reviewer.id, reason: 'Reviewed with owner', expectedRevision: 1 },
      boss
    );
    expect(last(state, 'dismiss').details).toMatchObject({
      prId: 'pr1',
      reviewerId: reviewer.id,
      reason: 'Reviewed with owner',
      snapshot: {
        actor: 'b***@example.test',
        branch: 'Update assets',
        request: 'Asset update',
        reviewer: 'r***@example.test'
      }
    });
  });

  it('对象名称取自执行之后的服务端状态、只读已加载的行：分支名与变更请求标题；讨论只锁变更请求，所以只有标题；改名记下去掉首尾空白后存下的名称', async () => {
    const state = create();
    invite(state);
    const from = state.audit.length;
    const candidate = await ready(state);
    await act(
      state,
      {
        type: 'thread',
        id: 't',
        prId: 'pr1',
        candidateId: null,
        recordId: null,
        field: null,
        body: 'Check it',
        required: true,
        mentions: ['reviewer']
      },
      reviewer
    );
    await act(state, { type: 'reply', threadId: 't', body: 'Done', mentions: [] });
    await act(state, { type: 'resolve_thread', threadId: 't', resolved: true, expectedRevision: 1 }, reviewer);
    await approve(state, 'pr1', candidate.id);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    });
    await act(state, { type: 'task', id: 'task2', name: 'Draft', expectedHead: state.head });
    await act(state, { type: 'rename_task', taskId: 'task2', name: '  Renamed  ', expectedRevision: 0 });
    const branch = { branch: 'Update assets' };
    const both = { ...branch, request: 'Asset update' };
    expect(snapshots(state, from)).toEqual([
      ['task', { actor: 'a***@example.test', ...branch }],
      ['upload', { actor: 'a***@example.test', ...branch }],
      ['pr', { actor: 'a***@example.test', ...both }],
      ['pr_state', { actor: 'a***@example.test', ...both }],
      ['candidate', { actor: 'a***@example.test', ...both }],
      ['thread', { actor: 'r***@example.test', request: 'Asset update' }],
      ['reply', { actor: 'a***@example.test', request: 'Asset update' }],
      ['resolve_thread', { actor: 'r***@example.test', request: 'Asset update' }],
      ['review', { actor: 'r***@example.test', ...both }],
      // 合并另记合并追溯点名的人：批准人与合并预览的生成者
      [
        'merge',
        { actor: 'a***@example.test', ...both, people: { reviewer: 'r***@example.test', admin: 'a***@example.test' } }
      ],
      ['task', { actor: 'a***@example.test', branch: 'Draft' }],
      ['rename_task', { actor: 'a***@example.test', branch: 'Renamed' }]
    ]);
    expect(last(state, 'rename_task').details).toMatchObject({
      name: '  Renamed  ',
      result: { before: { name: 'Draft' }, after: { name: 'Renamed' } }
    });
  });

  it('命令里多带的键一律不收：伪造的快照、正文与邮箱都进不了审计，快照只由服务端算出', async () => {
    const state = create();
    await act(state, {
      type: 'task',
      id: 'forged',
      name: 'Branch',
      expectedHead: state.head,
      snapshot: { actor: 'forged@example.test', branch: 'Forged' },
      body: 'smuggled body',
      email: 'smuggled@example.test',
      result: { injected: true }
    });
    const event = last(state, 'task');
    expect(event.details).toEqual({
      type: 'task',
      operationId: event.operationId,
      id: 'forged',
      name: 'Branch',
      expectedHead: state.root,
      result: { taskId: 'forged', head: state.root },
      snapshot: { actor: 'a***@example.test', branch: 'Branch' }
    });
  });

  it('一整条流程（邀请、推送、建变更请求、送审、生成合并预览、讨论、批准与合并）写下的审计里没有评论正文、说明、邮箱、令牌摘要、版本内容与冲突选择；版本与冲突选择只记条数', async () => {
    const state = create();
    invite(state);
    await act(state, { type: 'task', id: 'task1', name: 'Update assets', expectedHead: state.head });
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'task1',
      expectedHead: state.head,
      commits: [await commit(state, 'commit1', state.head, records(100))]
    });
    await act(state, {
      type: 'pr',
      id: 'pr1',
      taskId: 'task1',
      title: 'Asset update',
      description: 'Private description',
      target: 'shared'
    });
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'review', expectedRevision: 0 });
    // 冲突选择的内容不进审计、只记条数，带冲突的情形见上面「候选的审计详情只记冲突选择的条数」
    await act(state, { type: 'candidate', prId: 'pr1', expectedRevision: 1, resolutions: [] });
    await act(state, {
      type: 'thread',
      id: 't',
      prId: 'pr1',
      candidateId: null,
      recordId: null,
      field: null,
      body: 'Private body',
      required: false,
      mentions: []
    });
    await act(state, { type: 'reply', threadId: 't', body: 'Private reply', mentions: ['reviewer'] });
    const candidate = state.candidates[state.prs.pr1.candidateId!];
    await approve(state, 'pr1', candidate.id, reviewer, 0);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      expectedTarget: state.root
    });
    const serialized = JSON.stringify(state.audit);
    for (const secret of [
      'Private description',
      'Private body',
      'Private reply',
      'Laptop',
      'Computers',
      'token',
      admin.email,
      reviewer.email,
      '"commits"',
      '"resolutions"',
      '"body"',
      '"description"',
      '"email"',
      '"tokenHash"'
    ])
      expect(serialized, secret).not.toContain(secret);
    expect(last(state, 'upload').details).toMatchObject({ taskId: 'task1', commitCount: 1, register: null });
    expect(last(state, 'candidate').details).toMatchObject({ prId: 'pr1', resolutionCount: 0 });
    expect(last(state, 'merge').details).toMatchObject({
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: 'commit1',
      result: {
        prId: 'pr1',
        taskId: 'task1',
        candidateId: candidate.id,
        source: 'commit1',
        policy: { version: 1, stages: state.policy.stages },
        approvals: [state.reviews[0].id],
        mergedBy: admin.id
      }
    });
  });

  it('合并记下计入的批准人（与合并条件同一份归入）：先批准后退回修改、阻塞意见被撤销的不算，授权代次变化而作废的不算，退回后又批准的只记一次；合并追溯点名的人另记脱敏邮箱', async () => {
    const state = create();
    invite(state);
    const [ding, bing, geng, boss] = ['ding', 'bing', 'geng', 'boss'].map((id): Identity => ({
      id,
      email: `${id}@example.test`,
      verified: true
    }));
    for (const person of [ding, bing, geng])
      state.members[person.id] = { ...person, permissions: [...rolePresets.reviewer], generation: 1, active: true };
    state.members[boss.id] = { ...boss, permissions: [...rolePresets.admin], generation: 1, active: true };
    const candidate = await ready(state);
    const verdict = (decision: 'approve' | 'request_changes', expectedRevision: number) => ({
      type: 'review',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision,
      reason: decision === 'approve' ? '' : 'Wrong price',
      expectedRevision
    });
    // 丁先批准、再退回修改，管理员撤销了他的阻塞意见：他最新的结论是退回修改，那条批准不算
    await act(state, verdict('approve', 0), ding);
    await act(state, verdict('request_changes', 1), ding);
    await act(
      state,
      { type: 'dismiss', prId: 'pr1', reviewerId: ding.id, reason: 'Checked', expectedRevision: 2 },
      boss
    );
    // 丙批准、退回修改、再批准：只记一次
    await act(state, verdict('approve', 0), bing);
    await act(state, verdict('request_changes', 1), bing);
    await act(state, verdict('approve', 2), bing);
    // 庚批准之后角色变了（授权代次加一）：批准作废，他没有重新批准
    await act(state, verdict('approve', 0), geng);
    setMember(state, geng.id, rolePresets.merger);
    await approve(state, 'pr1', candidate.id);
    await act(state, {
      type: 'merge',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: state.root
    });
    const event = last(state, 'merge');
    // 计入阶段的在前（一个阶段至少一人：丙），有效而暂不计入的在后（审核者）
    expect(event.details['approvedBy']).toEqual([bing.id, reviewer.id]);
    // 合并时这条变更请求上的全部审核记录照旧留着（已有的读取方用它）
    expect(event.details['result']).toMatchObject({
      approvals: state.reviews.filter(review => review.prId === 'pr1').map(review => review.id)
    });
    // 批准人、撤销阻塞意见的人与被撤销的审核者、合并预览的生成者：之后离开了，合并追溯仍认得出是谁
    expect(event.details['snapshot']).toEqual({
      actor: 'a***@example.test',
      branch: 'Update assets',
      request: 'Asset update',
      people: {
        bing: 'b***@example.test',
        reviewer: 'r***@example.test',
        boss: 'b***@example.test',
        ding: 'd***@example.test',
        admin: 'a***@example.test'
      }
    });
  });

  it('操作者的脱敏邮箱取自服务端存下的成员行，不取会话令牌里的邮箱：令牌里的邮箱与成员行不同、或令牌没有邮箱时照旧记成员行的，命令照常成功', async () => {
    const state = create();
    invite(state);
    const from = state.audit.length;
    await act(
      state,
      { type: 'task', id: 'claimed', name: 'Claimed', expectedHead: state.head },
      {
        ...admin,
        email: 'someone.else@elsewhere.test'
      }
    );
    await act(state, { type: 'task', id: 'blank', name: 'Blank', expectedHead: state.head }, { ...admin, email: '' });
    await act(
      state,
      { type: 'task', id: 'theirs', name: 'Theirs', expectedHead: state.head },
      { ...reviewer, email: '' }
    );
    expect(snapshots(state, from)).toEqual([
      ['task', { actor: 'a***@example.test', branch: 'Claimed' }],
      ['task', { actor: 'a***@example.test', branch: 'Blank' }],
      ['task', { actor: 'r***@example.test', branch: 'Theirs' }]
    ]);
    expect(JSON.stringify(state.audit)).not.toContain('elsewhere');
  });
});
