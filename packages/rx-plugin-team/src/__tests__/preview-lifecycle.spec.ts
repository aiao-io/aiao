/**
 * US-339：数据 PR 的预览生命周期——审核者刷新过期的候选、审核中推送当场重算、关闭后仍可撤销要求修改、描述与草稿、改指来源、
 * 记录数上限与空合并。经内存存储走解析与领域引擎（与命令入口同一组函数），逐条对 AC#1～#8；命令入口、客户端与会话见
 * `preview-client.spec.ts`，三端绑定的 AC#9 见各绑定包的 `use-team-pull.spec.ts`，真栈的 AC#10 见 `stack/preview.stack.spec.ts`。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { TeamCommitError } from '../commit-protocol.js';
import { teamCandidateRecordLimit, type TeamMergePolicy, type TeamResolution } from '../pull-protocol.js';
import type { TeamChangeUnit } from '../pull-records.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import type { TeamCommandEvent, TeamServerExtension } from '../server/extension.js';
import {
  createTeamPull,
  editTeamPull,
  generateTeamCandidate,
  mergeTeamBranch,
  retargetTeamPull,
  setTeamAutoMerge,
  setTeamPullDraft,
  submitTeamPull
} from '../server/pull-engine.js';
import {
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamPullCreateCommand,
  parseTeamPullDraftCommand,
  parseTeamPullEditCommand,
  parseTeamPullRetargetCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { uploadBody } from './commit-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  now,
  PriceDesk,
  prices,
  priceUnit,
  reader,
  reviewer,
  taskCommit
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

let operations = 0;
const operation = () => `preview-${++operations}`;

const amountAt = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount' };
const pick = (choice: TeamResolution['choice']): TeamResolution => ({ ...amountAt, choice }) as TeamResolution;
const insert = (id: string, fields: Record<string, unknown> = {}) =>
  priceUnit('insert', id, { id, sku: id, amount: 1, ...fields });

/** 以某个用户生成（或刷新）候选：预期的 PR 修订号默认取读到的。 */
async function refresh<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  options: { readonly resolutions?: TeamResolution[]; readonly expectedRevision?: number } = {}
) {
  const { pull } = await desk.view(admin, pullId);
  const body = {
    operationId: operation(),
    expectedRevision: options.expectedRevision ?? pull.revision,
    resolutions: options.resolutions ?? []
  };
  return generateTeamCandidate(desk.as(userId), pullId, parseTeamCandidateCommand(body));
}

/** 打开了「审核中推送当场重算」的上传（给了扩展时一并带上）。 */
function push<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  ref: string,
  expectedHead: string | null,
  commits: readonly CommitExchangeRecord[]
) {
  const command = parseTeamCommitUpload(desk.partition, uploadBody(ref, expectedHead, commits, operation()));
  const { extension } = desk;
  if (extension === undefined)
    return uploadTeamCommits(desk.database, userId, command, { now, regenerateOnPush: true });
  return uploadTeamCommits(desk.database, userId, command, { now, extension, regenerateOnPush: true });
}

/** 建 PR：可带描述、建为草稿。 */
function create<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  sourceRef: string,
  extra: { readonly description?: string; readonly draft?: boolean } = {}
) {
  const body = { operationId: operation(), sourceRef, title: sourceRef, ...extra };
  return createTeamPull(desk.as(userId), parseTeamPullCreateCommand(body));
}

async function edit<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  changes: { readonly title?: string; readonly description?: string },
  expectedRevision?: number
) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: expectedRevision ?? pull.revision, ...changes };
  return editTeamPull(desk.as(userId), pullId, parseTeamPullEditCommand(body));
}

async function setDraft<X, S>(desk: PriceDesk<X, S>, userId: string, pullId: string, draft: boolean) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: pull.revision, draft };
  return setTeamPullDraft(desk.as(userId), pullId, parseTeamPullDraftCommand(body));
}

async function retarget<X, S>(
  desk: PriceDesk<X, S>,
  userId: string,
  pullId: string,
  sourceRef: string,
  expectedRevision?: number
) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), expectedRevision: expectedRevision ?? pull.revision, sourceRef };
  return retargetTeamPull(desk.as(userId), pullId, parseTeamPullRetargetCommand(body));
}

async function autoMerge<X, S>(desk: PriceDesk<X, S>, userId: string, pullId: string, enabled: boolean) {
  const { pull } = await desk.view(admin, pullId);
  const body = { operationId: operation(), enabled, expectedRevision: pull.revision };
  return setTeamAutoMerge(desk.as(userId), pullId, parseTeamAutoMergeCommand(body));
}

/** 作者开一条新增价格的任务分支，建 PR 并生成候选。 */
async function raised<X, S>(desk: PriceDesk<X, S>, name = 't', units: TeamChangeUnit[] = [insert(`${name}-p`)]) {
  await desk.task(author, name, units);
  const pull = await desk.create(author, `tasks/${name}`);
  const candidate = await desk.candidate(author, pull.pullId);
  return { pull, candidate };
}

/** 只记事件的扩展：每条写命令的 `afterCommand` 事件按先后记下。 */
function recorder(): { readonly extension: TeamServerExtension; readonly events: TeamCommandEvent[] } {
  const events: TeamCommandEvent[] = [];
  return {
    events,
    extension: {
      afterCommand: async (_context, event) => {
        events.push(structuredClone(event));
      }
    }
  };
}

/** 单阶段：一名不指定的审核者（平台默认规则）。 */
const single: TeamMergePolicy = { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false };

describe('AC#1 只有 review 的审核者刷新过期的候选', () => {
  it('主干前进之后刷新成功、绑定新的主干头；再刷新以 state 拒绝；带冲突选择以 forbidden 拒绝', async () => {
    const desk = await new PriceDesk().open();
    const { pull, candidate } = await raised(desk);
    expect((await desk.view(reviewer, pull.pullId)).viewer.can.refreshCandidate).toBe(false);
    await desk.land(admin, 'other', [insert('o1')]);
    const stale = await desk.view(reviewer, pull.pullId);
    expect(stale).toMatchObject({ current: false, blockers: ['stale', 'approvals_missing'] });
    expect(stale.viewer.can).toMatchObject({ refreshCandidate: true, generateCandidate: false });
    expect((await desk.view(reader, pull.pullId)).viewer.can.refreshCandidate).toBe(false);

    const refreshed = await refresh(desk, reviewer, pull.pullId);
    expect(refreshed).toMatchObject({ createdBy: reviewer, source: candidate.source, target: desk.trunk() });
    expect(refreshed.candidateId).not.toBe(candidate.candidateId);
    const view = await desk.view(reviewer, pull.pullId);
    expect(view).toMatchObject({ current: true, pull: { revision: 3, candidateId: refreshed.candidateId } });
    expect(view.viewer.can).toMatchObject({ refreshCandidate: false, approve: true });

    const before = structuredClone(desk.database.state);
    expect(await rejection(refresh(desk, reviewer, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'candidate_current' }
    });
    await desk.land(admin, 'more', [insert('o2')]);
    const after = structuredClone(desk.database.state);
    expect(await rejection(refresh(desk, reviewer, pull.pullId, { resolutions: [pick('source')] }))).toMatchObject({
      code: 'forbidden',
      details: { problem: 'refresh_only' }
    });
    expect(desk.database.state).toEqual(after);
    expect(before.candidates).not.toEqual(after.candidates);
  });

  it('只读成员、还没有候选时的审核者照旧 needs_steer；作者与合并者照旧随时可以生成、可以带选择', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('p1')]);
    const pull = await desk.create(author, 'tasks/t');
    expect((await rejection(refresh(desk, reviewer, pull.pullId))).details).toEqual({ problem: 'needs_steer' });
    await desk.candidate(author, pull.pullId);
    await desk.land(admin, 'other', [insert('o1')]);
    expect((await rejection(refresh(desk, reader, pull.pullId))).details).toEqual({ problem: 'needs_steer' });
    expect(await refresh(desk, author, pull.pullId)).toMatchObject({ createdBy: author, target: desk.trunk() });
    expect(await refresh(desk, merger, pull.pullId)).toMatchObject({ createdBy: merger, target: desk.trunk() });
  });

  it('草稿上审核者不能刷新（state、draft）', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [insert('p1')]);
    const pull = await create(desk, author, 'tasks/t', { draft: true });
    await desk.candidate(author, pull.pullId);
    await desk.land(admin, 'other', [insert('o1')]);
    expect((await desk.view(reviewer, pull.pullId)).viewer.can.refreshCandidate).toBe(false);
    expect((await desk.view(author, pull.pullId)).viewer.can.refreshCandidate).toBe(true);
    expect(await rejection(refresh(desk, reviewer, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'draft' }
    });
  });
});

describe('AC#2 两名审核者同时刷新', () => {
  it('一人成功，另一人得到 conflict（PR 修订号已变），候选只生成一次', async () => {
    const desk = await new PriceDesk(prices, new MemoryTeamDatabase({ serialize: true })).open();
    const { pull } = await raised(desk);
    await desk.land(admin, 'other', [insert('o1')]);
    const { revision } = (await desk.view(admin, pull.pullId)).pull;
    const candidates = Object.keys(desk.database.state.candidates).length;
    const results = await Promise.allSettled([
      refresh(desk, reviewer, pull.pullId, { expectedRevision: revision }),
      refresh(desk, finance, pull.pullId, { expectedRevision: revision })
    ]);
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find(result => result.status === 'rejected');
    expect(failed?.status === 'rejected' && failed.reason).toMatchObject({
      code: 'conflict',
      details: { revision: revision + 1 }
    });
    expect(Object.keys(desk.database.state.candidates)).toHaveLength(candidates + 1);
    expect((await desk.view(admin, pull.pullId)).current).toBe(true);
  });
});

describe('AC#3 审核中推送：上传的同一个事务里重算候选', () => {
  it('新候选绑定新的来源头、旧批准不再计数、自动合并关闭，扩展收到「有新版本」与已批准的审核者；锁不碰团队行', async () => {
    const { extension, events } = recorder();
    const desk = await new PriceDesk(prices, undefined, extension).open();
    const { pull, candidate } = await raised(desk);
    await desk.approve(reviewer, pull.pullId);
    await autoMerge(desk, merger, pull.pullId, true);
    const before = (await desk.view(admin, pull.pullId)).pull;
    events.length = 0;
    const transaction = desk.database.lockLog.length;

    const receipt = await push(desk, author, 'tasks/t', 't-1', [
      taskCommit('t-2', 't-1', author, [priceUnit('update', 't-p', { amount: 2 }, { amount: 1 })])
    ]);
    expect(receipt).toMatchObject({ ref: 'tasks/t', head: 't-2', created: 1 });
    const view = await desk.view(admin, pull.pullId);
    expect(view.candidate).toMatchObject({ source: 't-2', target: desk.trunk(), createdBy: author, resolutions: [] });
    expect(view.candidate?.candidateId).not.toBe(candidate.candidateId);
    expect(view.pull).toMatchObject({ revision: before.revision + 1, autoMerge: null });
    expect(view).toMatchObject({ current: true, blockers: ['approvals_missing'] });
    expect(view.stages.map(stage => stage.approverIds)).toEqual([[]]);
    expect(view.reviews).toHaveLength(1);

    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event.command).toBe('upload');
    if (event.command !== 'upload') return;
    expect(event.regenerated).toMatchObject({
      before: { pullId: pull.pullId, revision: before.revision },
      pull: { pullId: pull.pullId, revision: before.revision + 1, autoMerge: null },
      previous: { candidateId: candidate.candidateId },
      candidate: { candidateId: view.candidate?.candidateId, source: 't-2' },
      approvedBy: [reviewer],
      autoMerge: { enabledBy: merger, sourceHead: 't-1' }
    });
    expect(desk.database.lockLog[transaction]).toEqual([
      { lock: 'member', key: author },
      { lock: 'pull', key: pull.pullId },
      { lock: 'ref', key: 'main' },
      { lock: 'ref', key: 'tasks/t' }
    ]);
  });

  it('刚写下的提交从手上取：只从存储读它们之前的那一段，哪怕这一批里有已经上传过的；算出的与事后从存储重算的相同', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    const amount = (from: number, to: number) => [priceUnit('update', 't-p', { amount: to }, { amount: from })];
    const second = taskCommit('t-2', 't-1', author, amount(1, 2));
    const third = taskCommit('t-3', 't-2', author, [...amount(2, 3), insert('t-q')]);
    const fourth = taskCommit('t-4', 't-3', author, amount(3, 4));
    // 另一条引用先带上了第二个提交：这一批里它已经存在，新写入的只有后两个
    await desk.upload(author, 'tasks/other', null, [second]);
    const chains: string[] = [];
    const transaction: PriceDesk['database']['transaction'] = work =>
      desk.database.transaction((store, app) => {
        const readTaskChain = store.readTaskChain.bind(store);
        store.readTaskChain = async (partition, head, limit) => {
          const chain = await readTaskChain(partition, head, limit);
          chains.push(`${head} ${limit}: ${chain.kind === 'mainline' ? chain.commits.map(item => item.commitId) : ''}`);
          return chain;
        };
        return work(store, app);
      });
    const body = uploadBody('tasks/t', 't-1', [second, third, fourth], operation());
    const command = parseTeamCommitUpload(desk.partition, body);
    const receipt = await uploadTeamCommits({ transaction }, author, command, { now, regenerateOnPush: true });
    expect(receipt).toMatchObject({ head: 't-4', created: 2 });
    expect(chains).toEqual(['t-2 9998: t-1,t-2']);

    const { candidate } = await desk.view(admin, pull.pullId);
    expect(candidate).toMatchObject({ source: 't-4', target: desk.trunk(), summary: { inserted: 2, updated: 0 } });
    const again = await desk.candidate(author, pull.pullId);
    expect(again.candidateId).not.toBe(candidate?.candidateId);
    expect(again).toMatchObject({ base: candidate?.base, digest: candidate?.digest, summary: candidate?.summary });
  });

  it('上传失败时这些都不发生：候选、PR、引用与回执都不变', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await desk.approve(reviewer, pull.pullId);
    const before = structuredClone(desk.database.state);
    desk.database.failOn('insertCandidate');
    const next = taskCommit('t-2', 't-1', author, [priceUnit('update', 't-p', { amount: 2 }, { amount: 1 })]);
    await expect(push(desk, author, 'tasks/t', 't-1', [next])).rejects.toThrow('injected failure in insertCandidate');
    expect(desk.database.state).toEqual(before);
  });

  it('草稿与已关闭的 PR 只让候选过期；不打开这个选项时与之前相同', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 'd', [insert('d1')]);
    const draft = await create(desk, author, 'tasks/d', { draft: true });
    await desk.candidate(author, draft.pullId);
    const transaction = desk.database.lockLog.length;
    await push(desk, author, 'tasks/d', 'd-1', [taskCommit('d-2', 'd-1', author, [insert('d2')])]);
    expect(desk.database.lockLog[transaction]?.map(event => event.lock)).toEqual(['member', 'ref']);
    expect(await desk.view(admin, draft.pullId)).toMatchObject({ current: false, pull: { revision: 2 } });

    const { pull: closed } = await raised(desk, 'c');
    await desk.setState(author, closed.pullId, 'closed');
    await push(desk, author, 'tasks/c', 'c-1', [taskCommit('c-2', 'c-1', author, [insert('c2')])]);
    expect(await desk.view(admin, closed.pullId)).toMatchObject({ current: false, pull: { revision: 3 } });

    const { pull: plain } = await raised(desk, 'p');
    await desk.upload(author, 'tasks/p', 'p-1', [taskCommit('p-2', 'p-1', author, [insert('p2')])]);
    expect(await desk.view(admin, plain.pullId)).toMatchObject({ current: false, pull: { revision: 2 } });
  });
});

describe('AC#4 审核中推送的新版本与主干冲突', () => {
  it('照样生成新候选，带冲突、没有选择', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
    const pull = await desk.create(author, 'tasks/raise');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
    await push(desk, author, 'tasks/raise', 'raise-1', [
      taskCommit('raise-2', 'raise-1', author, [priceUnit('update', 'p1', { currency: 'USD' }, { currency: null })])
    ]);
    const view = await desk.view(reviewer, pull.pullId);
    expect(view.candidate).toMatchObject({ source: 'raise-2', target: desk.trunk(), resolutions: [] });
    expect(view.candidate?.conflicts).toEqual([{ ...amountAt, base: 100, source: 120, target: 110 }]);
    expect(view).toMatchObject({ current: true, blockers: ['conflicts', 'approvals_missing'] });
    expect(view.viewer.can).toMatchObject({ approve: false, refreshCandidate: false });
  });
});

/** 按分支延续的要求修改（Admin C12）由扩展计算：同一来源上别的 PR（含已关闭的）里仍生效的要求修改阻塞合并。 */
const lineage: TeamServerExtension = {
  mergeBlockers: async ({ reads, partition }, pull) => {
    const others = (await reads.listPulls(partition, 100)).filter(
      other => other.sourceRef === pull.sourceRef && other.pullId !== pull.pullId
    );
    const blocking: string[] = [];
    for (const other of others) {
      const active = new Set<string>();
      for (const review of await reads.readReviews(partition, other.pullId)) {
        if (review.verdict === 'request_changes') active.add(review.reviewerId);
        else active.delete(review.dismissedReviewerId ?? review.reviewerId);
      }
      blocking.push(...active);
    }
    return blocking.length > 0 ? [{ reason: 'ext:branch_changes_requested', details: { reviewers: blocking } }] : [];
  }
};

describe('AC#5 关闭而未合并的 PR 上撤销要求修改', () => {
  it('持有 manage 与 review 的成员写理由撤销并写审计；不带理由以 invalid 拒绝；撤销之后同一分支上新 PR 的阻塞不再有它', async () => {
    const desk = await new PriceDesk(prices, undefined, lineage).open();
    const { pull: first } = await raised(desk);
    await desk.requestChanges(finance, first.pullId);
    await desk.setState(author, first.pullId, 'closed');
    const second = await desk.create(author, 'tasks/t');
    await desk.candidate(author, second.pullId);
    await desk.approve(reviewer, second.pullId);
    expect(await desk.view(merger, second.pullId)).toMatchObject({
      blockers: ['extension'],
      extensionBlockers: [{ reason: 'ext:branch_changes_requested', details: { reviewers: [finance] } }]
    });
    expect((await desk.view(admin, first.pullId)).viewer.can.dismiss).toBe(true);
    expect((await desk.view(reviewer, first.pullId)).viewer.can.dismiss).toBe(false);
    expect((await rejection(desk.dismiss(reviewer, first.pullId, finance))).details['problem']).toBe('needs_manage');

    const dismissed = await desk.dismiss(admin, first.pullId, finance);
    expect(dismissed).toMatchObject({ verdict: 'dismiss', dismissedReviewerId: finance, reviewerId: admin });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'dismiss',
      pullId: first.pullId,
      actorId: admin,
      details: { reviewerId: finance, reason: '审核者已离开' }
    });
    const again = () =>
      parseTeamReviewCommand({
        operationId: operation(),
        verdict: 'dismiss',
        reviewerId: finance,
        expectedRevision: 2
      });
    expect(again).toThrow(
      expect.objectContaining({ code: 'invalid', details: { problem: 'invalid_request', field: 'reason' } })
    );
    expect(await desk.view(merger, second.pullId)).toMatchObject({ blockers: [], extensionBlockers: [] });
    expect(await desk.merge(merger, second.pullId)).toMatchObject({ pullId: second.pullId });
  });

  it('已合并的 PR 上不能撤销（state、not_open）；关闭的 PR 上照旧不能批准', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await desk.requestChanges(finance, pull.pullId);
    await desk.setState(author, pull.pullId, 'closed');
    expect((await rejection(desk.approve(reviewer, pull.pullId))).details['problem']).toBe('not_open');
    await desk.setState(author, pull.pullId, 'open');
    await desk.dismiss(admin, pull.pullId, finance);
    await desk.requestChanges(finance, pull.pullId);
    await desk.approve(finance, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    await desk.merge(merger, pull.pullId);
    expect((await rejection(desk.dismiss(admin, pull.pullId, finance))).details['problem']).toBe('not_open');
  });
});

describe('AC#6 描述与草稿', () => {
  it('草稿上批准与合并以 state 拒绝；改描述 PR 修订号加一；转为待审核之后批准照常', async () => {
    const { extension, events } = recorder();
    const desk = await new PriceDesk(prices, undefined, extension).open();
    await desk.task(author, 't', [insert('p1')]);
    events.length = 0;
    const pull = await create(desk, author, 'tasks/t', { description: '把 p1 上架', draft: true });
    expect(pull).toMatchObject({ draft: true, description: '把 p1 上架', revision: 1 });
    const candidate = await desk.candidate(author, pull.pullId);
    const drafted = await desk.view(reviewer, pull.pullId);
    expect(drafted).toMatchObject({ current: true, blockers: ['draft', 'approvals_missing'] });
    expect(drafted.viewer.can).toMatchObject({ approve: false, requestChanges: false, markReady: false });
    expect((await desk.view(author, pull.pullId)).viewer.can).toMatchObject({
      edit: true,
      markReady: true,
      convertToDraft: false
    });
    expect(await rejection(desk.approve(reviewer, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'draft' }
    });
    expect(await rejection(desk.requestChanges(finance, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'draft' }
    });
    expect(await rejection(desk.merge(merger, pull.pullId))).toMatchObject({
      code: 'state',
      details: { problem: 'draft' }
    });
    expect(await rejection(autoMerge(desk, merger, pull.pullId, true))).toMatchObject({
      code: 'state',
      details: { problem: 'draft' }
    });

    const edited = await edit(desk, author, pull.pullId, { description: '把 p1 上架，价格 1 元' });
    expect(edited).toMatchObject({ revision: 3, description: '把 p1 上架，价格 1 元', title: 'tasks/t', draft: true });
    expect(await rejection(edit(desk, author, pull.pullId, { description: '旧的' }, 2))).toMatchObject({
      code: 'conflict',
      details: { revision: 3 }
    });
    expect((await rejection(edit(desk, reviewer, pull.pullId, { title: '改名' }))).details).toEqual({
      problem: 'needs_steer'
    });
    expect(await edit(desk, author, pull.pullId, { title: '上架 p1', description: '' })).not.toHaveProperty(
      'description'
    );

    const ready = await setDraft(desk, author, pull.pullId, false);
    expect(ready).toMatchObject({ revision: 5, state: 'open' });
    expect(ready).not.toHaveProperty('draft');
    expect(await rejection(setDraft(desk, author, pull.pullId, false))).toMatchObject({
      code: 'state',
      details: { problem: 'invalid_transition' }
    });
    expect(await desk.approve(reviewer, pull.pullId, candidate.candidateId)).toMatchObject({ verdict: 'approve' });
    expect(events.map(event => event.command)).toEqual(['create', 'candidate', 'edit', 'edit', 'draft', 'review']);
    expect(events[2]).toMatchObject({
      command: 'edit',
      before: { revision: 2 },
      input: { description: '把 p1 上架，价格 1 元' },
      result: { revision: 3 }
    });
  });

  it('转回草稿清掉开启着的自动合并；一步送审可带描述；草稿照样占住来源', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await autoMerge(desk, merger, pull.pullId, true);
    expect((await desk.view(author, pull.pullId)).viewer.can.convertToDraft).toBe(true);
    expect(await setDraft(desk, author, pull.pullId, true)).toMatchObject({ draft: true, autoMerge: null });
    expect((await rejection(desk.create(author, 'tasks/t'))).details['problem']).toBe('pull_exists');
    const head = await desk.task(author, 's', [insert('s1')]);
    const body = {
      operationId: operation(),
      sourceRef: 'tasks/s',
      title: 's',
      description: '说明',
      expectedSourceHead: head
    };
    const submitted = await submitTeamPull(desk.as(author), parseTeamSubmitCommand(body));
    expect(submitted.pull).toMatchObject({ description: '说明', revision: 2 });
    expect(submitted.pull).not.toHaveProperty('draft');
  });
});

describe('AC#7 改指来源', () => {
  it('作者带预期修订号改指接替分支：PR 标识与审核历史保留，候选与批准过期，审计记下新旧来源；别的 PR 改指同一条以 state 拒绝', async () => {
    const { extension, events } = recorder();
    const desk = await new PriceDesk(prices, undefined, extension).open();
    const { pull, candidate } = await raised(desk);
    await desk.approve(reviewer, pull.pullId);
    await autoMerge(desk, merger, pull.pullId, true);
    await desk.task(author, 't2', [insert('t-p'), insert('t-q')]);
    expect((await desk.view(author, pull.pullId)).viewer.can.retarget).toBe(true);
    expect((await desk.view(reviewer, pull.pullId)).viewer.can.retarget).toBe(false);
    const { revision } = (await desk.view(admin, pull.pullId)).pull;

    const moved = await retarget(desk, author, pull.pullId, 'tasks/t2', revision);
    expect(moved).toMatchObject({
      pullId: pull.pullId,
      sourceRef: 'tasks/t2',
      candidateId: null,
      autoMerge: null,
      revision: revision + 1
    });
    const view = await desk.view(admin, pull.pullId);
    expect(view.reviews.map(review => [review.reviewerId, review.candidateId])).toEqual([
      [reviewer, candidate.candidateId]
    ]);
    expect(view).toMatchObject({ candidate: null, blockers: ['no_candidate', 'approvals_missing'] });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'retarget',
      pullId: pull.pullId,
      candidateId: candidate.candidateId,
      actorId: author,
      details: { from: 'tasks/t', to: 'tasks/t2', head: 't2-1' }
    });
    expect(events.at(-1)).toMatchObject({
      command: 'retarget',
      before: { sourceRef: 'tasks/t' },
      input: { sourceRef: 'tasks/t2' },
      result: { sourceRef: 'tasks/t2' }
    });
    const fresh = await desk.candidate(author, pull.pullId);
    expect(fresh).toMatchObject({ source: 't2-1', summary: { inserted: 2 } });

    await desk.task(merger, 'm', [insert('m1')]);
    const other = await desk.create(merger, 'tasks/m');
    expect(await rejection(retarget(desk, merger, other.pullId, 'tasks/t2'))).toMatchObject({
      code: 'state',
      details: { problem: 'pull_exists', pullId: pull.pullId }
    });
    expect(await rejection(retarget(desk, admin, other.pullId, 'tasks/t2'))).toMatchObject({ code: 'state' });
  });

  it('权限、修订号与来源的检查；持有 manage 的成员可以改指别人的 PR，原来的来源可以再开 PR', async () => {
    const desk = await new PriceDesk().open();
    const { pull } = await raised(desk);
    await desk.task(author, 'n', [insert('n1')]);
    expect((await rejection(retarget(desk, reviewer, pull.pullId, 'tasks/n'))).details).toEqual({
      problem: 'needs_retarget'
    });
    expect((await rejection(retarget(desk, merger, pull.pullId, 'tasks/n'))).details).toEqual({
      problem: 'needs_retarget'
    });
    expect((await rejection(retarget(desk, author, pull.pullId, 'tasks/n', 1))).code).toBe('conflict');
    expect((await rejection(retarget(desk, author, pull.pullId, 'tasks/none'))).details).toMatchObject({
      problem: 'no_source'
    });
    expect((await rejection(retarget(desk, author, pull.pullId, 'tasks/t'))).details).toMatchObject({
      problem: 'same_source'
    });
    expect((await rejection(retarget(desk, author, pull.pullId, 'main'))).details).toMatchObject({
      problem: 'source_is_trunk'
    });
    expect(await retarget(desk, admin, pull.pullId, 'tasks/n')).toMatchObject({ sourceRef: 'tasks/n' });
    expect(await desk.create(author, 'tasks/t')).toMatchObject({ sourceRef: 'tasks/t', state: 'open' });
    await desk.setState(author, pull.pullId, 'closed');
    expect((await rejection(retarget(desk, author, pull.pullId, 'tasks/t'))).details).toMatchObject({
      problem: 'not_open'
    });
  });
});

/** 一个提交里插入 `count` 条价格。 */
function bulk(count: number): TeamChangeUnit[] {
  return Array.from({ length: count }, (_, index) => insert(`b${index}`));
}

describe('AC#8 记录数上限与空合并', () => {
  it(`候选改动超过 ${teamCandidateRecordLimit} 条记录：生成候选、一步送审与一键合并都以 limit 拒绝，写明条数与上限`, async () => {
    const desk = await new PriceDesk().open({ stages: [], keepApprovals: false });
    const head = await desk.task(author, 'big', bulk(teamCandidateRecordLimit + 1));
    const pull = await desk.create(author, 'tasks/big');
    const before = structuredClone(desk.database.state);
    const limit = { code: 'limit', details: { problem: 'too_many_records', count: 10_001, limit: 10_000 } };
    expect(await rejection(desk.candidate(author, pull.pullId))).toMatchObject(limit);
    expect(desk.database.state).toEqual(before);
    await desk.setState(author, pull.pullId, 'closed');
    const body = { operationId: operation(), sourceRef: 'tasks/big', title: 'big', expectedSourceHead: head };
    expect(await rejection(submitTeamPull(desk.as(author), parseTeamSubmitCommand(body)))).toMatchObject(limit);
    const quick = { ...body, operationId: operation() };
    expect(await rejection(mergeTeamBranch(desk.as(merger), parseTeamSubmitCommand(quick)))).toMatchObject(limit);
  }, 60_000);

  it('候选结果没有改动：读 PR 的阻塞带 empty，合并以 empty 拒绝、什么都不写，PR 仍可关闭', async () => {
    const desk = await new PriceDesk().open(single);
    await desk.task(
      author,
      'noop',
      [priceUnit('insert', 'n1', { id: 'n1', sku: 'N', amount: 1 })],
      [priceUnit('delete', 'n1', null, { id: 'n1', sku: 'N', amount: 1 })]
    );
    const pull = await desk.create(author, 'tasks/noop');
    const candidate = await desk.candidate(author, pull.pullId);
    expect(candidate.summary).toEqual({ inserted: 0, updated: 0, deleted: 0 });
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['empty', 'approvals_missing']);
    const before = structuredClone(desk.database.state);
    expect(await rejection(desk.merge(merger, pull.pullId))).toMatchObject({
      code: 'empty',
      details: { problem: 'empty_result' }
    });
    expect(desk.database.state).toEqual(before);
    await desk.approve(reviewer, pull.pullId);
    expect(await desk.view(merger, pull.pullId)).toMatchObject({
      blockers: ['empty'],
      viewer: { can: { merge: false } }
    });
    expect((await rejection(desk.merge(merger, pull.pullId))).code).toBe('empty');
    expect(await desk.setState(author, pull.pullId, 'closed')).toMatchObject({ state: 'closed' });
  });
});
