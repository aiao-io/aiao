import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type DataRow, type Identity, type Records } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { auditPage } from './reference.testing.js';
import { blockers, reviewRevision } from './team-rules.js';

/**
 * 退回修改与必须处理的讨论按分支延续（ADMIN-US-262 步骤五，AC#13，契约 C12「主干保护与一键合并」2026-12-03 拍板）：撤回或关闭变更请求
 * 不清除它们，仍生效的这两类拦下这条分支的一键合并（`merge_branch`）与其上任何一条变更请求的合并（`merge`），被拒时详情写明拦在哪条
 * 变更请求（标识与标题）的哪一项上；送审、再次推送与重新打开不受影响。分支还没合并的已关闭变更请求上同样可以撤销阻塞意见与解决讨论。
 *
 * 在内存里的整套服务端上走完整的命令流程：走平台的命令经平台的命令入口与常设扩展，其余命令由引擎执行。
 */
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
/** 管理员：撤销阻塞意见（manage 与 review），也是另一名有合并权的成员丙。 */
const admin = person('admin');
/** 合并者甲：分支所有者。 */
const jia = person('jia');
/** 审核者乙：退回修改与必须处理的讨论都是他的。 */
const yi = person('yi');
/** 审核者庚：另一名审核者。 */
const geng = person('geng');
/** 编辑者丁。 */
const ding = person('ding');

let serial = 0;
const env = () => ({
  now: Date.UTC(2026, 11, 3),
  id: () => `0193c4e0-0000-7000-8000-${String(++serial).padStart(12, '0')}`
});
const act = (space: AdminTestStack, command: Record<string, unknown>, actor: Identity) =>
  space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, env());
/** 拒绝时的错误（码、消息与详情）；没有拒绝时报错。 */
async function refusal(work: () => unknown): Promise<CollaborationError> {
  try {
    await work();
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const team = { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema };
/** 加上成员与保护级别：甲是合并者，乙、庚是审核者，丁是编辑者；`protection` 为无需审核时零个审批阶段（直接写进策略，免得多出通知与审计）。 */
function create(protection: 'none' | 'review'): AdminTestStack {
  const space = AdminTestStack.create(team, env());
  const roles: [Identity, RoleId][] = [
    [jia, 'merger'],
    [yi, 'reviewer'],
    [geng, 'reviewer'],
    [ding, 'editor']
  ];
  for (const [user, role] of roles)
    space.state.members[user.id] = { ...user, permissions: [...rolePresets[role]], generation: 1, active: true };
  if (protection === 'none') space.state.policy = { version: space.state.policy.version + 1, stages: [] };
  return space;
}
const category = (name: string): DataRow => ({ entity: 'AssetCategory', fields: { name } });
/** 甲在一条分支（缺省「调价」）上再推送一个版本，`records` 是这个版本之后的整份记录。 */
async function push(space: AdminTestStack, records: Records, taskId = 'tiaojia') {
  const head = space.state.tasks[taskId].head;
  const commit = taskCommit({
    id: `${taskId}-${++serial}`,
    parent: head,
    authorId: jia.id,
    message: '调价',
    changes: diffAssets((await space.commit(admin, head)).records, records)
  });
  return act(space, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] }, jia);
}
/** 甲在此刻的主干头上建一条分支（缺省「调价」）并推送一个版本，`records` 是这个版本之后的整份记录。 */
async function branch(space: AdminTestStack, records: Records, id = 'tiaojia', name = '调价') {
  await act(space, { type: 'task', id, name, expectedHead: space.state.head }, jia);
  await push(space, records, id);
}
/** 甲送审一条分支（缺省「调价」）：变更请求标识与标题由调用方给。 */
const submit = (space: AdminTestStack, id: string, title: string, taskId = 'tiaojia') =>
  act(
    space,
    {
      type: 'submit',
      id,
      taskId,
      title,
      description: '',
      expectedSource: space.state.tasks[taskId].head
    },
    jia
  );
/** 审核结论：针对当前的合并预览批准或退回修改。 */
const review = (space: AdminTestStack, prId: string, reviewer: Identity, decision: 'approve' | 'request_changes') =>
  act(
    space,
    {
      type: 'review',
      prId,
      candidateId: space.state.prs[prId].candidateId,
      expectedSource: space.state.tasks[space.state.prs[prId].taskId].head,
      decision,
      reason: decision === 'approve' ? '' : '价格要再核对',
      expectedRevision: reviewRevision(space.state, prId, reviewer.id)
    },
    reviewer
  );
/** 合并变更请求（按它当前的合并预览）。 */
function merge(space: AdminTestStack, prId: string, merger: Identity) {
  const candidate = space.state.candidates[space.state.prs[prId].candidateId!];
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
/** 甲一键合并一条分支（缺省「调价」）到主干。 */
const mergeBranch = (space: AdminTestStack, taskId = 'tiaojia') =>
  act(
    space,
    {
      type: 'merge_branch',
      taskId,
      title: space.state.tasks[taskId].name,
      description: '',
      expectedSource: space.state.tasks[taskId].head
    },
    jia
  );
/**
 * 甲把分支 `from` 另存为新分支 `id`（名称 `name`，同「需要处理」里分叉之后的「另存为新分支」与绕过界面的 `fork` 命令）：分叉点是它此刻的
 * 分支头，另存带上一个新版本，新增一条名为 `record` 的分类（记录标识就用新分支的标识）。
 */
async function forkBranch(space: AdminTestStack, from: string, id: string, name: string, record: string) {
  const head = space.state.tasks[from].head;
  const before = (await space.commit(admin, head)).records;
  const commit = taskCommit({
    id: `${id}-${++serial}`,
    parent: head,
    authorId: jia.id,
    message: name,
    changes: diffAssets(before, { ...before, [id]: category(record) })
  });
  return act(space, { type: 'fork', id, name, taskId: from, expectedHead: head, commits: [commit] }, jia);
}
/** 撤回（作者）或关闭变更请求。 */
const withdraw = (space: AdminTestStack, prId: string) =>
  act(space, { type: 'pr_state', prId, status: 'closed', expectedRevision: space.state.prs[prId].revision }, jia);
/** 处理讨论：标记已解决或重新打开。 */
const resolve = (space: AdminTestStack, threadId: string, who: Identity, resolved = true) =>
  act(
    space,
    { type: 'resolve_thread', threadId, resolved, expectedRevision: space.state.threads[threadId].revision },
    who
  );
/** 撤销阻塞意见：记在变更请求 `prId` 上、针对乙。 */
const dismiss = (space: AdminTestStack, prId: string, who: Identity, reason = '乙已转岗，由管理员代为处理') =>
  act(
    space,
    { type: 'dismiss', prId, reviewerId: yi.id, reason, expectedRevision: reviewRevision(space.state, prId, yi.id) },
    who
  );
/**
 * 甲的另一条分支先合并进主干，写了与「调价」同一条记录的同一个字段：从「调价」来的合并都有同字段冲突，要读三方输入才算得出来，先报出别的
 * 错误就是在那之前拒绝的。
 */
async function landConflict(space: AdminTestStack) {
  await branch(space, { d: category('投影仪') }, 'other', '换投影仪');
  await mergeBranch(space, 'other');
}
/** 最近一条走平台的命令给哪几条变更请求加了行锁。 */
const lockedPulls = (space: AdminTestStack) => [
  ...new Set(space.database.lockLog.at(-1)!.flatMap(({ lock, key }) => (lock === 'pull' ? [key] : [])))
];
/** 被拒之后要原样的全部状态：变更请求、合并预览、分支、主干头、审核记录、讨论、修订号与审计。 */
const untouched = (space: AdminTestStack) =>
  structuredClone({
    prs: space.state.prs,
    candidates: space.state.candidates,
    tasks: space.state.tasks,
    head: space.state.head,
    reviews: space.state.reviews,
    threads: space.state.threads,
    revision: space.state.revision,
    audit: space.state.audit.length
  });

/** AC#14 的前置：甲的分支「调价」上，变更请求 A 审核中，有审核者乙的退回修改与乙标为必须处理、未解决的讨论 t-a。 */
async function blockedA(protection: 'none' | 'review' = 'none'): Promise<AdminTestStack> {
  const space = create(protection);
  await branch(space, { d: category('显示器') });
  await submit(space, 'cr-a', '调价 A');
  await review(space, 'cr-a', yi, 'request_changes');
  await act(
    space,
    {
      type: 'thread',
      id: 't-a',
      prId: 'cr-a',
      candidateId: space.state.prs['cr-a'].candidateId,
      recordId: null,
      field: null,
      body: '采购价要附上报价单',
      required: true,
      mentions: []
    },
    yi
  );
  return space;
}
/** AC#13 的前置：同 {@link blockedA}，随后甲撤回 A。 */
async function withdrawnA(protection: 'none' | 'review' = 'none') {
  const space = await blockedA(protection);
  await withdraw(space, 'cr-a');
  return space;
}
/** 拦在 A 上的两项：乙的退回修改与讨论 t-a（被拒时详情的写法）。 */
const onA = {
  reviews: [{ prId: 'cr-a', title: '调价 A', reviewerId: 'yi' }],
  threads: [{ prId: 'cr-a', title: '调价 A', threadId: 't-a' }]
};

describe('撤回不清除：退回修改与必须处理的讨论按分支拦下一键合并与合并（ADMIN-US-262 步骤五，AC#13）', () => {
  it('AC#13 甲撤回 A 再一键合并：被拒（review），详情写明拦在 A（标识与标题）的退回修改与必须处理的讨论上；分支、主干与变更请求都不变；预读之前就以同样的错误拒绝', async () => {
    const space = await withdrawnA();
    expect(space.state.prs['cr-a'].status).toBe('closed');
    await landConflict(space);
    const before = untouched(space);
    const error = await refusal(() => mergeBranch(space));
    expect(error).toMatchObject({ code: 'review', message: '存在未解除的退回修改', details: onA });
    expect(untouched(space)).toEqual(before);
    // 两项都解除之后才走到三方合并：同一条分支这时报冲突
    await dismiss(space, 'cr-a', admin);
    await resolve(space, 't-a', jia);
    expect((await refusal(() => mergeBranch(space))).code).toBe('conflict');
  });

  it('AC#13 送审 B 照常成功、再次推送照常；丙合并 B 被拒（review，拦在 A 上）；乙在 B 上批准之后只剩讨论（thread）；甲在已关闭的 A 上解决讨论之后丙合并成功', async () => {
    const space = await withdrawnA();
    await expect(submit(space, 'cr-b', '调价 B')).resolves.toMatchObject({ prId: 'cr-b' });
    expect(space.state.prs['cr-b'].status).toBe('review');
    await expect(push(space, { d: category('显示器'), e: category('键盘') })).resolves.toMatchObject({
      preview: { prId: 'cr-b' }
    });
    let before = untouched(space);
    expect(await refusal(() => merge(space, 'cr-b', admin))).toMatchObject({ code: 'review', details: onA });
    expect(untouched(space)).toEqual(before);
    await review(space, 'cr-b', yi, 'approve');
    before = untouched(space);
    expect(await refusal(() => merge(space, 'cr-b', admin))).toMatchObject({
      code: 'thread',
      message: '必须处理的讨论尚未解决',
      details: { reviews: [], threads: onA.threads }
    });
    expect(untouched(space)).toEqual(before);
    await resolve(space, 't-a', jia);
    expect(space.state.threads['t-a']).toMatchObject({ resolved: true });
    await merge(space, 'cr-b', admin);
    expect(space.state.prs['cr-b'].status).toBe('merged');
  });

  it('AC#13 另做一次：管理员在已关闭的 A 上撤销乙的退回修改（填理由）代替乙的批准，同样解除；审计写明撤销人与理由，按 A 筛审计能找到；讨论解决之后一键合并成功', async () => {
    const space = await withdrawnA();
    await dismiss(space, 'cr-a', admin);
    expect(space.state.audit.at(-1)).toMatchObject({
      action: 'dismiss',
      actorId: admin.id,
      details: { prId: 'cr-a', reviewerId: yi.id, reason: '乙已转岗，由管理员代为处理' }
    });
    expect(auditPage(space.state, admin, { prId: 'cr-a' }).events[0]).toMatchObject({ action: 'dismiss' });
    expect(blockers(space.state, 'cr-a')).toEqual([]);
    // 退回修改已解除，讨论还拦着
    expect(await refusal(() => mergeBranch(space))).toMatchObject({
      code: 'thread',
      details: { reviews: [], threads: onA.threads }
    });
    await resolve(space, 't-a', jia);
    const result = await mergeBranch(space);
    expect(space.state.prs[String(result['prId'])].status).toBe('merged');
  });

  it('需要审核档同样按分支判定：A 上乙的退回修改在撤回之后仍拦着 B，庚的批准不能抵消；乙在 B 上批准之后才能合并', async () => {
    const space = await withdrawnA('review');
    await resolve(space, 't-a', yi);
    await submit(space, 'cr-b', '调价 B');
    await review(space, 'cr-b', geng, 'approve');
    expect(await refusal(() => merge(space, 'cr-b', admin))).toMatchObject({
      code: 'review',
      details: { reviews: onA.reviews, threads: [] }
    });
    await review(space, 'cr-b', yi, 'approve');
    await merge(space, 'cr-b', admin);
    expect(space.state.prs['cr-b'].status).toBe('merged');
  });

  it('重新打开不受影响：带着退回修改与讨论的 A 照常重新打开、回到审核中，两项都还在，合并照样被拦', async () => {
    const space = await withdrawnA();
    await act(
      space,
      { type: 'pr_state', prId: 'cr-a', status: 'review', expectedRevision: space.state.prs['cr-a'].revision },
      jia
    );
    expect(space.state.prs['cr-a'].status).toBe('review');
    expect(await refusal(() => merge(space, 'cr-a', admin))).toMatchObject({ code: 'review', details: onA });
  });
});

describe('已关闭的变更请求上撤销阻塞意见与解决讨论（ADMIN-US-262 步骤五，AC#13）', () => {
  it('只撤销记在这条变更请求上、按分支仍生效的退回修改：乙在 B 上批准之后、或他最近的退回修改记在 B 上时，在 A 上撤销被拒（state）', async () => {
    const approved = await withdrawnA();
    await submit(approved, 'cr-b', '调价 B');
    await review(approved, 'cr-b', yi, 'approve');
    expect(await refusal(() => dismiss(approved, 'cr-a', admin))).toMatchObject({
      code: 'state',
      message: '没有可撤销的阻塞意见'
    });
    const moved = await withdrawnA();
    await submit(moved, 'cr-b', '调价 B');
    await review(moved, 'cr-b', yi, 'request_changes');
    expect(await refusal(() => dismiss(moved, 'cr-a', admin))).toMatchObject({ code: 'state' });
    await dismiss(moved, 'cr-b', admin);
    expect(blockers(moved.state, 'cr-b')).toEqual([]);
  });

  it('撤销仍要 manage 与 review、写理由：合并者甲（没有 manage）被拒（forbidden），理由为空被拒（invalid），什么都不变', async () => {
    const space = await withdrawnA();
    const before = untouched(space);
    expect((await refusal(() => dismiss(space, 'cr-a', jia))).code).toBe('forbidden');
    expect((await refusal(() => dismiss(space, 'cr-a', admin, '  '))).code).toBe('invalid');
    expect(untouched(space)).toEqual(before);
  });

  it('已关闭的变更请求上只放宽撤销与处理讨论：回复、编辑评论与发起新讨论照旧被拒（state）；处理讨论仍要发起者、审核权或合并权（编辑者丁 forbidden）', async () => {
    const space = await withdrawnA();
    expect(
      (await refusal(() => act(space, { type: 'reply', threadId: 't-a', body: '补充', mentions: [] }, yi))).code
    ).toBe('state');
    const comment = space.state.threads['t-a'].comments[0];
    expect(
      (
        await refusal(() =>
          act(
            space,
            {
              type: 'edit_comment',
              threadId: 't-a',
              commentId: comment.id,
              body: '改一下',
              deleted: false,
              expectedRevision: 0
            },
            yi
          )
        )
      ).code
    ).toBe('state');
    expect(
      (
        await refusal(() =>
          act(
            space,
            {
              type: 'thread',
              id: 't-new',
              prId: 'cr-a',
              candidateId: null,
              recordId: null,
              field: null,
              body: '再提一条',
              required: true,
              mentions: []
            },
            yi
          )
        )
      ).code
    ).toBe('state');
    expect((await refusal(() => resolve(space, 't-a', ding))).code).toBe('forbidden');
    // 重新打开讨论同样放宽：解决之后又打开，仍拦着
    await resolve(space, 't-a', yi);
    await resolve(space, 't-a', yi, false);
    expect(space.state.threads['t-a'].resolved).toBe(false);
  });

  it('分支已合并之后，它上面已关闭的变更请求不能再撤销与处理讨论（state），审核记录与讨论不变', async () => {
    const space = await withdrawnA();
    await resolve(space, 't-a', jia);
    await dismiss(space, 'cr-a', admin);
    await mergeBranch(space);
    const before = untouched(space);
    expect(await refusal(() => resolve(space, 't-a', jia, false))).toMatchObject({
      code: 'state',
      message: '变更请求已关闭或合并'
    });
    expect(await refusal(() => dismiss(space, 'cr-a', admin))).toMatchObject({
      code: 'state',
      message: '变更请求已关闭或合并'
    });
    expect(untouched(space)).toEqual(before);
  });
});

describe('按分支预读：合并、一键合并与撤销读分支名下的全部变更请求、审核记录与必须处理的讨论（ADMIN-US-262 步骤五）', () => {
  it('合并 B、一键合并与在 A 上撤销都读了这条分支名下的变更请求（含已撤回的 A）、各条的审核记录与必须处理的讨论', async () => {
    const space = await withdrawnA();
    expect(await refusal(() => mergeBranch(space))).toMatchObject({ code: 'review', details: onA });
    expect(space.lastCalls).toEqual(expect.arrayContaining(['taskPrs', 'taskReviews', 'requiredThreads']));
    await submit(space, 'cr-b', '调价 B');
    expect(await refusal(() => merge(space, 'cr-b', admin))).toMatchObject({ code: 'review', details: onA });
    expect(space.lastCalls).toEqual(expect.arrayContaining(['taskPrs', 'taskReviews', 'requiredThreads']));
    await dismiss(space, 'cr-a', admin);
    // 撤销读这条分支名下各条的审核记录：他最近的退回修改记在 B 上时就拒绝在 A 上撤销，见下一条
    expect(space.lastCalls).toEqual(expect.arrayContaining(['taskPrIds', 'taskReviews']));
    expect(space.state.reviews.map(item => [item.prId, item.decision])).toEqual([
      ['cr-a', 'request_changes'],
      ['cr-a', 'dismiss']
    ]);
  });

  it('撤销与同一分支上任一条的审核锁到同一行、彼此串行（RV-01a2395349f87ff396e9b055e80350a7）：乙在 B 上退回修改锁 B，在已撤回的 A 上撤销锁分支名下的全部变更请求（含 B）；顺序执行时乙先在 B 上退回，之后在 A 上撤销以 state 被拒，乙仍拦着 B', async () => {
    const space = await withdrawnA();
    await submit(space, 'cr-b', '调价 B');
    await review(space, 'cr-b', yi, 'request_changes');
    const sendBack = space.database.lockLog.at(-1)!;
    expect(lockedPulls(space)).toEqual(['cr-b']);
    expect(await refusal(() => dismiss(space, 'cr-a', admin))).toMatchObject({
      code: 'state',
      message: '没有可撤销的阻塞意见'
    });
    // 两条命令最先锁的是同一行：平台的命令都先锁团队行（`FOR NO KEY UPDATE`，彼此互斥），再读这条分支名下的审核记录。PostgreSQL 上后到的
    // 一条等先到的提交，撤销不会按旧的审核记录裁决、却写在乙新的退回修改之后
    expect(sendBack[0]).toEqual({ lock: 'team', key: 'team' });
    expect(space.database.lockLog.at(-1)![0]).toEqual(sendBack[0]);
    expect(space.lastCalls.indexOf('taskReviews')).toBeGreaterThan(space.lastCalls.indexOf('lockTeam'));
    expect(blockers(space.state, 'cr-b').map(item => `${item.reviewerId}@${item.prId}`)).toEqual(['yi@cr-b']);
  });
});

/** 拦在「调价」的 A 上的两项，从另一条分支看过去时详情的写法：写明分支（标识与名称）与变更请求（标识与标题）。 */
const onTiaojiaA = {
  reviews: [{ prId: 'cr-a', title: '调价 A', taskId: 'tiaojia', branch: '调价', reviewerId: 'yi' }],
  threads: [{ prId: 'cr-a', title: '调价 A', taskId: 'tiaojia', branch: '调价', threadId: 't-a' }]
};

describe('另存为新分支沿来源链延续拦截项（ADMIN-US-262 AC#14，契约 C12 同日第二次拍板，RV-01a23953483779e695598ab503445471）', () => {
  it('AC#14 甲把「调价」另存为「调价二」：另存照常成功、记下来源；对「调价二」一键合并被拒（review），详情写明拦在分支「调价」的 A 上的退回修改与讨论；分支、主干与变更请求都不变，预读之前就以同样的错误拒绝', async () => {
    const space = await blockedA();
    await expect(forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘')).resolves.toMatchObject({ taskId: 'copy' });
    expect(space.state.tasks['copy']).toMatchObject({ name: '调价二', originTaskId: 'tiaojia', ownerId: jia.id });
    await landConflict(space);
    const before = untouched(space);
    expect(await refusal(() => mergeBranch(space, 'copy'))).toMatchObject({
      code: 'review',
      message: '存在未解除的退回修改',
      details: onTiaojiaA
    });
    expect(untouched(space)).toEqual(before);
    // 两项都解除之后才走到三方合并：同一条分支这时报冲突
    await dismiss(space, 'cr-a', admin);
    await resolve(space, 't-a', jia);
    expect((await refusal(() => mergeBranch(space, 'copy'))).code).toBe('conflict');
  });

  it('AC#14 对「调价二」送审得到 C 照常；合并 C 被拒（review，拦在「调价」的 A 上）；乙在 C 上批准不解除他在 A 上的退回修改，在 A 上批准之后只剩讨论（thread）；讨论在 A 上解决之后合并 C 成功', async () => {
    const space = await blockedA();
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    await expect(submit(space, 'cr-c', '调价二 C', 'copy')).resolves.toMatchObject({ prId: 'cr-c' });
    let before = untouched(space);
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(untouched(space)).toEqual(before);
    await review(space, 'cr-c', yi, 'approve');
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({
      code: 'review',
      details: { reviews: onTiaojiaA.reviews }
    });
    await review(space, 'cr-a', yi, 'approve');
    before = untouched(space);
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({
      code: 'thread',
      details: { reviews: [], threads: onTiaojiaA.threads }
    });
    expect(untouched(space)).toEqual(before);
    await resolve(space, 't-a', jia);
    await merge(space, 'cr-c', admin);
    expect(space.state.prs['cr-c'].status).toBe('merged');
    // 原分支照旧：A 还在审核中，「调价」没有因为另存出的那条合并而变化
    expect(space.state.prs['cr-a'].status).toBe('review');
  });

  it('AC#14 管理员在 A 上撤销乙的退回修改同样解除；隔两层另存（「调价二」再另存为「调价三」）照样带着 A 上的拦截项，讨论解决之后一键合并成功', async () => {
    const space = await blockedA();
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    await forkBranch(space, 'copy', 'third', '调价三', '鼠标');
    expect(await refusal(() => mergeBranch(space, 'third'))).toMatchObject({ code: 'review', details: onTiaojiaA });
    await dismiss(space, 'cr-a', admin);
    expect(await refusal(() => mergeBranch(space, 'third'))).toMatchObject({
      code: 'thread',
      details: { reviews: [], threads: onTiaojiaA.threads }
    });
    await resolve(space, 't-a', jia);
    const result = await mergeBranch(space, 'third');
    expect(space.state.prs[String(result['prId'])]).toMatchObject({ taskId: 'third', status: 'merged' });
  });

  it('来源分支已合并时不再拦：「调价」在拦截项解除之后合并，从它另存出的分支上不再出现 A 上的那几项；新分支自己的退回修改照旧拦着它自己', async () => {
    const space = await blockedA();
    // 另存在「调价」合并之前：平台不认从已压缩合并的分支接着走的版本（D-45 第 1 项）
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    await submit(space, 'cr-c', '调价二 C', 'copy');
    await review(space, 'cr-c', geng, 'request_changes');
    const onCopy = { prId: 'cr-c', taskId: 'copy', branch: '调价二', reviewerId: 'geng' };
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({
      code: 'review',
      details: { reviews: [onCopy, ...onTiaojiaA.reviews], threads: onTiaojiaA.threads }
    });
    await review(space, 'cr-a', yi, 'approve');
    await resolve(space, 't-a', jia);
    await merge(space, 'cr-a', admin);
    // 主干前进之后 C 的合并预览过期，也不能再生成（D-45 第 1 项）：撤回它，经一键合并核对同一份按分支判定的拦截项
    await withdraw(space, 'cr-c');
    expect(await refusal(() => mergeBranch(space, 'copy'))).toMatchObject({
      code: 'review',
      details: { reviews: [onCopy], threads: [] }
    });
  });

  it('按来源链预读、只多读不多锁：合并 C 与一键合并「调价二」读了来源分支「调价」与它名下的变更请求、审核记录与必须处理的讨论，加行锁的仍只有自己这条分支上的变更请求', async () => {
    const space = await blockedA();
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    expect(await refusal(() => mergeBranch(space, 'copy'))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(lockedPulls(space)).toEqual([]);
    await submit(space, 'cr-c', '调价二 C', 'copy');
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(lockedPulls(space)).toEqual(['cr-c']);
  });
});

/**
 * 甲从分支 `from` 起逐层另存 `depth` 层：第 i 层是 `level-i`（名称「第 i 层」），另存自第 i-1 层，第 1 层另存自 `from`。交回最深的一层。
 */
async function forkChain(space: AdminTestStack, from: string, depth: number): Promise<string> {
  let origin = from;
  for (let level = 1; level <= depth; level++) {
    await forkBranch(space, origin, `level-${level}`, `第 ${level} 层`, `第 ${level} 层`);
    origin = `level-${level}`;
  }
  return origin;
}
/** 最近一条走平台的命令，守卫经加载器依次读了什么（每个一次往返），不含新标识。 */
const guardReads = ({ lastCalls }: AdminTestStack) =>
  lastCalls.slice(lastCalls.indexOf('loader') + 1).filter(name => name !== 'newId');
/** 最近一条走平台的命令依次锁了哪几种行。 */
const lockedRows = (space: AdminTestStack) => space.database.lockLog.at(-1)!.map(({ lock }) => lock);
/** 来源链过长时一键合并与合并被拒的说法（深度上限 100 层，主会话定的默认值）。 */
const tooLong = { code: 'limit', message: '来源链过长（超过 100 层），无法合并', details: { limit: 100 } };
/** 被拒时的码、说法与整份详情。 */
const refusalOf = async (work: () => unknown) => {
  const { code, message, details } = await refusal(work);
  return { code, message, details };
};

describe('来源链有深度上限、在取锁之前一次读完（RV-01a239c809df74599b501219fa5b274d）', () => {
  it('一键合并与合并在取锁之前一次读完来源链，锁内按标识一起读各条分支的变更请求、审核记录与必须处理的讨论：加载的往返次数与先后不随来源链深度变化', async () => {
    const space = await blockedA();
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    const deepest = await forkChain(space, 'tiaojia', 12);
    expect(await refusal(() => mergeBranch(space, 'copy'))).toMatchObject({ code: 'review', details: onTiaojiaA });
    const shallow = space.lastCalls;
    // 来源链在锁主干的引用之前读完；被拒的合并到这里为止，没有锁主干的引用（`scratch`：在用完即弃的副本上执行一遍守卫）
    expect(guardReads(space)).toEqual([
      'workbench',
      'taskLineage',
      'taskPrIds',
      'prs',
      'sharedRef',
      'task',
      'taskPrIds',
      'taskPrs',
      'taskReviews',
      'requiredThreads',
      'scratch'
    ]);
    expect(lockedRows(space)).toEqual(['team', 'member']);
    expect(await refusal(() => mergeBranch(space, deepest))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(space.lastCalls).toEqual(shallow);
    expect(lockedRows(space)).toEqual(['team', 'member']);
    await submit(space, 'cr-c', '调价二 C', 'copy');
    await submit(space, 'cr-d', '第 12 层 D', deepest);
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({ code: 'review', details: onTiaojiaA });
    const shallowMerge = space.lastCalls;
    expect(guardReads(space)).toEqual([
      'workbench',
      'prTask',
      'taskLineage',
      'prs',
      'sharedRef',
      'task',
      'candidates',
      'prThreads',
      'taskPrs',
      'taskReviews',
      'requiredThreads',
      'scratch'
    ]);
    expect(await refusal(() => merge(space, 'cr-d', admin))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(space.lastCalls).toEqual(shallowMerge);
    expect(lockedPulls(space)).toEqual(['cr-d']);
  });

  it('合并放行时往返次数同样不随来源链深度变化：守卫之后还要核对的合并阻塞也按标识一次读完来源链', async () => {
    const allowed: string[][][] = [];
    for (const depth of [1, 12]) {
      const space = await blockedA();
      const deepest = await forkChain(space, 'tiaojia', depth);
      await dismiss(space, 'cr-a', admin);
      await resolve(space, 't-a', jia);
      await submit(space, 'cr-d', '最深一层 D', deepest);
      await merge(space, 'cr-d', admin);
      expect(space.state.prs['cr-d'].status).toBe('merged');
      const merged = space.lastCalls;
      const other = await blockedA();
      await forkChain(other, 'tiaojia', depth);
      await dismiss(other, 'cr-a', admin);
      await resolve(other, 't-a', jia);
      const { prId } = await mergeBranch(other, deepest);
      expect(other.state.prs[String(prId)]).toMatchObject({ taskId: deepest, status: 'merged' });
      allowed.push([[...merged], [...other.lastCalls]]);
    }
    expect(allowed[1]).toEqual(allowed[0]);
  });

  it('分支或变更请求不存在时不取锁：一键合并与合并以 not_found 拒绝，加载只读了来源链或变更请求所属的分支', async () => {
    const space = create('none');
    const unknownBranch = {
      type: 'merge_branch',
      taskId: 'ghost',
      title: 'ghost',
      description: '',
      expectedSource: 'x'
    };
    expect(await refusal(() => act(space, unknownBranch, jia))).toMatchObject({ code: 'not_found' });
    expect(guardReads(space)).toEqual(['workbench', 'taskLineage', 'scratch']);
    expect(lockedRows(space)).toEqual(['team', 'member']);
    const unknownRequest = { type: 'merge', prId: 'ghost', candidateId: 'c', expectedSource: 'x', expectedTarget: 'y' };
    expect(await refusal(() => act(space, unknownRequest, jia))).toMatchObject({ code: 'not_found' });
    expect(guardReads(space)).toEqual(['workbench', 'prTask', 'scratch']);
    // 平台的命令都先锁团队行与调用者的成员行；没有给变更请求与主干的引用加锁
    expect(lockedRows(space)).toEqual(['team', 'member']);
  });

  it('来源链超过 100 层时偏保守地以 limit 拒绝一键合并与合并，写明来源链过长，什么都不变；加载只读到第 100 层来源分支；正好 100 层照常判定，读到第 100 层上的拦截项；读取同样写明来源链过长', async () => {
    const space = await blockedA();
    const deepest = await forkChain(space, 'tiaojia', 101);
    // 正好 100 层：「第 100 层」的第 100 条来源分支就是「调价」，A 上的拦截项照样拦着
    expect(await refusal(() => mergeBranch(space, 'level-100'))).toMatchObject({ code: 'review', details: onTiaojiaA });
    let before = untouched(space);
    // 详情只有上限：第 100 层之外「调价」上的拦截项没有读到
    expect(await refusalOf(() => mergeBranch(space, deepest))).toEqual(tooLong);
    expect(untouched(space)).toEqual(before);
    await submit(space, 'cr-d', '第 101 层 D', deepest);
    before = untouched(space);
    expect(await refusalOf(() => merge(space, 'cr-d', admin))).toEqual(tooLong);
    expect(untouched(space)).toEqual(before);
    // 拦截项都解除之后照样拒绝：第 100 层之外的来源分支没有读，不放行
    await review(space, 'cr-a', yi, 'approve');
    await resolve(space, 't-a', jia);
    expect(await refusalOf(() => merge(space, 'cr-d', admin))).toEqual(tooLong);
    const governance = (await space.summary(admin)).governance;
    expect(governance.find(item => item.prId === 'cr-d')).toMatchObject({ lineageTooLong: true });
    expect(governance.find(item => item.prId === 'cr-a')).not.toHaveProperty('lineageTooLong');
  });
});

describe('来源分支被删除之后（ADMIN-US-253 技术笔记「来源链断开的口径」，默认做法，待产品确认）', () => {
  it('删除是软删除、来源链不断：一键合并与合并照样按已删除的「调价」A 上的退回修改与讨论拒绝（review，不是内部错误）；拦截项在已关闭的 A 上照常撤销与解决，之后合并成功', async () => {
    const space = await withdrawnA();
    await forkBranch(space, 'tiaojia', 'copy', '调价二', '键盘');
    await act(space, { type: 'delete_task', taskId: 'tiaojia', expectedRevision: 0 }, jia);
    expect(space.state.tasks['tiaojia'].deletedAt).not.toBeNull();
    const before = untouched(space);
    expect(await refusal(() => mergeBranch(space, 'copy'))).toMatchObject({ code: 'review', details: onTiaojiaA });
    expect(untouched(space)).toEqual(before);
    await submit(space, 'cr-c', '调价二 C', 'copy');
    expect(await refusal(() => merge(space, 'cr-c', admin))).toMatchObject({ code: 'review', details: onTiaojiaA });
    const governance = (await space.summary(admin)).governance.find(item => item.prId === 'cr-c');
    expect(governance).toMatchObject({ requests: [{ id: 'cr-a', taskId: 'tiaojia', branch: '调价' }] });
    await dismiss(space, 'cr-a', admin);
    await resolve(space, 't-a', jia);
    await merge(space, 'cr-c', admin);
    expect(space.state.prs['cr-c'].status).toBe('merged');
  });
});
