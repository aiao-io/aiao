/**
 * US-338：数据 PR 的组合命令——一步送审、一键合并、批准并合并与自动合并，各在一个事务里全有或全无。经内存存储走解析与领域引擎
 * （与命令入口同一组函数），逐条对 AC#1～#9，另核对锁顺序、`afterCommand` 拿到的事件与关闭时清掉自动合并。命令入口、客户端与会话见
 * `composite-client.spec.ts`，三端绑定的 AC#10 见各绑定包的 `use-team-pull.spec.ts`，真栈的 AC#11 见 `stack/composite.stack.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamMergePolicy, TeamResolution } from '../pull-protocol.js';
import { teamReviewRevision } from '../pull-rules.js';
import type { TeamCommandEvent, TeamServerExtension } from '../server/extension.js';
import { approveAndMergeTeamPull, mergeTeamBranch, setTeamAutoMerge, submitTeamPull } from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { MemoryTeamDatabase, type TeamLockEvent } from '../testing/memory-team-database.js';
import { deskMemory, deskRules, setDesk, type DeskState, type DeskTx } from './extension-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  now,
  PriceDesk,
  prices,
  priceUnit,
  reviewer,
  taskCommit,
  twoStages
} from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 直接合并档：零个审批阶段。 */
const direct: TeamMergePolicy = { stages: [], keepApprovals: false };

let operations = 0;
const operation = () => `composite-${++operations}`;

interface RaiseOptions {
  readonly operationId?: string;
  readonly title?: string;
  readonly meta?: Record<string, unknown>;
}

/** 以某个用户一步送审。 */
function submit<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  sourceRef: string,
  head: string,
  options: RaiseOptions = {}
) {
  const body = {
    operationId: options.operationId ?? operation(),
    sourceRef,
    title: options.title ?? sourceRef,
    expectedSourceHead: head,
    ...(options.meta === undefined ? {} : { meta: options.meta })
  };
  return submitTeamPull(desk.as(userId), parseTeamSubmitCommand(body));
}

/** 以某个用户一键合并。 */
function mergeBranch<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  sourceRef: string,
  head: string,
  options: RaiseOptions = {}
) {
  const body = {
    operationId: options.operationId ?? operation(),
    sourceRef,
    title: options.title ?? sourceRef,
    expectedSourceHead: head,
    ...(options.meta === undefined ? {} : { meta: options.meta })
  };
  return mergeTeamBranch(desk.as(userId), parseTeamSubmitCommand(body));
}

/** 以某个用户批准并合并当前候选（或指定的候选）。 */
async function approveAndMerge<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  options: {
    readonly operationId?: string;
    readonly candidateId?: string;
    readonly reason?: string;
    readonly expectedRevision?: number;
  } = {}
) {
  const view = await desk.view(admin, pullId);
  const body = {
    operationId: options.operationId ?? operation(),
    candidateId: options.candidateId ?? view.candidate?.candidateId ?? 'none',
    expectedRevision: options.expectedRevision ?? teamReviewRevision(view.reviews, userId),
    expectedSourceHead: view.candidate?.source ?? 'none',
    expectedTargetHead: view.candidate?.target ?? 'none',
    ...(options.reason === undefined ? {} : { reason: options.reason })
  };
  return approveAndMergeTeamPull(desk.as(userId), pullId, parseTeamApproveMergeCommand(body));
}

/** 以某个用户开启或关闭自动合并（带读到的 PR 修订号）。 */
async function autoMerge<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  enabled: boolean,
  options: { readonly operationId?: string; readonly expectedRevision?: number } = {}
) {
  const { pull } = await desk.view(admin, pullId);
  const body = {
    operationId: options.operationId ?? operation(),
    enabled,
    expectedRevision: options.expectedRevision ?? pull.revision
  };
  return setTeamAutoMerge(desk.as(userId), pullId, parseTeamAutoMergeCommand(body));
}

/** 写命令的事务（锁了团队行的）：读 PR 不锁团队行，不算在内。 */
const writesOf = <X, S>(desk: PriceDesk<X, S>) =>
  desk.database.lockLog.filter(locks => locks.some(event => event.lock === 'team'));

/** 某个调用者记下的 PR 命令回执条数。 */
const receiptsOf = <X, S>(desk: PriceDesk<X, S>, userId: string) =>
  Object.values(desk.database.state.pullReceipts).filter(receipt => receipt.actorId === userId).length;

const amountAt = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount' };
const pick = (choice: TeamResolution['choice'], value?: unknown): TeamResolution =>
  choice === 'custom' ? { ...amountAt, choice, value } : { ...amountAt, choice };

/** 作者开一条新增价格的任务分支，建 PR 并生成候选。 */
async function raised<X, S>(desk: PriceDesk<X, S>, name = 't', owner = author) {
  await desk.task(owner, name, [priceUnit('insert', `${name}-p`, { id: `${name}-p`, sku: name, amount: 1 })]);
  const pull = await desk.create(owner, `tasks/${name}`);
  const candidate = await desk.candidate(owner, pull.pullId);
  return { pull, candidate };
}

/** 锁顺序：团队行只一次且最先，接着是调用者的成员行；引用都排在 PR 行之后、排在最后。 */
function expectLockOrder(locks: readonly TeamLockEvent[], caller: string): void {
  expect(locks.slice(0, 2)).toEqual([
    { lock: 'team', key: 'acme' },
    { lock: 'member', key: caller }
  ]);
  expect(locks.filter(event => event.lock === 'team')).toHaveLength(1);
  const firstRef = locks.findIndex(event => event.lock === 'ref');
  if (firstRef < 0) return;
  expect(locks.findIndex(event => event.lock === 'pull')).toBeLessThan(firstRef);
  expect(locks.slice(firstRef).every(event => event.lock === 'ref')).toBe(true);
}

describe('AC#1 一步送审', () => {
  it('带当前来源头：一个事务里建 PR 并生成带冲突的候选，回执一条；带旧的来源头：stale，什么都没写', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    const head = await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const writes = writesOf(desk).length;
    const receipts = receiptsOf(desk, author);
    const events = desk.database.state.events.length;
    const submitted = await submit(desk, author, 'tasks/raise', head);
    expect(writesOf(desk)).toHaveLength(writes + 1);
    expect(receiptsOf(desk, author)).toBe(receipts + 1);
    expect(desk.database.state.events).toHaveLength(events + 1);
    expect(submitted.pull).toMatchObject({
      sourceRef: 'tasks/raise',
      authorId: author,
      state: 'open',
      revision: 2,
      candidateId: submitted.candidate.candidateId,
      autoMerge: null
    });
    expect(submitted.candidate).toMatchObject({ pullId: submitted.pull.pullId, source: head, target: desk.trunk() });
    expect(submitted.candidate.conflicts).toEqual([{ ...amountAt, base: 100, source: 120, target: 110 }]);
    expect((await desk.view(author, submitted.pull.pullId)).blockers).toEqual(['conflicts', 'approvals_missing']);
    expectLockOrder(writesOf(desk).at(-1) ?? [], author);

    const first = 'other-1';
    await desk.task(
      author,
      'other',
      [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2 })],
      [priceUnit('update', 'p2', { amount: 3 }, { amount: 2 })]
    );
    const before = structuredClone(desk.database.state);
    expect(await rejection(submit(desk, author, 'tasks/other', first))).toMatchObject({
      code: 'stale',
      details: { problem: 'source_moved', source: 'other-2' }
    });
    expect(desk.database.state).toEqual(before);
  });

  it('沿用建 PR 与生成候选的规则：只读成员被拒、同一来源已有打开着的 PR 被拒，都不留下 PR', async () => {
    const desk = await new PriceDesk().open();
    const head = await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const before = structuredClone(desk.database.state);
    expect((await rejection(submit(desk, reviewer, 'tasks/t', head))).details).toEqual({ problem: 'needs_edit' });
    expect(desk.database.state).toEqual(before);
    await desk.create(author, 'tasks/t');
    expect((await rejection(submit(desk, author, 'tasks/t', head))).details).toMatchObject({ problem: 'pull_exists' });
  });
});

describe('AC#2、#3 一键合并', () => {
  it('AC#2 direct 档、调用者持有 edit 与 merge：一个事务里建 PR、生成候选、合并；审计与回执各一条', async () => {
    const desk = await new PriceDesk().open(direct);
    const head = await desk.task(merger, 'quick', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const trunk = desk.trunk();
    const audits = desk.database.audit(desk.partition).length;
    const receipts = receiptsOf(desk, merger);
    const writes = writesOf(desk).length;
    const events = desk.database.state.events.length;
    const landed = await mergeBranch(desk, merger, 'tasks/quick', head);
    expect(writesOf(desk)).toHaveLength(writes + 1);
    expect(landed.pull).toMatchObject({
      authorId: merger,
      state: 'merged',
      mergedBy: merger,
      mergeCommitId: landed.merge.mergeCommitId,
      candidateId: landed.candidate.candidateId,
      autoMerge: null
    });
    expect(landed.merge).toMatchObject({ pullId: landed.pull.pullId, candidateId: landed.candidate.candidateId });
    expect(desk.trunk()).toBe(landed.merge.mergeCommitId);
    expect(desk.database.commit(desk.partition, landed.merge.mergeCommitId).record).toMatchObject({
      kind: 'merge',
      parentIds: [trunk, head],
      authorId: merger
    });
    expect(desk.database.records(desk.partition)).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p1', fields: { id: 'p1', sku: 'A', amount: 1 } }
    ]);
    const audit = desk.database.audit(desk.partition);
    expect(audit).toHaveLength(audits + 1);
    expect(audit.at(-1)).toMatchObject({
      kind: 'merge',
      actorId: merger,
      pullId: landed.pull.pullId,
      commitId: landed.merge.mergeCommitId,
      details: { trigger: 'merge_branch', authorId: merger }
    });
    expect(receiptsOf(desk, merger)).toBe(receipts + 1);
    expect(desk.database.state.events).toHaveLength(events + 1);
    expect(desk.database.state.events.at(-1)).toMatchObject({
      kinds: ['pulls', 'refs'],
      ids: [landed.pull.pullId, 'main']
    });
    expectLockOrder(writesOf(desk).at(-1) ?? [], merger);
  });

  it('AC#3 有冲突、检查有发现：整笔回滚，不留打开的 PR 与候选，错误分别写明冲突与检查发现', async () => {
    const desk = await new PriceDesk().open(direct);
    const seed = await desk.task(merger, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    await mergeBranch(desk, merger, 'tasks/seed', seed);
    const raise = await desk.task(merger, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const cut = await desk.task(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    await mergeBranch(desk, admin, 'tasks/cut', cut);
    const conflicted = structuredClone(desk.database.state);
    const conflict = await rejection(mergeBranch(desk, merger, 'tasks/raise', raise));
    expect(conflict).toMatchObject({ code: 'blocked', details: { reasons: ['conflicts'], findings: [] } });
    expect(conflict.details['conflicts']).toEqual([{ ...amountAt, base: 100, source: 120, target: 110 }]);
    expect(desk.database.state).toEqual(conflicted);

    const dup = await desk.task(merger, 'dup', [priceUnit('insert', 'p2', { id: 'p2', sku: 'A' })]);
    const checked = structuredClone(desk.database.state);
    const findings = await rejection(mergeBranch(desk, merger, 'tasks/dup', dup));
    expect(findings).toMatchObject({ code: 'blocked', details: { reasons: ['checks_failed'], conflicts: [] } });
    expect((findings.details['findings'] as { problem: string }[]).map(finding => finding.problem)).toEqual([
      'required',
      'unique'
    ]);
    expect(desk.database.state).toEqual(checked);
  });

  it('AC#3 档位是 review：以 forbidden 拒绝（需要审核的档位没有一键合并）；缺 merge 或 edit 同样 forbidden', async () => {
    const desk = await new PriceDesk().open();
    const head = await desk.task(merger, 'quick', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const before = structuredClone(desk.database.state);
    expect(await rejection(mergeBranch(desk, merger, 'tasks/quick', head))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'review_required' }
    });
    expect(desk.database.state).toEqual(before);
    const plain = await new PriceDesk().open(direct);
    const own = await plain.task(author, 'own', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    expect((await rejection(mergeBranch(plain, author, 'tasks/own', own))).details).toEqual({ problem: 'needs_merge' });
    expect((await rejection(mergeBranch(plain, reviewer, 'tasks/own', own))).details).toEqual({
      problem: 'needs_edit'
    });
  });

  it('来源分支的作者可由扩展收紧：掌舵人不是调用者时以 forbidden（not_source_author）拒绝', async () => {
    const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
    const rules = deskRules();
    const desk = await new PriceDesk(prices, database, rules).open(direct);
    const head = await desk.task(merger, 'owned', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const before = structuredClone(database.state);
    expect(await rejection(mergeBranch(desk, admin, 'tasks/owned', head, { meta: { ticket: 'T-1' } }))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'not_source_author' }
    });
    expect(database.state).toEqual(before);
    const landed = await mergeBranch(desk, merger, 'tasks/owned', head, { meta: { ticket: 'T-2' } });
    expect(landed.pull.state).toBe('merged');
  });
});

describe('AC#4 批准并合并', () => {
  it('PR 只差我的批准：批准与合并一个事务；还有一个未撤销的要求修改：blocked（changes_requested），批准也没记下', async () => {
    const desk = await new PriceDesk().open();
    const { pull, candidate } = await raised(desk, 'one');
    const writes = writesOf(desk).length;
    const result = await approveAndMerge(desk, merger, pull.pullId);
    expect(writesOf(desk)).toHaveLength(writes + 1);
    expect(result.review).toMatchObject({ reviewerId: merger, verdict: 'approve', candidateId: candidate.candidateId });
    expect(result.merge).toMatchObject({ pullId: pull.pullId, trunk: 'main' });
    const view = await desk.view(author, pull.pullId);
    expect(view.pull).toMatchObject({ state: 'merged', mergedBy: merger, mergeCommitId: result.merge.mergeCommitId });
    expect(view.reviews.map(review => [review.reviewerId, review.verdict])).toEqual([[merger, 'approve']]);
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'merge',
      actorId: merger,
      details: { trigger: 'approve_merge', stages: [{ approverIds: [merger] }] }
    });
    expectLockOrder(writesOf(desk).at(-1) ?? [], merger);

    const second = await raised(desk, 'two');
    await desk.requestChanges(reviewer, second.pull.pullId);
    const before = structuredClone(desk.database.state);
    expect(await rejection(approveAndMerge(desk, merger, second.pull.pullId))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['changes_requested'], changesRequestedBy: [reviewer] }
    });
    expect(desk.database.state).toEqual(before);
  });

  it('合并权在触发时核对：只有 review 的成员批准并合并以 forbidden（needs_merge）拒绝，批准也没记下', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    const before = structuredClone(desk.database.state);
    expect((await rejection(approveAndMerge(desk, reviewer, pull.pullId))).details).toEqual({ problem: 'needs_merge' });
    expect(desk.database.state).toEqual(before);
  });
});

describe('AC#5～#7 自动合并', () => {
  it('AC#5 最后一名审核者批准：同一个审核事务里以开启者的身份合并，回执是审核者的、带合并的结果', async () => {
    const desk = await new PriceDesk().open(twoStages);
    const { pull } = await raised(desk);
    const enabled = await autoMerge(desk, merger, pull.pullId, true);
    expect(enabled).toMatchObject({
      revision: 3,
      autoMerge: { enabledBy: merger, generation: 1, sourceHead: 't-1', enabledAt: new Date(now).toISOString() }
    });
    expect(await desk.approve(reviewer, pull.pullId)).not.toHaveProperty('autoMerged');
    expect((await desk.view(admin, pull.pullId)).pull).toMatchObject({
      state: 'open',
      autoMerge: { enabledBy: merger }
    });
    const writes = writesOf(desk).length;
    const events = desk.database.state.events.length;
    const last = await desk.approve(finance, pull.pullId);
    expect(writesOf(desk)).toHaveLength(writes + 1);
    expect(desk.database.state.events).toHaveLength(events + 1);
    expect(last).toMatchObject({
      reviewerId: finance,
      verdict: 'approve',
      autoMerged: { pullId: pull.pullId, trunk: 'main' }
    });
    const mergeCommitId = last.autoMerged?.mergeCommitId ?? '';
    expect((await desk.view(admin, pull.pullId)).pull).toMatchObject({
      state: 'merged',
      mergedBy: merger,
      mergeCommitId,
      autoMerge: null
    });
    expect(desk.database.commit(desk.partition, mergeCommitId).record.authorId).toBe(merger);
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'merge',
      actorId: merger,
      details: { trigger: 'auto_merge', triggeredBy: finance }
    });
    const [stored] = Object.values(desk.database.state.pullReceipts).filter(receipt => receipt.actorId === finance);
    expect(stored.receipt).toMatchObject({ reviewerId: finance, autoMerged: { mergeCommitId } });
    const locks = writesOf(desk).at(-1) ?? [];
    expectLockOrder(locks, finance);
    expect(locks).toContainEqual({ lock: 'member', key: merger });
  });

  it('AC#6 开启者的权限改过一次（又改回 merge）：批准照常记下，不合并，开启状态清掉，写明 permission', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await autoMerge(desk, merger, pull.pullId, true);
    desk.database.member('acme', merger, ['read', 'review']);
    desk.database.member('acme', merger, ['read', 'edit', 'review', 'merge']);
    const review = await desk.approve(reviewer, pull.pullId);
    expect(review).toMatchObject({
      reviewerId: reviewer,
      autoMergeLapsed: { enabledBy: merger, reason: 'permission' }
    });
    expect(review).not.toHaveProperty('autoMerged');
    const view = await desk.view(admin, pull.pullId);
    expect(view.pull).toMatchObject({ state: 'open', autoMerge: null });
    expect(view.reviews.at(-1)).toMatchObject({ reviewerId: reviewer, verdict: 'approve' });
    expect(view.blockers).toEqual([]);
  });

  it('AC#6 来源分支在开启之后推进（作者重新生成了候选）：批准照常记下，不合并，开启状态清掉，写明 source_updated', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await autoMerge(desk, merger, pull.pullId, true);
    await desk.upload(author, 'tasks/t', 't-1', [
      taskCommit('t-2', 't-1', author, [priceUnit('update', 't-p', { amount: 2 }, { amount: 1 })])
    ]);
    await desk.candidate(author, pull.pullId);
    const review = await desk.approve(reviewer, pull.pullId);
    expect(review).toMatchObject({ autoMergeLapsed: { enabledBy: merger, reason: 'source_updated' } });
    expect((await desk.view(admin, pull.pullId)).pull).toMatchObject({ state: 'open', autoMerge: null });
  });

  it('AC#7 还有一个检查发现（扩展的合并阻塞）：批准记下、不合并、开启状态保留；修好检查、重新生成候选也不触发合并', async () => {
    const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
    const checks: TeamServerExtension<DeskTx> = {
      mergeBlockers: async ({ app }, target) =>
        app.threads(target.pullId) > 0 ? [{ reason: 'ext:checks_failed', details: { count: 1 } }] : []
    };
    const desk = await new PriceDesk(prices, database, checks).open();
    const { pull } = await raised(desk);
    setDesk(database, state => (state.threads[pull.pullId] = 1));
    await autoMerge(desk, merger, pull.pullId, true);
    const trunk = desk.trunk();
    const review = await desk.approve(reviewer, pull.pullId);
    expect(review).not.toHaveProperty('autoMerged');
    expect(review).not.toHaveProperty('autoMergeLapsed');
    const kept = await desk.view(admin, pull.pullId);
    expect(kept.blockers).toEqual(['extension']);
    expect(kept.pull).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger } });
    setDesk(database, state => (state.threads[pull.pullId] = 0));
    expect((await desk.view(admin, pull.pullId)).blockers).toEqual([]);
    await desk.candidate(author, pull.pullId);
    const after = await desk.view(admin, pull.pullId);
    expect(after.pull).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger } });
    expect(desk.trunk()).toBe(trunk);
  });

  it('AC#7 平台的阻塞同理：还有要求修改时最后的批准不合并；撤销之后条件凑齐也不触发', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await desk.requestChanges(finance, pull.pullId);
    await autoMerge(desk, merger, pull.pullId, true);
    const review = await desk.approve(reviewer, pull.pullId);
    expect(review).not.toHaveProperty('autoMerged');
    await desk.dismiss(admin, pull.pullId, finance);
    const view = await desk.view(admin, pull.pullId);
    expect(view.blockers).toEqual([]);
    expect(view.pull).toMatchObject({ state: 'open', autoMerge: { enabledBy: merger } });
  });

  it('开启与关闭：要 merge、PR 打开、修订号对得上；direct 档没有批准可等；已开启再开、没开启就关都以 state 拒绝', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    expect((await rejection(autoMerge(desk, reviewer, pull.pullId, true))).details).toEqual({ problem: 'needs_merge' });
    expect((await rejection(autoMerge(desk, merger, pull.pullId, true, { expectedRevision: 1 }))).code).toBe(
      'conflict'
    );
    expect((await rejection(autoMerge(desk, merger, pull.pullId, false))).details).toEqual({
      problem: 'auto_merge_disabled'
    });
    await autoMerge(desk, merger, pull.pullId, true);
    expect((await rejection(autoMerge(desk, admin, pull.pullId, true))).details).toEqual({
      problem: 'auto_merge_enabled'
    });
    const disabled = await autoMerge(desk, admin, pull.pullId, false);
    expect(disabled).toMatchObject({ revision: 4, autoMerge: null });
    const plain = await new PriceDesk().open(direct);
    const other = await raised(plain);
    expect((await rejection(autoMerge(plain, merger, other.pull.pullId, true))).details).toEqual({
      problem: 'no_stages'
    });
  });

  it('关闭 PR 清掉自动合并；重开之后不恢复', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await autoMerge(desk, merger, pull.pullId, true);
    expect(await desk.setState(author, pull.pullId, 'closed')).toMatchObject({ state: 'closed', autoMerge: null });
    expect(await desk.setState(author, pull.pullId, 'open')).toMatchObject({ state: 'open', autoMerge: null });
  });

  it('批准并合并不触发自动合并，合并本身清掉它：合并人是调用者', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await autoMerge(desk, merger, pull.pullId, true);
    await approveAndMerge(desk, admin, pull.pullId);
    expect((await desk.view(admin, pull.pullId)).pull).toMatchObject({
      state: 'merged',
      autoMerge: null,
      mergedBy: admin
    });
  });
});

describe('AC#8 幂等', () => {
  it('四个命令以同一个操作 ID 重发：返回原回执、状态不变；同一个操作 ID 换请求：idempotency', async () => {
    const desk = await new PriceDesk().open();
    const head = await desk.task(author, 's', [priceUnit('insert', 's-p', { id: 's-p', sku: 's', amount: 1 })]);
    const submitted = await submit(desk, author, 'tasks/s', head, { operationId: 'op-submit' });
    let before = structuredClone(desk.database.state);
    expect(await submit(desk, author, 'tasks/s', head, { operationId: 'op-submit' })).toEqual(submitted);
    expect(desk.database.state).toEqual(before);
    expect(
      (await rejection(submit(desk, author, 'tasks/s', head, { operationId: 'op-submit', title: '换了' }))).code
    ).toBe('idempotency');

    const enabled = await autoMerge(desk, merger, submitted.pull.pullId, true, { operationId: 'op-auto' });
    before = structuredClone(desk.database.state);
    expect(
      await autoMerge(desk, merger, submitted.pull.pullId, true, { operationId: 'op-auto', expectedRevision: 2 })
    ).toEqual(enabled);
    expect(desk.database.state).toEqual(before);
    expect(
      (await rejection(autoMerge(desk, merger, submitted.pull.pullId, false, { operationId: 'op-auto' }))).code
    ).toBe('idempotency');

    const second = await raised(desk, 'am');
    const merged = await approveAndMerge(desk, merger, second.pull.pullId, { operationId: 'op-am' });
    before = structuredClone(desk.database.state);
    expect(
      await approveAndMerge(desk, merger, second.pull.pullId, { operationId: 'op-am', expectedRevision: 0 })
    ).toEqual(merged);
    expect(desk.database.state).toEqual(before);
    expect(
      (
        await rejection(
          approveAndMerge(desk, merger, second.pull.pullId, {
            operationId: 'op-am',
            expectedRevision: 0,
            reason: '换了'
          })
        )
      ).code
    ).toBe('idempotency');

    const plain = await new PriceDesk().open(direct);
    const quick = await plain.task(merger, 'q', [priceUnit('insert', 'q-p', { id: 'q-p', sku: 'q', amount: 1 })]);
    const landed = await mergeBranch(plain, merger, 'tasks/q', quick, { operationId: 'op-mb' });
    before = structuredClone(plain.database.state);
    expect(await mergeBranch(plain, merger, 'tasks/q', quick, { operationId: 'op-mb' })).toEqual(landed);
    expect(plain.database.state).toEqual(before);
    expect(
      (await rejection(mergeBranch(plain, merger, 'tasks/q', quick, { operationId: 'op-mb', title: '换了' }))).code
    ).toBe('idempotency');
  });
});

describe('AC#9 不放宽：回避名单与 C04', () => {
  it('PR 作者与来源提交的作者批准并合并、开启自动合并之后由他做最后一个批准：都以 forbidden（self_review）拒绝', async () => {
    const desk = await new PriceDesk().open();
    const own = await raised(desk, 'own', admin);
    expect((await rejection(approveAndMerge(desk, admin, own.pull.pullId))).details).toEqual({
      problem: 'self_review'
    });
    await desk.task(merger, 'm', [priceUnit('insert', 'm-p', { id: 'm-p', sku: 'm', amount: 1 })]);
    const borrowed = await desk.create(author, 'tasks/m');
    await desk.candidate(author, borrowed.pullId);
    expect((await rejection(approveAndMerge(desk, merger, borrowed.pullId))).details).toEqual({
      problem: 'self_review'
    });
    await autoMerge(desk, merger, own.pull.pullId, true);
    expect((await rejection(desk.approve(admin, own.pull.pullId))).details).toEqual({ problem: 'self_review' });
    expect((await desk.view(admin, own.pull.pullId)).pull).toMatchObject({
      state: 'open',
      autoMerge: { enabledBy: merger }
    });
  });

  it('C04 回归例：批准 C1 不能授权 C2——批准并合并按 C1 被拒，开启自动合并之后 C1 的批准不触发合并，C2 的最后批准才合并', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100, currency: 'CNY' })]);
    await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const pull = await desk.create(author, 'tasks/raise');
    await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const c1 = await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    const c2 = await desk.candidate(merger, pull.pullId, [pick('custom', 999)]);
    expect((await rejection(approveAndMerge(desk, admin, pull.pullId, { candidateId: c1.candidateId }))).code).toBe(
      'stale'
    );
    expect((await rejection(approveAndMerge(desk, merger, pull.pullId))).details).toEqual({ problem: 'self_review' });
    await autoMerge(desk, admin, pull.pullId, true);
    expect((await rejection(desk.approve(reviewer, pull.pullId, c1.candidateId))).code).toBe('stale');
    expect((await desk.view(admin, pull.pullId)).blockers).toEqual(['approvals_missing']);
    const last = await desk.approve(finance, pull.pullId);
    expect(last.autoMerged).toMatchObject({ candidateId: c2.candidateId });
    expect(desk.database.records(desk.partition)[0].fields['amount']).toBe(999);
  });
});

describe('afterCommand 拿到的事件：组合命令一次，带依次执行的单步', () => {
  const calls: TeamCommandEvent[] = [];
  const recorder: TeamServerExtension<DeskTx> = {
    afterCommand: async (_context, event) => {
      calls.push(event);
      return { output: { seen: event.command } };
    }
  };

  it('送审、一键合并、批准并合并、开关自动合并与自动合并的审核：命令名与单步的命令名', async () => {
    const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
    const desk = await new PriceDesk(prices, database, recorder).open();
    const head = await desk.task(author, 's', [priceUnit('insert', 's-p', { id: 's-p', sku: 's', amount: 1 })]);
    calls.length = 0;
    const submitted = await submit(desk, author, 'tasks/s', head);
    expect(submitted).toMatchObject({ extension: { seen: 'submit' } });
    await autoMerge(desk, merger, submitted.pull.pullId, true);
    await desk.approve(reviewer, submitted.pull.pullId);
    const second = await raised(desk, 'am');
    calls.length = 0;
    const merged = await approveAndMerge(desk, merger, second.pull.pullId);
    expect(merged).toMatchObject({ extension: { seen: 'approve_merge' } });
    const summary = (event: TeamCommandEvent) =>
      'steps' in event ? [event.command, event.steps.map(step => step.command)] : [event.command];
    expect(calls.map(summary)).toEqual([['approve_merge', ['review', 'merge']]]);
    const plain = new PriceDesk(prices, new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory }), recorder);
    await plain.open(direct);
    const quick = await plain.task(merger, 'q', [priceUnit('insert', 'q-p', { id: 'q-p', sku: 'q', amount: 1 })]);
    calls.length = 0;
    await mergeBranch(plain, merger, 'tasks/q', quick);
    expect(calls.map(summary)).toEqual([['merge_branch', ['create', 'candidate', 'merge']]]);
  });

  it('自动合并的审核事件带合并的单步；复核不过的带失效原因', async () => {
    const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
    const desk = await new PriceDesk(prices, database, recorder).open();
    const head = await desk.task(author, 's', [priceUnit('insert', 's-p', { id: 's-p', sku: 's', amount: 1 })]);
    calls.length = 0;
    const submitted = await submit(desk, author, 'tasks/s', head);
    expect(calls.map(event => [event.command, 'steps' in event ? event.steps.map(step => step.command) : []])).toEqual([
      ['submit', ['create', 'candidate']]
    ]);
    await autoMerge(desk, merger, submitted.pull.pullId, true);
    calls.length = 0;
    await desk.approve(reviewer, submitted.pull.pullId);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      command: 'review',
      autoMerge: { outcome: 'merged', merge: { command: 'merge', result: { pullId: submitted.pull.pullId } } }
    });
    const second = await raised(desk, 'lapse');
    await autoMerge(desk, merger, second.pull.pullId, true);
    database.member('acme', merger, ['read', 'edit', 'review']);
    calls.length = 0;
    await desk.approve(reviewer, second.pull.pullId);
    expect(calls[0]).toMatchObject({
      command: 'review',
      autoMerge: { outcome: 'lapsed', lapse: { enabledBy: merger, reason: 'permission' } }
    });
  });
});
