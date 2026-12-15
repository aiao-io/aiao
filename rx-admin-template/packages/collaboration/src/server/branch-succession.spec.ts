/**
 * 接替登记（ADMIN-US-256 步骤一，AC#8 的全部服务端断言，AC#3、AC#5、AC#6 的服务端部分，契约 C09「接替」）：更新已推送、没有进行中变更请求的
 * 分支时，服务端在一条命令里登记接替关系并接受重放出的版本链——新分支以最新主干为起点，继承名称与所有者，原分支变为「已被接替」、只读留档。
 * 这里在内存引擎上跑完整的命令流程（加载、规划、预读、执行与写回）；并发裁决与唯一索引在 `repository.integration.spec.ts` 的真实 PostgreSQL 上。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Command,
  type Commit,
  type Identity,
  type Records,
  type Workspace
} from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { auditPr } from './engine.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace } from './memory.testing.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
/** 分支「调价」的所有者：合并者预设（有编辑权与合并权，一键合并的拒绝也能测到）。 */
const owner = person('owner');
const editor = person('editor');
const reviewer = person('reviewer');
const viewer = person('viewer');
let serial = 0;
const fresh = (prefix: string) => `${prefix}-${++serial}`;
const env = () => ({ now: 1000, id: () => fresh('generated') });
const spaces = new WeakMap<Workspace, MemoryWorkspace>();
const space = (state: Workspace) => spaces.get(state)!;

/** 一个工作台：初始管理员之外，所有者、不是所有者的编辑者、审核者与只读成员各一名；主干保护缺省为无需审核（主干可以一键合并前进）。 */
async function create(protection: 'none' | 'review' = 'none'): Promise<Workspace> {
  const workspace = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema, protection },
    env()
  );
  spaces.set(workspace.state, workspace);
  const roles = [
    [owner, 'merger'],
    [editor, 'editor'],
    [reviewer, 'reviewer'],
    [viewer, 'viewer']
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
const act = (
  state: Workspace,
  command: Record<string, unknown>,
  actor: Identity = owner,
  operationId = fresh('operation')
) => space(state).run(actor, { ...command, operationId } as Command, env());
/** 命令被拒时的错误；没有被拒时测试失败。 */
async function refusal(work: Promise<unknown>): Promise<CollaborationError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('The command was expected to be refused');
}
const contentOf = async (state: Workspace, id: string) => (await space(state).commit(admin, id)).records;
const category = (name: string): Records => ({ [`category-${name}`]: { entity: 'AssetCategory', fields: { name } } });
/** 建在 `parent` 上的一个版本：`parent` 时的内容再加上 `extra`，作者缺省是所有者。 */
async function version(state: Workspace, id: string, parent: string, extra: Records, by: Identity = owner) {
  const before = await contentOf(state, parent);
  return taskCommit({ id, parent, authorId: by.id, message: id, changes: diffAssets(before, { ...before, ...extra }) });
}
/** 主干前进一个版本：管理员建一条分支、推送一条分类并一键合并到主干（主干保护为无需审核）。返回新的主干头。 */
async function advanceMain(state: Workspace, name: string): Promise<string> {
  const taskId = `main-${name}`;
  const head = state.head;
  await act(state, { type: 'task', id: taskId, name: taskId, expectedHead: head }, admin);
  const commit = await version(state, `main-${name}-1`, head, category(`main-${name}`), admin);
  await act(state, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] }, admin);
  await act(
    state,
    { type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: commit.commitId },
    admin
  );
  return state.head;
}
/** 所有者在当前主干头上建一条分支并推送一个版本（新增以分支标识命名的分类）。返回分支头。 */
async function pushed(state: Workspace, id: string, name = id): Promise<string> {
  const head = state.head;
  await act(state, { type: 'task', id, name, expectedHead: head });
  const commit = await version(state, `${id}-1`, head, category(id));
  await act(state, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] });
  return commit.commitId;
}
/** 接替登记：缺省以当前主干头为新起点、版本链为空。 */
const succeed = (state: Workspace, input: { id: string; taskId: string; base?: string; commits?: Commit[] }) => ({
  type: 'succeed',
  id: input.id,
  taskId: input.taskId,
  expectedHead: state.tasks[input.taskId].head,
  base: input.base ?? state.head,
  commits: input.commits ?? []
});
const successorsOf = (state: Workspace, taskId: string) =>
  Object.values(state.tasks).filter(task => task.succeededFrom === taskId);
const audited = (state: Workspace, action: string) => state.audit.filter(event => event.action === action);

describe('接替已送审的分支（ADMIN-US-257 步骤一、步骤二的服务端部分）', () => {
  /** 主干保护为需要审核：所有者送审「调价」，审核者批准当前合并预览；主干随后前进一个版本。 */
  async function reviewed(state: Workspace) {
    const head = await pushed(state, 'tiaojia', '调价');
    await act(state, {
      type: 'submit',
      id: 'pr',
      taskId: 'tiaojia',
      title: '调价',
      description: '',
      expectedSource: head
    });
    const candidateId = state.prs.pr.candidateId;
    await act(
      state,
      {
        type: 'review',
        prId: 'pr',
        candidateId,
        expectedSource: head,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      },
      reviewer
    );
    return { head, candidateId };
  }
  /** 主干前进一个版本（需要审核时管理员先改成无需审核再改回）。 */
  async function advanceReviewed(state: Workspace, name: string) {
    await act(state, { type: 'policy', stages: [], expectedVersion: state.policy.version }, admin);
    await advanceMain(state, name);
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    await act(state, { type: 'policy', stages, expectedVersion: state.policy.version }, admin);
  }

  it('AC#1：变更请求还是同一条，改指接替分支、修订号加一、合并预览清空；原来的批准不再计入，对原合并预览的批准被拒；订阅者与给过结论的审核者各收到一条通知；接替记录归到这条变更请求名下', async () => {
    const state = await create('review');
    const { candidateId } = await reviewed(state);
    await advanceReviewed(state, 'a');
    const before = structuredClone(state.prs.pr);
    const notices = state.notifications.length;
    const result = await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia' }));
    expect(result).toMatchObject({ prId: 'pr', succeededFrom: 'tiaojia' });
    expect(state.prs.pr).toEqual({
      ...before,
      taskId: 'tiaojia-next',
      revision: before.revision + 1,
      candidateId: null
    });
    expect(
      state.notifications
        .slice(notices)
        .map(notice => [notice.userId, notice.kind, notice.prId])
        .sort()
    ).toEqual([[reviewer.id, 'change-request', 'pr']]);
    const error = await refusal(
      act(
        state,
        {
          type: 'review',
          prId: 'pr',
          candidateId,
          expectedSource: state.tasks['tiaojia-next'].head,
          decision: 'approve',
          reason: '',
          expectedRevision: 1
        },
        reviewer
      )
    );
    expect(error.code).toBe('stale');
    // 停在页面上没刷新的审核者带着原分支头与原合并预览批准：同样写明合并预览已过期，而不是笼统的版本已变化
    const unrefreshed = await refusal(
      act(
        state,
        {
          type: 'review',
          prId: 'pr',
          candidateId,
          expectedSource: state.tasks['tiaojia'].head,
          decision: 'approve',
          reason: '',
          expectedRevision: 1
        },
        reviewer
      )
    );
    expect([unrefreshed.code, unrefreshed.message]).toEqual(['stale', '合并预览已过期，请重新预览、检查和审核']);
    expect(state.reviews.filter(item => item.prId === 'pr')).toHaveLength(1);
    const [event] = audited(state, 'succeed');
    expect(auditPr(event, () => undefined)).toBe('pr');
  });

  it('AC#8：审核资格名单并入接替分支——移交来的分支更新之后，推送过版本的原所有者仍不能批准；作者在接替之后批准自己的变更请求被拒；被接替分支上已关闭的旧变更请求不能重新打开', async () => {
    const state = await create('review');
    const head = await pushed(state, 'tiaojia', '调价');
    // 所有者把分支移交给编辑者，编辑者接收后送审；主干前进后编辑者更新分支
    await act(state, { type: 'transfer_task', taskId: 'tiaojia', toId: editor.id, expectedRevision: 0 });
    await act(state, { type: 'answer_transfer', taskId: 'tiaojia', accept: true, expectedRevision: 1 }, editor);
    await act(
      state,
      { type: 'submit', id: 'pr', taskId: 'tiaojia', title: '调价', description: '', expectedSource: head },
      editor
    );
    await advanceReviewed(state, 'b');
    // 编辑者重放出的版本只记在他名下；原所有者推送过的版本靠名单并入带过来
    const replay = await version(state, 'tiaojia-replay', state.head, category('tiaojia'), editor);
    await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia', commits: [replay] }), editor);
    expect(state.tasks['tiaojia-next']).toMatchObject({ ownerId: editor.id });
    expect(state.tasks['tiaojia-next'].pastOwners.toSorted()).toEqual([editor.id, owner.id].toSorted());
    expect(state.tasks['tiaojia-next'].versionAuthors.toSorted()).toEqual([editor.id, owner.id].toSorted());
    await act(
      state,
      { type: 'candidate', prId: 'pr', expectedRevision: state.prs.pr.revision, resolutions: [] },
      editor
    );
    const approve = (by: Identity) =>
      act(
        state,
        {
          type: 'review',
          prId: 'pr',
          candidateId: state.prs.pr.candidateId,
          expectedSource: state.tasks['tiaojia-next'].head,
          decision: 'approve',
          reason: '',
          expectedRevision: state.reviews.filter(item => item.prId === 'pr' && item.reviewerId === by.id).length
        },
        by
      );
    // 原所有者（合并者）推送过版本，从未持有接替分支，仍不能批准
    expect((await refusal(approve(owner))).code).toBe('forbidden');
    await approve(reviewer);
    // 被接替分支上不能再新建或重开变更请求
    const reopen = await refusal(
      act(
        state,
        { type: 'pr', id: 'again', taskId: 'tiaojia', title: '再来', description: '', target: 'shared' },
        editor
      )
    );
    expect(reopen.code).toBe('state');
  });

  it('AC#7（回归）：另存为新分支不改指，原变更请求仍指向原分支，原分支不是已被接替', async () => {
    const state = await create('review');
    const { head } = await reviewed(state);
    const commit = await version(state, 'copy-1', head, category('copy'));
    await act(state, {
      type: 'fork',
      id: 'copy',
      name: '副本',
      taskId: 'tiaojia',
      expectedHead: head,
      commits: [commit]
    });
    expect(state.prs.pr.taskId).toBe('tiaojia');
    expect(successorsOf(state, 'tiaojia')).toEqual([]);
    expect(Object.values(state.prs).filter(pr => pr.taskId === 'copy')).toEqual([]);
  });
});

describe('接替登记（ADMIN-US-256 步骤一）', () => {
  it('只读成员、审核者、不是所有者的编辑者与管理员调用接替登记一律 forbidden，分支、版本与审计不变（AC#8）', async () => {
    const state = await create();
    await pushed(state, 'tiaojia', '调价');
    await advanceMain(state, 'a');
    const tasks = structuredClone(state.tasks);
    for (const caller of [viewer, reviewer, editor, admin]) {
      const replay = await version(state, `replay-${caller.id}`, state.head, category('tiaojia'), caller);
      const error = await refusal(
        act(state, succeed(state, { id: `next-${caller.id}`, taskId: 'tiaojia', commits: [replay] }), caller)
      );
      expect(error.code, caller.id).toBe('forbidden');
      expect(space(state).store.record(replay.commitId), caller.id).toBeUndefined();
    }
    expect(state.tasks).toEqual(tasks);
    expect(audited(state, 'succeed')).toEqual([]);
  });

  it('已被接替、已合并的分支再接替以 state 拒绝，已被接替的详情带接替分支（AC#8、AC#3）', async () => {
    const state = await create();
    await pushed(state, 'tiaojia', '调价');
    await advanceMain(state, 'a');
    await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia' }));
    const again = await refusal(act(state, succeed(state, { id: 'tiaojia-other', taskId: 'tiaojia' })));
    expect(again).toMatchObject({ code: 'state', details: { successorId: 'tiaojia-next' } });
    const done = await pushed(state, 'done', '已合并');
    await act(state, { type: 'merge_branch', taskId: 'done', title: '已合并', description: '', expectedSource: done });
    const merged = await refusal(act(state, succeed(state, { id: 'done-next', taskId: 'done' })));
    expect(merged.code).toBe('state');
    expect(state.tasks['tiaojia-other']).toBeUndefined();
    expect(state.tasks['done-next']).toBeUndefined();
    expect(successorsOf(state, 'tiaojia')).toHaveLength(1);
  });

  it('新起点不在主干第一父链上或早于原起点以 ancestry 拒绝（AC#8）', async () => {
    const state = await create();
    const root = state.head;
    const head = await pushed(state, 'tiaojia', '调价');
    await advanceMain(state, 'a');
    await pushed(state, 'later', '后来建的');
    for (const [taskId, base] of [
      ['tiaojia', head],
      ['tiaojia', 'nowhere'],
      // 后来建的分支起点在主干 a 上，主干根更早
      ['later', root]
    ]) {
      const error = await refusal(act(state, succeed(state, { id: fresh('next'), taskId, base })));
      expect(error.code, `${taskId} → ${base}`).toBe('ancestry');
    }
    expect(successorsOf(state, 'tiaojia')).toEqual([]);
    expect(successorsOf(state, 'later')).toEqual([]);
    expect(audited(state, 'succeed')).toEqual([]);
  });

  it('被接替分支的头不是预期头以 diverged 拒绝并带回云端头', async () => {
    const state = await create();
    const root = state.head;
    const head = await pushed(state, 'tiaojia', '调价');
    await advanceMain(state, 'a');
    const error = await refusal(
      act(state, { ...succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia' }), expectedHead: root })
    );
    expect(error).toMatchObject({ code: 'diverged', details: { remoteHead: head } });
    expect(state.tasks['tiaojia-next']).toBeUndefined();
  });

  it('名下有审核中或未送审的变更请求时照常接替，变更请求改指接替分支（ADMIN-US-257 步骤二取代 ADMIN-US-256 AC#6 的拒绝）；已关闭的不改指', async () => {
    const state = await create();
    const head = await pushed(state, 'tiaojia', '调价');
    await act(state, {
      type: 'submit',
      id: 'pr',
      taskId: 'tiaojia',
      title: '调价',
      description: '',
      expectedSource: head
    });
    await pushed(state, 'legacy', '升级前的草稿');
    await act(state, { type: 'pr', id: 'draft', taskId: 'legacy', title: '草稿', description: '', target: 'shared' });
    await pushed(state, 'closed', '撤回过的');
    await act(state, { type: 'pr', id: 'old', taskId: 'closed', title: '旧的', description: '', target: 'shared' });
    await act(state, { type: 'pr_state', prId: 'old', status: 'closed', expectedRevision: state.prs.old.revision });
    await advanceMain(state, 'a');
    for (const [taskId, prId] of [
      ['tiaojia', 'pr'],
      ['legacy', 'draft']
    ]) {
      const result = await act(state, succeed(state, { id: `${taskId}-next`, taskId }));
      expect(result, taskId).toMatchObject({ prId });
      expect(state.prs[prId].taskId).toBe(`${taskId}-next`);
      expect(successorsOf(state, taskId).map(task => task.id)).toEqual([`${taskId}-next`]);
    }
    expect(await act(state, succeed(state, { id: 'closed-next', taskId: 'closed' }))).toMatchObject({ prId: null });
    expect(state.prs.old.taskId).toBe('closed');
  });

  it('版本链为空时接替分支的头等于新起点，名称与所有者继承，原起点取被接替分支的原起点或起点；原分支的登记行不变（AC#1）', async () => {
    const state = await create();
    const root = state.head;
    await pushed(state, 'tiaojia', '调价');
    await advanceMain(state, 'a');
    const second = await advanceMain(state, 'b');
    const original = structuredClone(state.tasks.tiaojia);
    const result = await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia' }));
    expect(result).toEqual({
      taskId: 'tiaojia-next',
      head: second,
      succeededFrom: 'tiaojia',
      base: second,
      previousBase: root,
      originBase: root,
      prId: null,
      // 留痕（ADMIN-US-257 步骤三）：版本链为空，原分支新增的分类在接替分支上消失，算一处与更新前不一致
      overrides: 0,
      mismatches: 1,
      overridden: []
    });
    expect(state.tasks['tiaojia-next']).toEqual({
      id: 'tiaojia-next',
      name: '调价',
      ownerId: owner.id,
      base: second,
      head: second,
      originTaskId: null,
      succeededFrom: 'tiaojia',
      originBase: root,
      // 新登记的分支取初始状态（ADMIN-US-253）
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      // 审核资格名单并入接替分支（ADMIN-US-257 步骤一）：版本链为空，名单与被接替分支相同
      pastOwners: [owner.id],
      versionAuthors: [owner.id],
      transfer: null
    });
    // 接替只插新行：原分支的登记行与引用都不动，「被谁接替」只在读取时带出
    expect(state.tasks.tiaojia).toEqual(original);
    // 再更新一次：原起点仍是最初的起点（累计），上一次的新起点成为这一次的旧起点
    const third = await advanceMain(state, 'c');
    const again = await act(state, succeed(state, { id: 'tiaojia-third', taskId: 'tiaojia-next' }));
    expect(again).toMatchObject({ head: third, base: third, previousBase: second, originBase: root });
    // 首次推送时声明过原起点的分支：接替分支带过去的是声明的那一个
    const local = await version(state, 'local-1', third, category('local'));
    await act(state, {
      type: 'upload',
      taskId: 'local',
      expectedHead: third,
      commits: [local],
      register: { name: '本机更新过', base: third, originBase: second }
    });
    const fourth = await advanceMain(state, 'd');
    const declared = await act(state, succeed(state, { id: 'local-next', taskId: 'local' }));
    expect(declared).toMatchObject({ base: fourth, previousBase: third, originBase: second });
  });

  it('版本链走 acceptChain 全部校验：父不接新起点、作者不是调用者、前像不符都拒绝，云端没有新分支与新版本；合格的版本链成为接替分支的版本', async () => {
    const state = await create();
    const root = state.head;
    await pushed(state, 'tiaojia', '调价');
    const main = await advanceMain(state, 'a');
    const unchained = await version(state, 'bad-parent', root, category('tiaojia'));
    const forged = await version(state, 'bad-author', main, category('tiaojia'), editor);
    const mismatch = taskCommit({
      id: 'bad-preimage',
      parent: main,
      authorId: owner.id,
      message: 'bad-preimage',
      changes: diffAssets(
        { ghost: { entity: 'AssetCategory', fields: { name: '原值' } } },
        { ghost: { entity: 'AssetCategory', fields: { name: '新值' } } }
      )
    });
    for (const [commit, code] of [
      [unchained, 'ancestry'],
      [forged, 'forbidden'],
      [mismatch, 'invalid']
    ] as const) {
      const error = await refusal(
        act(state, succeed(state, { id: `next-${commit.commitId}`, taskId: 'tiaojia', commits: [commit] }))
      );
      expect(error.code, commit.commitId).toBe(code);
      expect(space(state).store.record(commit.commitId), commit.commitId).toBeUndefined();
    }
    expect(successorsOf(state, 'tiaojia')).toEqual([]);
    const replay = await version(state, 'replay', main, category('tiaojia'));
    const result = await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia', commits: [replay] }));
    expect(result).toMatchObject({ taskId: 'tiaojia-next', head: 'replay', base: main });
    expect(state.tasks['tiaojia-next']).toMatchObject({ base: main, head: 'replay' });
    expect(space(state).store.record('replay')).toMatchObject({ authorId: owner.id, parentIds: [main] });
    expect(await contentOf(state, 'replay')).toEqual({ ...(await contentOf(state, main)), ...category('tiaojia') });
  });

  it('同一幂等键返回原回执；换幂等键重发同一新分支标识得到 exists，原分支只被接替一次；失去编辑权之后同一幂等键也被拒（AC#5）', async () => {
    const state = await create();
    await pushed(state, 'tiaojia', '调价');
    const main = await advanceMain(state, 'a');
    const command = succeed(state, {
      id: 'tiaojia-next',
      taskId: 'tiaojia',
      commits: [await version(state, 'replay', main, category('tiaojia'))]
    });
    const first = await act(state, command, owner, 'same-operation');
    expect(await act(state, command, owner, 'same-operation')).toEqual(first);
    expect(audited(state, 'succeed')).toHaveLength(1);
    expect((await refusal(act(state, command, owner, 'other-operation'))).code).toBe('exists');
    const other = await refusal(act(state, { ...command, id: 'tiaojia-other' }));
    expect(other).toMatchObject({ code: 'state', details: { successorId: 'tiaojia-next' } });
    expect((await refusal(act(state, { ...command, base: 'other' }, owner, 'same-operation'))).code).toBe(
      'idempotency'
    );
    expect(successorsOf(state, 'tiaojia').map(task => task.id)).toEqual(['tiaojia-next']);
    expect(audited(state, 'succeed')).toHaveLength(1);
    await act(
      state,
      {
        type: 'member',
        userId: owner.id,
        permissions: ['read'],
        active: true,
        expectedGeneration: state.members[owner.id].generation
      },
      admin
    );
    expect((await refusal(act(state, command, owner, 'same-operation'))).code).toBe('forbidden');
  });

  it('已被接替的分支：upload、submit、pr、pr_state 重开与一键合并都以 state 拒绝并带接替分支标识，原分支的版本仍读得到；fork 照常，不继承接替关系（AC#3）', async () => {
    const state = await create();
    const head = await pushed(state, 'tiaojia', '调价');
    await act(state, { type: 'pr', id: 'old', taskId: 'tiaojia', title: '旧的', description: '', target: 'shared' });
    await act(state, { type: 'pr_state', prId: 'old', status: 'closed', expectedRevision: 0 });
    await advanceMain(state, 'a');
    await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia' }));
    const late = await version(state, 'late', head, category('late'));
    const refused: [string, Record<string, unknown>][] = [
      ['upload', { type: 'upload', register: null, taskId: 'tiaojia', expectedHead: head, commits: [late] }],
      [
        'submit',
        { type: 'submit', id: 'pr-new', taskId: 'tiaojia', title: '调价', description: '', expectedSource: head }
      ],
      ['pr', { type: 'pr', id: 'pr-legacy', taskId: 'tiaojia', title: '调价', description: '', target: 'shared' }],
      [
        'pr_state review',
        { type: 'pr_state', prId: 'old', status: 'review', expectedRevision: state.prs.old.revision }
      ],
      ['pr_state draft', { type: 'pr_state', prId: 'old', status: 'draft', expectedRevision: state.prs.old.revision }],
      [
        'merge_branch',
        { type: 'merge_branch', taskId: 'tiaojia', title: '调价', description: '', expectedSource: head }
      ]
    ];
    for (const [label, command] of refused) {
      const error = await refusal(act(state, command));
      expect(error, label).toMatchObject({ code: 'state', details: { successorId: 'tiaojia-next' } });
    }
    expect(state.tasks.tiaojia.head).toBe(head);
    expect(space(state).store.record('late')).toBeUndefined();
    expect(state.prs.old).toMatchObject({ status: 'closed', taskId: 'tiaojia' });
    expect(state.prs['pr-new']).toBeUndefined();
    expect(state.prs['pr-legacy']).toBeUndefined();
    const history = await space(state).history(admin, { taskId: 'tiaojia' });
    expect(history.commits.map(commit => commit.id)).toEqual([head]);
    // 另存为新分支不是接替（C03）：新分支不继承接替关系，原起点沿用原分支的
    const copy = await version(state, 'copy-1', head, category('copy'));
    await act(state, {
      type: 'fork',
      id: 'copy',
      name: '调价副本',
      taskId: 'tiaojia',
      expectedHead: head,
      commits: [copy]
    });
    expect(state.tasks.copy).toEqual({
      id: 'copy',
      name: '调价副本',
      ownerId: owner.id,
      base: state.tasks.tiaojia.base,
      head: 'copy-1',
      originTaskId: 'tiaojia',
      succeededFrom: null,
      originBase: null,
      // 新登记的分支取初始状态（ADMIN-US-253）
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      pastOwners: [owner.id],
      versionAuthors: [owner.id],
      transfer: null
    });
  });

  it('首次登记可声明原起点：在主干第一父链上且不晚于起点才接受并存下，否则以 ancestry 拒绝；不声明（缺省或 null）时存为 null，两种写法的请求指纹相同', async () => {
    const state = await create();
    const first = await advanceMain(state, 'a');
    const second = await advanceMain(state, 'b');
    const branch = await pushed(state, 'tiaojia', '调价');
    const upload = async (taskId: string, register: Record<string, unknown>, operationId = fresh('operation')) =>
      act(
        state,
        {
          type: 'upload',
          taskId,
          expectedHead: register['base'],
          commits: [await version(state, `${taskId}-1`, String(register['base']), category(taskId))],
          register
        },
        owner,
        operationId
      );
    await upload('declared', { name: '本机更新过', base: second, originBase: first });
    expect(state.tasks.declared.originBase).toBe(first);
    await upload('same', { name: '起点即原起点', base: second, originBase: second });
    expect(state.tasks.same.originBase).toBe(second);
    for (const [taskId, base, originBase] of [
      ['too-late', first, second],
      ['off-main', second, branch],
      ['unknown', second, 'nowhere']
    ]) {
      const error = await refusal(upload(taskId, { name: taskId, base, originBase }));
      expect(error.code, taskId).toBe('ancestry');
      expect(state.tasks[taskId], taskId).toBeUndefined();
    }
    // 升级前的客户端不带这一项：照常登记，存为 null；同一幂等键经解析命令补成 null 再重发，按回执原样返回（请求指纹相同）
    const legacy = { name: '升级前的客户端', base: second };
    const legacyCommit = await version(state, 'legacy-1', second, category('legacy'));
    const legacyCommand = {
      type: 'upload',
      taskId: 'legacy',
      expectedHead: second,
      commits: [legacyCommit],
      register: legacy
    };
    const accepted = await act(state, legacyCommand, owner, 'legacy-operation');
    expect(state.tasks.legacy.originBase).toBeNull();
    const normalized = parseCommand({
      ...legacyCommand,
      operationId: 'legacy-operation',
      commits: [JSON.parse(JSON.stringify(legacyCommit)) as unknown]
    });
    expect(normalized).toMatchObject({ register: { ...legacy, originBase: null } });
    expect(await act(state, { ...normalized }, owner, 'legacy-operation')).toEqual(accepted);
    await upload('explicit', { name: '声明为 null', base: second, originBase: null });
    expect(state.tasks.explicit.originBase).toBeNull();
  });

  it('审计详情带新旧分支标识与新旧起点，不含版本内容', async () => {
    const state = await create();
    const root = state.head;
    const head = await pushed(state, 'tiaojia', '调价');
    const main = await advanceMain(state, 'a');
    const replay = await version(state, 'replay', main, category('tiaojia'));
    await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia', commits: [replay] }));
    const [event] = audited(state, 'succeed');
    expect(event).toMatchObject({ actorId: owner.id });
    expect(event.details).toEqual({
      type: 'succeed',
      operationId: event.operationId,
      id: 'tiaojia-next',
      taskId: 'tiaojia',
      expectedHead: head,
      base: main,
      result: {
        taskId: 'tiaojia-next',
        head: 'replay',
        succeededFrom: 'tiaojia',
        base: main,
        previousBase: root,
        originBase: root,
        // 没有改指的变更请求（ADMIN-US-257）
        prId: null,
        // 留痕的两个处数（ADMIN-US-257 步骤三）：重放与原分支一致，没有覆盖
        overrides: 0,
        mismatches: 0,
        // 逐处的覆盖位置（ADMIN-US-259 AC#2）：没有覆盖时为空
        overridden: []
      },
      snapshot: {
        actor: 'o***@example.test',
        branch: '调价'
      }
    });
    expect(JSON.stringify(event.details)).not.toContain('category-tiaojia');
  });

  it('退出时名下进行中的分支不计已被接替的分支（ADMIN-US-272 的口径）：更新过两次、没有合并只算接替到最后的一条；一键合并接替分支之后一条也不算，不写遗留通知', async () => {
    const updated = await create();
    await pushed(updated, 'tiaojia', '调价');
    await advanceMain(updated, 'a');
    await act(updated, succeed(updated, { id: 'tiaojia-2', taskId: 'tiaojia' }));
    await advanceMain(updated, 'b');
    await act(updated, succeed(updated, { id: 'tiaojia-3', taskId: 'tiaojia-2' }));
    expect(await act(updated, { type: 'leave' })).toMatchObject({ branches: 1, requests: 0 });

    const landed = await create();
    await pushed(landed, 'tiaojia', '调价');
    await advanceMain(landed, 'a');
    const replay = await version(landed, 'replay', landed.head, category('tiaojia'));
    await act(landed, succeed(landed, { id: 'tiaojia-next', taskId: 'tiaojia', commits: [replay] }));
    await act(landed, {
      type: 'merge_branch',
      taskId: 'tiaojia-next',
      title: '调价',
      description: '',
      expectedSource: 'replay'
    });
    const written = landed.notifications.length;
    expect(await act(landed, { type: 'leave' })).toMatchObject({ branches: 0, requests: 0 });
    expect(landed.notifications.slice(written).filter(notice => notice.kind === 'member-left')).toEqual([]);
  });

  it('来源链深度上限对更新分支同样生效（默认做法，待产品确认）：更新 100 次的分支照常一键合并；第 101 次更新以 limit 拒绝、写明不能再更新，没有新分支、新版本与审计；来源链在取锁之前一次读完', async () => {
    const state = await create();
    await pushed(state, 'level-0', '调价');
    for (let level = 1; level < 100; level++)
      await act(state, succeed(state, { id: `level-${level}`, taskId: `level-${level - 1}` }));
    const replay = await version(state, 'replay', state.head, category('tiaojia'));
    await act(state, succeed(state, { id: 'level-100', taskId: 'level-99', commits: [replay] }));
    expect(space(state).lastCalls?.slice(0, 4)).toEqual(['governance', 'receipt', 'taskLineage', 'lockTaskPrs']);
    const audits = audited(state, 'succeed').length;
    const late = await version(state, 'too-deep', state.head, category('too-deep'));
    const error = await refusal(act(state, succeed(state, { id: 'level-101', taskId: 'level-100', commits: [late] })));
    expect(error).toMatchObject({
      code: 'limit',
      message: '来源链已达 100 层上限，不能再更新：更新后的分支将无法合并',
      details: { limit: 100 }
    });
    expect(state.tasks['level-101']).toBeUndefined();
    expect(space(state).store.record('too-deep')).toBeUndefined();
    expect(audited(state, 'succeed')).toHaveLength(audits);
    // 被接替分支不存在：只读了来源链、不取锁，以 not_found 拒绝
    const ghost = {
      type: 'succeed',
      id: 'ghost-next',
      taskId: 'ghost',
      expectedHead: 'x',
      base: state.head,
      commits: []
    };
    expect((await refusal(act(state, ghost))).code).toBe('not_found');
    expect(space(state).lastCalls).toEqual(['governance', 'receipt', 'taskLineage']);
    expect(space(state).lastLocked).toEqual([]);
    // 更新到第 100 次的分支（100 条来源分支）没有超过上限：一键合并照常，主干前进并带上重放的改动
    const main = state.head;
    await act(state, {
      type: 'merge_branch',
      taskId: 'level-100',
      title: '调价',
      description: '',
      expectedSource: 'replay'
    });
    expect(state.head).not.toBe(main);
    expect(await contentOf(state, state.head)).toMatchObject(category('tiaojia'));
  });

  it('退回修改沿接替关系延续（默认做法，待产品确认）：撤回 → 更新分支 → 在接替分支上一键合并，仍被原分支上未解除的退回修改拦下', async () => {
    const state = await create('review');
    const head = await pushed(state, 'tiaojia', '调价');
    await act(state, {
      type: 'submit',
      id: 'pr',
      taskId: 'tiaojia',
      title: '调价',
      description: '',
      expectedSource: head
    });
    await act(
      state,
      {
        type: 'review',
        prId: 'pr',
        candidateId: state.prs.pr.candidateId,
        expectedSource: head,
        decision: 'request_changes',
        reason: '价格要再核对',
        expectedRevision: 0
      },
      reviewer
    );
    await act(state, { type: 'pr_state', prId: 'pr', status: 'closed', expectedRevision: state.prs.pr.revision });
    const replay = await version(state, 'replay', state.head, category('tiaojia'));
    await act(state, succeed(state, { id: 'tiaojia-next', taskId: 'tiaojia', commits: [replay] }));
    await act(state, { type: 'policy', stages: [], expectedVersion: state.policy.version }, admin);
    const error = await refusal(
      act(state, {
        type: 'merge_branch',
        taskId: 'tiaojia-next',
        title: '调价',
        description: '',
        expectedSource: 'replay'
      })
    );
    expect(error.code).toBe('review');
    expect(JSON.stringify(error.details)).toContain('"prId":"pr"');
    expect(state.head).not.toBe('replay');
  });
});
