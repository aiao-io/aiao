import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { conditionRefusals, detailConditions, firstUnmet, type ConditionKey } from '../merge-conditions.js';
import { CollaborationError, type Command, type DataRow, type Identity, type Records } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import type { TeamCommand } from '../team-commands/families.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { reviewRevision, teamGuards } from './team-rules.js';

/**
 * 合并条件清单与服务端拒绝码的矩阵（ADMIN-US-263 AC#2，步骤一）：用读到的团队页与变更请求详情算出合并条件，第一项未满足的条件
 * 就是服务端拒绝这次合并的原因（码与说法都相同），被拒之后主干、变更请求与审核记录都不变；另核对请求与现值的两处核对（命令指的
 * 是当前预览、来源与目标是浏览器看到的版本）仍在今天的位置，不随条件列表挪动。
 *
 * @remarks
 * 读到的数据取读取的参照模型（`reference.testing.ts`，形状同 `reader.ts` 的读取），按读取的形状拼出条件的入参，不经 `mergeGuards()`
 * 的局部状态。比对的是共用规则、两边的入参拼装（拦截项所在的变更请求与位置）与服务端的拒绝；参照模型的拦截项与来源链过长用的是
 * 服务端同一个 `branchBlocking()` 与 `lineageOf()`、同一份内存状态，所以浏览器 `reader.ts` 自己的拦截项推导不在比对之内——清单在
 * 交付阶段第 3 步接上 `reader.ts` 时另做那一条。
 */
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
/** 编辑者甲：分支所有者。 */
const jia = person('jia');
/** 编辑者丁：另一条分支的所有者。 */
const ding = person('ding');
/** 审核者乙。 */
const yi = person('yi');
/** 合并者丙。 */
const bing = person('bing');

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 3),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});
const act = (space: AdminTestStack, command: Record<string, unknown>, actor: Identity) =>
  space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, env());
/** 拒绝时的错误；没有拒绝时报错。 */
async function refusal(work: () => unknown): Promise<CollaborationError> {
  try {
    await work();
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

/** 新工作台（主干保护默认需要审核，1 人批准）：甲、丁是编辑者，乙是审核者，丙是合并者。 */
function create(): AdminTestStack {
  const space = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const roles: [Identity, RoleId][] = [
    [jia, 'editor'],
    [ding, 'editor'],
    [yi, 'reviewer'],
    [bing, 'merger']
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

/** 作者在此刻的主干头上建分支并推送一个版本，`after` 是这个版本之后的整份记录。 */
async function branch(space: AdminTestStack, author: Identity, id: string, after: Records) {
  const base = space.state.head;
  await act(space, { type: 'task', id, name: id, expectedHead: base }, author);
  const commit = taskCommit({
    id: `${id}-1`,
    parent: base,
    authorId: author.id,
    message: id,
    changes: diffAssets(await content(space, base), after)
  });
  await act(space, { type: 'upload', register: null, taskId: id, expectedHead: base, commits: [commit] }, author);
}
/** 作者送审分支：变更请求标识缺省取 `<分支>-cr`。 */
const submit = (space: AdminTestStack, author: Identity, taskId: string, id = `${taskId}-cr`) =>
  act(
    space,
    {
      type: 'submit',
      id,
      taskId,
      title: `调整 ${taskId}`,
      description: '',
      expectedSource: space.state.tasks[taskId].head
    },
    author
  );
/** 审核结论：针对当前的合并预览批准或退回修改。 */
const review = (space: AdminTestStack, prId: string, decision: 'approve' | 'request_changes') =>
  act(
    space,
    {
      type: 'review',
      prId,
      candidateId: space.state.prs[prId].candidateId,
      expectedSource: space.state.tasks[space.state.prs[prId].taskId].head,
      decision,
      reason: decision === 'approve' ? '' : '价格要再核对',
      expectedRevision: reviewRevision(space.state, prId, yi.id)
    },
    yi
  );
/** 合并请求里可以另给的几项：合并预览，以及浏览器看到的来源与目标。 */
type MergeRequest = Partial<Record<'candidateId' | 'expectedSource' | 'expectedTarget', string>>;
/**
 * 按 `request` 合并的命令：合并预览缺省为当前的那份，来源与目标缺省取这份预览记下的——都缺省时被拒只因为合并条件。
 */
function mergeCommand(space: AdminTestStack, prId: string, request: MergeRequest = {}) {
  const candidate = space.state.candidates[request.candidateId ?? space.state.prs[prId].candidateId!];
  return {
    type: 'merge',
    prId,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target,
    ...request
  };
}
/** 丙按 `request` 合并（见 {@link mergeCommand}）。 */
const merge = (space: AdminTestStack, prId: string, request: MergeRequest = {}) =>
  act(space, mergeCommand(space, prId, request), bing);
/** 一条分支从建出到合并进主干：送审、乙批准、丙合并。 */
async function land(space: AdminTestStack, author: Identity, id: string, after: Records) {
  await branch(space, author, id, after);
  await submit(space, author, id);
  await review(space, `${id}-cr`, 'approve');
  await merge(space, `${id}-cr`);
}
/** 主干起步：一次合并写下分类 c（带说明），返回这一刻的记录。 */
async function started(space: AdminTestStack): Promise<Records> {
  const start: Records = { c: category('电脑', '原说明') };
  await land(space, admin, 'early', start);
  return start;
}

/**
 * 按读取的形状算出的合并条件：团队页的策略、成员、主干头、来源分支头与数据模式版本，变更请求详情的合并预览摘要、审核记录与
 * 治理状态（拦截项、所在的变更请求、来源链是否过长）。数据取读取的参照模型，它的治理状态由服务端的 `branchBlocking()` 推导（见文件头）。
 * 入参的拼装就是变更请求页清单用的那一份（`detailConditions()`，ADMIN-US-263 步骤三）；改动数取存下的合并预览（浏览器按读到的内容推导）。
 */
async function browserConditions(space: AdminTestStack, prId: string) {
  const summary = await space.summary(admin);
  const pr = summary.prs.find(item => item.id === prId)!;
  const task = summary.tasks.find(item => item.id === pr.taskId)!;
  const governance = summary.governance.find(item => item.prId === prId)!;
  return detailConditions({
    pr,
    detail: { candidates: summary.candidates, reviews: summary.reviews.filter(item => item.prId === prId), governance },
    changeCount: pr.candidateId === null ? null : space.state.candidates[pr.candidateId].changes.length,
    now: {
      source: task.head,
      target: summary.head,
      policyVersion: summary.policy.version,
      schemaVersion: summary.schemaVersion
    },
    policy: summary.policy,
    members: summary.members
  });
}
/** 被拒之后要原样的状态：主干头、变更请求与审核记录。 */
const untouched = (space: AdminTestStack) =>
  structuredClone({ head: space.state.head, prs: space.state.prs, reviews: space.state.reviews });
/** 丙按 `request` 绕过界面直接合并被服务端拒绝：交回拒绝码、说法与详情，并核对主干、变更请求与审核记录不变。 */
async function refusedWith(space: AdminTestStack, prId: string, request: MergeRequest = {}) {
  const before = untouched(space);
  const error = await refusal(() => merge(space, prId, request));
  expect(untouched(space)).toEqual(before);
  return { code: error.code, message: error.message, details: error.details };
}
/**
 * 清单上第一项未满足的条件是 `key`，丙绕过界面直接合并（按 `request`，缺省为当前的合并预览）被服务端拒绝：拒绝码与说法就是这一项的，
 * 主干、变更请求与审核记录不变。
 */
async function refusedAt(space: AdminTestStack, prId: string, key: ConditionKey, request: MergeRequest = {}) {
  expect(firstUnmet(await browserConditions(space, prId))?.key).toBe(key);
  const { code, message } = await refusedWith(space, prId, request);
  expect({ code, message }).toEqual(conditionRefusals[key]);
}
/** 请求里的来源或目标不是合并预览记下的那个：以「版本已变化」拒绝，详情是合并预览记下的值（`access.ts` 的 `expected()`）。 */
const outdated = (current: string) => ({ code: 'stale', message: '版本已变化，请刷新后重试', details: { current } });
/** 某一项条件未满足时服务端的拒绝：码与说法取 `conditionRefusals`，详情另给。 */
const refused = (key: ConditionKey, details: Record<string, unknown> = {}) => ({ ...conditionRefusals[key], details });
/** 甲从分支 `from` 起逐层另存 `depth` 层（第 i 层是 `level-i`），交回最深的一层。 */
async function forkChain(space: AdminTestStack, from: string, depth: number): Promise<string> {
  let origin = from;
  for (let level = 1; level <= depth; level++) {
    const head = space.state.tasks[origin].head;
    const before = await content(space, head);
    const id = `level-${level}`;
    const commit = taskCommit({
      id: `${id}-1`,
      parent: head,
      authorId: jia.id,
      message: id,
      changes: diffAssets(before, { ...before, [id]: category(`第 ${level} 层`) })
    });
    await act(space, { type: 'fork', id, name: id, taskId: origin, expectedHead: head, commits: [commit] }, jia);
    origin = id;
  }
  return origin;
}
/** 甲撤回变更请求（撤回让合并预览过期）。 */
const withdraw = (space: AdminTestStack, prId: string) =>
  act(space, { type: 'pr_state', prId, status: 'closed', expectedRevision: space.state.prs[prId].revision }, jia);
/** 乙在变更请求的当前合并预览上发起一条必须处理的讨论 `threadId`。 */
const requireThread = (space: AdminTestStack, prId: string, threadId: string) =>
  act(
    space,
    {
      type: 'thread',
      id: threadId,
      prId,
      candidateId: space.state.prs[prId].candidateId,
      recordId: null,
      field: null,
      body: '采购价要附上报价单',
      required: true,
      mentions: []
    },
    yi
  );

describe('合并条件清单与服务端拒绝码一一对应（ADMIN-US-263 步骤一）', () => {
  it('每种状态下第一项未满足的条件与服务端拒绝码一一对应（ADMIN-US-263 AC#2）', async () => {
    const space = create();
    const start = await started(space);

    // 变更请求不在审核中：甲撤回（撤回让预览过期，请求里带撤回前的那份）
    await branch(space, jia, 'closed', { ...start, a: category('打印机') });
    await submit(space, jia, 'closed');
    const withdrawn = space.state.prs['closed-cr'].candidateId!;
    await withdraw(space, 'closed-cr');
    await refusedAt(space, 'closed-cr', 'status', { candidateId: withdrawn });

    // 合并预览不是当前的：送审之后主干上又合并了丁的一个版本
    await branch(space, jia, 'stale', { ...start, s: category('扫描仪') });
    await submit(space, jia, 'stale');
    await land(space, ding, 'ahead', { ...start, k: category('键盘') });
    await refusedAt(space, 'stale-cr', 'preview');

    // 1 处未解决的冲突：甲与先合并的丁改了同一个字段
    const main = await content(space, space.state.head);
    await branch(space, jia, 'clash', { ...main, c: category('电脑', '甲的说明') });
    await land(space, ding, 'first', { ...main, c: category('电脑', '丁的说明') });
    await submit(space, jia, 'clash');
    await refusedAt(space, 'clash-cr', 'conflicts');

    // 1 项检查未通过：甲新建的分类与主干上后来的一条同名
    const later = await content(space, space.state.head);
    await branch(space, jia, 'dup', { ...later, m: category('显示器') });
    await land(space, ding, 'same-name', { ...later, n: category('显示器') });
    await submit(space, jia, 'dup');
    await refusedAt(space, 'dup-cr', 'checks');

    // 合并预览没有改动：甲的修改丁已经原样合并进主干
    const now = await content(space, space.state.head);
    await branch(space, jia, 'empty', { ...now, e: category('耳机') });
    await land(space, ding, 'copy', { ...now, e: category('耳机') });
    await submit(space, jia, 'empty');
    await refusedAt(space, 'empty-cr', 'changes');

    // 来源链超过 100 层
    await branch(space, jia, 'root', { ...now, r: category('路由器') });
    const deepest = await forkChain(space, 'root', 101);
    await submit(space, jia, deepest);
    await refusedAt(space, `${deepest}-cr`, 'lineage');

    // 1 条未解除的退回修改与 1 条未解决的必须处理的讨论 → 退回修改撤销之后只剩讨论 → 讨论解决之后只差 1 人批准 → 批准之后合并成功
    await branch(space, jia, 'gate', { ...(await content(space, space.state.head)), g: category('投影仪') });
    await submit(space, jia, 'gate');
    await review(space, 'gate-cr', 'request_changes');
    await requireThread(space, 'gate-cr', 't-gate');
    await refusedAt(space, 'gate-cr', 'blockers');
    await act(
      space,
      {
        type: 'dismiss',
        prId: 'gate-cr',
        reviewerId: yi.id,
        reason: '已当面确认价格',
        expectedRevision: reviewRevision(space.state, 'gate-cr', yi.id)
      },
      admin
    );
    await refusedAt(space, 'gate-cr', 'threads');
    await act(
      space,
      {
        type: 'resolve_thread',
        threadId: 't-gate',
        resolved: true,
        expectedRevision: space.state.threads['t-gate'].revision
      },
      yi
    );
    await refusedAt(space, 'gate-cr', 'stages');
    await review(space, 'gate-cr', 'approve');
    expect(firstUnmet(await browserConditions(space, 'gate-cr'))).toBeUndefined();
    await expect(merge(space, 'gate-cr')).resolves.toMatchObject({ prId: 'gate-cr' });
    expect(space.state.prs['gate-cr'].status).toBe('merged');
  });

  it('请求与现值的核对留在原来的位置：命令指的不是当前预览排在预览之后、冲突之前，来源与目标不符排在检查之后、改动与批准之前（ADMIN-US-263 步骤一，不改行为）', async () => {
    const space = create();
    const start = await started(space);
    const wrong = 'not-the-head';

    // 变更请求已撤回、请求里的来源也不对：仍是不在可合并状态
    await branch(space, jia, 'closed', { ...start, a: category('打印机') });
    await submit(space, jia, 'closed');
    const withdrawn = space.state.prs['closed-cr'].candidateId!;
    await withdraw(space, 'closed-cr');
    expect(await refusedWith(space, 'closed-cr', { candidateId: withdrawn, expectedSource: wrong })).toEqual(
      refused('status')
    );

    // 合并预览已过期、请求里的来源也不对：仍是预览已过期
    await branch(space, jia, 'stale', { ...start, s: category('扫描仪') });
    await submit(space, jia, 'stale');
    await land(space, ding, 'ahead', { ...start, k: category('键盘') });
    expect(await refusedWith(space, 'stale-cr', { expectedSource: wrong })).toEqual(refused('preview'));

    // 当前预览有冲突、请求里的来源不对：报冲突；请求里带的是上一份预览：报预览已过期，不报冲突
    const main = await content(space, space.state.head);
    await branch(space, jia, 'clash', { ...main, c: category('电脑', '甲的说明') });
    await land(space, ding, 'first', { ...main, c: category('电脑', '丁的说明') });
    await submit(space, jia, 'clash');
    expect(await refusedWith(space, 'clash-cr', { expectedSource: wrong })).toEqual(refused('conflicts'));
    const older = space.state.prs['clash-cr'].candidateId!;
    await act(
      space,
      { type: 'candidate', prId: 'clash-cr', expectedRevision: space.state.prs['clash-cr'].revision, resolutions: [] },
      jia
    );
    expect(space.state.prs['clash-cr'].candidateId).not.toBe(older);
    expect(firstUnmet(await browserConditions(space, 'clash-cr'))?.key).toBe('conflicts');
    expect(await refusedWith(space, 'clash-cr', { candidateId: older })).toEqual(refused('preview'));
    // 合并的加载只读命令指明的那份预览，经命令时当前预览不在手里、按没有预览拒绝；守卫在整份状态上判（`teamGuards()`）时当前预览
    // 在手里，核对命令指的就是它仍排在冲突之前
    const planned = await refusal(() =>
      teamGuards(
        space.state,
        bing,
        { operationId: 'pre-check', ...mergeCommand(space, 'clash-cr', { candidateId: older }) } as TeamCommand,
        {}
      )
    );
    expect({ code: planned.code, message: planned.message, details: planned.details }).toEqual(refused('preview'));

    // 检查未通过、请求里的目标不对：报检查未通过，详情是检查问题
    const later = await content(space, space.state.head);
    await branch(space, jia, 'dup', { ...later, m: category('显示器') });
    await land(space, ding, 'same-name', { ...later, n: category('显示器') });
    await submit(space, jia, 'dup');
    const { checks } = space.state.candidates[space.state.prs['dup-cr'].candidateId!];
    expect(await refusedWith(space, 'dup-cr', { expectedTarget: wrong })).toEqual(refused('checks', { checks }));

    // 预览没有改动、请求里的来源或目标不对：报版本已变化，先于没有改动
    const now = await content(space, space.state.head);
    await branch(space, jia, 'empty', { ...now, e: category('耳机') });
    await land(space, ding, 'copy', { ...now, e: category('耳机') });
    await submit(space, jia, 'empty');
    const empty = space.state.candidates[space.state.prs['empty-cr'].candidateId!];
    expect(firstUnmet(await browserConditions(space, 'empty-cr'))?.key).toBe('changes');
    expect(await refusedWith(space, 'empty-cr', { expectedSource: wrong })).toEqual(outdated(empty.source));
    expect(await refusedWith(space, 'empty-cr', { expectedTarget: wrong })).toEqual(outdated(empty.target));

    // 只差 1 人批准、请求里的来源不对：报版本已变化，先于缺批准
    await branch(space, jia, 'unapproved', { ...(await content(space, space.state.head)), u: category('音箱') });
    await submit(space, jia, 'unapproved');
    const unapproved = space.state.candidates[space.state.prs['unapproved-cr'].candidateId!];
    expect(firstUnmet(await browserConditions(space, 'unapproved-cr'))?.key).toBe('stages');
    expect(await refusedWith(space, 'unapproved-cr', { expectedSource: wrong })).toEqual(outdated(unapproved.source));
  });

  it('拦截项在同一分支的另一条或来源链上：清单写明位置，服务端同样以退回修改拒绝、详情指向同一条变更请求（ADMIN-US-263 AC#2）', async () => {
    const space = create();
    const start = await started(space);
    // 甲的分支上第一条变更请求被乙退回修改、并有一条必须处理的讨论；甲撤回它，在同一条分支上再送审一条
    await branch(space, jia, 'tiaojia', { ...start, d: category('显示器') });
    await submit(space, jia, 'tiaojia');
    await review(space, 'tiaojia-cr', 'request_changes');
    await requireThread(space, 'tiaojia-cr', 't-a');
    await withdraw(space, 'tiaojia-cr');
    await submit(space, jia, 'tiaojia', 'tiaojia-again');
    const where = { prId: 'tiaojia-cr', title: '调整 tiaojia', taskId: 'tiaojia', branch: 'tiaojia' };
    const onFirst = { reviews: [{ ...where, reviewerId: yi.id }], threads: [{ ...where, threadId: 't-a' }] };

    const again = await browserConditions(space, 'tiaojia-again');
    expect(firstUnmet(again)).toEqual({
      key: 'blockers',
      state: 'unmet',
      params: { reviews: [{ reviewerId: yi.id, prId: 'tiaojia-cr', place: 'branch' }] }
    });
    expect(again.find(condition => condition.key === 'threads')?.params).toEqual({
      threads: [{ id: 't-a', prId: 'tiaojia-cr', place: 'branch' }]
    });
    expect(await refusedWith(space, 'tiaojia-again')).toEqual(refused('blockers', onFirst));

    // 甲把这条分支另存为新分支并送审：拦截项在来源链上
    const copy = await forkChain(space, 'tiaojia', 1);
    await submit(space, jia, copy);
    const forked = await browserConditions(space, `${copy}-cr`);
    expect(firstUnmet(forked)).toEqual({
      key: 'blockers',
      state: 'unmet',
      params: { reviews: [{ reviewerId: yi.id, prId: 'tiaojia-cr', place: 'origin' }] }
    });
    expect(forked.find(condition => condition.key === 'threads')?.params).toEqual({
      threads: [{ id: 't-a', prId: 'tiaojia-cr', place: 'origin' }]
    });
    expect(await refusedWith(space, `${copy}-cr`)).toEqual(refused('blockers', onFirst));
  });
});
