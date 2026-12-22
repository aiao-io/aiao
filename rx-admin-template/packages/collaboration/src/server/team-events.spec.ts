/**
 * 平台命令事件的归一（ADMIN-US-290 阶段 C，构建计划 §4.4、T11）：组合命令（一步送审、一键合并、批准并合并、一步转到目标状态）是一条
 * 事件、`steps` 里依次是单步；自动合并嵌在批准的 `autoMerge` 里；审核中推送重算的候选挂在上传事件的 `regenerated` 上。事件由内存命令入口真正交出
 * （`memoryTeamServer()`，与 Node、Edge 两个入口同一个处理函数），归一之后合并、候选与审核各自是一张平的列表。
 */
import type { TeamCandidate, TeamPull, TeamPullTransitionResult, TeamSubmitResult } from '@aiao/rx-plugin-team';
import type { TeamCommandEvent } from '@aiao/rx-plugin-team/server';
import { describe, expect, it } from 'vitest';
import { candidatesOf, lapsesOf, mergesOf, reviewsOf, stepsOf } from './team-events.js';
import { deskMembers, priceUnit, TeamDesk, trunkRef } from './team-server.testing.js';

const { owner, reviewer, merger, admin } = deskMembers;
const oneStage = {
  stages: [{ id: 's1', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false,
  mergeMethod: 'squash' as const
};
const direct = { stages: [], keepApprovals: false, mergeMethod: 'squash' as const };

/** 一个记下每条 `afterCommand` 事件的工作台。 */
async function recordingDesk(policy: typeof oneStage | typeof direct, regenerateOnPush = false) {
  const events: TeamCommandEvent[] = [];
  const desk = new TeamDesk({
    extension: {
      afterCommand: async (_context, event) => {
        events.push(event);
      }
    },
    regenerateOnPush
  });
  await desk.open(policy);
  events.length = 0;
  return { desk, events, last: () => events[events.length - 1] };
}

/** 所有者在一条分支上改一个价格，再一步送审。 */
async function submitted(desk: TeamDesk, branch: string, pullId = `pr-${branch}`) {
  const head = await desk.commit(owner, branch, [priceUnit('insert', `p-${branch}`, { name: branch, amount: 1 })]);
  return desk.post<TeamSubmitResult>(owner, 'pulls/submit', {
    pullId,
    sourceRef: `tasks/${branch}`,
    title: branch,
    expectedSourceHead: head
  });
}

const approve = (desk: TeamDesk, pull: TeamPull, candidate: TeamCandidate, userId = reviewer) =>
  desk.post<Record<string, unknown>>(userId, `pulls/${pull.pullId}/reviews`, {
    verdict: 'approve',
    candidateId: candidate.candidateId,
    expectedRevision: 0
  });

describe('组合命令拆成单步（T11）', () => {
  it('一步送审：建 PR、生成候选两步；候选一条，没有合并与审核', async () => {
    const { desk, last } = await recordingDesk(oneStage);
    const { pull, candidate } = await submitted(desk, 'a');
    const event = last();
    expect(event.command).toBe('submit');
    expect(stepsOf(event).map(step => step.command)).toEqual(['create', 'candidate']);
    expect(candidatesOf(event)).toEqual([
      expect.objectContaining({ via: 'candidate', pullId: pull.pullId, previous: null, candidate })
    ]);
    expect(mergesOf(event)).toEqual([]);
    expect(reviewsOf(event)).toEqual([]);
    expect(lapsesOf(event)).toEqual([]);
  });

  it('一键合并：建 PR、生成候选、合并三步；合并一条，带主干内容的改动', async () => {
    const { desk, last } = await recordingDesk(direct);
    const head = await desk.commit(merger, 'b', [priceUnit('insert', 'p-b', { name: 'b', amount: 2 })]);
    await desk.post(merger, 'pulls/merge-branch', { sourceRef: 'tasks/b', title: 'b', expectedSourceHead: head });
    const event = last();
    expect(event.command).toBe('merge_branch');
    expect(stepsOf(event).map(step => step.command)).toEqual(['create', 'candidate', 'merge']);
    const [merge] = mergesOf(event);
    expect(mergesOf(event)).toHaveLength(1);
    expect(merge.result.trunk).toBe(trunkRef);
    expect(merge.records.upserts).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p-b', fields: { name: 'b', amount: 2 } }
    ]);
    expect(candidatesOf(event)).toHaveLength(1);
  });

  it('批准并合并：批准、合并两步；审核一条、合并一条', async () => {
    const { desk, last } = await recordingDesk(oneStage);
    const { pull, candidate } = await submitted(desk, 'c');
    await desk.post(merger, `pulls/${pull.pullId}/approve-merge`, {
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    const event = last();
    expect(event.command).toBe('approve_merge');
    expect(stepsOf(event).map(step => step.command)).toEqual(['review', 'merge']);
    expect(reviewsOf(event).map(review => review.result.reviewerId)).toEqual([merger]);
    expect(mergesOf(event).map(merge => merge.result.pullId)).toEqual([pull.pullId]);
  });

  it('一步转到目标状态（阶段 E2 平台后续 P-E5）：依次执行的单步，候选一条；已经是目标状态时一步都没有', async () => {
    const { desk, last } = await recordingDesk(oneStage);
    const { pull, candidate } = await submitted(desk, 'p');
    const closed = await desk.post<TeamPullTransitionResult>(owner, `pulls/${pull.pullId}/transition`, {
      to: 'closed',
      expectedRevision: pull.revision
    });
    expect(last().command).toBe('transition');
    expect(stepsOf(last()).map(step => step.command)).toEqual(['close']);
    const same = { to: 'closed', expectedRevision: closed.pull.revision };
    await desk.post(owner, `pulls/${pull.pullId}/transition`, same);
    expect(last().command).toBe('transition');
    expect(stepsOf(last())).toEqual([]);
    const sent = await desk.post<TeamPullTransitionResult>(owner, `pulls/${pull.pullId}/transition`, {
      to: 'review',
      title: 'p2',
      expectedRevision: closed.pull.revision
    });
    const event = last();
    expect(stepsOf(event).map(step => step.command)).toEqual(['reopen', 'edit', 'candidate']);
    expect(candidatesOf(event)).toEqual([
      expect.objectContaining({ pullId: pull.pullId, previous: candidate, candidate: sent.candidate })
    ]);
    expect(mergesOf(event)).toEqual([]);
    expect(reviewsOf(event)).toEqual([]);
  });
});

describe('自动合并嵌在批准里（T11）', () => {
  it('最后一个批准触发合并：批准之后多一步合并，合并人是开启者', async () => {
    const { desk, last } = await recordingDesk(oneStage);
    const { pull, candidate } = await submitted(desk, 'd');
    const current = await desk.get<{ pull: TeamPull }>(owner, `pulls/${pull.pullId}`);
    await desk.post(merger, `pulls/${pull.pullId}/auto-merge`, {
      enabled: true,
      expectedRevision: current.pull.revision
    });
    await approve(desk, pull, candidate);
    const event = last();
    expect(event.command).toBe('review');
    expect(stepsOf(event).map(step => step.command)).toEqual(['review', 'merge']);
    expect(mergesOf(event).map(merge => merge.result.pullId)).toEqual([pull.pullId]);
    expect(reviewsOf(event)).toHaveLength(1);
    expect(lapsesOf(event)).toEqual([]);
  });

  it('开启者失去合并权：只有批准，交出一条失效', async () => {
    const { desk, last } = await recordingDesk(oneStage);
    const { pull, candidate } = await submitted(desk, 'e');
    const current = await desk.get<{ pull: TeamPull }>(owner, `pulls/${pull.pullId}`);
    await desk.post(merger, `pulls/${pull.pullId}/auto-merge`, {
      enabled: true,
      expectedRevision: current.pull.revision
    });
    desk.database.member(desk.partition.teamId, merger, ['read', 'edit', 'comment', 'review']);
    await approve(desk, pull, candidate);
    const event = last();
    expect(stepsOf(event).map(step => step.command)).toEqual(['review']);
    expect(mergesOf(event)).toEqual([]);
    expect(lapsesOf(event)).toEqual([
      expect.objectContaining({ pullId: pull.pullId, lapse: expect.objectContaining({ enabledBy: merger }) })
    ]);
  });
});

describe('上传带着审核中推送重算的候选（T11）', () => {
  it('打开着、不是草稿的 PR 的来源被推进：候选一条，来自上传，带之前的当前候选', async () => {
    const { desk, last } = await recordingDesk(oneStage, true);
    const { pull, candidate } = await submitted(desk, 'f');
    await desk.commit(owner, 'f', [priceUnit('update', 'p-f', { amount: 5 }, { amount: 1 })]);
    const event = last();
    expect(event.command).toBe('upload');
    expect(stepsOf(event).map(step => step.command)).toEqual(['upload']);
    const [made] = candidatesOf(event);
    expect(candidatesOf(event)).toHaveLength(1);
    expect(made).toEqual(expect.objectContaining({ via: 'regenerated', pullId: pull.pullId, previous: candidate }));
    expect(made.candidate.candidateId).not.toBe(candidate.candidateId);
  });

  it('没有重算的上传：没有候选', async () => {
    const { desk, last } = await recordingDesk(oneStage, true);
    await desk.commit(owner, 'g', [priceUnit('insert', 'p-g', { name: 'g' })]);
    expect(candidatesOf(last())).toEqual([]);
  });
});

describe('单步命令原样（T11）', () => {
  it('建 PR、生成候选、关闭、重开、转待审核、改标题、改指来源、开关自动合并、合并、设规则：各是自己一步', async () => {
    const { desk, events } = await recordingDesk(oneStage);
    await desk.commit(owner, 'h', [priceUnit('insert', 'p-h', { name: 'h' })]);
    const pull = await desk.post<TeamPull>(owner, 'pulls', {
      pullId: 'pr-h',
      sourceRef: 'tasks/h',
      title: 'h',
      draft: true
    });
    const revision = async () => (await desk.get<{ pull: TeamPull }>(owner, 'pulls/pr-h')).pull.revision;
    await desk.post(owner, 'pulls/pr-h/draft', { draft: false, expectedRevision: await revision() });
    await desk.post(owner, 'pulls/pr-h/edit', { title: 'h2', expectedRevision: await revision() });
    const candidate = await desk.post<TeamCandidate>(owner, 'pulls/pr-h/candidates', {
      expectedRevision: await revision(),
      resolutions: []
    });
    await desk.post(owner, 'pulls/pr-h/close', { expectedRevision: await revision() });
    await desk.post(owner, 'pulls/pr-h/reopen', { expectedRevision: await revision() });
    await desk.commit(owner, 'h2', [priceUnit('insert', 'p-h2', { name: 'h2' })]);
    await desk.post(owner, 'pulls/pr-h/retarget', { sourceRef: 'tasks/h2', expectedRevision: await revision() });
    await desk.post(merger, 'pulls/pr-h/auto-merge', { enabled: true, expectedRevision: await revision() });
    await desk.post(merger, 'pulls/pr-h/auto-merge', { enabled: false, expectedRevision: await revision() });
    const workbench = await desk.get<{ policyRevision: number }>(admin, 'workbench');
    await desk.post(admin, 'workbench/policy', { expectedRevision: workbench.policyRevision, policy: oneStage });
    const singles = events.filter(event => event.command !== 'upload');
    expect(singles.map(event => event.command)).toEqual([
      'create',
      'draft',
      'edit',
      'candidate',
      'close',
      'reopen',
      'retarget',
      'auto_merge',
      'auto_merge',
      'policy'
    ]);
    for (const event of singles) expect(stepsOf(event)).toEqual([event]);
    expect(candidatesOf(singles[3])).toEqual([
      expect.objectContaining({ via: 'candidate', pullId: pull.pullId, candidate })
    ]);
  });

  it('直接合并：合并一条', async () => {
    const { desk, last } = await recordingDesk(direct);
    const { pull, candidate } = await submitted(desk, 'i');
    await desk.post(merger, `pulls/${pull.pullId}/merge`, {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    expect(mergesOf(last()).map(merge => merge.candidate.candidateId)).toEqual([candidate.candidateId]);
  });
});
