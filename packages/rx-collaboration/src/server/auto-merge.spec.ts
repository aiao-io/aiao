import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Commit, Identity, Permission, Records, Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { auditPr } from './engine.js';
import { parseTeamCommand } from './input.js';
import { setMember } from './memory.testing.js';
import { reviewRevision } from './team-rules.js';

/**
 * 批准并合并与通过后自动合并（ADMIN-US-263 交付阶段第 3 步，契约 C05 修订第 ④、⑤ 项、C06 补充第 ② 项）：在内存里的整套服务端上走完整的
 * 命令流程（平台的命令入口与常设扩展），断言整笔原子性、合并人、审计与通知。
 */
const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
const spaces = new WeakMap<Workspace, AdminTestStack>();
const space = (state: Workspace) => spaces.get(state)!;
const who = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
/** 直接写进成员表的成员。 */
const join = (state: Workspace, id: string, permissions: readonly Permission[]) => {
  state.members[id] = { id, email: `${id}@example.test`, permissions: [...permissions], generation: 1, active: true };
  return who(id);
};
const create = () => {
  const workspace = AdminTestStack.create(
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
const contentOf = async (state: Workspace, id: string) => (await space(state).commit(admin, id)).records;
async function commit(state: Workspace, id: string, parent: string, after: Records): Promise<Commit> {
  return taskCommit({
    id,
    parent,
    authorId: admin.id,
    message: 'Assets',
    changes: diffAssets(await contentOf(state, parent), after)
  });
}
const records = (price: number) => ({
  category: { entity: 'AssetCategory' as const, fields: { name: 'Computers' } },
  asset: { entity: 'Asset' as const, fields: { name: 'Laptop', categoryId: 'category', purchasePrice: price } }
});
/** 管理员（作者）的分支与审核中的 pr1，返回当前合并预览。 */
async function ready(state: Workspace) {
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
    description: '',
    target: 'shared'
  });
  await act(state, { type: 'pr_state', prId: 'pr1', status: 'review', expectedRevision: 0 });
  return state.candidates[state.prs.pr1.candidateId!];
}
const preview = (state: Workspace, prId = 'pr1') => state.candidates[state.prs[prId].candidateId!];
/** 批准并合并 `prId`（缺省 pr1）当前预览的请求体，审核修订号取 `actor` 此刻的。 */
const approveMergeBody = (state: Workspace, actor: Identity, prId = 'pr1') => {
  const candidate = preview(state, prId);
  return {
    type: 'approve_merge',
    prId,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target,
    reason: '',
    expectedRevision: reviewRevision(state, prId, actor.id)
  };
};
const approveMerge = (state: Workspace, actor: Identity, operationId?: string) =>
  act(state, approveMergeBody(state, actor), actor, operationId);
const approve = (state: Workspace, actor: Identity) => {
  const candidate = preview(state);
  return act(
    state,
    {
      type: 'review',
      prId: 'pr1',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: reviewRevision(state, 'pr1', actor.id)
    },
    actor
  );
};
/** 管理员另开一条分支把价格改成 `price`，由 `merger` 批准并合并进主干。 */
async function land(state: Workspace, id: string, price: number, merger: Identity) {
  const base = state.head;
  await act(state, { type: 'task', id, name: id, expectedHead: base });
  const commits = [await commit(state, `${id}-1`, base, records(price))];
  await act(state, { type: 'upload', register: null, taskId: id, expectedHead: base, commits });
  const prId = `${id}-pr`;
  await act(state, { type: 'submit', id: prId, taskId: id, title: id, description: '', expectedSource: `${id}-1` });
  await act(state, approveMergeBody(state, merger, prId), merger);
}
const toggle = (state: Workspace, actor: Identity, enabled: boolean) =>
  act(state, { type: 'auto_merge', prId: 'pr1', enabled, expectedRevision: state.prs.pr1.revision }, actor);
/** 第 `from` 条之后写下的通知，按收件人列出类别与详情。 */
const written = (state: Workspace, from: number) =>
  state.notifications.slice(from).map(notice => [notice.userId, notice.kind, notice.details]);
/** 引擎状态里除回执、审计与通知之外的部分：被拒的命令不改它们中的任何一项。 */
const durable = (state: Workspace) => structuredClone({ ...state, receipts: {}, audit: [], notifications: [] });

describe('批准并合并（ADMIN-US-263 AC#5、AC#7，C05 修订第 ④ 项）', () => {
  it('一次请求完成批准与合并：合并人是调用者，审计两条带同一个操作标识，作者收一条「已合并」写明合并人', async () => {
    const state = create();
    const jia = join(state, 'jia', rolePresets.merger);
    await ready(state);
    const from = state.notifications.length;
    const audits = state.audit.length;
    const result = await approveMerge(state, jia, 'op-approve-merge');
    expect(result).toMatchObject({ prId: 'pr1', mergedBy: 'jia', trigger: 'approve_merge' });
    expect(state.prs.pr1.status).toBe('merged');
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: 'jia', decision: 'approve', prId: 'pr1' });
    const events = state.audit.slice(audits);
    expect(events.map(event => [event.action, event.operationId, event.actorId])).toEqual([
      ['review', 'op-approve-merge', 'jia'],
      ['merge', 'op-approve-merge', 'jia']
    ]);
    expect(events[1].details['result']).toMatchObject({ mergedBy: 'jia', trigger: 'approve_merge' });
    expect(events[1].details['approvedBy']).toEqual(['jia']);
    expect(written(state, from)).toContainEqual(['admin', 'merged', { mergedBy: 'jia' }]);
    expect(Object.keys(space(state).database.state.pullReceipts)).toContain('team|assets|jia|op-approve-merge');
  });

  it('同一幂等键重发返回原结果；另一个标签页再点一次被拒，不产生第二个主干版本', async () => {
    const state = create();
    const jia = join(state, 'jia', rolePresets.merger);
    await ready(state);
    const body = approveMergeBody(state, jia);
    const first = await act(state, body, jia, 'op-once');
    const head = state.head;
    await expect(act(state, body, jia, 'op-once')).resolves.toEqual(first);
    // 另一个标签页带着同一份页面状态（同一个审核修订号）另发一次
    await expect(act(state, body, jia)).rejects.toMatchObject({ code: 'state' });
    expect(state.head).toBe(head);
  });

  it('整笔原子：必须处理的讨论未解决时整笔被拒，批准也没有记下；之后照常可以单独批准', async () => {
    const state = create();
    const jia = join(state, 'jia', rolePresets.merger);
    const yi = join(state, 'yi', rolePresets.reviewer);
    await ready(state);
    await act(
      state,
      {
        type: 'thread',
        id: 'thread1',
        prId: 'pr1',
        candidateId: null,
        recordId: null,
        field: null,
        body: '先核对',
        required: true,
        mentions: []
      },
      yi
    );
    const before = durable(state);
    await expect(approveMerge(state, jia)).rejects.toMatchObject({ code: 'thread' });
    expect(durable(state)).toEqual(before);
    await approve(state, jia);
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: 'jia', decision: 'approve' });
    expect(state.prs.pr1.status).toBe('review');
  });

  it('还差别人的批准时整笔被拒（approval），批准不记下', async () => {
    const state = create();
    const jia = join(state, 'jia', rolePresets.merger);
    await act(state, {
      type: 'policy',
      expectedVersion: 1,
      stages: [{ id: 'pair', name: 'pair', minimum: 2, reviewers: [], after: [] }]
    });
    await ready(state);
    const before = durable(state);
    await expect(approveMerge(state, jia)).rejects.toMatchObject({ code: 'approval' });
    expect(durable(state)).toEqual(before);
  });

  it('绕过界面：没有合并权的审核者、作者、在当前合并预览上手动填写过取值的人都被拒，什么都不写（AC#7）', async () => {
    const state = create();
    const yi = join(state, 'yi', rolePresets.reviewer);
    await ready(state);
    const before = durable(state);
    await expect(approveMerge(state, yi)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(approveMerge(state, admin)).rejects.toMatchObject({
      code: 'forbidden',
      message: '不能审核自己的变更请求'
    });
    expect(durable(state)).toEqual(before);
  });

  it('第四类：在当前合并预览上手动填写过取值的合并者调用批准并合并被拒（forbidden），审核记录与主干不变', async () => {
    const state = create();
    const bing = join(state, 'bing', rolePresets.merger);
    const jia = join(state, 'jia', rolePresets.merger);
    // pr1 与主干都改了价格；丙重新生成预览，看到冲突之后手动填写一个取值：第四类按当前预览判定
    await land(state, 'base', 90, jia);
    await ready(state);
    await land(state, 'other', 120, jia);
    const regenerate = (resolutions: unknown[]) =>
      act(state, { type: 'candidate', prId: 'pr1', expectedRevision: state.prs.pr1.revision, resolutions }, bing);
    await regenerate([]);
    const custom = { key: 'asset/purchasePrice', choice: 'custom', value: 110 };
    await regenerate([custom]);
    expect(preview(state)).toMatchObject({ actorId: 'bing', conflicts: [], checks: [], resolutions: [custom] });
    const before = durable(state);
    await expect(approveMerge(state, bing)).rejects.toMatchObject({
      code: 'forbidden',
      message: '你在当前合并预览上手动填写过取值，不能批准它'
    });
    expect(durable(state)).toEqual(before);
  });

  it('请求只收批准与合并的并集：带阶段标识或缺字段即 invalid', () => {
    const base = {
      operationId: 'op',
      type: 'approve_merge',
      prId: 'pr1',
      candidateId: 'c1',
      expectedSource: 's',
      expectedTarget: 't',
      reason: '',
      expectedRevision: 0
    };
    expect(parseTeamCommand(base)).toMatchObject({ type: 'approve_merge' });
    expect(() => parseTeamCommand({ ...base, stageId: 'review' })).toThrow();
    const missing: Record<string, unknown> = { ...base };
    delete missing['expectedTarget'];
    expect(() => parseTeamCommand(missing)).toThrow();
  });
});

describe('通过后自动合并（ADMIN-US-263 AC#6、AC#7，C05 修订第 ⑤ 项）', () => {
  it('场景一：开启后最后一个批准到位，同一请求内由服务端合并，合并人是开启者，审计写明批准人与开启者', async () => {
    const state = create();
    const ding = join(state, 'ding', rolePresets.merger);
    const yi = join(state, 'yi', rolePresets.reviewer);
    await ready(state);
    await toggle(state, ding, true);
    expect(state.prs.pr1.autoMerge).toMatchObject({ by: 'ding', source: 'commit1' });
    const from = state.notifications.length;
    const audits = state.audit.length;
    const result = await approve(state, yi);
    expect(result).toMatchObject({ autoMerged: { mergedBy: 'ding', prId: 'pr1' } });
    expect(state.prs.pr1).toMatchObject({ status: 'merged', autoMerge: null });
    const events = state.audit.slice(audits);
    expect(events.map(event => [event.action, event.actorId])).toEqual([
      ['review', 'yi'],
      ['merge', 'yi']
    ]);
    expect(events[1].details['result']).toMatchObject({ mergedBy: 'ding', trigger: 'auto_merge' });
    expect(events[1].details['approvedBy']).toEqual(['yi']);
    expect(written(state, from)).toContainEqual(['admin', 'merged', { mergedBy: 'ding' }]);
  });

  it('场景二：开启者被降为编辑者后批准照常记下、不合并，自动合并失效并通知开启者与作者；恢复合并权不恢复', async () => {
    const state = create();
    const ding = join(state, 'ding', rolePresets.merger);
    const yi = join(state, 'yi', rolePresets.reviewer);
    await ready(state);
    await toggle(state, ding, true);
    setMember(state, 'ding', rolePresets.editor);
    const from = state.notifications.length;
    const result = await approve(state, yi);
    expect(result).toMatchObject({ autoMergeLapsed: { by: 'ding', reason: 'permission' } });
    expect(state.prs.pr1).toMatchObject({ status: 'review', autoMerge: null });
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: 'yi', decision: 'approve' });
    const lapsed = written(state, from).filter(([, kind]) => kind === 'auto-merge-lapsed');
    expect(lapsed).toEqual([
      ['ding', 'auto-merge-lapsed', { reason: 'permission', actorId: 'yi' }],
      ['admin', 'auto-merge-lapsed', { reason: 'permission', actorId: 'yi' }]
    ]);
    setMember(state, 'ding', rolePresets.merger);
    expect(state.prs.pr1.autoMerge).toBeNull();
  });

  it('场景三：作者推送新版本时自动关闭，审计里的推送写明关闭了谁开启的自动合并，按变更请求筛选得到；被另一名合并者关闭时通知开启者', async () => {
    const state = create();
    const ding = join(state, 'ding', rolePresets.merger);
    const wu = join(state, 'wu', rolePresets.merger);
    await ready(state);
    await toggle(state, ding, true);
    const from = state.notifications.length;
    await act(state, {
      type: 'upload',
      register: null,
      taskId: 'task1',
      expectedHead: 'commit1',
      commits: [await commit(state, 'commit2', 'commit1', records(120))]
    });
    expect(state.prs.pr1.autoMerge).toBeNull();
    expect(written(state, from)).toContainEqual([
      'ding',
      'auto-merge-lapsed',
      { reason: 'source-updated', actorId: 'admin' }
    ]);
    const pushed = state.audit.at(-1)!;
    expect(pushed.action).toBe('upload');
    expect(pushed.details['result']).toMatchObject({
      autoMergeCleared: { prId: 'pr1', by: 'ding', reason: 'source-updated' }
    });
    expect(auditPr(pushed, () => undefined)).toBe('pr1');

    await toggle(state, ding, true);
    const later = state.notifications.length;
    await toggle(state, wu, false);
    expect(state.prs.pr1.autoMerge).toBeNull();
    expect(written(state, later)).toContainEqual(['ding', 'auto-merge-lapsed', { reason: 'disabled', actorId: 'wu' }]);
    expect(state.audit.at(-1)).toMatchObject({ action: 'auto_merge', actorId: 'wu' });
  });

  it('场景四：必须处理的讨论未解决时批准不触发合并，讨论解决后也不自动合并', async () => {
    const state = create();
    const ding = join(state, 'ding', rolePresets.merger);
    const yi = join(state, 'yi', rolePresets.reviewer);
    await ready(state);
    await toggle(state, ding, true);
    await act(
      state,
      {
        type: 'thread',
        id: 'thread1',
        prId: 'pr1',
        candidateId: null,
        recordId: null,
        field: null,
        body: '先核对',
        required: true,
        mentions: []
      },
      yi
    );
    const result = await approve(state, yi);
    expect(result).not.toHaveProperty('autoMerged');
    await act(state, { type: 'resolve_thread', threadId: 'thread1', resolved: true, expectedRevision: 0 }, yi);
    expect(state.prs.pr1).toMatchObject({ status: 'review', autoMerge: { by: 'ding' } });
  });

  it('撤回与关闭清掉自动合并并通知开启者，重新进入审核中不恢复', async () => {
    const state = create();
    const ding = join(state, 'ding', rolePresets.merger);
    await ready(state);
    await toggle(state, ding, true);
    const from = state.notifications.length;
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'draft', expectedRevision: state.prs.pr1.revision });
    expect(state.prs.pr1.autoMerge).toBeNull();
    expect(written(state, from)).toContainEqual([
      'ding',
      'auto-merge-lapsed',
      { reason: 'withdrawn', actorId: 'admin' }
    ]);
    expect(state.audit.at(-1)!.details['result']).toMatchObject({
      autoMergeCleared: { prId: 'pr1', by: 'ding', reason: 'withdrawn' }
    });
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'review', expectedRevision: state.prs.pr1.revision });
    expect(state.prs.pr1.autoMerge).toBeNull();
    await toggle(state, ding, true);
    await act(state, { type: 'pr_state', prId: 'pr1', status: 'closed', expectedRevision: state.prs.pr1.revision });
    expect(state.audit.at(-1)!.details['result']).toMatchObject({
      autoMergeCleared: { prId: 'pr1', by: 'ding', reason: 'closed' }
    });
  });

  it('开启与关闭的授权：要合并权、变更请求在审核中、主干保护至少有一个审批阶段；没有开启时关闭被拒（AC#7）', async () => {
    const state = create();
    const yi = join(state, 'yi', rolePresets.reviewer);
    const ding = join(state, 'ding', rolePresets.merger);
    await ready(state);
    const before = durable(state);
    // 作者只有编辑权时没有开关：这里的作者是管理员，换一名只有编辑权的成员与审核者
    const geng = join(state, 'geng', rolePresets.editor);
    await expect(toggle(state, geng, true)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(toggle(state, yi, true)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(toggle(state, ding, false)).rejects.toMatchObject({ code: 'state' });
    delete state.members['geng'];
    expect(durable(state)).toEqual(before);
    await act(state, { type: 'policy', expectedVersion: 1, stages: [] });
    await expect(toggle(state, ding, true)).rejects.toMatchObject({ code: 'state' });
  });
});
