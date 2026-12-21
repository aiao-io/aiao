import { TeamCommitError } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import { CollaborationError } from './model.js';
import {
  candidateRowOf,
  platformFailure,
  pullRowOf,
  reviewRowOf,
  stampOf,
  statusOf,
  taskIdOf
} from './platform-reads.js';
import { instant, teamCandidate, teamPull, teamReview } from './platform-reads.testing.js';

describe('平台的变更请求与审核换成读取层的行（ADMIN-US-290 阶段 E2，D-49 第 2 项）', () => {
  it('变更请求的来源引用是任务分支 tasks/<分支>，别的引用是内部错误；状态按 Admin 的四种', () => {
    expect(taskIdOf('tasks/abc')).toBe('abc');
    expect(() => taskIdOf('other/abc')).toThrow(expect.objectContaining({ code: 'unavailable' }));
    expect(statusOf({ state: 'open' })).toBe('review');
    expect(statusOf({ state: 'open', draft: true })).toBe('draft');
    expect(statusOf({ state: 'closed' })).toBe('closed');
    expect(statusOf({ state: 'merged' })).toBe('merged');
  });

  it('变更请求行：修订号是平台的修订号，说明缺省为空串，自动合并按平台的开启者、代次与来源头，订阅者取附表', () => {
    const plain = pullRowOf(teamPull('p', 'task', 1, { revision: 7 }), { subscribers: ['alice'] });
    expect(plain).toEqual({
      id: 'p',
      task_id: 'task',
      author_id: 'alice',
      title: 'p',
      description: '',
      target: 'shared',
      status: 'review',
      revision: 7,
      candidate_id: null,
      subscribers: ['alice'],
      auto_merge_by: null,
      auto_merge_generation: null,
      auto_merge_source: null
    });
    const busy = pullRowOf(
      teamPull('q', 'task', 2, {
        description: '说明',
        candidateId: 'cand',
        autoMerge: { enabledBy: 'bob', generation: 3, sourceHead: 'head', enabledAt: instant(4) }
      }),
      { subscribers: ['alice', 'bob'] }
    );
    expect(busy).toMatchObject({
      description: '说明',
      candidate_id: 'cand',
      subscribers: ['alice', 'bob'],
      auto_merge_by: 'bob',
      auto_merge_generation: 3,
      auto_merge_source: 'head'
    });
  });

  it('审核行：结论、审核者、代次、理由与时间取平台，标识、来源头、审核修订号与阶段取附表；撤销他人的要求修改带被撤销者', () => {
    const meta = { pr_id: 'p', seq: 2, id: 'r2', source: 'head', revision: 3, stage_id: 'review' };
    expect(reviewRowOf(teamReview(2, 'bob', 'approve', 'c', { reason: '好' }), 'p', meta)).toEqual({
      id: 'r2',
      pr_id: 'p',
      reviewer_id: 'bob',
      source: 'head',
      candidate_id: 'c',
      stage_id: 'review',
      decision: 'approve',
      generation: 1,
      revision: 3,
      reason: '好',
      at: Date.parse(instant(2)),
      dismissed_reviewer_id: null
    });
    expect(
      reviewRowOf(teamReview(2, 'dan', 'dismiss', null, { dismissedReviewerId: 'carol' }), 'p', meta)
    ).toMatchObject({ decision: 'dismiss', dismissed_reviewer_id: 'carol' });
  });
});

describe('平台候选与 Admin 附表拼成候选行与预览摘要（ADMIN-US-290 阶段 E2，D-49 第 2 项）', () => {
  const meta = {
    id: 'c',
    pr_id: 'p',
    resolutions: [{ key: 'a', choice: 'source' as const }],
    conflicts: [],
    checks: [{ recordId: 'a', field: 'name', message: '必填' }],
    overrides: []
  };
  it('基准、来源、目标、版本、生成者与时间按平台，选择、冲突、检查与覆盖标注按附表；批准归属是自己时为空，沿用别的候选时带上它', () => {
    const own = teamCandidate('c', 'p', { base: 'b0', source: 's1', target: 't1', createdBy: 'bob' });
    expect(candidateRowOf(own, meta, [])).toEqual({
      id: 'c',
      pr_id: 'p',
      base: 'b0',
      source: 's1',
      target: 't1',
      schema_version: 1,
      policy_version: 2,
      approval_base_id: null,
      resolutions: meta.resolutions,
      conflicts: [],
      checks: meta.checks,
      actor_id: 'bob',
      at: Date.parse(instant(5)),
      changes: [],
      overrides: []
    });
    const kept = teamCandidate('c', 'p', { approvalBase: 'older' });
    expect(candidateRowOf(kept, meta, [{ huge: true }] as never)).toMatchObject({
      approval_base_id: 'older',
      changes: [{ huge: true }]
    });
  });
  it('预览摘要只带标识、分支版本、主干版本、策略修订与数据模式版本', () => {
    expect(
      stampOf(teamCandidate('c', 'p', { source: 's1', target: 't1', policyRevision: 4, schemaVersion: 3 }))
    ).toEqual({
      id: 'c',
      source: 's1',
      target: 't1',
      policyVersion: 4,
      schemaVersion: 3
    });
  });
});

describe('平台读取的失败换成协作错误', () => {
  it('会话失效、无权访问、不存在与已知提交不在第一父链上保留错误码，其余是暂不可用；别的异常原样抛出', () => {
    const code = (error: unknown) => (platformFailure(error) as CollaborationError).code;
    expect(code(new TeamCommitError('unauthenticated', 'x'))).toBe('unauthenticated');
    expect(code(new TeamCommitError('forbidden', 'x'))).toBe('forbidden');
    expect(code(new TeamCommitError('not_found', 'x', { pullId: 'p' }))).toBe('not_found');
    expect(code(new TeamCommitError('ancestry', 'x'))).toBe('ancestry');
    for (const failure of ['internal', 'unavailable', 'invalid', 'state'] as const)
      expect(code(new TeamCommitError(failure, 'x'))).toBe('unavailable');
    const other = new TypeError('boom');
    expect(platformFailure(other)).toBe(other);
  });
});
