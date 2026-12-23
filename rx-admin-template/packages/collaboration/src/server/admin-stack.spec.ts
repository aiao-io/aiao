/**
 * 内存里的整套服务端（ADMIN-US-290 阶段 E2，T43）：走平台的命令真的发到平台的命令入口、挂着常设扩展，Admin 自己的命令在同一份状态上由
 * Admin 引擎执行；对用例的接口与 `MemoryWorkspace` 相同。规则本身由各份规则的用例核对，这里只核对这套驾驶自己的约定。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Commit, Environment, Identity, Records, Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { bootstrap } from './engine.js';
import { seedMember, setMember } from './memory.testing.js';
import { defaultQuota } from './quota.js';
import type { AdminExtensionOptions } from './team-extension.js';
import { carriesMergedMessage } from './team-rules.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const reviewer = person('reviewer');
const input = { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema };

/** 标识依次是 `id-1`、`id-2`……的环境。 */
function counted(): Environment {
  let serial = 0;
  return { now: 1000, id: () => `id-${++serial}` };
}
const stage = (id: string) => ({ id, name: id, minimum: 1, reviewers: [], after: [] });
const category = (id: string, name = id): Records => ({ [id]: { entity: 'AssetCategory', fields: { name } } });

/** 一套服务端与发命令的几个动作：管理员是作者，另有一名合并者 `reviewer`。 */
function scene(options: Partial<AdminExtensionOptions> & { protection?: 'none' | 'review' } = {}) {
  const { protection = 'review', ...engine } = options;
  const env = counted();
  const stack = AdminTestStack.create({ ...input, protection }, env, engine);
  const { state } = stack;
  seedMember(state, reviewer, rolePresets.merger);
  let operations = 0;
  const act = (command: Record<string, unknown>, actor = admin, operationId = `op-${++operations}`) =>
    stack.run(actor, { ...command, operationId } as Command, env);
  /** 建在 `parent` 上的一个版本：把 `parent` 时的内容改成 `after`。 */
  const version = async (id: string, parent: string, after: Records, author = admin) => {
    const { records } = await stack.commit(admin, parent);
    return taskCommit({ id, parent, authorId: author.id, message: id, changes: diffAssets(records, after) });
  };
  /** 从主干头开一条分支，推送一个把主干内容改成 `after` 的版本；版本标识是 `<分支>-1`。 */
  const branch = async (id: string, after: Records) => {
    const base = state.head;
    await act({ type: 'task', id, name: id, expectedHead: base });
    const commits = [await version(`${id}-1`, base, after)];
    await act({ type: 'upload', register: null, taskId: id, expectedHead: base, commits });
    return `${id}-1`;
  };
  /** 送审一条推送过的分支；变更请求的标识是 `pr-<分支>`。 */
  const submit = (id: string) =>
    act({
      type: 'submit',
      id: `pr-${id}`,
      taskId: id,
      title: id,
      description: '',
      expectedSource: state.tasks[id].head
    });
  /** 对一条变更请求当前合并预览的批准。 */
  const approval = (prId: string) => {
    const { id, source } = state.candidates[state.prs[prId].candidateId!];
    return {
      type: 'review',
      prId,
      candidateId: id,
      expectedSource: source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    };
  };
  /** 合并一条变更请求的当前合并预览。 */
  const merge = (prId: string) => {
    const { id, source, target } = state.candidates[state.prs[prId].candidateId!];
    return { type: 'merge', prId, candidateId: id, expectedSource: source, expectedTarget: target };
  };
  return { stack, state, act, version, branch, submit, approval, merge };
}

describe('状态（AdminTestStack.state）', () => {
  it('建好就读得到初始的状态，与引擎的初始化逐项相同；执行命令之后还是同一个对象，没变的行也还是原来的', async () => {
    const stack = AdminTestStack.create(input, counted());
    const { state } = stack;
    const { state: initial, root } = bootstrap(input, counted());
    expect(state).toEqual(initial);
    expect(stack.store.record(state.root)).toEqual(root);
    const member = state.members['admin'];
    const command: Command = { type: 'task', id: 'a', name: 'A', expectedHead: state.head, operationId: 'op' };
    await stack.run(admin, command, counted());
    expect(stack.state).toBe(state);
    expect(state.members['admin']).toBe(member);
    // 只多了这条命令写下的：分支、回执、一条审计与一次修订
    expect(state).toEqual({
      ...initial,
      revision: 1,
      tasks: { a: expect.objectContaining({ id: 'a', head: state.root, ownerId: 'admin' }) },
      receipts: { op: expect.objectContaining({ actorId: 'admin', operationId: 'op' }) },
      audit: [...initial.audit, expect.objectContaining({ action: 'task', operationId: 'op', at: 1000 })]
    });
  });

  it('直接改的成员、分支与主干保护由下一条命令接手，平台与 Admin 两边都照改过的判', async () => {
    const { state, act, branch, submit, approval, merge } = scene();
    await branch('a', category('one'));
    // 直接写成员行、改成员、删成员、换分支的所有者、换主干保护
    const boss = person('boss');
    state.members[boss.id] = { ...boss, permissions: [...rolePresets.admin], generation: 1, active: true };
    state.tasks['a'].ownerId = boss.id;
    await expect(submit('a')).rejects.toMatchObject({ code: 'forbidden' });
    state.tasks['a'].ownerId = admin.id;
    state.policy = { version: 5, stages: [stage('first'), stage('second')] };
    await submit('a');
    setMember(state, reviewer.id, ['read']);
    await expect(act(approval('pr-a'), reviewer)).rejects.toMatchObject({ code: 'forbidden' });
    delete state.members[reviewer.id];
    await expect(act({ type: 'subscribe', prId: 'pr-a', subscribed: true }, reviewer)).rejects.toMatchObject({
      code: 'forbidden'
    });
    await act(approval('pr-a'), boss);
    await expect(act(merge('pr-a'))).rejects.toMatchObject({ code: 'approval' });
    // 主干保护的下一次修改接着改过的修订号
    await act({ type: 'policy', stages: [stage('first')], expectedVersion: 5 });
    expect(state.policy).toEqual({ version: 6, stages: [stage('first')] });
    expect(Object.keys(state.members)).toEqual(['admin', 'boss']);
  });

  it('改分支的头，平台的引用跟着改；直接写进一条分支，两边都有它', async () => {
    const { stack, state, act, branch, version } = scene();
    await branch('a', category('one'));
    state.tasks['a'].head = state.root;
    state.tasks['b'] = { ...state.tasks['a'], id: 'b', name: 'b', head: 'a-1' };
    const commits = [await version('a-2', state.root, category('two'))];
    await act({ type: 'upload', register: null, taskId: 'a', expectedHead: state.root, commits });
    expect(state.tasks['a'].head).toBe('a-2');
    const next = [await version('b-2', 'a-1', category('three'))];
    await act({ type: 'upload', register: null, taskId: 'b', expectedHead: 'a-1', commits: next });
    expect(state.tasks['b'].head).toBe('b-2');
    expect((await stack.history(admin, { taskId: 'b' })).commits.map(commit => commit.id)).toEqual(['b-2', 'a-1']);
  });

  it('别的直接改动没有命令写得出来，下一条命令报出改了哪一项，不当作没看见', async () => {
    const { state, act, branch } = scene();
    await branch('a', category('one'));
    const command = { type: 'rename_task', taskId: 'a', name: 'B', expectedRevision: 0 };
    state.head = 'elsewhere';
    await expect(act(command)).rejects.toThrow('state.head');
    state.head = state.root;
    delete state.tasks['a'];
    await expect(act(command)).rejects.toThrow('state.tasks.a');
  });
});

describe('命令的去向（AdminTestStack.run）', () => {
  it('走平台的命令以自己的幂等键发到平台的命令入口，回执留在平台；重发交回原来的结果，什么都不多写', async () => {
    const { stack, state, act, branch, submit, approval, merge, version } = scene();
    const command = {
      type: 'upload',
      register: { name: 'a', base: state.root },
      taskId: 'a',
      expectedHead: state.root,
      commits: [await version('a-1', state.root, category('one'))]
    };
    const uploaded = await act(command, admin, 'upload-op');
    await submit('a');
    await act(approval('pr-a'), reviewer);
    const landing = merge('pr-a');
    const merged = await act(landing, admin, 'merge-op');
    const { receipts, pullReceipts } = stack.database.state;
    expect(Object.keys(receipts)).toEqual(['team|assets|upload-op']);
    expect(Object.keys(pullReceipts)).toContain('team|assets|admin|merge-op');
    expect(state.receipts).toEqual({});
    await branch('b', { ...category('one'), ...category('two') });
    const before = structuredClone(state);
    expect(await act(command, admin, 'upload-op')).toEqual(uploaded);
    expect(await act(landing, admin, 'merge-op')).toEqual(merged);
    expect(state).toEqual(before);
    await expect(act({ ...landing, expectedSource: 'other' }, admin, 'merge-op')).rejects.toMatchObject({
      code: 'idempotency'
    });
  });

  it('Admin 自己的命令写在同一段历史上：另存的版本与引用进平台，接着就能走平台送审', async () => {
    const { stack, state, act, branch, submit, version } = scene();
    await branch('a', category('one'));
    const commits = [await version('copy-1', state.root, category('two'))];
    await act({ type: 'fork', id: 'copy', name: 'copy', taskId: 'a', expectedHead: state.root, commits });
    const partition = { teamId: 'team', appId: 'assets' };
    expect(stack.database.commit(partition, 'copy-1')).toMatchObject({ uploadedBy: 'admin' });
    expect(stack.database.ref(partition, 'tasks/copy')).toEqual({ head: 'copy-1', revision: 1, updatedBy: 'admin' });
    expect(stack.database.state.events.at(-1)).toMatchObject({ kinds: ['refs'], ids: ['tasks/copy'] });
    expect(state.tasks['copy']).toMatchObject({ originTaskId: 'a', head: 'copy-1' });
    await submit('copy');
    expect(state.candidates[state.prs['pr-copy'].candidateId!]).toMatchObject({ source: 'copy-1', target: state.root });
  });

  it('接替登记经平台改指变更请求的来源，两边的修订号各加一；接替比对留在状态里', async () => {
    const { stack, state, act, branch, submit, version } = scene({ protection: 'none' });
    await branch('old', category('one'));
    await submit('old');
    await branch('other', category('two'));
    const landing = {
      type: 'merge_branch',
      taskId: 'other',
      title: 'other',
      description: '',
      expectedSource: 'other-1'
    };
    await act(landing);
    const revision = state.prs['pr-old'].revision;
    const pullOf = () => stack.database.state.pulls['team|assets|pr-old'];
    const platform = pullOf().revision;
    expect(state).not.toHaveProperty('comparisons');
    const commits = [await version('new-1', state.head, { ...category('one'), ...category('two') })];
    await act({ type: 'succeed', id: 'new', taskId: 'old', expectedHead: 'old-1', base: state.head, commits });
    expect(state.prs['pr-old']).toMatchObject({ taskId: 'new', candidateId: null, revision: revision + 1 });
    expect(pullOf()).toMatchObject({ sourceRef: 'tasks/new', candidateId: null, revision: platform + 1 });
    expect(state.comparisons).toEqual({ new: expect.objectContaining({ fromId: 'old', prId: 'pr-old' }) });
    // 改指之后照常走平台：在接替分支上重新生成合并预览
    await act({ type: 'candidate', prId: 'pr-old', expectedRevision: revision + 1, resolutions: [] });
    expect(state.candidates[state.prs['pr-old'].candidateId!]).toMatchObject({ source: 'new-1', target: state.head });
  });

  it('中途失败的命令两边都不留痕迹，之后同一条命令照常执行', async () => {
    const { stack, state, act, branch, version } = scene();
    await branch('a', category('one'));
    const request = { type: 'pr', id: 'pr-a', taskId: 'a', title: 'a', description: '', target: 'shared' };
    const commits = [await version('copy-1', state.root, category('two'))];
    const fork = { type: 'fork', id: 'copy', name: 'copy', taskId: 'a', expectedHead: state.root, commits };
    const before = structuredClone(state);
    stack.database.failOn('announceRef');
    await expect(act(fork)).rejects.toThrow('injected failure in announceRef');
    stack.database.failOn('writePullReceipt');
    await expect(act(request)).rejects.toMatchObject({ code: 'internal' });
    expect(state).toEqual(before);
    expect(stack.store.record('copy-1')).toBeUndefined();
    await act(fork);
    await act(request);
    expect(Object.keys(state.tasks)).toEqual(['a', 'copy']);
    expect(state.prs['pr-a']).toMatchObject({ status: 'draft', revision: 0 });
  });

  it('走平台的命令依次调用了两边存储的哪些方法记在 lastCalls：从锁团队行到写回执；Admin 自己的命令不记', async () => {
    const { stack, act, branch, submit } = scene();
    await branch('a', category('one'));
    await submit('a');
    const { lastCalls } = stack;
    const recorded = stack.database.lastCalls;
    expect(lastCalls[0]).toBe('lockTeam');
    expect(lastCalls.at(-1)).toBe('writePullReceipt');
    // 平台的写法、Admin 附表的写法与由 Admin 存储建出的加载器的读法都在里面
    expect(lastCalls).toEqual(expect.arrayContaining(['insertCandidate', 'putCandidateMeta', 'loader', 'taskPrIds']));
    await act({ type: 'rename_task', taskId: 'a', name: 'B', expectedRevision: 0 });
    expect(stack.database.lastCalls).toBe(recorded);
    expect(stack.lastCalls).toEqual(lastCalls);
  });

  it('同时发出的命令依次执行，各自看到前一条写下的', async () => {
    const { state, act } = scene();
    const named = (name: string) => act({ type: 'task', id: 'same', name, expectedHead: state.root });
    const [first, second] = await Promise.allSettled([named('first'), named('second')]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'exists' } });
    expect(state.tasks['same'].name).toBe('first');
    expect(state.revision).toBe(1);
  });

  it('部署注入的特殊业务检查与配额对两种命令都生效', async () => {
    const { state, act, branch, submit, version } = scene({
      checks: ({ changed }) => changed.map(({ id }) => ({ recordId: id, field: 'name', message: '不许' })),
      quota: { ...defaultQuota, versions: 4, share: 25 }
    });
    await branch('a', category('one'));
    await submit('a');
    expect(state.candidates[state.prs['pr-a'].candidateId!].checks).toEqual([
      { recordId: 'one', field: 'name', message: '不许' }
    ]);
    const over = { code: 'limit', details: { item: 'member-versions', used: 1, quota: 1 } };
    const next = [await version('a-2', 'a-1', category('two'))];
    await expect(
      act({ type: 'upload', register: null, taskId: 'a', expectedHead: 'a-1', commits: next })
    ).rejects.toMatchObject(over);
    const commits = [await version('copy-1', state.root, category('two'))];
    await expect(
      act({ type: 'fork', id: 'copy', name: 'copy', taskId: 'a', expectedHead: state.root, commits })
    ).rejects.toMatchObject(over);
  });
});

describe('拒绝（adminErrorOf）', () => {
  it('平台的回应里没有的详情照此刻的状态补上：Admin 的修订号、不能审核的原因、冲突落在的记录', async () => {
    const { stack, state, act, branch, submit, approval } = scene();
    await branch('a', category('one', '甲'));
    await submit('a');
    // 平台的修订号与 Admin 的是两个编号：报出的是 Admin 的
    const { revision } = state.prs['pr-a'];
    expect(stack.database.state.pulls['team|assets|pr-a'].revision).not.toBe(revision);
    await expect(
      act({ type: 'candidate', prId: 'pr-a', expectedRevision: revision + 5, resolutions: [] })
    ).rejects.toMatchObject({ code: 'stale', details: { current: revision } });
    await expect(act(approval('pr-a'))).rejects.toMatchObject({
      code: 'forbidden',
      message: '不能审核自己的变更请求'
    });
    await act({ type: 'policy', stages: [], expectedVersion: 1 });
    const direct = (taskId: string) => ({
      type: 'merge_branch',
      taskId,
      title: taskId,
      description: '',
      expectedSource: `${taskId}-1`
    });
    await branch('b', category('one', '乙'));
    await branch('c', category('one', '丙'));
    await act(direct('b'));
    await expect(act(direct('c'))).rejects.toMatchObject({
      code: 'conflict',
      details: { conflictCount: 1, conflicts: [{ recordId: 'one', entity: 'AssetCategory', title: '丙' }] }
    });
  });

  it('不是有效成员的人由平台自己拒绝：没有验证邮箱的、没有加入的', async () => {
    const { state, act, branch } = scene();
    await branch('a', category('one'));
    const request = { type: 'pr', id: 'pr-a', taskId: 'a', title: 'a', description: '', target: 'shared' };
    for (const caller of [{ ...admin, verified: false }, person('stranger')])
      await expect(act(request, caller)).rejects.toMatchObject({ code: 'forbidden' });
    expect(state.prs).toEqual({});
    // 验证之后照常
    await act(request);
    expect(state.prs['pr-a'].authorId).toBe('admin');
  });

  it('会话里不能登记数据模式，部署身份也不走这里', async () => {
    const { act } = scene();
    const command = { type: 'schema', schema: { ...assetSchema, schemaVersion: 2 }, expectedVersion: 1 };
    await expect(act(command, { ...admin, deploy: 'release' })).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('退回修改的审核者失去审核权（契约 C12，D-55 待确认）', () => {
  const losses: [string, (state: Workspace) => unknown][] = [
    ['收回审核权', state => setMember(state, reviewer.id, ['read'])],
    ['移除', state => delete state.members[reviewer.id]]
  ];
  /** `a` 送审后由 `reviewer` 退回修改；`approved` 时另一名管理员 `boss` 已批准，只差那条退回修改。 */
  async function sentBack(approved = true) {
    const all = scene();
    const { state, act, branch, submit, approval } = all;
    const boss = person('boss');
    seedMember(state, boss, rolePresets.admin);
    await branch('a', category('one'));
    await submit('a');
    await act({ ...approval('pr-a'), decision: 'request_changes', reason: '名称再核对' }, reviewer);
    if (approved) await act(approval('pr-a'), boss);
    return { ...all, boss };
  }

  it.each(losses)('%s之后他的退回修改不再拦着：摘要没有阻塞意见，也没有可撤销的，合并照常', async (_name, lose) => {
    const { stack, state, act, merge, boss } = await sentBack();
    await expect(act(merge('pr-a'))).rejects.toMatchObject({ code: 'review', message: '存在未解除的退回修改' });
    lose(state);
    expect((await stack.summary(boss)).governance[0].blockers).toEqual([]);
    const dismissal = { type: 'dismiss', prId: 'pr-a', reviewerId: reviewer.id, reason: '已离开', expectedRevision: 1 };
    await expect(act(dismissal, boss)).rejects.toMatchObject({ code: 'state', message: '没有可撤销的阻塞意见' });
    await act(merge('pr-a'));
    expect(state.prs['pr-a'].status).toBe('merged');
  });

  it('失去之后又恢复审核权：退回修改重新拦着，撤销之后才能合并', async () => {
    const { stack, state, act, merge, boss } = await sentBack();
    setMember(state, reviewer.id, ['read']);
    setMember(state, reviewer.id, ['read', 'review']);
    expect((await stack.summary(boss)).governance[0].blockers).toMatchObject([{ reviewerId: 'reviewer' }]);
    await expect(act(merge('pr-a'))).rejects.toMatchObject({ code: 'review', message: '存在未解除的退回修改' });
    await act({ type: 'dismiss', prId: 'pr-a', reviewerId: reviewer.id, reason: '已核对', expectedRevision: 1 }, boss);
    await act(merge('pr-a'));
    expect(state.prs['pr-a'].status).toBe('merged');
  });

  it('批准并合并：失去审核权的人的退回修改不再拦着', async () => {
    const { state, act, merge, boss } = await sentBack(false);
    setMember(state, reviewer.id, ['read']);
    await act({ ...merge('pr-a'), type: 'approve_merge', reason: '', expectedRevision: 0 }, boss);
    expect(state.prs['pr-a'].status).toBe('merged');
  });

  it('自动合并：批准写入时失去审核权的人的退回修改不再拦着，当场合并', async () => {
    const { state, act, approval, boss } = await sentBack(false);
    const { revision: expectedRevision } = state.prs['pr-a'];
    await act({ type: 'auto_merge', prId: 'pr-a', enabled: true, expectedRevision });
    delete state.members[reviewer.id];
    await act(approval('pr-a'), boss);
    expect(state.prs['pr-a'].status).toBe('merged');
  });
});

describe('按写入的先后判定退回修改（契约 C12，ADMIN-US-262 AC#13）', () => {
  /** 送审、合并、关闭与重开都由管理员做，`reviewer` 退回修改之后又批准；时钟是停住的，两条审核记录的时刻相同。 */
  function reviewing() {
    const all = scene();
    const { state, act, approval } = all;
    return {
      ...all,
      sendBack: (prId: string) => act({ ...approval(prId), decision: 'request_changes', reason: '再核对' }, reviewer),
      turn: (prId: string, status: 'closed' | 'review') =>
        act({ type: 'pr_state', prId, status, expectedRevision: state.prs[prId].revision }),
      raise: (id: string) =>
        act({ type: 'submit', id, taskId: 'a', title: id, description: '', expectedSource: state.tasks['a'].head })
    };
  }

  it('退回修改的变更请求关闭之后，同一名审核者批准了这条分支的下一条：退回修改随之撤回，合并照常', async () => {
    const { stack, state, act, branch, submit, approval, merge, sendBack, turn, raise } = reviewing();
    await branch('a', category('one'));
    await submit('a');
    await sendBack('pr-a');
    await turn('pr-a', 'closed');
    await raise('pr-next');
    await act(approval('pr-next'), reviewer);
    const { governance } = await stack.summary(reviewer);
    expect(governance.find(item => item.prId === 'pr-next')).toMatchObject({
      blockers: [],
      stages: [{ approverIds: ['reviewer'], complete: true }]
    });
    await act(merge('pr-next'));
    expect(state.prs['pr-next'].status).toBe('merged');
  });

  it('反过来也一样：先建的一条重开之后批准，后建的一条上的退回修改随之撤回；批准在前、退回修改在后的照样拦着', async () => {
    const { state, act, branch, submit, approval, merge, sendBack, turn, raise } = reviewing();
    await branch('a', category('one'));
    await submit('a');
    await act(approval('pr-a'), reviewer);
    await turn('pr-a', 'closed');
    await raise('pr-next');
    await sendBack('pr-next');
    await turn('pr-next', 'closed');
    await turn('pr-a', 'review');
    const boss = person('boss');
    seedMember(state, boss, rolePresets.admin);
    await act(approval('pr-a'), boss);
    await expect(act(merge('pr-a'))).rejects.toMatchObject({ code: 'review', message: '存在未解除的退回修改' });
    await act({ ...approval('pr-a'), expectedRevision: 1 }, reviewer);
    await act(merge('pr-a'));
    expect(state.prs['pr-a'].status).toBe('merged');
  });
});

describe('上传的版本按记录此刻所属的实体核对', () => {
  /** 主干上有一条分类 `one`；`reviewer` 批准，管理员合并。 */
  async function withCategory() {
    const all = scene();
    const { act, branch, submit, approval, merge } = all;
    const land = async (id: string, after: Records) => {
      await branch(id, after);
      await submit(id);
      await act(approval(`pr-${id}`), reviewer);
      await act(merge(`pr-${id}`));
    };
    await land('a', category('one'));
    return { ...all, land };
  }
  /** 把 `one` 当成资产改名的一个版本。 */
  const asAsset = (id: string, parent: string) => {
    const [namespace, entity, entityId] = ['assets', 'Asset', 'one'];
    const names = { patch: { name: 'again' }, inversePatch: { name: 'renamed' } };
    const changes = [{ namespace, entity, entityId, operation: 'update' as const, ...names }];
    return taskCommit({ id, parent, authorId: admin.id, message: id, changes });
  };
  const mismatch = { code: 'invalid', message: '版本内容与其父版本不一致' };

  it('把主干上的一条记录写成另一种实体、而这条分支改过它：以 invalid 拒绝，什么都没写', async () => {
    const { state, act, branch } = await withCategory();
    const expectedHead = await branch('b', category('one', 'renamed'));
    const commits = [asAsset('b-2', expectedHead)];
    const upload = act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    await expect(upload).rejects.toMatchObject(mismatch);
    expect(state.tasks['b'].head).toBe(expectedHead);
  });

  it('分支没改过它、主干在分支的起点之后改过：同样以 invalid 拒绝，什么都没写', async () => {
    const { state, act, land } = await withCategory();
    const expectedHead = state.head;
    await act({ type: 'task', id: 'b', name: 'b', expectedHead });
    await land('c', category('one', 'renamed'));
    const commits = [asAsset('b-1', expectedHead)];
    const upload = act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    await expect(upload).rejects.toMatchObject(mismatch);
    expect(state.tasks['b'].head).toBe(expectedHead);
  });

  it('新增的记录与主干上另一种实体的一条是同一个标识，而那一条没人改过：同样以 invalid 拒绝，什么都没写', async () => {
    const { stack, state, act } = await withCategory();
    const expectedHead = state.head;
    await act({ type: 'task', id: 'b', name: 'b', expectedHead });
    const [namespace, entity, entityId] = ['assets', 'Asset', 'one'];
    const patch = { name: 'laptop' };
    const changes = [{ namespace, entity, entityId, operation: 'insert' as const, patch, inversePatch: null }];
    const commits = [taskCommit({ id: 'b-1', parent: expectedHead, authorId: admin.id, message: 'b-1', changes })];
    const upload = act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    await expect(upload).rejects.toMatchObject(mismatch);
    expect(state.tasks['b'].head).toBe(expectedHead);
    expect(stack.store.record('b-1')).toBeUndefined();
  });

  it('同一次推送里先删掉那一条、再以它的标识新增另一种实体：照常收下', async () => {
    const { state, act, version } = await withCategory();
    const expectedHead = state.head;
    await act({ type: 'task', id: 'b', name: 'b', expectedHead });
    const commits = [await version('b-1', expectedHead, { one: { entity: 'Asset', fields: { name: 'laptop' } } })];
    await act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    expect(state.tasks['b'].head).toBe('b-1');
  });

  it('父链也断了的，照引擎的先后先报父链', async () => {
    const { act, branch } = await withCategory();
    const expectedHead = await branch('b', category('one', 'renamed'));
    const commits = [asAsset('b-2', 'a-1')];
    const upload = act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    await expect(upload).rejects.toMatchObject({ code: 'ancestry', message: '版本的父链不连续' });
  });

  it('分支的上一个版本把它换成了另一种实体：接着按新的实体改，照常收下', async () => {
    const { state, act, branch, version } = await withCategory();
    const asset = (name: string): Records => ({ one: { entity: 'Asset', fields: { name } } });
    const expectedHead = await branch('b', asset('laptop'));
    const commits = [await version('b-2', expectedHead, asset('desktop'))];
    await act({ type: 'upload', register: null, taskId: 'b', expectedHead, commits });
    expect(state.tasks['b'].head).toBe('b-2');
  });
});

describe('两条分支以同一个标识新增了不同实体的记录，都在第一条合并之前推送', () => {
  const asset = (id: string, categoryId: string): Records => ({
    [id]: { entity: 'Asset', fields: { name: id, categoryId } }
  });
  const trunk = { ...category('c1'), ...category('c2') };
  const taken = { recordId: 'x', field: '$record', message: '记录标识已被主干上另一种实体的记录占用' };
  const dangling = { recordId: 'a1', field: 'categoryId', message: '关联记录不存在' };

  /** 主干上有分类 `c1`、`c2`；甲新增 `mine`，乙新增 `theirs`，两条都推送了，还没有一条合并。 */
  async function bothPushed(mine: Records, theirs: Records) {
    const all = scene({ protection: 'none' });
    const { stack, state, act, branch } = all;
    const mergeBranch = (taskId: string) =>
      act({
        type: 'merge_branch',
        taskId,
        title: taskId,
        description: '',
        expectedSource: state.tasks[taskId].head
      });
    await branch('seed', trunk);
    await mergeBranch('seed');
    await branch('a', { ...trunk, ...mine });
    await branch('b', { ...trunk, ...theirs });
    /** 乙被拒之后：主干停在甲合并之后的那一刻。 */
    const demandUntouched = async (head: string) => {
      expect(state.head).toBe(head);
      expect(await stack.records(admin)).toEqual({ head, records: { ...trunk, ...mine } });
    };
    return { ...all, mergeBranch, demandUntouched };
  }
  const checksOf = (state: Workspace, prId: string) => state.candidates[state.prs[prId].candidateId!].checks;

  it.each([
    ['甲的分类有资产引用', asset('a1', 'x'), {}, [taken, dangling]],
    [
      '甲的分类有资产引用，乙另改了一条分类',
      asset('a1', 'x'),
      { c2: { entity: 'AssetCategory', fields: { name: 'c2', description: 'edited' } } },
      [taken, dangling]
    ],
    ['甲的分类没有谁引用', {}, {}, [taken]]
  ])('后合并的一条送审之后预览逐处报出来，合并以 checks 拒绝，主干不变：%s', async (_, referring, also, checks) => {
    const scenario = await bothPushed({ ...category('x'), ...referring }, { ...asset('x', 'c1'), ...also });
    const { state, act, submit, merge, mergeBranch, demandUntouched } = scenario;
    await mergeBranch('a');
    const { head } = state;
    await submit('b');
    expect(checksOf(state, 'pr-b')).toEqual(checks);
    await expect(act(merge('pr-b'))).rejects.toMatchObject({ code: 'checks' });
    expect(state.prs['pr-b'].status).toBe('review');
    await demandUntouched(head);
  });

  it('一键合并同样以 checks 拒绝，不留下变更请求；反过来资产先合并的，分类那一条也一样', async () => {
    const pairs = [
      [category('x'), asset('x', 'c1')],
      [asset('x', 'c1'), category('x')]
    ];
    for (const [mine, theirs] of pairs) {
      const { state, mergeBranch, demandUntouched } = await bothPushed(mine, theirs);
      await mergeBranch('a');
      const { head } = state;
      const known = Object.keys(state.prs);
      await expect(mergeBranch('b')).rejects.toMatchObject({ code: 'checks', details: { checkCount: 1 } });
      expect(Object.keys(state.prs)).toEqual(known);
      await demandUntouched(head);
    }
  });

  it('送审在前、另一条合并在后：原来的预览过期，重新生成的那一份报出来', async () => {
    const scenario = await bothPushed(category('x'), asset('x', 'c1'));
    const { state, act, submit, merge, mergeBranch, demandUntouched } = scenario;
    await submit('b');
    expect(checksOf(state, 'pr-b')).toEqual([]);
    await mergeBranch('a');
    const { head } = state;
    await expect(act(merge('pr-b'))).rejects.toMatchObject({ code: 'stale' });
    const { revision } = state.prs['pr-b'];
    await act({ type: 'candidate', prId: 'pr-b', resolutions: [], expectedRevision: revision });
    expect(checksOf(state, 'pr-b')).toEqual([taken]);
    await expect(act(merge('pr-b'))).rejects.toMatchObject({ code: 'checks' });
    await demandUntouched(head);
  });

  it('同一条分支删掉那一条、再以它的标识新增另一种实体：标识空出来了，不报占用，只报还引用着它的记录', async () => {
    const scenario = await bothPushed({ ...category('x'), ...asset('a1', 'x') }, category('c3'));
    const { stack, state, act, branch, submit, mergeBranch } = scenario;
    await mergeBranch('a');
    const swapped = { ...trunk, ...asset('x', 'c1') };
    await branch('swap', { ...swapped, ...asset('a1', 'x') });
    await submit('swap');
    expect(checksOf(state, 'pr-swap')).toEqual([dangling]);
    const { revision } = state.prs['pr-swap'];
    await act({ type: 'pr_state', prId: 'pr-swap', status: 'closed', expectedRevision: revision });
    await branch('moved', { ...swapped, ...asset('a1', 'c1') });
    await mergeBranch('moved');
    expect(await stack.records(admin)).toEqual({ head: state.head, records: { ...swapped, ...asset('a1', 'c1') } });
  });
});

describe('读取', () => {
  it('摘要、主干内容、版本内容、合并预览与提交历史读的都是平台此刻的内容', async () => {
    const { stack, state, act, branch, submit, approval, merge } = scene();
    await branch('a', category('one'));
    await submit('a');
    await act(approval('pr-a'), reviewer);
    const candidateId = state.prs['pr-a'].candidateId!;
    await act(merge('pr-a'));
    expect(state.head).not.toBe(state.root);
    expect(await stack.records(reviewer)).toEqual({ head: state.head, records: category('one') });
    expect(await stack.commit(reviewer, state.head)).toMatchObject({
      parentIds: [state.root],
      candidateId,
      records: category('one')
    });
    expect(await stack.candidate(reviewer, candidateId)).toMatchObject({ prId: 'pr-a', records: category('one') });
    const { commits } = await stack.history(reviewer, { branch: 'shared' });
    expect(commits.map(commit => commit.id)).toEqual([state.head]);
    expect((await stack.history(reviewer, { prId: 'pr-a' })).commits.map(commit => commit.id)).toEqual(['a-1']);
    expect(await stack.summary(reviewer)).toMatchObject({
      head: state.head,
      revision: state.revision,
      auditCount: state.audit.length,
      governance: [{ prId: 'pr-a', stages: [{ approverIds: ['reviewer'], complete: true }] }]
    });
    for (const read of [stack.summary(person('stranger')), stack.records(person('stranger'))])
      await expect(read).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('另存出的分支先合并（D-56，待产品负责人确认）', () => {
  // 原分支先合并、另存出的分支被拒，照 D-45 第 1 项。反过来也一样：另存出的分支带着原分支的版本先合并，那些版本已经压缩合并进主干，
  // 原分支与从它另存出的其他分支都不能再推送与合并。说明因此不说是谁另存自谁
  it('原分支与从它另存出的另一条都不能再推送与合并，说明对它们同样成立，什么都没写；更新分支之后照常合并', async () => {
    const { stack, state, act, version, branch } = scene({ protection: 'none' });
    const root = state.head;
    const shared = await branch('a', category('one'));
    const copied = await version('copy-1', shared, { ...category('one'), ...category('copy') });
    const sibling = await version('sibling-1', shared, { ...category('one'), ...category('sibling') });
    const fork = (id: string, commits: readonly Commit[]) =>
      act({ type: 'fork', id, name: id, taskId: 'a', expectedHead: shared, commits });
    await fork('copy', [copied]);
    await fork('sibling', [sibling]);
    const mergeBranch = (taskId: string) =>
      act({
        type: 'merge_branch',
        taskId,
        title: taskId,
        description: '',
        expectedSource: state.tasks[taskId].head
      });
    await mergeBranch('copy');
    const trunk = state.head;
    expect(carriesMergedMessage).toBe(
      '这条分支带着已经合并进主干的版本（另存分支时共用的版本，已随另一条分支合并），不能再推送或合并。请用「更新分支」把它接到主干上，或把修改搬到从主干开的新分支'
    );
    const refused = { code: 'ancestry', message: carriesMergedMessage };
    const mine = { ...category('one'), ...category('mine') };
    const commits = [await version('a-2', shared, mine)];
    const upload = { type: 'upload', register: null, taskId: 'a', expectedHead: shared, commits };
    await expect(act(upload)).rejects.toMatchObject(refused);
    await expect(mergeBranch('a')).rejects.toMatchObject(refused);
    await expect(mergeBranch('sibling')).rejects.toMatchObject(refused);
    expect(state).toMatchObject({ head: trunk, tasks: { a: { base: root, head: shared } } });
    expect(stack.store.record('a-2')).toBeUndefined();
    // 出路与另一种相同：更新分支把自己的修改重放到主干头上
    const { records } = await stack.commit(admin, trunk);
    const replayed = [await version('next-1', trunk, { ...records, ...mine })];
    await act({ type: 'succeed', id: 'next', taskId: 'a', expectedHead: shared, base: trunk, commits: replayed });
    await mergeBranch('next');
    expect(Object.keys((await stack.records(admin)).records).sort()).toEqual(['copy', 'mine', 'one']);
  });
});
