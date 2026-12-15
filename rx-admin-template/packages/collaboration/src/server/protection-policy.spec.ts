import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type DataRow, type Identity, type Notice, type Stage } from '../model.js';
import { protectionOf, stagesFor } from '../protection.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { initialProtection } from './bootstrap-task.js';
import { execute } from './engine.js';
import { MemoryWorkspace } from './memory.testing.js';
import { broadcastOf } from './signal.js';
import { stateChanges } from './state-changes.js';

/**
 * 主干保护的修改（ADMIN-US-243，契约 C10「修改保护级别」、C12「主干保护与一键合并」）：`policy` 命令的结果与审计带新旧两份配置，
 * 通知除操作者外的全体有效成员；修订变化后旧合并预览上的批准与合并被拒，改档与合并、批准按提交先后裁决；可信初始化的初始档。
 * 内存工作区里命令逐条执行，执行顺序就是提交顺序。
 */

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const merger = person('merger');
const editor = person('editor');
const reviewer = person('reviewer');
const viewer = person('viewer');
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });

function create(protection?: 'none' | 'review'): MemoryWorkspace {
  return MemoryWorkspace.create(
    {
      teamId: 'team',
      appId: 'assets',
      name: 'Team',
      bootstrapKey: 'seed',
      admin,
      schema: assetSchema,
      ...(protection ? { protection } : {})
    },
    env()
  );
}
const act = (workspace: MemoryWorkspace, command: Record<string, unknown>, actor = admin) =>
  workspace.run(actor, { ...command, operationId: `operation-${++serial}` } as Command, env());
/** 执行并返回错误码；没有抛错时返回 `none`。 */
async function codeOf(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
}
/** 经邀请与接受两条命令加入，权限取角色预设。 */
async function join(workspace: MemoryWorkspace, member: Identity, role: RoleId): Promise<void> {
  await act(workspace, {
    type: 'invite',
    id: `invite-${member.id}`,
    email: member.email,
    permissions: [...rolePresets[role]],
    tokenHash: `token-${member.id}`,
    expiresAt: 5000,
    expectedVersion: 0
  });
  await act(workspace, { type: 'accept_invite', id: `invite-${member.id}`, tokenHash: `token-${member.id}` }, member);
}
/** 五个角色都在的工作台：管理员（初始管理员）、合并者、编辑者、审核者、只读成员。 */
async function team(protection?: 'none' | 'review'): Promise<MemoryWorkspace> {
  const workspace = create(protection);
  await join(workspace, merger, 'merger');
  await join(workspace, editor, 'editor');
  await join(workspace, reviewer, 'reviewer');
  await join(workspace, viewer, 'viewer');
  return workspace;
}
const category = (name: string): DataRow => ({ entity: 'AssetCategory', fields: { name } });
/** 编辑者在当前主干上建分支、推送一个版本、建变更请求、送审并生成合并预览；返回合并预览标识。 */
async function request(workspace: MemoryWorkspace, id: string): Promise<string> {
  const head = workspace.state.head;
  const before = (await workspace.records(admin)).records;
  await act(workspace, { type: 'task', id, name: id, expectedHead: head }, editor);
  const commit = taskCommit({
    id: `commit-${id}`,
    parent: head,
    authorId: editor.id,
    message: id,
    changes: diffAssets(before, { ...before, [id]: category(id) })
  });
  await act(workspace, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] }, editor);
  await act(workspace, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' }, editor);
  await act(workspace, { type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 }, editor);
  return regenerate(workspace, id);
}
/** 分支所有者（作者，持有编辑权）重新生成合并预览；返回新的合并预览标识。 */
async function regenerate(workspace: MemoryWorkspace, prId: string): Promise<string> {
  const pr = workspace.state.prs[prId];
  const result = await act(
    workspace,
    { type: 'candidate', prId, expectedRevision: pr.revision, resolutions: [] },
    editor
  );
  return String(result['candidateId']);
}
const review = (workspace: MemoryWorkspace, prId: string, candidateId: string, decision = 'approve') =>
  act(
    workspace,
    {
      type: 'review',
      prId,
      candidateId,
      expectedSource: workspace.state.tasks[workspace.state.prs[prId].taskId].head,
      decision,
      reason: decision === 'approve' ? '' : '先改一下',
      expectedRevision: 0
    },
    reviewer
  );
const merge = (workspace: MemoryWorkspace, prId: string, candidateId: string) => {
  const candidate = workspace.state.candidates[candidateId];
  return act(
    workspace,
    { type: 'merge', prId, candidateId, expectedSource: candidate.source, expectedTarget: candidate.target },
    merger
  );
};
const policy = (workspace: MemoryWorkspace, stages: Stage[], actor = admin) =>
  act(workspace, { type: 'policy', stages, expectedVersion: workspace.state.policy.version }, actor);
const twoStages: Stage[] = [
  { id: 'first', name: '初审', minimum: 1, reviewers: [], after: [] },
  { id: 'second', name: '复核', minimum: 1, reviewers: [], after: ['first'] }
];
const protectionNotices = (workspace: MemoryWorkspace) =>
  workspace.state.notifications.filter((notice): notice is Extract<Notice, { kind: 'protection' }> => {
    return notice.kind === 'protection';
  });

describe('修改主干保护：结果、审计与通知（ADMIN-US-243）', () => {
  it('结果带上变更前的修订号与阶段配置、原档与新档；审计同时有新旧两份配置；内容相同也产生新修订（AC#2）', async () => {
    const workspace = await team();
    const result = await policy(workspace, []);
    expect(result).toEqual({
      policyVersion: 2,
      previousVersion: 1,
      previousStages: stagesFor('review'),
      from: 'review',
      to: 'none'
    });
    const event = workspace.state.audit.at(-1)!;
    expect(event).toMatchObject({ actorId: admin.id, action: 'policy' });
    expect(event.details).toMatchObject({
      stages: [],
      expectedVersion: 1,
      result: { previousStages: stagesFor('review'), from: 'review', to: 'none', policyVersion: 2 }
    });
    // 原档与新档由新旧两份阶段配置推导，与结果里记下的一致
    const details = event.details as { stages: Stage[]; result: { previousStages: Stage[] } };
    expect([protectionOf(details.result.previousStages), protectionOf(details.stages)]).toEqual(['review', 'none']);
    // 服务端对内容相同的配置同样产生新修订（界面在无改动时停用保存，不靠服务端）
    await policy(workspace, []);
    expect(workspace.state.policy).toEqual({ version: 3, stages: [] });
  });

  it('通知除操作者外、有效且持有查看权的成员各一条：详情是调整人、原档、新档与新修订号；被移出的成员与操作者不收（AC#9）', async () => {
    const workspace = await team();
    await act(workspace, {
      type: 'member',
      userId: viewer.id,
      permissions: [],
      active: false,
      expectedGeneration: workspace.state.members[viewer.id].generation
    });
    await policy(workspace, twoStages);
    const notices = protectionNotices(workspace);
    expect(notices.map(notice => notice.userId).sort()).toEqual([editor.id, merger.id, reviewer.id].sort());
    for (const notice of notices)
      expect(notice).toMatchObject({
        kind: 'protection',
        prId: null,
        threadId: null,
        candidateId: null,
        read: false,
        details: { actorId: admin.id, from: 'review', to: 'staged', policyVersion: 2 }
      });
    // 每名成员只读得到自己的那一条，操作者读不到
    expect((await workspace.summary(editor)).notifications.filter(notice => notice.kind === 'protection')).toHaveLength(
      1
    );
    expect((await workspace.summary(admin)).notifications.filter(notice => notice.kind === 'protection')).toEqual([]);
  });

  it('另一名管理员改档时，原管理员也收到通知；只有自己在的工作台不写任何通知', async () => {
    const solo = create();
    await policy(solo, []);
    expect(protectionNotices(solo)).toEqual([]);
    const workspace = await team();
    await join(workspace, person('lead'), 'admin');
    await policy(workspace, [], person('lead'));
    expect(protectionNotices(workspace).map(notice => notice.userId)).toContain(admin.id);
    expect(protectionNotices(workspace).map(notice => notice.userId)).not.toContain('lead');
  });

  it('一次改档广播策略与通知两类失效：通知只点名收件人，不带任何阶段内容（AC#2、AC#9 的不刷新显示）', async () => {
    const workspace = await team();
    const before = structuredClone(workspace.state);
    const after = structuredClone(workspace.state);
    execute(after, admin, { type: 'policy', stages: [], expectedVersion: 1, operationId: 'broadcast' }, env());
    const { changed } = broadcastOf(stateChanges(before, after));
    expect(changed.kinds).toEqual(expect.arrayContaining(['policy', 'notices', 'audit']));
    expect(changed.noticeUserIds).toEqual([editor.id, merger.id, reviewer.id, viewer.id].sort());
    expect(JSON.stringify(changed)).not.toContain('审核');
  });

  it('只有成员管理者能改：编辑者与合并者绕过界面调用被拒，修订号、审计与通知都不变（AC#7）', async () => {
    const workspace = await team();
    const before = structuredClone(workspace.state);
    for (const actor of [editor, merger, reviewer, viewer])
      expect(await codeOf(() => policy(workspace, [], actor)), actor.id).toBe('forbidden');
    expect(workspace.state.policy).toEqual(before.policy);
    expect(workspace.state.audit).toEqual(before.audit);
    expect(workspace.state.notifications).toEqual(before.notifications);
  });

  it('非法配置逐项被拒、修订号不变：人数 0 或 101、指定没有审核权的成员、指定已移出的成员、过期的修订号（AC#5、AC#6）', async () => {
    const workspace = await team();
    await act(workspace, {
      type: 'member',
      userId: reviewer.id,
      permissions: [],
      active: false,
      expectedGeneration: workspace.state.members[reviewer.id].generation
    });
    const stage: Stage = { id: 'legal', name: '法务', minimum: 1, reviewers: [], after: [] };
    for (const invalid of [
      [{ ...stage, minimum: 0 }],
      [{ ...stage, minimum: 101 }],
      [{ ...stage, reviewers: [editor.id] }],
      [{ ...stage, reviewers: [reviewer.id] }]
    ])
      expect(await codeOf(() => policy(workspace, invalid)), JSON.stringify(invalid)).toBe('invalid');
    expect(await codeOf(() => act(workspace, { type: 'policy', stages: [stage], expectedVersion: 0 }))).toBe('stale');
    expect(workspace.state.policy.version).toBe(1);
    expect(protectionNotices(workspace)).toEqual([]);
    // 两名管理员先后保存：后一方带着旧修订号被拒，先保存的配置不被覆盖
    await policy(workspace, [stage]);
    expect(await codeOf(() => act(workspace, { type: 'policy', stages: [], expectedVersion: 1 }))).toBe('stale');
    expect(workspace.state.policy).toEqual({ version: 2, stages: [stage] });
  });
});

describe('修订变化后的进行中变更请求（ADMIN-US-243）', () => {
  it('改为无需审核：旧合并预览上的批准与合并被拒、没有自动合并；重新生成后已批准的那条不需要批准即可合并，退回修改的那条仍被拦下，讨论都在（AC#3）', async () => {
    const workspace = await team();
    const approved = await request(workspace, 'approved');
    await review(workspace, 'approved', approved);
    const blocked = await request(workspace, 'blocked');
    await review(workspace, 'blocked', blocked, 'request_changes');
    await act(
      workspace,
      {
        type: 'thread',
        id: 'must',
        prId: 'blocked',
        candidateId: blocked,
        recordId: null,
        field: null,
        body: '这里必须处理',
        required: true,
        mentions: []
      },
      reviewer
    );
    const head = workspace.state.head;
    await policy(workspace, []);
    // 改档不触发任何合并
    expect([workspace.state.prs['approved'].status, workspace.state.prs['blocked'].status]).toEqual([
      'review',
      'review'
    ]);
    expect(workspace.state.head).toBe(head);
    // 针对旧合并预览直接调用批准与合并
    expect(await codeOf(() => merge(workspace, 'approved', approved))).toBe('stale');
    expect(await codeOf(() => review(workspace, 'blocked', blocked))).toBe('stale');
    expect(workspace.state.head).toBe(head);
    // 分支所有者重新生成合并预览：第一条不需要批准即可合并
    await merge(workspace, 'approved', await regenerate(workspace, 'approved'));
    expect(workspace.state.prs['approved'].status).toBe('merged');
    // 第二条仍被未解除的退回修改拦下，讨论与必须处理的讨论都还在
    const fresh = await regenerate(workspace, 'blocked');
    expect(await codeOf(() => merge(workspace, 'blocked', fresh))).toBe('review');
    expect(workspace.state.prs['blocked'].status).toBe('review');
    expect(workspace.state.threads['must']).toMatchObject({ required: true, resolved: false });
  });

  it('改为需要审核：旧合并预览的合并被拒；重新生成后没有批准仍被拒，非作者的审核者批准后合并成功（AC#10）', async () => {
    const workspace = await team('none');
    const candidate = await request(workspace, 'cr');
    await policy(workspace, stagesFor('review'));
    expect(await codeOf(() => merge(workspace, 'cr', candidate))).toBe('stale');
    const fresh = await regenerate(workspace, 'cr');
    expect(await codeOf(() => merge(workspace, 'cr', fresh))).toBe('approval');
    await review(workspace, 'cr', fresh);
    await merge(workspace, 'cr', fresh);
    expect(workspace.state.prs['cr'].status).toBe('merged');
  });
});

describe('改档与合并、批准按提交先后裁决（ADMIN-US-243 AC#12）', () => {
  /** 需要审核的工作台：一条已获批准、合并预览是当前的变更请求。 */
  async function approvedRequest() {
    const workspace = await team();
    const candidate = await request(workspace, 'cr');
    await review(workspace, 'cr', candidate);
    return { workspace, candidate };
  }

  it('改档先提交：合并按新规则被拒，变更请求仍在审核中、主干与历史都不变', async () => {
    const { workspace, candidate } = await approvedRequest();
    const head = workspace.state.head;
    await policy(workspace, twoStages);
    expect(await codeOf(() => merge(workspace, 'cr', candidate))).toBe('stale');
    expect(workspace.state.prs['cr'].status).toBe('review');
    expect(workspace.state.head).toBe(head);
    expect(workspace.state.audit.at(-1)?.action).toBe('policy');
  });

  it('合并先提交：合并成功，改档随后成功，审计里合并在前、改档在后', async () => {
    const { workspace, candidate } = await approvedRequest();
    await merge(workspace, 'cr', candidate);
    await policy(workspace, twoStages);
    expect(workspace.state.prs['cr'].status).toBe('merged');
    expect(workspace.state.policy.version).toBe(2);
    const actions = workspace.state.audit.map(event => event.action);
    expect(actions.lastIndexOf('merge')).toBeLessThan(actions.lastIndexOf('policy'));
  });

  it('改档先于批准提交时批准被拒；批准先提交时它随改档过期、不计入新预览', async () => {
    const workspace = await team();
    const first = await request(workspace, 'first');
    await policy(workspace, twoStages);
    // 批准由服务端归入阶段（ADMIN-US-263）：按新配置批准改档前的合并预览，预览已过期被拒
    expect(await codeOf(() => review(workspace, 'first', first))).toBe('stale');
    expect(workspace.state.reviews).toEqual([]);

    const other = await team();
    const candidate = await request(other, 'cr');
    await review(other, 'cr', candidate);
    await policy(other, twoStages);
    const fresh = await regenerate(other, 'cr');
    await expect(merge(other, 'cr', fresh)).rejects.toMatchObject({
      code: 'approval',
      details: {
        stages: [
          expect.objectContaining({ id: 'first', approved: 0, complete: false }),
          expect.objectContaining({ id: 'second', approved: 0, complete: false })
        ]
      }
    });
  });

  it('被拒的一方不留下只提交了一半的状态：合并失败时主干、变更请求、审计与回执都不变', async () => {
    const { workspace, candidate } = await approvedRequest();
    await policy(workspace, twoStages);
    const before = structuredClone(workspace.state);
    expect(await codeOf(() => merge(workspace, 'cr', candidate))).toBe('stale');
    expect(workspace.state).toEqual(before);
  });
});

describe('可信初始化的初始档（ADMIN-US-243 AC#14）', () => {
  it('不指定时为需要审核：一个阶段、1 人、不指定审核人，阶段名「审核」，修订 1；审计只有初始化一条，没有通知', () => {
    const workspace = create();
    expect(workspace.state.policy).toEqual({
      version: 1,
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }]
    });
    expect(protectionOf(workspace.state.policy.stages)).toBe('review');
    expect(workspace.state.audit.map(event => event.action)).toEqual(['bootstrap']);
    expect(workspace.state.audit[0].details).toMatchObject({ protection: 'review' });
    expect(workspace.state.notifications).toEqual([]);
  });

  it('指定无需审核时为零个审批阶段、修订 1，审计里同样只有初始化一条；之后改档按普通规则产生修订 2、审计与通知', async () => {
    const workspace = create('none');
    expect(workspace.state.policy).toEqual({ version: 1, stages: [] });
    expect(workspace.state.audit).toHaveLength(1);
    expect(workspace.state.audit[0].details).toMatchObject({ protection: 'none' });
    await join(workspace, editor, 'editor');
    expect(protectionNotices(workspace)).toEqual([]);
    await policy(workspace, stagesFor('review'));
    expect(workspace.state.policy.version).toBe(2);
    expect(workspace.state.audit.filter(event => event.action === 'policy')).toHaveLength(1);
    expect(protectionNotices(workspace).map(notice => notice.details)).toEqual([
      { actorId: admin.id, from: 'none', to: 'review', policyVersion: 2 }
    ]);
  });

  it('部署命令行的初始档参数：不给或给空串时取缺省（需要审核），只接受 none 与 review，其余直接报错', () => {
    expect(initialProtection(undefined)).toBeUndefined();
    expect(initialProtection('')).toBeUndefined();
    expect(initialProtection('none')).toBe('none');
    expect(initialProtection('review')).toBe('review');
    for (const value of ['staged', 'NONE', 'direct', ' review'])
      expect(() => initialProtection(value), value).toThrow(/ADMIN_INITIAL_PROTECTION/);
  });
});
