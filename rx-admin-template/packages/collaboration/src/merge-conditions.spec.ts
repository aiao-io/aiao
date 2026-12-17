import { describe, expect, it } from 'vitest';
import { lineageLimit, stageProgress } from './approval.js';
import {
  conditionKeys,
  conditionRefusals,
  detailConditions,
  firstUnmet,
  mergeConditions,
  onlyMyApproval,
  type MergeCondition,
  type MergeConditionInput
} from './merge-conditions.js';
import type { CandidateSummary, Member, Permission, Policy, PullRequest, Review } from './model.js';

/**
 * 合并条件的纯规则（ADMIN-US-263 步骤一，AC#2 的基础）：服务端的合并校验与浏览器的清单共用同一份有序列表，
 * 第一项未满足的条件就是服务端拒绝合并的原因。
 */
const member = (id: string, permissions: Permission[]): Member => ({
  id,
  email: `${id}@example.test`,
  permissions,
  generation: 1,
  active: true
});
const members: Record<string, Member> = {
  jia: member('jia', ['read', 'edit', 'comment']),
  yi: member('yi', ['read', 'comment', 'review'])
};
const policy: Policy = { version: 2, stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }] };
const pr: PullRequest = {
  id: 'cr',
  taskId: 'tiaojia',
  authorId: 'jia',
  title: '调价',
  description: '',
  target: 'shared',
  status: 'review',
  revision: 1,
  candidateId: 'cand',
  subscribers: [],
  autoMerge: null
};
const candidate: CandidateSummary = {
  id: 'cand',
  prId: 'cr',
  base: 'base',
  source: 's1',
  target: 'main-1',
  schemaVersion: 1,
  policyVersion: 2,
  resolutions: [],
  conflicts: [],
  checks: [],
  actorId: 'jia',
  at: 0,
  overrides: []
};
const review = (id: string, prId: string, decision: Review['decision'], reviewerId = 'yi'): Review => ({
  id,
  source: 's1',
  prId,
  reviewerId,
  candidateId: decision === 'approve' ? 'cand' : null,
  stageId: 'review',
  decision,
  generation: 1,
  revision: 1,
  reason: decision === 'approve' ? '' : '价格要再核对',
  at: 0
});
const approval = review('approved', 'cr', 'approve');
const conflict = { key: 'c/name', recordId: 'c', field: 'name', base: '电脑', source: '笔记本', target: '台式机' };
const check = { recordId: 'c', field: 'name', message: '名称不能重复' };
/** 全部满足的输入：预览是当前的、没有冲突与检查问题、有 3 项改动、没有拦截项，乙已批准。 */
const ready: MergeConditionInput = {
  pr,
  candidate,
  changeCount: 3,
  now: { source: 's1', target: 'main-1', policyVersion: 2, schemaVersion: 1 },
  policy,
  members,
  reviews: [approval],
  blocking: { reviews: [], threads: [] },
  requests: [],
  lineageTooLong: false,
  branch: { ownerId: 'jia', pastOwners: ['jia'], versionAuthors: ['jia'] }
};
const states = (conditions: readonly MergeCondition[]) =>
  Object.fromEntries(conditions.map(condition => [condition.key, condition.state]));

describe('合并条件：一份规则，服务端与浏览器共用（ADMIN-US-263 步骤一）', () => {
  it('orders the conditions like the merge guard: status, preview, conflicts, checks, changes, lineage, blockers, threads, stages', () => {
    expect(conditionKeys).toEqual([
      'status',
      'preview',
      'conflicts',
      'checks',
      'changes',
      'lineage',
      'blockers',
      'threads',
      'stages'
    ]);
    const met = mergeConditions(ready);
    expect(met.map(condition => condition.key)).toEqual(conditionKeys);
    expect(met.every(condition => condition.state === 'met')).toBe(true);
    expect(firstUnmet(met)).toBeUndefined();
    // 预览之后的各项同时都不满足，逐项补上：每一步报出的都是按顺序排在最前的那一项
    const blocked: MergeConditionInput = {
      ...ready,
      candidate: { ...candidate, conflicts: [conflict], checks: [check] },
      changeCount: 0,
      lineageTooLong: true,
      reviews: [review('back', 'cr', 'request_changes')],
      blocking: { reviews: [review('back', 'cr', 'request_changes')], threads: [{ id: 't', prId: 'cr' }] }
    };
    const fixes: Partial<MergeConditionInput>[] = [
      { candidate: { ...candidate, checks: [check] } },
      { candidate },
      { changeCount: 3 },
      { lineageTooLong: false },
      { blocking: { reviews: [], threads: [{ id: 't', prId: 'cr' }] } },
      { blocking: { reviews: [], threads: [] } },
      { reviews: [approval] }
    ];
    const reported: (string | undefined)[] = [];
    let input = blocked;
    for (const fix of [{}, ...fixes]) {
      input = { ...input, ...fix };
      reported.push(firstUnmet(mergeConditions(input))?.key);
    }
    expect(reported).toEqual(['conflicts', 'checks', 'changes', 'lineage', 'blockers', 'threads', 'stages', undefined]);
    expect(states(mergeConditions(blocked))).toEqual({
      status: 'met',
      preview: 'met',
      conflicts: 'unmet',
      checks: 'unmet',
      changes: 'unmet',
      lineage: 'unmet',
      blockers: 'unmet',
      threads: 'unmet',
      stages: 'unmet'
    });
    // 各项的参数：冲突数、检查问题、改动数、来源链上限与各阶段进度（同 approval.ts 的推导）
    expect(mergeConditions(blocked)).toEqual([
      { key: 'status', state: 'met', params: { status: 'review' } },
      { key: 'preview', state: 'met', params: { reason: null } },
      { key: 'conflicts', state: 'unmet', params: { count: 1 } },
      { key: 'checks', state: 'unmet', params: { checks: [check] } },
      { key: 'changes', state: 'unmet', params: { count: 0 } },
      { key: 'lineage', state: 'unmet', params: { limit: lineageLimit } },
      { key: 'blockers', state: 'unmet', params: { reviews: [{ reviewerId: 'yi', prId: 'cr', place: 'here' }] } },
      { key: 'threads', state: 'unmet', params: { threads: [{ id: 't', prId: 'cr', place: 'here' }] } },
      {
        key: 'stages',
        state: 'unmet',
        params: { stages: stageProgress(policy, members, blocked.reviews, pr, candidate, ready.branch) }
      }
    ]);
    // 变更请求不在审核中时报的就是第一项
    expect(firstUnmet(mergeConditions({ ...blocked, pr: { ...pr, status: 'draft' } }))?.key).toBe('status');
    // 无需审核（零个阶段）时审批一项照样满足
    const none = mergeConditions({ ...ready, policy: { version: 2, stages: [] }, reviews: [] });
    expect(none.at(-1)).toEqual({ key: 'stages', state: 'met', params: { stages: [] } });
  });

  it('预览不是当前的时候其后各项为等待中', () => {
    const later = conditionKeys.slice(2).map(key => ({ key, state: 'waiting', params: null }));
    const stale = mergeConditions({ ...ready, now: { ...ready.now, target: 'main-2' } });
    expect(stale).toEqual([
      { key: 'status', state: 'met', params: { status: 'review' } },
      { key: 'preview', state: 'unmet', params: { reason: 'stale' } },
      ...later
    ]);
    expect(firstUnmet(stale)?.key).toBe('preview');
    // 没有预览、或给的不是这条变更请求当前的那份：都算没有预览
    const missing = [
      { ...ready, candidate: null },
      { ...ready, pr: { ...pr, candidateId: null } },
      { ...ready, candidate: { ...candidate, id: 'older' } },
      { ...ready, candidate: { ...candidate, prId: 'other' } }
    ];
    for (const input of missing)
      expect(mergeConditions(input), JSON.stringify(input.candidate)).toEqual([
        { key: 'status', state: 'met', params: { status: 'review' } },
        { key: 'preview', state: 'unmet', params: { reason: 'missing' } },
        ...later
      ]);
    // 变更请求不在审核中：预览一项也等待
    for (const status of ['draft', 'closed', 'merged'] as const) {
      const closed = mergeConditions({ ...ready, pr: { ...pr, status } });
      expect(closed).toEqual([
        { key: 'status', state: 'unmet', params: { status } },
        { key: 'preview', state: 'waiting', params: null },
        ...later
      ]);
      expect(firstUnmet(closed)?.key).toBe('status');
    }
  });

  it('退回修改与讨论按所在之处（这一条、同一分支、来源链）写明位置', () => {
    const conditions = mergeConditions({
      ...ready,
      blocking: {
        reviews: [review('here', 'cr', 'request_changes'), review('earlier', 'cr-a', 'request_changes', 'geng')],
        threads: [
          { id: 't-origin', prId: 'cr-origin' },
          { id: 't-here', prId: 'cr' }
        ]
      },
      requests: [
        { id: 'cr-a', taskId: 'tiaojia' },
        { id: 'cr-origin', taskId: 'yuanjia' }
      ]
    });
    expect(conditions.find(condition => condition.key === 'blockers')).toEqual({
      key: 'blockers',
      state: 'unmet',
      params: {
        reviews: [
          { reviewerId: 'yi', prId: 'cr', place: 'here' },
          { reviewerId: 'geng', prId: 'cr-a', place: 'branch' }
        ]
      }
    });
    expect(conditions.find(condition => condition.key === 'threads')).toEqual({
      key: 'threads',
      state: 'unmet',
      params: {
        threads: [
          { id: 't-origin', prId: 'cr-origin', place: 'origin' },
          { id: 't-here', prId: 'cr', place: 'here' }
        ]
      }
    });
    // 拦截项所在的变更请求不在 `requests` 里：两份输入对不上，按错误报告而不是猜一个位置
    expect(() =>
      mergeConditions({ ...ready, blocking: { reviews: [review('lost', 'cr-lost', 'request_changes')], threads: [] } })
    ).toThrow(/cr-lost/);
  });

  it('变更数未知时「有改动」一项为等待中', () => {
    const unknown = mergeConditions({ ...ready, changeCount: null });
    expect(unknown.find(condition => condition.key === 'changes')).toEqual({
      key: 'changes',
      state: 'waiting',
      params: null
    });
    expect(states(unknown)).toMatchObject({ lineage: 'met', blockers: 'met', threads: 'met', stages: 'met' });
    // 等待中的一项不算未满足：报出的是其后第一项未满足的条件，没有时为 undefined
    expect(firstUnmet(unknown)).toBeUndefined();
    expect(firstUnmet(mergeConditions({ ...ready, changeCount: null, reviews: [] }))?.key).toBe('stages');
    expect(mergeConditions({ ...ready, changeCount: 0 }).find(condition => condition.key === 'changes')).toEqual({
      key: 'changes',
      state: 'unmet',
      params: { count: 0 }
    });
  });

  it('每一项的拒绝码与说法沿用今天的合并校验', () => {
    expect(conditionRefusals).toEqual({
      status: { code: 'state', message: '变更请求不在可合并状态' },
      preview: { code: 'stale', message: '合并预览已过期，请重新预览、检查和审核' },
      conflicts: { code: 'conflict', message: '还有未解决的冲突' },
      checks: { code: 'checks', message: '最终结果检查未通过' },
      changes: {
        code: 'empty',
        message: '合并预览没有改动：分支上的修改已全部在主干上，可以关闭这条变更请求'
      },
      lineage: { code: 'limit', message: '来源链过长（超过 100 层），无法合并' },
      blockers: { code: 'review', message: '存在未解除的退回修改' },
      threads: { code: 'thread', message: '必须处理的讨论尚未解决' },
      stages: { code: 'approval', message: '缺少当前合并预览的有效批准' }
    });
    expect(Object.keys(conditionRefusals)).toEqual(conditionKeys);
  });
});

describe('按读到的团队页与变更请求详情拼入参（ADMIN-US-263 步骤三：清单与服务端拒绝用同一份拼装）', () => {
  const detail = {
    candidates: { cand: candidate },
    reviews: [approval],
    governance: {
      prId: 'cr',
      blockers: [review('returned', 'other', 'request_changes')],
      threads: [{ id: 't', prId: 'cr' }],
      requests: [{ id: 'other', taskId: 'tiaojia', title: '上一条', status: 'closed' as const, branch: '调价' }],
      stages: [],
      branch: ready.branch
    }
  };
  it('当前合并预览取详情里 pr.candidateId 那一份，审核记录、拦截项、所在的变更请求与来源链是否过长取详情的治理状态，成员取团队页的列表', () => {
    const input = {
      pr,
      detail,
      changeCount: 3,
      now: ready.now,
      policy,
      members: Object.values(members)
    };
    expect(detailConditions(input)).toEqual(
      mergeConditions({
        ...ready,
        blocking: { reviews: detail.governance.blockers, threads: detail.governance.threads },
        requests: detail.governance.requests
      })
    );
    expect(firstUnmet(detailConditions(input))?.key).toBe('blockers');
    // 来源链过长
    const long = { ...detail, governance: { ...detail.governance, lineageTooLong: true as const } };
    expect(firstUnmet(detailConditions({ ...input, detail: long }))?.key).toBe('lineage');
    // 团队页里的变更请求已指向详情还没读到的新预览：按没有预览判定
    const moved = { ...pr, candidateId: 'newer' };
    expect(detailConditions({ ...input, pr: moved })[1]).toEqual({
      key: 'preview',
      state: 'unmet',
      params: { reason: 'missing' }
    });
  });
});

describe('只差我这一个批准（ADMIN-US-263 AC#5：「批准并合并」出现的条件）', () => {
  const detail = (reviews: Review[]) => ({
    candidates: { cand: candidate },
    reviews,
    governance: { prId: 'cr', blockers: [], threads: [], requests: [], stages: [], branch: ready.branch }
  });
  const merger = member('bing', ['read', 'edit', 'comment', 'review', 'merge']);
  const input = (reviews: Review[]) => ({
    pr,
    detail: detail(reviews),
    changeCount: 3,
    now: ready.now,
    policy,
    members: [...Object.values(members), merger]
  });
  it('现在只差审批阶段、把我的批准算进去之后全部满足时为 true；已经满足、还差别人、或前面的条件没满足时为 false', () => {
    expect(onlyMyApproval(input([]), merger, 'later')).toBe(true);
    // 已经全部满足：直接合并，不需要「批准并合并」
    expect(onlyMyApproval(input([approval]), merger, 'later')).toBe(false);
    // 要 2 人：算上我仍差 1 人
    const pair = { ...policy, stages: [{ ...policy.stages[0], minimum: 2 }] };
    expect(onlyMyApproval({ ...input([]), policy: pair }, merger, 'later')).toBe(false);
    // 有改动数还没读到（等待中）或有冲突：不出现
    expect(onlyMyApproval({ ...input([]), changeCount: null }, merger, 'later')).toBe(false);
    const conflicted = {
      ...input([]),
      detail: { ...detail([]), candidates: { cand: { ...candidate, conflicts: [conflict] } } }
    };
    expect(onlyMyApproval(conflicted, merger, 'later')).toBe(false);
  });
});
