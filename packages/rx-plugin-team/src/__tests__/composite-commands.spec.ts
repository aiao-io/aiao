/**
 * US-338：数据 PR 的组合命令——一步送审、一键合并、批准并合并与自动合并，各在一个事务里全有或全无。经内存存储走解析与领域引擎
 * （与命令入口同一组函数），逐条对 AC#1～#9，另核对锁顺序、`afterCommand` 拿到的事件与关闭时清掉自动合并。命令入口、客户端与会话见
 * `composite-client.spec.ts`，三端绑定的 AC#10 见各绑定包的 `use-team-pull.spec.ts`，真栈的 AC#11 见 `stack/composite.stack.spec.ts`。
 *
 * 文件末尾是 US-338、US-339 的后续（Admin ADMIN-US-290 E2 的平台后续 P-E5）：一步转到目标状态 `transition`。每一对起止状态、同状态、
 * 拒绝与每一次写入失败的整笔回滚都在这里；PostgreSQL 的语句与回滚见 `pg-pull-store.spec.ts`，真库见 `stack/composite.stack.spec.ts`。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamMergePolicy, TeamPull, TeamPullTransitionTarget, TeamResolution } from '../pull-protocol.js';
import type { TeamRecordDelta } from '../pull-records.js';
import { teamReviewRevision } from '../pull-rules.js';
import {
  teamExtensionError,
  type TeamCommandEvent,
  type TeamPullCommandCheck,
  type TeamServerExtension
} from '../server/extension.js';
import {
  approveAndMergeTeamPull,
  mergeTeamBranch,
  setTeamAutoMerge,
  setTeamPullDraft,
  submitTeamPull,
  transitionTeamPull
} from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamPullDraftCommand,
  parseTeamPullTransitionCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import type { TeamAppBinding, TeamPullDatabase, TeamPullStore } from '../server/pull-store.js';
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

/** 记下调了哪些存储方法。 */
const recorded = (store: TeamPullStore, calls: string[]): TeamPullStore =>
  new Proxy(store, {
    get: (target, property) => {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push(String(property));
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    }
  });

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

  it('一键合并只算一次候选：合并与钩子的 readCandidateDelta 用同一个事务里刚算出的，不各读一遍历史、内容与唯一键；刚写下的合并提交也不读回来（ADMIN-US-262 的 Edge 预算）', async () => {
    const seen: TeamRecordDelta[] = [];
    const merges: CommitExchangeRecord[] = [];
    const extension: TeamServerExtension = {
      mergeBlockers: async ({ reads, partition }, { pullId }, { candidate }) => {
        const read = () => reads.readCandidateDelta(partition, pullId, candidate?.candidateId ?? '');
        // 每次交出的都是副本：钩子改了也碰不到要合并的内容
        for (const { after } of (await read()).updates) Object.assign(after.fields, { amount: -1 });
        seen.push(await read());
        return [];
      },
      afterCommand: async ({ reads, partition }, event) => {
        if (event.command !== 'merge_branch') return;
        const read = () => reads.readCommitRecords(partition, [event.result.merge.mergeCommitId]);
        for (const { units } of await read()) Object.assign(units[0].patch ?? {}, { amount: -1 });
        merges.push(...(await read()));
      }
    };
    const desk = await new PriceDesk(prices, undefined, extension).open(direct);
    const seed = await desk.task(merger, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    await mergeBranch(desk, merger, 'tasks/seed', seed);
    const head = await desk.task(merger, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const calls: string[] = [];
    const database: TeamPullDatabase = {
      transaction: work => desk.database.transaction((store, app) => work(recorded(store, calls), app))
    };
    const body = { operationId: operation(), sourceRef: 'tasks/raise', title: '涨价', expectedSourceHead: head };
    const { merge } = await mergeTeamBranch({ ...desk.as(merger), database }, parseTeamSubmitCommand(body));
    const heavy = [
      'readTaskChain',
      'readChainTo',
      'readMainlineAfter',
      'readCommitRecords',
      'readRecords',
      'findRecords'
    ];
    expect(calls.filter(method => heavy.includes(method))).toEqual([
      'readTaskChain',
      'readMainlineAfter',
      'readRecords',
      'findRecords'
    ]);
    expect(seen.at(-1)?.updates).toMatchObject([
      { before: { fields: { amount: 100 } }, after: { fields: { amount: 120 } } }
    ]);
    expect(merges.at(-1)).toEqual(desk.database.commit(desk.partition, merge.mergeCommitId).record);
    expect(merges.at(-1)?.units).toMatchObject([{ patch: { amount: 120 }, inversePatch: { amount: 100 } }]);
    expect(desk.database.records(desk.partition)).toMatchObject([{ entityId: 'p1', fields: { amount: 120 } }]);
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

/** 出发的状态：打开着的草稿与待审核、关着的待审核与草稿、已合并。 */
type Stage = 'draft' | 'review' | 'closed' | 'closed_draft' | 'merged';

/** 作者把打开着的 PR 转为草稿或待审核。 */
async function setDraft<X, S>(desk: PriceDesk<X, S>, pullId: string, draft: boolean) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: pull.revision, draft };
  return setTeamPullDraft(desk.as(author), pullId, parseTeamPullDraftCommand(body));
}

/** 作者的一个处在某个状态的 PR，都已经带着候选。 */
async function pullAt<X, S>(desk: PriceDesk<X, S>, stage: Stage, name = 't'): Promise<TeamPull> {
  const { pullId } = (await raised(desk, name)).pull;
  if (stage === 'draft' || stage === 'closed_draft') await setDraft(desk, pullId, true);
  if (stage === 'closed' || stage === 'closed_draft') await desk.setState(author, pullId, 'closed');
  if (stage === 'merged') {
    await desk.approve(reviewer, pullId);
    await desk.merge(merger, pullId);
  }
  return (await desk.view(admin, pullId)).pull;
}

/** 一步转到目标状态；`fields` 里不给操作 ID 与修订号时取新的与读到的。 */
async function transition<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  fields: { readonly to: TeamPullTransitionTarget } & Readonly<Record<string, unknown>>
) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: pull.revision, ...fields };
  return transitionTeamPull(desk.as(userId), pullId, parseTeamPullTransitionCommand(body));
}

/** 每一对起止状态依次执行的单步。 */
const transitions: readonly (readonly [Stage, TeamPullTransitionTarget, readonly TeamCommandEvent['command'][]])[] = [
  ['draft', 'review', ['draft', 'candidate']],
  ['draft', 'draft', []],
  ['draft', 'closed', ['close']],
  ['review', 'review', []],
  ['review', 'draft', ['draft']],
  ['review', 'closed', ['close']],
  ['closed', 'review', ['reopen', 'candidate']],
  ['closed', 'draft', ['reopen', 'draft']],
  ['closed', 'closed', []],
  ['closed_draft', 'review', ['reopen', 'draft', 'candidate']],
  ['closed_draft', 'draft', ['reopen']],
  ['closed_draft', 'closed', []]
];
const moves = transitions.filter(([, , steps]) => steps.length > 0);
const stays = transitions.filter(([, , steps]) => steps.length === 0);

/** 装了记事扩展的价目表：记下 `beforePullCommand` 与 `afterCommand`。 */
async function watchedDesk(extension: TeamServerExtension<DeskTx> = {}) {
  const checks: TeamPullCommandCheck[] = [];
  const events: TeamCommandEvent[] = [];
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  const desk = new PriceDesk(prices, database, {
    ...extension,
    beforePullCommand: async (_context, check) => void checks.push(check),
    afterCommand: async (context, event) => {
      events.push(event);
      return extension.afterCommand?.(context, event);
    }
  });
  return { desk: await desk.open(), checks, events };
}

const stepNames = (event: TeamCommandEvent | undefined) =>
  event !== undefined && 'steps' in event ? event.steps.map(step => step.command) : null;

describe('P-E5 一步转到目标状态', () => {
  it.each(moves)('%s → %s：一个事务里依次 %j，一条回执、一次通知、两个钩子各一次', async (from, to, steps) => {
    const { desk, checks, events } = await watchedDesk();
    const before = await pullAt(desk, from);
    const [writes, receipts, notices] = [
      writesOf(desk).length,
      receiptsOf(desk, author),
      desk.database.state.events.length
    ];
    checks.length = 0;
    events.length = 0;
    const result = await transition(desk, author, before.pullId, { to, meta: { admin: { type: 'pr' } } });

    const { pull } = await desk.view(admin, before.pullId);
    expect(result.pull).toEqual(pull);
    expect(pull).toMatchObject({
      state: to === 'closed' ? 'closed' : 'open',
      revision: before.revision + steps.length
    });
    expect(pull.draft === true).toBe(to === 'closed' ? from === 'draft' : to === 'draft');
    if (to === 'review') {
      expect(result.candidate).toMatchObject({ pullId: pull.pullId, candidateId: pull.candidateId, createdBy: author });
      expect(pull.candidateId).not.toBe(before.candidateId);
    } else {
      expect(result.candidate).toBeNull();
      expect(pull.candidateId).toBe(before.candidateId);
    }

    expect(writesOf(desk)).toHaveLength(writes + 1);
    expectLockOrder(writesOf(desk).at(-1) ?? [], author);
    expect(receiptsOf(desk, author)).toBe(receipts + 1);
    expect(desk.database.state.events.slice(notices)).toMatchObject([{ kinds: ['pulls'], ids: [pull.pullId] }]);

    expect(checks).toMatchObject([{ name: 'transition', input: { to }, pull: before }]);
    expect(events).toMatchObject([
      { command: 'transition', before, input: { to, meta: { admin: { type: 'pr' } } }, result }
    ]);
    const [event] = events;
    expect(stepNames(event)).toEqual(steps);
    const inner = event.command === 'transition' ? event.steps : [];
    inner.forEach((step, index) => {
      expect(step).toMatchObject({
        before: { revision: before.revision + index },
        input: { operationId: event.input.operationId, expectedRevision: before.revision + index }
      });
      expect(Object.hasOwn(step.input, 'meta')).toBe(false);
    });
  });

  it.each(stays)(
    '%s → %s 同状态：不写平台的行，只留一条回执，两个钩子照样各一次、steps 为空；重放交回原回执',
    async (from, to) => {
      const { desk, checks, events } = await watchedDesk({
        afterCommand: async ({ app }, event) => {
          app.log(event.command);
          return { output: { kept: true } };
        }
      });
      const before = await pullAt(desk, from);
      const state = structuredClone(desk.database.state);
      checks.length = 0;
      events.length = 0;
      const request = { to, operationId: 'op-same' };
      const result = await transition(desk, author, before.pullId, request);
      expect(result).toEqual({ pull: before, candidate: null, extension: { kept: true } });

      const { pullReceipts, extension, ...rows } = desk.database.state;
      const { pullReceipts: receipts, extension: app, ...untouched } = state;
      expect(rows).toEqual(untouched);
      expect(Object.keys(pullReceipts)).toHaveLength(Object.keys(receipts).length + 1);
      expect(extension.log).toEqual([...app.log, 'transition']);
      expect(checks).toMatchObject([{ name: 'transition', pull: before }]);
      expect(events).toEqual([
        {
          command: 'transition',
          before,
          input: expect.anything(),
          steps: [],
          result: { pull: before, candidate: null }
        }
      ]);

      const settled = structuredClone(desk.database.state);
      expect(await transition(desk, author, before.pullId, request)).toEqual(result);
      expect(desk.database.state).toEqual(settled);
      expect([checks.length, events.length]).toEqual([1, 1]);
    }
  );

  it('同状态时扩展要发的通知照发：只有它的类别与标识', async () => {
    const { desk } = await watchedDesk({
      afterCommand: async (_context, { command }) =>
        command === 'transition' ? { announce: { kinds: ['notices'], ids: ['n'] } } : undefined
    });
    const { pullId } = await pullAt(desk, 'closed');
    const notices = desk.database.state.events.length;
    await transition(desk, author, pullId, { to: 'closed' });
    expect(desk.database.state.events.slice(notices)).toMatchObject([{ kinds: ['notices'], ids: ['n'] }]);
  });

  it.each(moves)('%s → %s：PR 与分开发 %j 的结果相同', async (from, to, steps) => {
    const [whole, split] = await Promise.all([new PriceDesk().open(), new PriceDesk().open()]);
    const [one, two] = [await pullAt(whole, from), await pullAt(split, from)];
    const { pull } = await transition(whole, author, one.pullId, { to });
    const { pullId } = two;
    const single: Record<string, () => Promise<unknown>> = {
      reopen: () => split.setState(author, pullId, 'open'),
      close: () => split.setState(author, pullId, 'closed'),
      draft: () => setDraft(split, pullId, to === 'draft'),
      candidate: () => split.candidate(author, pullId)
    };
    for (const step of steps) await single[step]();
    const anonymous = { pullId: null, candidateId: null };
    expect({ ...pull, ...anonymous }).toEqual({ ...(await split.view(admin, pullId)).pull, ...anonymous });
  });

  it.each(['review', 'draft', 'closed'] as const)('已合并 → %s：state（not_open），什么都没写', async to => {
    const { desk, events } = await watchedDesk();
    const { pullId } = await pullAt(desk, 'merged');
    const before = structuredClone(desk.database.state);
    events.length = 0;
    expect(await rejection(transition(desk, author, pullId, { to }))).toMatchObject({
      code: 'state',
      details: { problem: 'not_open', state: 'merged' }
    });
    expect(desk.database.state).toEqual(before);
    expect(events).toEqual([]);
  });

  it('带标题与描述：重开之后、改草稿之前先改它们；冲突选择与来源头交给生成候选；描述改成空串即去掉', async () => {
    const { desk, events } = await watchedDesk();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    const head = await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const { pullId } = await desk.create(author, 'tasks/raise');
    await setDraft(desk, pullId, true);
    await desk.setState(author, pullId, 'closed');
    await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    events.length = 0;
    const shown = { title: '涨价', description: '说明' };
    const sent = await transition(desk, author, pullId, {
      to: 'review',
      ...shown,
      resolutions: [pick('source')],
      expectedSourceHead: head
    });
    expect(stepNames(events[0])).toEqual(['reopen', 'edit', 'draft', 'candidate']);
    expect(sent.pull).toMatchObject({ ...shown, state: 'open', revision: 7 });
    expect(sent.pull.draft).toBeUndefined();
    expect(sent.candidate).toMatchObject({ source: head, conflicts: [], resolutions: [pick('source')] });

    events.length = 0;
    const closed = await transition(desk, author, pullId, { to: 'closed', description: '' });
    expect(stepNames(events[0])).toEqual(['edit', 'close']);
    expect(closed.pull).toMatchObject({ title: '涨价', state: 'closed', revision: 9 });
    expect(Object.hasOwn(closed.pull, 'description')).toBe(false);
  });

  it('转草稿与关闭清掉开启着的自动合并；送审不带冲突选择时有冲突也成功', async () => {
    const desk = await new PriceDesk().open();
    for (const to of ['draft', 'closed'] as const) {
      const { pullId } = await pullAt(desk, 'review', to);
      await autoMerge(desk, merger, pullId, true);
      expect((await transition(desk, merger, pullId, { to })).pull.autoMerge).toBeNull();
    }
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const { pullId } = await desk.create(author, 'tasks/raise');
    await setDraft(desk, pullId, true);
    await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    const { candidate } = await transition(desk, author, pullId, { to: 'review' });
    expect(candidate?.conflicts).toEqual([{ ...amountAt, base: 100, source: 120, target: 110 }]);
  });

  it('幂等：同一个操作 ID 换了目标或标题即 idempotency；重放交回原回执', async () => {
    const desk = await new PriceDesk().open();
    const { pullId, revision } = await pullAt(desk, 'draft');
    const request = { to: 'review' as const, operationId: 'op-transition', expectedRevision: revision };
    const first = await transition(desk, author, pullId, request);
    const settled = structuredClone(desk.database.state);
    expect(await transition(desk, author, pullId, request)).toEqual(first);
    for (const other of [
      { ...request, to: 'closed' as const },
      { ...request, title: '换了' }
    ])
      expect((await rejection(transition(desk, author, pullId, other))).code).toBe('idempotency');
    expect(desk.database.state).toEqual(settled);
  });
});

describe('P-E5 一步转到目标状态：拒绝都不留下任何行', () => {
  /** 发一条会被拒绝的请求，确认什么都没写，交出错误。 */
  async function refused<X, S>(desk: PriceDesk<X, S>, work: () => Promise<unknown>) {
    const before = structuredClone(desk.database.state);
    const { code, details } = await rejection(work());
    expect(desk.database.state).toEqual(before);
    return { code, details };
  }

  it('不能掌舵、修订号不对（同状态也核对）、PR 不存在', async () => {
    const desk = await new PriceDesk().open();
    const { pullId, revision } = await pullAt(desk, 'draft');
    for (const to of ['review', 'draft', 'closed'] as const) {
      expect(await refused(desk, () => transition(desk, reviewer, pullId, { to }))).toEqual({
        code: 'forbidden',
        details: { problem: 'needs_steer' }
      });
      expect(await refused(desk, () => transition(desk, author, pullId, { to, expectedRevision: 1 }))).toEqual({
        code: 'conflict',
        details: { revision }
      });
    }
    const command = parseTeamPullTransitionCommand({ operationId: operation(), expectedRevision: 1, to: 'closed' });
    expect((await refused(desk, () => transitionTeamPull(desk.as(author), 'missing', command))).code).toBe('not_found');
  });

  it('同状态还带着标题、描述、冲突选择或来源头：state（invalid_transition），不悄悄丢掉', async () => {
    const desk = await new PriceDesk().open();
    const { pullId } = await pullAt(desk, 'review');
    for (const extra of [{ title: '改' }, { description: '改' }, { resolutions: [] }, { expectedSourceHead: 't-1' }])
      expect(await refused(desk, () => transition(desk, author, pullId, { to: 'review', ...extra }))).toEqual({
        code: 'state',
        details: { problem: 'invalid_transition' }
      });
  });

  it('来源头对不上：stale（source_moved），已经执行的重开、改标题与转待审核一起回滚', async () => {
    const desk = await new PriceDesk().open();
    const { pullId } = await pullAt(desk, 'closed_draft');
    const request = { to: 'review' as const, title: '改', expectedSourceHead: 'elsewhere' };
    expect(await refused(desk, () => transition(desk, author, pullId, request))).toEqual({
      code: 'stale',
      details: { problem: 'source_moved', source: 't-1' }
    });
  });

  it('重开的规则照旧：同一来源另有打开着的 PR 即 pull_exists；扩展的 beforeOpenPull 拿到重开，拒绝即不成', async () => {
    const openings: unknown[] = [];
    const { desk } = await watchedDesk({
      beforeOpenPull: async (_context, opening) => {
        openings.push(opening.kind);
        if (opening.kind === 'reopen' && opening.pull.title === '不许重开')
          throw teamExtensionError('state', 'ext:frozen', '不许重开');
      }
    });
    const { pullId } = await pullAt(desk, 'closed');
    openings.length = 0;
    const other = await desk.create(author, 'tasks/t', { title: '不许重开' });
    for (const to of ['review', 'draft'] as const)
      expect(await refused(desk, () => transition(desk, author, pullId, { to }))).toEqual({
        code: 'state',
        details: { problem: 'pull_exists' }
      });
    await desk.setState(author, other.pullId, 'closed');
    expect((await refused(desk, () => transition(desk, author, other.pullId, { to: 'review' }))).details).toEqual({
      problem: 'ext:frozen'
    });
    expect(openings).toEqual(['create', 'reopen', 'reopen', 'reopen']);
  });
});

/** 平台的写入（含通知与回执）。 */
const platformWrites = new Set(['updatePull', 'insertCandidate', 'announce', 'writePullReceipt']);

/** 记下每个事务依次的平台写入；让第 `breakAt` 次写入失败（`null` 只记不失败）。内存库的 `failOn` 只拦第一次，这里要拦每一次。 */
class BreakingDesk extends MemoryTeamDatabase<DeskTx, DeskState> {
  breakAt: number | null = null;
  writes: string[] = [];

  constructor() {
    super({ extension: deskMemory });
  }

  override transaction<T>(work: (store: TeamPullStore, app: TeamAppBinding<DeskTx>) => Promise<T>): Promise<T> {
    const writes: string[] = [];
    this.writes = writes;
    return super.transaction((store, app) => work(this.#breaking(store, writes), app));
  }

  #breaking(store: TeamPullStore, writes: string[]): TeamPullStore {
    return new Proxy(store, {
      get: (target, property, receiver) => {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        const method = (value as (...args: unknown[]) => unknown).bind(target);
        const name = String(property);
        if (!platformWrites.has(name)) return method;
        return (...args: unknown[]) => {
          if (writes.push(name) === this.breakAt) return Promise.reject(new Error(`injected failure in ${name}`));
          return method(...args);
        };
      }
    });
  }
}

describe('P-E5 一步转到目标状态：任何一步失败整笔回滚', () => {
  const steps = [
    'updatePull',
    'updatePull',
    'updatePull',
    'insertCandidate',
    'updatePull',
    'announce',
    'writePullReceipt'
  ];
  const request = { to: 'review' as const, title: '改', operationId: 'op-break' };
  const logging: TeamServerExtension<DeskTx> = { afterCommand: async ({ app }, event) => void app.log(event.command) };

  it.each(steps.map((method, index) => [index + 1, method] as const))(
    '重开、改标题、转待审核与生成候选的第 %d 次写入（%s）失败：平台与应用的行都不变，用同一个操作 ID 重试即成',
    async (breakAt, method) => {
      const database = new BreakingDesk();
      const desk = await new PriceDesk(prices, database, logging).open();
      const { pullId, revision } = await pullAt(desk, 'closed_draft');
      const before = structuredClone(database.state);
      database.breakAt = breakAt;
      const command = parseTeamPullTransitionCommand({ ...request, expectedRevision: revision });
      await expect(transitionTeamPull(desk.as(author), pullId, command)).rejects.toThrow(
        `injected failure in ${method}`
      );
      expect(database.state).toEqual(before);
      database.breakAt = null;
      const { pull } = await transitionTeamPull(desk.as(author), pullId, command);
      expect(database.writes).toEqual(steps);
      expect(pull).toMatchObject({ title: '改', state: 'open', revision: revision + 4 });
    }
  );

  it('afterCommand 抛错：它写下的行与平台的一起回滚；同状态也一样', async () => {
    const { desk } = await watchedDesk({
      afterCommand: async ({ app }, event) => {
        app.log(event.command);
        if (event.command === 'transition') throw teamExtensionError('limit', 'ext:quota', '超过配额');
        return undefined;
      }
    });
    const { pullId } = await pullAt(desk, 'closed_draft');
    const before = structuredClone(desk.database.state);
    for (const to of ['review', 'closed'] as const)
      expect((await rejection(transition(desk, author, pullId, { to }))).details).toEqual({ problem: 'ext:quota' });
    expect(desk.database.state).toEqual(before);
  });
});

describe('P-E5 一步转到目标状态的请求体', () => {
  const body = { operationId: 'op-1', expectedRevision: 3, to: 'review' };
  const field = (extra: object) => {
    try {
      parseTeamPullTransitionCommand({ ...body, ...extra });
    } catch (error) {
      expect(error).toBeInstanceOf(TeamCommitError);
      return (error as TeamCommitError).details['field'];
    }
    throw new Error('应当被拒绝');
  };

  it('带了的才出现；meta 原样带上', () => {
    expect(parseTeamPullTransitionCommand(body)).toEqual(body);
    const full = {
      ...body,
      title: '改',
      description: '',
      resolutions: [pick('target')],
      expectedSourceHead: 't-1',
      meta: { ticket: 'T-1' }
    };
    expect(parseTeamPullTransitionCommand(full)).toEqual(full);
  });

  it('缺字段、多字段、类型不对都以 invalid 指明字段；冲突选择与来源头只在转到待审核时收', () => {
    expect(field({ to: 'open' })).toBe('to');
    expect(field({ to: undefined })).toBe('to');
    expect(field({ expectedRevision: -1 })).toBe('expectedRevision');
    expect(field({ title: ' ' })).toBe('title');
    expect(field({ description: 1 })).toBe('description');
    expect(field({ resolutions: {} })).toBe('resolutions');
    expect(field({ expectedSourceHead: '' })).toBe('expectedSourceHead');
    expect(field({ meta: [] })).toBe('meta');
    expect(field({ draft: true })).toBe('draft');
    for (const to of ['draft', 'closed']) {
      expect(field({ to, resolutions: [] })).toBe('resolutions');
      expect(field({ to, expectedSourceHead: 't-1' })).toBe('expectedSourceHead');
    }
  });

  it('冲突选择太多：limit（resolution_limit），与生成候选相同', () => {
    const resolutions = Array.from({ length: 10_001 }, () => pick('source'));
    expect(() => parseTeamPullTransitionCommand({ ...body, resolutions })).toThrow(
      expect.objectContaining({ code: 'limit', details: { problem: 'resolution_limit', limit: 10_000 } })
    );
  });
});
