/**
 * 分支移交与审核资格（ADMIN-US-254 步骤二，AC#4～AC#8、AC#10～AC#13 的服务端断言，契约 C09「移交」、C05 修订第 ① 项）：三条移交命令的
 * 授权矩阵与待接收、作废；接收后所有者、历任所有者与名下变更请求的管理权随之改变；变更请求作者、分支的当前与历任所有者、来源版本的作者，
 * 以及在当前合并预览上手动填写过取值的人都不能批准。这里在内存引擎上跑完整的命令流程（加载、规划、执行与写回）；接收与上传并发的裁决在
 * `repository.integration.spec.ts` 的真实 PostgreSQL 上。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Records, type Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { MemoryWorkspace } from './memory.testing.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
/** 甲：分支的所有者，编辑者。 */
const jia = person('jia');
/** 乙：合并者（有编辑、审核与合并权）。 */
const yi = person('yi');
/** 丙：编辑者。 */
const bing = person('bing');
/** 丁：编辑者。 */
const ding = person('ding');
const reviewer = person('reviewer');
const viewer = person('viewer');
/** 庚：与分支无关的合并者。 */
const geng = person('geng');
const stranger = person('stranger');
let serial = 0;
const fresh = (prefix: string) => `${prefix}-${++serial}`;
const now = 1000;
const env = () => ({ now, id: () => fresh('generated') });
const spaces = new WeakMap<Workspace, MemoryWorkspace>();
const space = (state: Workspace) => spaces.get(state)!;

async function create(protection: 'none' | 'review' = 'review'): Promise<Workspace> {
  const workspace = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema, protection },
    env()
  );
  spaces.set(workspace.state, workspace);
  const roles = [
    [jia, 'editor'],
    [yi, 'merger'],
    [bing, 'editor'],
    [ding, 'editor'],
    [reviewer, 'reviewer'],
    [viewer, 'viewer'],
    [geng, 'merger']
  ] as const;
  for (const [member, role] of roles) {
    const id = `invite-${member.id}`;
    await act(
      workspace.state,
      {
        type: 'invite',
        id,
        email: member.email,
        permissions: rolePresets[role],
        tokenHash: id,
        expiresAt: 5000,
        expectedVersion: 0
      },
      admin
    );
    await act(workspace.state, { type: 'accept_invite', id, tokenHash: id }, member);
  }
  return workspace.state;
}
const act = (state: Workspace, command: Record<string, unknown>, actor: Identity, operationId = fresh('operation')) =>
  space(state).run(actor, { ...command, operationId } as Command, env());
async function refusal(work: Promise<unknown>): Promise<CollaborationError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('The command was expected to be refused');
}
const category = (name: string): Records => ({ [`category-${name}`]: { entity: 'AssetCategory', fields: { name } } });
async function version(state: Workspace, id: string, parent: string, extra: Records, by: Identity) {
  const before = (await space(state).commit(admin, parent)).records;
  return taskCommit({ id, parent, authorId: by.id, message: id, changes: diffAssets(before, { ...before, ...extra }) });
}
/** `by` 在当前主干头上建一条分支并推送一个版本。返回分支头。 */
async function pushed(state: Workspace, id: string, by: Identity): Promise<string> {
  const head = state.head;
  await act(state, { type: 'task', id, name: id, expectedHead: head }, by);
  const commit = await version(state, `${id}-1`, head, category(id), by);
  await act(state, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] }, by);
  return commit.commitId;
}
/** `by` 在分支头上再推送一个版本。返回新的分支头。 */
async function pushMore(state: Workspace, taskId: string, by: Identity): Promise<string> {
  const head = state.tasks[taskId].head;
  const commit = await version(state, fresh(`${taskId}-more`), head, category(fresh(taskId)), by);
  await act(state, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] }, by);
  return commit.commitId;
}
const revisionOf = (state: Workspace, taskId: string) => state.tasks[taskId].stateRevision;
const offer = (state: Workspace, taskId: string, to: Identity) => ({
  type: 'transfer_task',
  taskId,
  toId: to.id,
  expectedRevision: revisionOf(state, taskId)
});
const answer = (state: Workspace, taskId: string, accept: boolean) => ({
  type: 'answer_transfer',
  taskId,
  accept,
  expectedRevision: revisionOf(state, taskId)
});
const cancel = (state: Workspace, taskId: string) => ({
  type: 'cancel_transfer',
  taskId,
  expectedRevision: revisionOf(state, taskId)
});
const kinds = (state: Workspace, user: Identity) =>
  state.notifications.filter(notice => notice.userId === user.id).map(notice => notice.kind);
const setRole = (state: Workspace, member: Identity, role: keyof typeof rolePresets) =>
  act(
    state,
    {
      type: 'member',
      userId: member.id,
      permissions: rolePresets[role],
      active: true,
      expectedGeneration: state.members[member.id].generation
    },
    admin
  );
/** 送审并生成合并预览，返回变更请求标识。 */
async function submitted(state: Workspace, taskId: string, by: Identity): Promise<string> {
  const id = `${taskId}-pr`;
  await act(
    state,
    { type: 'submit', id, taskId, title: taskId, description: '', expectedSource: state.tasks[taskId].head },
    by
  );
  return id;
}
const approve = (state: Workspace, prId: string, by: Identity) =>
  act(
    state,
    {
      type: 'review',
      prId,
      candidateId: state.prs[prId].candidateId,
      expectedSource: state.tasks[state.prs[prId].taskId].head,
      decision: 'approve',
      reason: '',
      expectedRevision: state.reviews.filter(item => item.prId === prId && item.reviewerId === by.id).length
    },
    by
  );

describe('分支移交（ADMIN-US-254 步骤二）', () => {
  it('新登记的分支：历任所有者是所有者本人，版本作者是推送过的人，没有待接收的移交', async () => {
    const state = await create();
    await pushed(state, 'p', jia);
    expect(state.tasks['p']).toMatchObject({ pastOwners: [jia.id], versionAuthors: [jia.id], transfer: null });
  });

  it('所有者发起后进入待接收：所有者不变、仍可推送；接收方收到「有人要把分支移交给你」；接收后换所有者、追加历任所有者，发起人收到「已被接收」，原所有者不能再推送（AC#4）', async () => {
    const state = await create();
    await pushed(state, 'p', jia);
    const offered = await act(state, offer(state, 'p', yi), jia);
    expect(offered).toMatchObject({ taskId: 'p', fromId: jia.id, toId: yi.id, byId: jia.id, accepted: false });
    expect(state.tasks['p']).toMatchObject({
      ownerId: jia.id,
      transfer: { toId: yi.id, byId: jia.id, at: now },
      stateRevision: 1
    });
    expect(kinds(state, yi)).toContain('branch-transfer-offered');
    expect(state.notifications.find(notice => notice.kind === 'branch-transfer-offered')).toMatchObject({
      userId: yi.id,
      prId: null,
      details: { taskId: 'p', fromId: jia.id, toId: yi.id, byId: jia.id, offeredAt: now }
    });
    // 待接收期间原所有者照常推送
    await pushMore(state, 'p', jia);

    const accepted = await act(state, answer(state, 'p', true), yi);
    expect(accepted).toMatchObject({ taskId: 'p', fromId: jia.id, toId: yi.id, byId: jia.id, accepted: true });
    expect(state.tasks['p']).toMatchObject({ ownerId: yi.id, pastOwners: [jia.id, yi.id], transfer: null });
    expect(kinds(state, jia)).toContain('branch-transferred');
    // 新所有者推送成功；原所有者直接上传被拒
    await pushMore(state, 'p', yi);
    expect((await refusal(pushMore(state, 'p', jia))).code).toBe('forbidden');
    expect(state.tasks['p'].versionAuthors).toEqual([jia.id, yi.id]);
    const actions = state.audit.map(event => event.action);
    expect(actions).toContain('transfer_task');
    expect(actions).toContain('answer_transfer');
  });

  it('拒绝与撤回都不换所有者、不进历任所有者；撤回后接收被拒（AC#5）', async () => {
    const state = await create();
    await pushed(state, 'q', jia);
    await act(state, offer(state, 'q', geng), jia);
    await act(state, answer(state, 'q', false), geng);
    expect(state.tasks['q']).toMatchObject({ ownerId: jia.id, pastOwners: [jia.id], transfer: null });
    expect(kinds(state, jia)).toContain('branch-transfer-declined');

    await act(state, offer(state, 'q', yi), jia);
    await act(state, cancel(state, 'q'), jia);
    expect(state.tasks['q']).toMatchObject({ ownerId: jia.id, pastOwners: [jia.id], transfer: null });
    expect((await refusal(act(state, answer(state, 'q', true), yi))).code).toBe('state');
  });

  it('管理员可以替所有者移交；移交给自己不经接收立即生效，只通知原所有者（AC#6）', async () => {
    const state = await create();
    await pushed(state, 'p', yi);
    await act(state, offer(state, 'p', jia), admin);
    await act(state, answer(state, 'p', true), jia);
    expect(state.tasks['p'].ownerId).toBe(jia.id);
    // 乙（原所有者）与管理员（发起人）各收到一条「已被接收」
    expect(kinds(state, yi)).toContain('branch-transferred');
    expect(kinds(state, admin)).toContain('branch-transferred');

    const before = state.notifications.length;
    const result = await act(state, offer(state, 'p', admin), admin);
    expect(result).toMatchObject({ accepted: true, fromId: jia.id, toId: admin.id });
    expect(state.tasks['p']).toMatchObject({
      ownerId: admin.id,
      pastOwners: [yi.id, jia.id, admin.id],
      transfer: null
    });
    expect(state.notifications.slice(before).map(notice => [notice.userId, notice.kind])).toEqual([
      [jia.id, 'branch-transferred']
    ]);
  });

  it('接收方必须是有编辑权的其他有效成员；只有所有者或管理员能发起；已合并的分支不能移交；有待接收的移交时不能再发起；只有接收方本人能答复（AC#7）', async () => {
    const state = await create('none');
    await pushed(state, 'p', jia);
    await pushed(state, 't', jia);
    const merged = await pushed(state, 'm', yi);
    await act(state, { type: 'merge_branch', taskId: 'm', title: 'm', description: '', expectedSource: merged }, yi);
    await act(state, offer(state, 't', ding), jia);
    const tasks = structuredClone(state.tasks);

    for (const to of [viewer, reviewer, stranger, jia])
      expect((await refusal(act(state, offer(state, 'p', to), jia))).code, to.id).toBe('forbidden');
    // 丁不是所有者也不是管理员，移交给自己被拒
    expect((await refusal(act(state, offer(state, 'p', ding), ding))).code).toBe('forbidden');
    expect((await refusal(act(state, offer(state, 'm', bing), yi))).code).toBe('state');
    // 审核者替丁接收
    expect((await refusal(act(state, answer(state, 't', true), reviewer))).code).toBe('forbidden');
    expect((await refusal(act(state, offer(state, 't', bing), jia))).code).toBe('exists');
    // 不是发起人、所有者或管理员的人撤回被拒
    expect((await refusal(act(state, cancel(state, 't'), bing))).code).toBe('forbidden');
    expect(state.tasks).toEqual(tasks);
    expect(state.audit.filter(event => event.action === 'answer_transfer')).toEqual([]);
  });

  it('接收方失去编辑权后移交作废：接收被拒，所有者与历任所有者不变（AC#8）', async () => {
    const state = await create();
    await pushed(state, 'p', jia);
    await act(state, offer(state, 'p', ding), jia);
    await setRole(state, ding, 'viewer');
    expect((await refusal(act(state, answer(state, 'p', true), ding))).code).toBe('forbidden');
    expect(state.tasks['p']).toMatchObject({ ownerId: jia.id, pastOwners: [jia.id] });
    // 作废的移交不挡新的发起
    await act(state, offer(state, 'p', bing), jia);
    expect(state.tasks['p'].transfer).toMatchObject({ toId: bing.id });
  });

  it('已归档的分支可以移交，状态仍是已归档；修订号不符按 stale 拒绝（AC#13）', async () => {
    const state = await create();
    await pushed(state, 's', jia);
    await act(state, { type: 'archive_task', taskId: 's', expectedRevision: 0 }, jia);
    expect((await refusal(act(state, { ...offer(state, 's', yi), expectedRevision: 0 }, jia))).code).toBe('stale');
    await act(state, offer(state, 's', yi), jia);
    await act(state, answer(state, 's', true), yi);
    expect(state.tasks['s']).toMatchObject({ ownerId: yi.id, archivedAt: now });
    await act(state, { type: 'restore_task', taskId: 's', expectedRevision: revisionOf(state, 's') }, yi);
    expect(state.tasks['s'].archivedAt).toBeNull();
  });

  it('原所有者可以把未推送的修改另存为新分支：另存出的分支带着原分支的版本作者（AC#9）', async () => {
    const state = await create();
    const head = await pushed(state, 'p', jia);
    await act(state, offer(state, 'p', bing), jia);
    await act(state, answer(state, 'p', true), bing);
    const commit = await version(state, 'jia-local', head, category('jia-local'), jia);
    await act(state, { type: 'fork', id: 'p2', name: 'p2', taskId: 'p', expectedHead: head, commits: [commit] }, jia);
    expect(state.tasks['p2']).toMatchObject({ ownerId: jia.id, pastOwners: [jia.id], versionAuthors: [jia.id] });
    expect(state.tasks['p']).toMatchObject({ ownerId: bing.id, head });
    // 从未持有这条分支的人不能另存它
    expect(
      (
        await refusal(
          act(
            state,
            {
              type: 'fork',
              id: 'p3',
              name: 'p3',
              taskId: 'p',
              expectedHead: head,
              commits: [await version(state, 'ding-local', head, category('ding-local'), ding)]
            },
            ding
          )
        )
      ).code
    ).toBe('forbidden');
  });
});

describe('移交之后的变更请求管理与审核资格（ADMIN-US-254 AC#10～AC#12，C05 修订第 ① 项）', () => {
  it('带着审核中的变更请求移交：同一条变更请求改由当前所有者管理；新所有者先前的批准不再计入、再批准被拒；作者不再能撤回（AC#10、AC#11）', async () => {
    const state = await create();
    await pushed(state, 'q', jia);
    const prId = await submitted(state, 'q', jia);
    await approve(state, prId, yi);
    await act(state, offer(state, 'q', yi), jia);
    await act(state, answer(state, 'q', true), yi);
    expect(state.prs[prId]).toMatchObject({ taskId: 'q', authorId: jia.id });
    expect(state.prs[prId].subscribers).toContain(yi.id);

    // 乙此前的批准不再计入：合并被拒
    const candidateId = state.prs[prId].candidateId!;
    const merge = {
      type: 'merge',
      prId,
      candidateId,
      expectedSource: state.tasks['q'].head,
      expectedTarget: state.head
    };
    expect((await refusal(act(state, merge, geng))).code).toBe('approval');
    expect(state.head).toBe(state.tasks['q'].base);
    // 乙作为当前所有者再批准被拒
    expect((await refusal(approve(state, prId, yi))).code).toBe('forbidden');

    await act(state, offer(state, 'q', bing), yi);
    await act(state, answer(state, 'q', true), bing);
    // 乙是历任所有者，批准被拒
    expect((await refusal(approve(state, prId, yi))).code).toBe('forbidden');
    // 甲是作者但不是当前所有者，撤回被拒；丙作为当前所有者可以撤回
    const withdraw = (by: Identity) =>
      act(state, { type: 'pr_state', prId, status: 'closed', expectedRevision: state.prs[prId].revision }, by);
    expect((await refusal(withdraw(jia))).code).toBe('forbidden');
    await withdraw(bing);
    expect(state.prs[prId].status).toBe('closed');
  });

  it('只是版本作者、从未持有分支的人不能批准；与分支无关的合并者照常批准并计入（AC#5、AC#12）', async () => {
    const state = await create();
    const head = await pushed(state, 'p', yi);
    // 乙推送过版本后把分支交给甲（乙因此既是历任所有者也是版本作者）；甲另存出 p2，p2 上带着乙的版本
    await act(state, offer(state, 'p', jia), yi);
    await act(state, answer(state, 'p', true), jia);
    const commit = await version(state, 'p2-1', head, category('p2'), jia);
    await act(state, { type: 'fork', id: 'p2', name: 'p2', taskId: 'p', expectedHead: head, commits: [commit] }, jia);
    expect(state.tasks['p2']).toMatchObject({ pastOwners: [jia.id], versionAuthors: [yi.id, jia.id] });
    const prId = await submitted(state, 'p2', jia);
    expect((await refusal(approve(state, prId, yi))).code).toBe('forbidden');
    await approve(state, prId, geng);
    expect(state.reviews.at(-1)).toMatchObject({ reviewerId: geng.id, decision: 'approve' });
  });
});
