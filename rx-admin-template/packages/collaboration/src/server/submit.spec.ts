import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Commit, type DataRow, type Identity, type Records } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { parseTeamCommand } from './input.js';
import { auditPage } from './reference.testing.js';
import { blockers, progress, reviewRevision } from './team-rules.js';

/**
 * 一步送审（ADMIN-US-262 步骤一，契约 C04 修订第 ① 项、D-19）：`submit` 一条命令建出待审核的变更请求并生成合并预览，
 * 有冲突或检查不通过照样送审成功；审核期间再次推送与重新打开都在同一事务里重新生成预览；主干前进后只有审核权的成员
 * 只能刷新已不是当前的预览，不能带冲突选择，结果有冲突时被拒。
 */
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
/** 编辑者甲：分支所有者。 */
const jia = person('jia');
/** 编辑者丁：另一条分支的所有者。 */
const ding = person('ding');
/** 审核者乙。 */
const yi = person('yi');
/** 审核者庚：另一名审核者。 */
const geng = person('geng');
/** 合并者丙。 */
const bing = person('bing');
/** 只读成员。 */
const viewer = person('viewer');

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 2),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});
const act = (space: AdminTestStack, command: Record<string, unknown>, actor = admin) =>
  space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, env());
/** 执行并返回错误码；没有抛错时返回 `none`。 */
async function codeOf(work: () => unknown): Promise<string> {
  try {
    await work();
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
}

/** 新工作台：甲、丁是编辑者，乙、庚是审核者，丙是合并者，另有一名只读成员；主干保护默认需要审核。 */
function create(): AdminTestStack {
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const roles: [Identity, RoleId][] = [
    [jia, 'editor'],
    [ding, 'editor'],
    [yi, 'reviewer'],
    [geng, 'reviewer'],
    [bing, 'merger'],
    [viewer, 'viewer']
  ];
  for (const [user, role] of roles)
    space.state.members[user.id] = { ...user, permissions: [...rolePresets[role]], generation: 1, active: true };
  return space;
}
const category = (name: string, description?: string): DataRow => ({
  entity: 'AssetCategory',
  fields: description === undefined ? { name } : { name, description }
});
const content = async (space: AdminTestStack, id: string) => (await space.commit(admin, id)).records;

/** 分支：作者在此刻的主干头上建分支，依次推送若干版本，`edits` 是每个版本之后的整份记录。 */
async function branch(space: AdminTestStack, author: Identity, id: string, edits: Records[]) {
  const base = space.state.head;
  await act(space, { type: 'task', id, name: id, expectedHead: base }, author);
  let before = await content(space, base);
  let parent = base;
  const commits: Commit[] = [];
  for (const [index, after] of edits.entries()) {
    const commit = taskCommit({
      id: `${id}-${index + 1}`,
      parent,
      authorId: author.id,
      message: `${id} 第 ${index + 1} 版`,
      changes: diffAssets(before, after)
    });
    commits.push(commit);
    before = after;
    parent = commit.commitId;
  }
  if (commits.length)
    await act(space, { type: 'upload', register: null, taskId: id, expectedHead: base, commits }, author);
  return parent;
}
/** 在分支上再推送一个版本，`after` 是这个版本之后的整份记录；返回上传命令的结果。 */
async function push(space: AdminTestStack, author: Identity, taskId: string, after: Records) {
  const head = space.state.tasks[taskId].head;
  const commit = taskCommit({
    id: `${taskId}-${++serial}`,
    parent: head,
    authorId: author.id,
    message: '再推送一个版本',
    changes: diffAssets(await content(space, head), after)
  });
  return act(space, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] }, author);
}
/** 送审：变更请求标识取 `<分支>-cr`，分支头取此刻的云端分支头，`overrides` 覆盖其中的字段。 */
function submit(space: AdminTestStack, author: Identity, taskId: string, overrides: Record<string, unknown> = {}) {
  return act(
    space,
    {
      type: 'submit',
      id: `${taskId}-cr`,
      taskId,
      title: `调整 ${taskId}`,
      description: '',
      expectedSource: space.state.tasks[taskId].head,
      ...overrides
    },
    author
  );
}
/** 审核结论：针对 `candidateId`（缺省为当前的合并预览）批准或退回修改。 */
function review(
  space: AdminTestStack,
  prId: string,
  reviewer: Identity,
  decision: 'approve' | 'request_changes' = 'approve',
  candidateId = space.state.prs[prId].candidateId
) {
  return act(
    space,
    {
      type: 'review',
      prId,
      candidateId,
      expectedSource: space.state.tasks[space.state.prs[prId].taskId].head,
      decision,
      reason: decision === 'approve' ? '' : '请补充说明',
      expectedRevision: reviewRevision(space.state, prId, reviewer.id)
    },
    reviewer
  );
}
/** 合并命令（缺省按当前的合并预览），不等结果。 */
function merge(space: AdminTestStack, prId: string, merger: Identity, candidateId?: string) {
  const candidate = space.state.candidates[candidateId ?? space.state.prs[prId].candidateId!];
  return act(
    space,
    {
      type: 'merge',
      prId,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    },
    merger
  );
}
/** 生成合并预览的命令（`candidate`），预期修订号缺省取此刻的修订号。 */
function regenerate(
  space: AdminTestStack,
  prId: string,
  actor: Identity,
  resolutions: unknown[] = [],
  expectedRevision = space.state.prs[prId].revision
) {
  return act(space, { type: 'candidate', prId, expectedRevision, resolutions }, actor);
}
/** 一条分支从建出到合并进主干：送审、乙批准、丙合并；返回新的主干头。 */
async function land(space: AdminTestStack, author: Identity, id: string, edits: Records[]) {
  await branch(space, author, id, edits);
  await submit(space, author, id);
  await review(space, `${id}-cr`, yi);
  return String((await merge(space, `${id}-cr`, bing))['head']);
}
/** 主干起步：一次合并写下分类 c（带说明），返回这一刻的记录。 */
async function started(space: AdminTestStack): Promise<Records> {
  const start: Records = { c: category('电脑', '原说明') };
  await land(space, admin, 'early', [start]);
  return start;
}
/**
 * AC#6 的前置：甲的变更请求审核中、合并预览是当前的、乙已批准；随后丁的变更请求先合并、主干前进。
 * `clash` 为真时丁改了甲也改了的那个字段（同字段冲突），否则丁只新增一个分类。
 */
async function advancedAfterApproval(clash: boolean) {
  const space = create();
  const start = await started(space);
  await branch(space, jia, 'jia', [{ ...start, c: category('电脑', '甲的说明') }]);
  await submit(space, jia, 'jia');
  await review(space, 'jia-cr', yi);
  const approved = space.state.prs['jia-cr'].candidateId!;
  const other = clash ? { ...start, c: category('电脑', '丁的说明') } : { ...start, e: category('键盘') };
  const head = await land(space, ding, 'ding', [other]);
  return { space, prId: 'jia-cr', approved, head };
}
/** 变更请求在服务端的全部状态（行、预览与审核），用来断言被拒的命令什么都没改。 */
const snapshot = (space: AdminTestStack) =>
  structuredClone({
    prs: space.state.prs,
    candidates: space.state.candidates,
    reviews: space.state.reviews,
    head: space.state.head,
    revision: space.state.revision
  });

describe('送审命令：一条命令建出待审核的变更请求并生成合并预览（ADMIN-US-262 步骤一）', () => {
  it('甲送审自己已推送的分支：变更请求直接是待审核，带着这一刻生成的合并预览，记下分支版本、主干版本与生成者甲；结果带上冲突数与检查数；作者自动订阅，自己没有通知', async () => {
    const space = create();
    const start = await started(space);
    const head = await branch(space, jia, 'jia', [
      { ...start, d: category('显示器') },
      { ...start, d: category('显示器', '27 寸') }
    ]);
    const notices = space.state.notifications.length;
    const result = await submit(space, jia, 'jia', { title: '调价', description: '按季度调整' });
    const pr = space.state.prs['jia-cr'];
    expect(pr).toMatchObject({
      id: 'jia-cr',
      taskId: 'jia',
      authorId: jia.id,
      title: '调价',
      description: '按季度调整',
      target: 'shared',
      status: 'review',
      revision: 0,
      subscribers: [jia.id],
      autoMerge: null
    });
    expect(result).toEqual({
      prId: 'jia-cr',
      revision: 0,
      head,
      candidateId: pr.candidateId,
      conflictCount: 0,
      checkCount: 0,
      reopenedThreads: []
    });
    expect(space.state.candidates[pr.candidateId!]).toMatchObject({
      prId: 'jia-cr',
      base: space.state.tasks['jia'].base,
      source: head,
      target: space.state.head,
      policyVersion: space.state.policy.version,
      schemaVersion: space.state.schemaVersion,
      resolutions: [],
      conflicts: [],
      checks: [],
      actorId: jia.id
    });
    expect((await space.candidate(admin, pr.candidateId!)).records).toEqual({
      ...start,
      d: category('显示器', '27 寸')
    });
    // 送审人自己没有通知（审核者收到的「被请求审核」见步骤三的通知用例）
    expect(space.state.notifications.slice(notices).filter(notice => notice.userId === jia.id)).toEqual([]);
    // 不经过未送审的中间状态：一次批准就能合并
    await review(space, 'jia-cr', yi);
    await expect(merge(space, 'jia-cr', bing)).resolves.toMatchObject({ prId: 'jia-cr' });
  });

  it('AC#3 有同字段冲突与检查不通过的两条分支照样送审成功，进入审核中并可以讨论；审核者直接发送的批准、合并者直接发送的合并都被服务端拒绝，主干不变', async () => {
    const space = create();
    const start = await started(space);
    // 甲改了分类 c 的说明；丁新建了分类「显示器」。两人都从此刻的主干起步
    await branch(space, jia, 'clash', [{ ...start, c: category('电脑', '甲的说明') }]);
    await branch(space, ding, 'dup', [{ ...start, m: category('显示器') }]);
    // 另一条分支先合并：改了同一个字段，也新建了同名的分类
    const head = await land(space, admin, 'ahead', [
      { ...start, c: category('电脑', '主干的说明'), n: category('显示器') }
    ]);
    const conflicted = await submit(space, jia, 'clash');
    const checked = await submit(space, ding, 'dup');
    expect(conflicted).toMatchObject({ prId: 'clash-cr', conflictCount: 1, checkCount: 0 });
    expect(checked).toMatchObject({ prId: 'dup-cr', conflictCount: 0, checkCount: 1 });
    const clash = space.state.candidates[space.state.prs['clash-cr'].candidateId!];
    const dup = space.state.candidates[space.state.prs['dup-cr'].candidateId!];
    expect(clash.conflicts.map(conflict => conflict.key)).toEqual(['c/description']);
    expect(dup.checks).toEqual([expect.objectContaining({ field: 'name' })]);
    for (const prId of ['clash-cr', 'dup-cr']) expect(space.state.prs[prId].status).toBe('review');
    await act(
      space,
      {
        type: 'thread',
        id: 'talk',
        prId: 'clash-cr',
        candidateId: clash.id,
        recordId: 'c',
        field: 'description',
        body: '先对齐说明',
        required: false,
        mentions: []
      },
      yi
    );
    await expect(review(space, 'clash-cr', yi)).rejects.toMatchObject({ code: 'conflict' });
    await expect(review(space, 'dup-cr', yi)).rejects.toMatchObject({ code: 'checks' });
    await expect(merge(space, 'clash-cr', bing)).rejects.toMatchObject({ code: 'conflict' });
    await expect(merge(space, 'dup-cr', bing)).rejects.toMatchObject({ code: 'checks' });
    expect(space.state.head).toBe(head);
    expect(space.state.reviews.filter(entry => ['clash-cr', 'dup-cr'].includes(entry.prId))).toEqual([]);
  });

  it('AC#7 绕过界面的送审：审核者、只读成员、编辑者对别人的分支、对已合并的分支都被拒，云端没有新增的变更请求', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    const before = snapshot(space);
    for (const user of [yi, viewer, ding])
      expect(await codeOf(() => submit(space, user, 'jia', { id: `by-${user.id}` })), user.id).toBe('forbidden');
    // 已合并的分支（终态）：再送审被拒
    expect(await codeOf(() => submit(space, admin, 'early', { id: 'again' }))).toBe('state');
    expect(snapshot(space)).toEqual(before);
    expect(space.state.prs['again']).toBeUndefined();
  });

  it('stale：分支头已不是请求里写明的版本（送审之前又推送了一个版本）时被拒并带上当前的分支头，不建变更请求；按新的分支头重发即成功', async () => {
    const space = create();
    const start = await started(space);
    const seen = await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await push(space, jia, 'jia', { ...start, d: category('显示器', '27 寸') });
    const current = space.state.tasks['jia'].head;
    await expect(submit(space, jia, 'jia', { expectedSource: seen })).rejects.toMatchObject({
      code: 'stale',
      details: { current }
    });
    expect(space.state.prs['jia-cr']).toBeUndefined();
    await expect(submit(space, jia, 'jia')).resolves.toMatchObject({ prId: 'jia-cr', head: current });
  });

  it('empty：分支还没有已推送的版本（分支头等于起点）时被拒，不建变更请求', async () => {
    const space = create();
    await started(space);
    await branch(space, jia, 'blank', []);
    expect(await codeOf(() => submit(space, jia, 'blank'))).toBe('empty');
    expect(space.state.prs['blank-cr']).toBeUndefined();
  });

  it('exists：两个标签页先后确认送审，第二次被拒，云端只有 1 条变更请求；标识已被其他变更请求占用时同样被拒', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia', { id: 'tab-one' });
    const after = snapshot(space);
    expect(await codeOf(() => submit(space, jia, 'jia', { id: 'tab-two' }))).toBe('exists');
    expect(await codeOf(() => submit(space, jia, 'jia', { id: 'tab-one' }))).toBe('exists');
    expect(snapshot(space)).toEqual(after);
    expect(Object.values(space.state.prs).filter(pr => pr.taskId === 'jia')).toHaveLength(1);
    // 另一条分支借用已有的标识：被拒，不覆盖原来那条
    await branch(space, ding, 'ding', [{ ...start, e: category('键盘') }]);
    expect(await codeOf(() => submit(space, ding, 'ding', { id: 'tab-one' }))).toBe('exists');
    expect(space.state.prs['tab-one'].taskId).toBe('jia');
  });

  it('升级前的草稿原地送审：还是同一条，改为待审核，标题与说明按请求更新、修订号加一并带合并预览，讨论保留；请求里的标识不是那条草稿时被拒（exists）', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await act(
      space,
      { type: 'pr', id: 'draft', taskId: 'jia', title: '旧标题', description: '旧说明', target: 'shared' },
      jia
    );
    await act(
      space,
      {
        type: 'thread',
        id: 'legacy',
        prId: 'draft',
        candidateId: null,
        recordId: null,
        field: null,
        body: '升级前的讨论',
        required: false,
        mentions: []
      },
      yi
    );
    expect(await codeOf(() => submit(space, jia, 'jia', { id: 'fresh' }))).toBe('exists');
    expect(space.state.prs['fresh']).toBeUndefined();
    const result = await submit(space, jia, 'jia', { id: 'draft', title: '新标题', description: '新说明' });
    const pr = space.state.prs['draft'];
    expect(pr).toMatchObject({ status: 'review', title: '新标题', description: '新说明', revision: 1 });
    expect(result).toMatchObject({ prId: 'draft', revision: 1, candidateId: pr.candidateId });
    expect(space.state.candidates[pr.candidateId!]).toMatchObject({ prId: 'draft', actorId: jia.id });
    expect(space.state.threads['legacy'].prId).toBe('draft');
    expect(Object.values(space.state.prs).filter(item => item.taskId === 'jia')).toHaveLength(1);
  });

  it('审计把送审命令的标识认作变更请求：按变更请求筛选审计能找到送审事件，详情记下结果里的合并预览', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    const result = await submit(space, jia, 'jia');
    const page = auditPage(space.state, admin, { prId: 'jia-cr' });
    expect(page.events.map(event => event.action)).toEqual(['submit']);
    expect(page.events[0]).toMatchObject({ actorId: jia.id, details: { id: 'jia-cr', result } });
  });

  it('命令解析：送审带标识、分支、标题、说明与分支头，不接受目标分支等其余字段；标题为空、说明过长或缺少分支头时被拒', async () => {
    const command = {
      type: 'submit',
      operationId: 'op',
      id: 'cr',
      taskId: 'task',
      title: '调价',
      description: '',
      expectedSource: 'head'
    };
    expect(parseTeamCommand(command)).toEqual(command);
    const missing = Object.fromEntries(Object.entries(command).filter(([key]) => key !== 'expectedSource'));
    for (const value of [
      { ...command, target: 'shared' },
      { ...command, title: '   ' },
      { ...command, description: 'x'.repeat(10001) },
      missing
    ])
      expect(await codeOf(() => parseTeamCommand(value)), JSON.stringify(value).slice(0, 80)).toBe('invalid');
  });
});

describe('审核期间再次推送：同一事务里重新生成合并预览（AC#5，D-19）', () => {
  it('AC#5 再次推送之后还是同一条变更请求：合并预览在这次推送里按新的分支头重新生成，生成者是推送者，没有缺预览的中间状态；乙此前的批准不再计入，庚的退回修改与讨论都保留', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia');
    const before = structuredClone(space.state.prs['jia-cr']);
    await review(space, 'jia-cr', yi);
    await review(space, 'jia-cr', geng, 'request_changes');
    await act(
      space,
      {
        type: 'thread',
        id: 'talk',
        prId: 'jia-cr',
        candidateId: null,
        recordId: null,
        field: null,
        body: '尺寸写清楚',
        required: false,
        mentions: []
      },
      geng
    );
    const result = await push(space, jia, 'jia', { ...start, d: category('显示器', '27 寸') });
    const pr = space.state.prs['jia-cr'];
    expect(pr).toMatchObject({ id: 'jia-cr', status: 'review', revision: before.revision + 1 });
    expect(pr.candidateId).not.toBe(before.candidateId);
    const candidate = space.state.candidates[pr.candidateId!];
    expect(candidate).toMatchObject({
      source: space.state.tasks['jia'].head,
      target: space.state.head,
      resolutions: [],
      actorId: jia.id
    });
    expect(result['preview']).toEqual({
      prId: 'jia-cr',
      candidateId: pr.candidateId,
      conflictCount: 0,
      checkCount: 0,
      reopenedThreads: []
    });
    expect((await space.candidate(admin, candidate.id)).records['d']).toEqual(category('显示器', '27 寸'));
    expect(progress(space.state, pr, candidate)).toEqual([
      expect.objectContaining({ id: 'review', approved: 0, complete: false })
    ]);
    expect(blockers(space.state, 'jia-cr').map(entry => entry.reviewerId)).toEqual([geng.id]);
    expect(space.state.threads['talk'].prId).toBe('jia-cr');
    // 针对旧预览的批准被拒；新预览上庚的退回修改仍拦着合并
    await expect(review(space, 'jia-cr', yi, 'approve', before.candidateId)).rejects.toMatchObject({ code: 'stale' });
    await review(space, 'jia-cr', yi);
    await expect(merge(space, 'jia-cr', bing)).rejects.toMatchObject({ code: 'review' });
  });

  it('AC#5 推送时在同一事务里生成的预览可以直接批准并合并：合并按入库的版本重算，结果与预览逐字段一致', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    // 主干在甲起步之后前进：推送重新生成的预览以前进后的主干为目标
    await land(space, ding, 'ding', [{ ...start, e: category('键盘') }]);
    await submit(space, jia, 'jia');
    const pushed: Records = { ...start, d: category('显示器', '27 寸'), f: category('鼠标') };
    await push(space, jia, 'jia', pushed);
    const candidate = space.state.candidates[space.state.prs['jia-cr'].candidateId!];
    const expected = { ...pushed, e: category('键盘') };
    expect((await space.candidate(admin, candidate.id)).records).toEqual(expected);
    await review(space, 'jia-cr', yi);
    const head = String((await merge(space, 'jia-cr', bing))['head']);
    expect(space.store.record(head)).toMatchObject({ parentIds: [candidate.target], authorId: bing.id });
    expect((await space.records(admin)).records).toEqual(expected);
  });

  it('AC#5 再次推送重新生成的预览不沿用上一份的冲突选择：所有者选过的冲突在新预览里重新出现', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, c: category('电脑', '甲的说明') }]);
    await land(space, ding, 'ding', [{ ...start, c: category('电脑', '丁的说明') }]);
    await submit(space, jia, 'jia');
    await regenerate(space, 'jia-cr', jia, [{ key: 'c/description', choice: 'source' }]);
    expect(space.state.candidates[space.state.prs['jia-cr'].candidateId!].conflicts).toEqual([]);
    const head = await content(space, space.state.tasks['jia'].head);
    const result = await push(space, jia, 'jia', { ...head, d: category('显示器') });
    const candidate = space.state.candidates[space.state.prs['jia-cr'].candidateId!];
    expect(candidate.resolutions).toEqual([]);
    expect(candidate.conflicts.map(conflict => conflict.key)).toEqual(['c/description']);
    expect(result['preview']).toMatchObject({ conflictCount: 1 });
  });

  it('上传只在分支头相符、版本链形状正确时为审核中的变更请求预读三方输入，来源侧带上本次的新版本；分叉、断链与冒名的上传照旧以 diverged、ancestry、forbidden 拒绝，不因预读抢先报错', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia');
    const { base, head } = space.state.tasks['jia'];
    const next = taskCommit({
      id: 'next',
      parent: head,
      authorId: jia.id,
      message: '下一版',
      changes: diffAssets(await content(space, head), { ...start, d: category('显示器', '27 寸') })
    });
    const upload = (commits: Commit[], expectedHead = head) =>
      ({ type: 'upload', operationId: 'probe', register: null, taskId: 'jia', expectedHead, commits }) as Command;
    // 一条在别处起步、单元在分支头上也应用不了的版本（改一条不存在的记录）
    const ghost = [
      {
        namespace: 'assets',
        entity: 'AssetCategory',
        entityId: 'ghost',
        operation: 'update' as const,
        patch: { name: '新' },
        inversePatch: { name: '旧' }
      }
    ];
    const stray = (parent: string, author: Identity) =>
      taskCommit({ id: `stray-${author.id}-${parent}`, parent, authorId: author.id, message: '错位', changes: ghost });
    const rejected: [Command, string][] = [
      [upload([stray('elsewhere', jia)], 'elsewhere'), 'diverged'],
      [upload([stray('elsewhere', jia)]), 'ancestry'],
      [upload([stray(head, ding)]), 'forbidden']
    ];
    const before = snapshot(space);
    for (const [command, code] of rejected) {
      expect(await codeOf(() => space.run(jia, command, env())), code).toBe(code);
      // 名下审核中的变更请求、它的讨论与合并预览都没有读
      expect(space.lastCalls, code).not.toContain('loader');
    }
    // 单元与分支头的内容不符：与上传核对同一口径，以 invalid 拒绝
    expect(await codeOf(() => space.run(jia, upload([stray(head, jia)]), env()))).toBe('invalid');
    expect(space.state.tasks['jia'].head).toBe(head);
    expect(snapshot(space)).toEqual(before);
    // 相符的那一条：新预览的三方输入是分支的起点、带上这个版本的分支头与此刻的主干头，不带冲突选择，也没有重新打开讨论
    const result = await space.run(jia, upload([next]), env());
    const { candidateId } = space.state.prs['jia-cr'];
    expect(result['preview']).toMatchObject({ prId: 'jia-cr', candidateId, reopenedThreads: [] });
    expect(space.state.candidates[candidateId!]).toMatchObject({
      base,
      source: 'next',
      target: space.state.head,
      resolutions: []
    });
    expect((await space.candidate(admin, candidateId!)).records['d']).toEqual(category('显示器', '27 寸'));
  });

  it('再次推送时同一分支上的草稿照旧让预览过期（置空、修订号加一），不生成新预览；没有变更请求的分支推送结果不带预览', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await act(space, { type: 'pr', id: 'draft', taskId: 'jia', title: '草稿', description: '', target: 'shared' }, jia);
    await regenerate(space, 'draft', jia);
    const before = structuredClone(space.state.prs['draft']);
    expect(before.candidateId).not.toBeNull();
    const candidates = Object.keys(space.state.candidates).length;
    const result = await push(space, jia, 'jia', { ...start, d: category('显示器', '27 寸') });
    expect(space.state.prs['draft']).toMatchObject({
      status: 'draft',
      candidateId: null,
      revision: before.revision + 1
    });
    expect(Object.keys(space.state.candidates)).toHaveLength(candidates);
    expect(result['preview']).toBeNull();
    await branch(space, ding, 'ding', [{ ...start, e: category('键盘') }]);
    expect((await push(space, ding, 'ding', { ...start, e: category('键盘', '机械') }))['preview']).toBeNull();
  });
});

describe('状态变更与旧命令（ADMIN-US-262 步骤一）', () => {
  it('pr_state 重新打开（已关闭 → 待审核）在同一事务里生成合并预览，修订号只加一；撤回（改为已关闭）照旧置空预览，审核历史保留', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia');
    await review(space, 'jia-cr', yi);
    const approved = space.state.prs['jia-cr'].candidateId!;
    const closing = space.state.prs['jia-cr'].revision;
    await act(space, { type: 'pr_state', prId: 'jia-cr', status: 'closed', expectedRevision: closing }, jia);
    expect(space.state.prs['jia-cr']).toMatchObject({ status: 'closed', candidateId: null, revision: closing + 1 });
    const result = await act(
      space,
      { type: 'pr_state', prId: 'jia-cr', status: 'review', expectedRevision: closing + 1 },
      jia
    );
    const pr = space.state.prs['jia-cr'];
    expect(pr).toMatchObject({ status: 'review', revision: closing + 2 });
    expect(pr.candidateId).not.toBeNull();
    expect(pr.candidateId).not.toBe(approved);
    expect(result).toMatchObject({
      prId: 'jia-cr',
      revision: closing + 2,
      candidateId: pr.candidateId,
      conflictCount: 0
    });
    expect(space.state.candidates[pr.candidateId!]).toMatchObject({
      source: space.state.tasks['jia'].head,
      actorId: jia.id
    });
    // 撤回前的批准不计入新预览，审核历史保留
    expect(space.state.reviews.filter(entry => entry.prId === 'jia-cr')).toHaveLength(1);
    expect(progress(space.state, pr, space.state.candidates[pr.candidateId!])[0]).toMatchObject({ approved: 0 });
  });

  it('pr_state 对已经是待审核的变更请求再改为待审核被拒（state）：不重算预览、不作废已有的批准、不再写被请求审核，云端不变（RV-01a238dd36e6789fb01a3ad53c31e83a）', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia');
    await review(space, 'jia-cr', yi);
    const before = snapshot(space);
    const revision = space.state.prs['jia-cr'].revision;
    expect(
      await codeOf(() =>
        act(space, { type: 'pr_state', prId: 'jia-cr', status: 'review', expectedRevision: revision }, jia)
      )
    ).toBe('state');
    expect(snapshot(space)).toEqual(before);
  });

  it('pr 命令与送审一样拒绝已合并的分支（state）；已合并的分支上已关闭的变更请求也不能重开（state），云端不变', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia', { id: 'first' });
    await act(space, { type: 'pr_state', prId: 'first', status: 'closed', expectedRevision: 0 }, jia);
    await submit(space, jia, 'jia', { id: 'second' });
    await review(space, 'second', yi);
    await merge(space, 'second', bing);
    const before = snapshot(space);
    expect(
      await codeOf(() =>
        act(space, { type: 'pr', id: 'third', taskId: 'jia', title: '再来', description: '', target: 'shared' }, jia)
      )
    ).toBe('state');
    for (const status of ['review', 'draft'] as const)
      expect(
        await codeOf(() =>
          act(
            space,
            { type: 'pr_state', prId: 'first', status, expectedRevision: space.state.prs['first'].revision },
            jia
          )
        ),
        status
      ).toBe('state');
    expect(snapshot(space)).toEqual(before);
  });

  it('candidate 命令照旧：分支所有者与有合并权的成员随时可以生成（预览仍是当前的也可以），可以带冲突选择', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, c: category('电脑', '甲的说明') }]);
    await land(space, ding, 'ding', [{ ...start, c: category('电脑', '丁的说明') }]);
    await submit(space, jia, 'jia');
    const owner = await regenerate(space, 'jia-cr', jia);
    expect(owner).toEqual({
      candidateId: space.state.prs['jia-cr'].candidateId,
      revision: space.state.prs['jia-cr'].revision,
      reopenedThreads: []
    });
    await regenerate(space, 'jia-cr', bing, [{ key: 'c/description', choice: 'target' }]);
    expect(space.state.candidates[space.state.prs['jia-cr'].candidateId!]).toMatchObject({
      actorId: bing.id,
      conflicts: []
    });
  });
});

describe('主干前进后的惰性重算：审核者只能刷新待刷新的预览（AC#6，C04 修订第 ① 项）', () => {
  it('AC#6 主干前进后针对旧预览的批准与合并被拒；只读成员触发被拒；审核者乙触发即生成新预览，生成者记为乙并留 1 条审计，变更请求仍是审核中，乙此前的批准不计入新预览', async () => {
    const { space, prId, approved } = await advancedAfterApproval(false);
    await expect(review(space, prId, yi, 'approve', approved)).rejects.toMatchObject({ code: 'stale' });
    await expect(merge(space, prId, bing, approved)).rejects.toMatchObject({ code: 'stale' });
    const before = snapshot(space);
    expect(await codeOf(() => regenerate(space, prId, viewer))).toBe('forbidden');
    expect(snapshot(space)).toEqual(before);
    const audits = space.state.audit.length;
    const result = await regenerate(space, prId, yi);
    const pr = space.state.prs[prId];
    expect(pr).toMatchObject({ status: 'review', revision: before.prs[prId].revision + 1 });
    expect(result).toMatchObject({ candidateId: pr.candidateId, revision: pr.revision });
    const candidate = space.state.candidates[pr.candidateId!];
    expect(candidate).toMatchObject({ actorId: yi.id, target: space.state.head, conflicts: [], resolutions: [] });
    expect(space.state.audit.slice(audits)).toEqual([
      expect.objectContaining({ action: 'candidate', actorId: yi.id, details: expect.objectContaining({ prId }) })
    ]);
    expect(progress(space.state, pr, candidate)[0]).toMatchObject({ approved: 0, complete: false });
    await review(space, prId, yi);
    await expect(merge(space, prId, bing)).resolves.toMatchObject({ prId });
  });

  it('AC#6 有同字段冲突时审核者乙触发被拒（conflict），不存新预览、当前预览与修订号不变；分支所有者甲触发生成带冲突的预览', async () => {
    const { space, prId, approved } = await advancedAfterApproval(true);
    const before = snapshot(space);
    expect(await codeOf(() => regenerate(space, prId, yi))).toBe('conflict');
    expect(snapshot(space)).toEqual(before);
    expect(space.state.prs[prId].candidateId).toBe(approved);
    await regenerate(space, prId, jia);
    const candidate = space.state.candidates[space.state.prs[prId].candidateId!];
    expect(candidate).toMatchObject({ actorId: jia.id, target: space.state.head });
    expect(candidate.conflicts.map(conflict => conflict.key)).toEqual(['c/description']);
  });

  it('AC#6 审核者乙绕过界面的两条命令都被拒、当前预览不变：带冲突选择的（forbidden）与预览仍是当前时发出的（state）；待审核之外的变更请求审核者也不能刷新', async () => {
    const { space, prId } = await advancedAfterApproval(true);
    // 冲突选择只能针对当前预览里列出的冲突：甲先生成带冲突的预览，主干随后又前进，它重新待刷新
    await regenerate(space, prId, jia);
    await land(space, ding, 'further', [{ ...(await content(space, space.state.head)), h: category('耳机') }]);
    const before = snapshot(space);
    expect(await codeOf(() => regenerate(space, prId, yi, [{ key: 'c/description', choice: 'source' }]))).toBe(
      'forbidden'
    );
    expect(snapshot(space)).toEqual(before);
    await regenerate(space, prId, jia, [{ key: 'c/description', choice: 'source' }]);
    const current = snapshot(space);
    expect(await codeOf(() => regenerate(space, prId, yi))).toBe('state');
    expect(snapshot(space)).toEqual(current);
    // 升级前的草稿不在审核中：审核者不能刷新它的预览
    await branch(space, ding, 'later', [{ ...(await content(space, space.state.head)), k: category('鼠标') }]);
    await act(
      space,
      { type: 'pr', id: 'old-draft', taskId: 'later', title: '草稿', description: '', target: 'shared' },
      ding
    );
    expect(await codeOf(() => regenerate(space, 'old-draft', yi))).toBe('state');
  });

  it('AC#6 两人同时刷新同一份待刷新的预览：各带同一个预期修订号，先到的成功，后到的得到 stale，只产生 1 份新预览', async () => {
    const { space, prId } = await advancedAfterApproval(false);
    const revision = space.state.prs[prId].revision;
    const candidates = Object.keys(space.state.candidates).length;
    await regenerate(space, prId, yi, [], revision);
    const fresh = space.state.prs[prId].candidateId;
    expect(await codeOf(() => regenerate(space, prId, bing, [], revision))).toBe('stale');
    expect(await codeOf(() => regenerate(space, prId, geng, [], revision))).toBe('stale');
    expect(space.state.prs[prId].candidateId).toBe(fresh);
    expect(Object.keys(space.state.candidates)).toHaveLength(candidates + 1);
  });
});

/** 某次命令之后新写的通知：收件人 → 按写入顺序的类别。 */
function written(space: AdminTestStack, before: number): Record<string, string[]> {
  const byUser: Record<string, string[]> = {};
  for (const notice of space.state.notifications.slice(before)) (byUser[notice.userId] ??= []).push(notice.kind);
  return byUser;
}
/** 一个审批阶段（多级审批的用例直接写进策略，不经 `policy` 命令，免得多出主干保护变更通知）。 */
const stage = (id: string, reviewers: string[], after: string[] = []) => ({
  id,
  name: id,
  minimum: 1,
  reviewers,
  after
});

describe('三类通知：被请求审核、被请求合并、有新版本（ADMIN-US-262 步骤三，契约 C07）', () => {
  it('AC#1 送审之后，此刻能批准的成员（有效、持有审核权、不是作者）各收到 1 条被请求审核，带变更请求标识与这一刻的合并预览；送审人、编辑者与只读成员没有，也没有给订阅者的通用通知', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    const before = space.state.notifications.length;
    await submit(space, jia, 'jia');
    expect(written(space, before)).toEqual({
      admin: ['review-requested'],
      yi: ['review-requested'],
      geng: ['review-requested'],
      bing: ['review-requested']
    });
    const pr = space.state.prs['jia-cr'];
    expect(space.state.notifications.slice(before)).toEqual(
      ['admin', 'yi', 'geng', 'bing'].map(userId =>
        expect.objectContaining({
          userId,
          prId: 'jia-cr',
          threadId: null,
          candidateId: pr.candidateId,
          read: false,
          details: {}
        })
      )
    );
    // 收件人经读取的参照模型只读到本人的那一条
    expect((await space.summary(yi)).notifications.filter(notice => notice.prId === 'jia-cr')).toEqual([
      expect.objectContaining({ kind: 'review-requested', userId: yi.id })
    ]);
  });

  it('多级审批：只通知在没有前置的阶段合格的成员，只在后续阶段合格的审核者送审时不收到', async () => {
    const space = create();
    const start = await started(space);
    space.state.policy = { version: 2, stages: [stage('first', [yi.id]), stage('second', [geng.id], ['first'])] };
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    const before = space.state.notifications.length;
    await submit(space, jia, 'jia');
    expect(written(space, before)).toEqual({ yi: ['review-requested'] });
  });

  it('AC#4 无需审核时请求合并：有效且持有合并权的成员各收到 1 条被请求合并，不含送审人；有合并权的其他成员重新打开时操作者与作者都不收被请求合并，作者照旧收订阅的通用通知', async () => {
    const space = create();
    const start = await started(space);
    space.state.policy = { version: 2, stages: [] };
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    let before = space.state.notifications.length;
    await submit(space, jia, 'jia');
    expect(written(space, before)).toEqual({ admin: ['merge-requested'], bing: ['merge-requested'] });
    // 有合并权的送审人自己不收
    await branch(space, bing, 'bing', [{ ...start, e: category('键盘') }]);
    before = space.state.notifications.length;
    await submit(space, bing, 'bing');
    expect(written(space, before)).toEqual({ admin: ['merge-requested'] });
    // 丙关闭甲的那一条再重新打开：被请求合并只给管理员；甲是订阅者，收通用通知
    const revision = space.state.prs['jia-cr'].revision;
    await act(space, { type: 'pr_state', prId: 'jia-cr', status: 'closed', expectedRevision: revision }, bing);
    before = space.state.notifications.length;
    await act(space, { type: 'pr_state', prId: 'jia-cr', status: 'review', expectedRevision: revision + 1 }, bing);
    expect(written(space, before)).toEqual({ admin: ['merge-requested'], jia: ['change-request'] });
  });

  it('AC#5 审核期间再次推送：此前批准或退回修改过的审核者各收到 1 条有新版本（指向新生成的预览），不再收到被请求审核；推送者与没审核过的成员没有', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await submit(space, jia, 'jia');
    await review(space, 'jia-cr', yi);
    await review(space, 'jia-cr', geng, 'request_changes');
    const before = space.state.notifications.length;
    await push(space, jia, 'jia', { ...start, d: category('显示器', '27 寸') });
    expect(written(space, before)).toEqual({ yi: ['new-version'], geng: ['new-version'] });
    const fresh = space.state.prs['jia-cr'].candidateId;
    expect(space.state.notifications.slice(before).every(n => n.prId === 'jia-cr' && n.candidateId === fresh)).toBe(
      true
    );
    // 没有审核中的变更请求时推送不写通知
    await branch(space, ding, 'ding', [{ ...start, e: category('键盘') }]);
    const quiet = space.state.notifications.length;
    await push(space, ding, 'ding', { ...start, e: category('键盘', '机械') });
    expect(space.state.notifications).toHaveLength(quiet);
  });

  it('同一事件对同一人只写一条：订阅了的审核者送审时只收被请求审核，不再收订阅者的通用通知，其余订阅者照旧收通用通知；撤回之后重新打开同样；刷新合并预览不写通知', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await act(space, { type: 'pr', id: 'draft', taskId: 'jia', title: '草稿', description: '', target: 'shared' }, jia);
    for (const who of [yi, viewer]) await act(space, { type: 'subscribe', prId: 'draft', subscribed: true }, who);
    const expected = {
      admin: ['review-requested'],
      yi: ['review-requested'],
      geng: ['review-requested'],
      bing: ['review-requested'],
      viewer: ['change-request']
    };
    let before = space.state.notifications.length;
    await submit(space, jia, 'jia', { id: 'draft' });
    expect(written(space, before)).toEqual(expected);
    const revision = space.state.prs['draft'].revision;
    await act(space, { type: 'pr_state', prId: 'draft', status: 'closed', expectedRevision: revision }, jia);
    before = space.state.notifications.length;
    await act(space, { type: 'pr_state', prId: 'draft', status: 'review', expectedRevision: revision + 1 }, jia);
    expect(written(space, before)).toEqual(expected);
    before = space.state.notifications.length;
    await regenerate(space, 'draft', jia);
    expect(space.state.notifications).toHaveLength(before);
  });
});

/** 主干保护改为无需审核（零个审批阶段）：直接写进策略，不经 `policy` 命令，免得多出通知与审计。 */
function noReview(space: AdminTestStack): void {
  space.state.policy = { version: space.state.policy.version + 1, stages: [] };
}
/** 一键合并到主干（ADMIN-US-262 步骤四）：标题缺省「合并 〈分支〉」，分支头缺省取此刻的云端分支头，`overrides` 覆盖其中的字段。 */
function mergeBranch(
  space: AdminTestStack,
  who: Identity,
  taskId: string,
  overrides: Record<string, unknown> = {},
  operationId = `operation-${++serial}`
) {
  return space.run(
    who,
    {
      operationId,
      type: 'merge_branch',
      taskId,
      title: `合并 ${taskId}`,
      description: '',
      expectedSource: space.state.tasks[taskId]?.head ?? 'missing',
      ...overrides
    } as Command,
    env()
  );
}
/** 一键合并被拒之后要原样的全部状态：变更请求、合并预览、分支、主干头、修订号、通知与审计。 */
const untouched = (space: AdminTestStack) =>
  structuredClone({
    prs: space.state.prs,
    candidates: space.state.candidates,
    tasks: space.state.tasks,
    head: space.state.head,
    revision: space.state.revision,
    notifications: space.state.notifications.length,
    audit: space.state.audit.length
  });
/** 拒绝时的错误（码与详情）。 */
async function refusal(work: () => unknown): Promise<CollaborationError> {
  try {
    await work();
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('一键合并到主干 merge_branch（ADMIN-US-262 步骤四，契约 C12「主干保护与一键合并」）', () => {
  it('AC#10 无需审核时合并者对自己已推送的分支一键合并：一条命令建出变更请求、生成合并预览并写主干；主干只多出 1 个单父版本（父是事务内读到的主干头，说明「Merge 〈标题〉」，作者是合并人），他人先合并的版本保留；变更请求已合并、作者是我；审计写明策略修订号、合并人与新主干头，按变更请求能筛出它；不写任何通知；分支随之是终态', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, bing, 'tiaojia', [{ ...start, d: category('显示器') }]);
    // 主干在「调价」的起点之后多了 1 个他人版本，与它没有同字段冲突
    await land(space, jia, 'other', [{ ...start, e: category('键盘') }]);
    noReview(space);
    const before = space.state.head;
    const notices = space.state.notifications.length;
    const result = await mergeBranch(space, bing, 'tiaojia', { title: '调价', description: '按季度调整' });
    const prId = String(result['prId']);
    expect(result).toMatchObject({
      prId,
      taskId: 'tiaojia',
      head: space.state.head,
      source: space.state.tasks['tiaojia'].head,
      policy: { version: space.state.policy.version }
    });
    expect(await space.commit(admin, space.state.head)).toMatchObject({
      kind: 'normal',
      parentIds: [before],
      authorId: bing.id,
      message: 'Merge 调价'
    });
    expect((await space.records(admin)).records).toEqual(
      expect.objectContaining({ d: category('显示器'), e: category('键盘'), c: start['c'] })
    );
    expect(space.state.prs[prId]).toMatchObject({
      taskId: 'tiaojia',
      authorId: bing.id,
      title: '调价',
      description: '按季度调整',
      status: 'merged',
      candidateId: result['candidateId']
    });
    expect(space.state.candidates[String(result['candidateId'])]).toMatchObject({ actorId: bing.id, conflicts: [] });
    expect(space.state.audit.at(-1)).toMatchObject({
      action: 'merge_branch',
      actorId: bing.id,
      // 平台随回执存的结果里主干保护只有修订号，审批阶段的全文在审计里
      details: { result: { head: space.state.head, policy: { version: space.state.policy.version, stages: [] } } }
    });
    expect(auditPage(space.state, admin, { prId }).events.map(event => event.action)).toEqual(['merge_branch']);
    expect(space.state.notifications).toHaveLength(notices);
    // 来源分支是终态：再推送与送审都被拒
    expect(await codeOf(() => push(space, bing, 'tiaojia', { ...start, d: category('显示器', '27 寸') }))).toBe(
      'state'
    );
    expect(await codeOf(() => submit(space, bing, 'tiaojia'))).toBe('state');
  });

  it('AC#12 绕过界面：没有合并权的编辑者对自己的分支、合并者对别人的分支、审核者与只读成员都以 forbidden 被拒，主干、分支与变更请求都不变', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, jia, 'jia', [{ ...start, d: category('显示器') }]);
    await branch(space, bing, 'bing', [{ ...start, e: category('键盘') }]);
    noReview(space);
    const before = untouched(space);
    for (const [who, taskId] of [
      [jia, 'jia'],
      [admin, 'bing'],
      [yi, 'jia'],
      [viewer, 'jia']
    ] as const)
      expect(await codeOf(() => mergeBranch(space, who, taskId)), `${who.id} → ${taskId}`).toBe('forbidden');
    expect(untouched(space)).toEqual(before);
  });

  it('AC#11 其余裁决逐条整笔拒绝、什么都不变：主干保护需要审核（state）、分支头已不是对话框里写明的（stale）、没有已推送的版本（empty）、分支上的修改已全在主干上（empty）、已有进行中的变更请求（exists）、分支已合并（state）', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, bing, 'reviewed', [{ ...start, d: category('显示器') }]);
    let before = untouched(space);
    expect(await codeOf(() => mergeBranch(space, bing, 'reviewed'))).toBe('state');
    expect(untouched(space)).toEqual(before);
    // 分支新增的记录随后由别人以同样的取值合并进了主干：合并预览没有改动
    await branch(space, bing, 'same', [{ ...start, z: category('音箱') }]);
    await land(space, jia, 'z-main', [{ ...start, z: category('音箱') }]);
    noReview(space);
    await branch(space, bing, 'blank', []);
    before = untouched(space);
    expect(await codeOf(() => mergeBranch(space, bing, 'reviewed', { expectedSource: 'older' }))).toBe('stale');
    expect(await codeOf(() => mergeBranch(space, bing, 'blank'))).toBe('empty');
    expect(await codeOf(() => mergeBranch(space, bing, 'same'))).toBe('empty');
    expect(untouched(space)).toEqual(before);
    // 已有进行中的变更请求：审核中、升级前的草稿
    await submit(space, bing, 'reviewed');
    await branch(space, bing, 'drafted', [{ ...start, f: category('鼠标') }]);
    await act(
      space,
      { type: 'pr', id: 'old-draft', taskId: 'drafted', title: '草稿', description: '', target: 'shared' },
      bing
    );
    before = untouched(space);
    expect(await codeOf(() => mergeBranch(space, bing, 'reviewed'))).toBe('exists');
    expect(await codeOf(() => mergeBranch(space, bing, 'drafted'))).toBe('exists');
    expect(untouched(space)).toEqual(before);
    // 分支已合并：终态
    await branch(space, bing, 'done', [{ ...start, g: category('音箱') }]);
    await mergeBranch(space, bing, 'done');
    before = untouched(space);
    expect(
      await codeOf(() => mergeBranch(space, bing, 'done', { expectedSource: space.state.tasks['done'].head }))
    ).toBe('state');
    expect(untouched(space)).toEqual(before);
  });

  it('AC#11 与主干有同字段冲突、或合并之后检查不通过时整笔拒绝：分支、主干与变更请求列表都不变；冲突的详情写明记录、实体、记录显示名与字段（至多 100 处，另给总数），检查的详情逐条给出', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, bing, 'clash', [{ ...start, c: category('电脑', '丙的说明') }]);
    await branch(space, bing, 'twin', [{ ...start, t: category('电脑') }]);
    await land(space, jia, 'jia', [{ ...start, c: category('电脑', '甲的说明') }]);
    noReview(space);
    const before = untouched(space);
    const clash = await refusal(() => mergeBranch(space, bing, 'clash'));
    expect(clash.code).toBe('conflict');
    expect(clash.details).toEqual({
      conflictCount: 1,
      conflicts: [{ recordId: 'c', field: 'description', entity: 'AssetCategory', title: '电脑' }]
    });
    const twin = await refusal(() => mergeBranch(space, bing, 'twin'));
    expect(twin.code).toBe('checks');
    expect(twin.details['checks']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recordId: 't', field: 'name', entity: 'AssetCategory', title: '电脑' })
      ])
    );
    expect(untouched(space)).toEqual(before);
  });

  it('冲突超过 100 处时详情只带前 100 处，总数照实写', async () => {
    const space = create();
    const names = Array.from({ length: 101 }, (_, index) => `r${index}`);
    const base: Records = Object.fromEntries(names.map(id => [id, category(`分类 ${id}`, '原说明')]));
    await land(space, admin, 'seed', [base]);
    const edit = (text: string) => Object.fromEntries(names.map(id => [id, category(`分类 ${id}`, text)])) as Records;
    await branch(space, bing, 'many', [edit('丙的说明')]);
    await land(space, jia, 'mine', [edit('甲的说明')]);
    noReview(space);
    const error = await refusal(() => mergeBranch(space, bing, 'many'));
    expect(error.code).toBe('conflict');
    expect(error.details['conflictCount']).toBe(101);
    expect(error.details['conflicts']).toHaveLength(100);
  });

  it('AC#12 幂等：同一幂等键连发两次只产生 1 个主干版本与 1 条变更请求，第二次返回原回执；同一幂等键配不同的分支或分支头被 idempotency 拒绝', async () => {
    const space = create();
    const start = await started(space);
    await branch(space, bing, 'once', [{ ...start, d: category('显示器') }]);
    await branch(space, bing, 'else', [{ ...start, e: category('键盘') }]);
    noReview(space);
    const source = space.state.tasks['once'].head;
    const first = await mergeBranch(space, bing, 'once', {}, 'merge-key');
    const head = space.state.head;
    const prs = Object.keys(space.state.prs).length;
    expect(await mergeBranch(space, bing, 'once', { expectedSource: source }, 'merge-key')).toEqual(first);
    expect(space.state.head).toBe(head);
    expect(Object.keys(space.state.prs)).toHaveLength(prs);
    for (const changed of [
      { taskId: 'else', expectedSource: space.state.tasks['else'].head },
      { expectedSource: 'other' }
    ])
      expect(
        await codeOf(() =>
          mergeBranch(space, bing, 'once', { ...{ expectedSource: source }, ...changed }, 'merge-key')
        ),
        JSON.stringify(changed)
      ).toBe('idempotency');
  });

  it('命令解析与预读：merge_branch 只接受分支、标题、说明与分支头，不接受变更请求标识与目标分支，标题为空被拒；没有合并权与主干保护需要审核时在预读之前就以同样的错误拒绝，通过时声明三方输入', async () => {
    const valid = {
      operationId: 'op',
      type: 'merge_branch',
      taskId: 't',
      title: '调价',
      description: '',
      expectedSource: 'h'
    };
    expect(parseTeamCommand(valid)).toEqual(valid);
    for (const extra of [{ id: 'pr' }, { target: 'shared' }, { title: '  ' }, { expectedSource: undefined }])
      expect(() => parseTeamCommand({ ...valid, ...extra }), JSON.stringify(extra)).toThrow();
    const space = create();
    const start = await started(space);
    // 甲、丙的分支都与主干有同字段冲突：读了三方输入才算得出 conflict，先报出别的错误就是在那之前拒绝的
    await branch(space, jia, 'jia', [{ ...start, c: category('电脑', '甲的说明') }]);
    await branch(space, bing, 'bing', [{ ...start, c: category('电脑', '丙的说明') }]);
    await branch(space, bing, 'clean', [{ ...start, e: category('键盘') }]);
    const target = await land(space, ding, 'ding', [{ ...start, c: category('电脑', '丁的说明') }]);
    const before = untouched(space);
    expect(await codeOf(() => mergeBranch(space, bing, 'bing'))).toBe('state');
    expect(untouched(space)).toEqual(before);
    noReview(space);
    expect(await codeOf(() => mergeBranch(space, jia, 'jia'))).toBe('forbidden');
    expect(await codeOf(() => mergeBranch(space, bing, 'bing'))).toBe('conflict');
    expect(untouched(space)).toEqual(before);
    const { base, head: source } = space.state.tasks['clean'];
    const result = await mergeBranch(space, bing, 'clean');
    expect(space.state.candidates[String(result['candidateId'])]).toMatchObject({
      base,
      source,
      target,
      resolutions: [],
      conflicts: []
    });
  });
});
