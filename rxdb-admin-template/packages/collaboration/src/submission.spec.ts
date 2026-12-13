import { describe, expect, it } from 'vitest';
import type { PullRequest } from './model.js';
import { mainActionKinds, mainActionOf, type SubmissionInput } from './submission.js';

/**
 * 主动作的判定表（ADMIN-US-262「主动作的判定：一份纯函数，前后端共用」）：自上而下取第一条命中的。
 * 一键「合并到主干」那一行（无需审核且有合并权）由步骤四接入；没有合并权的成员落到后面的请求合并。
 */
const pr = (id: string, status: PullRequest['status']) => ({ id, status });
/** 需要审核的工作台里，我自己有编辑权的分支：已推送、没有未推送修改、没有变更请求。 */
const ready: SubmissionInput = {
  protection: 'review',
  canEdit: true,
  canMerge: false,
  branch: { owner: true, pushed: true, closed: false },
  prs: [],
  unpushed: 0
};
const decide = (change: Partial<SubmissionInput>) => mainActionOf({ ...ready, ...change });

describe('主动作的判定表（ADMIN-US-262）', () => {
  it('六种主动作（步骤四加上合并到主干）', () => {
    expect(mainActionKinds).toEqual([
      'submit',
      'push-and-submit',
      'request-merge',
      'push-and-request-merge',
      'merge-to-main',
      'view-change-request'
    ]);
  });

  it('无需审核且有合并权（ADMIN-US-262 步骤四，C12）：合并到主干；有未推送修改时停用、原因是先推送（不组合成推送并合并），没有已推送的版本时停用、原因是没有可合并的修改；需要审核、多级审批或没有合并权时照旧是送审或请求合并', () => {
    const merger = { protection: 'none' as const, canMerge: true };
    expect(decide(merger)).toEqual({ action: 'merge-to-main', prId: null, blocked: null });
    expect(decide({ ...merger, unpushed: 2 })).toEqual({ action: 'merge-to-main', prId: null, blocked: 'push-first' });
    expect(decide({ ...merger, branch: { owner: true, pushed: false, closed: false } })).toEqual({
      action: 'merge-to-main',
      prId: null,
      blocked: 'nothing-to-merge'
    });
    // 两条都成立时先推送
    expect(decide({ ...merger, unpushed: 1, branch: { owner: true, pushed: false, closed: false } })?.blocked).toBe(
      'push-first'
    );
    // 已有进行中的变更请求时不提供：查看它，或送审升级前未送审的那一条（请求合并）
    expect(decide({ ...merger, prs: [pr('live', 'review')] })?.action).toBe('view-change-request');
    expect(decide({ ...merger, prs: [pr('old', 'draft')] })).toEqual({
      action: 'request-merge',
      prId: 'old',
      blocked: null
    });
    expect(decide({ ...merger, prs: [pr('done', 'merged')] })).toBeNull();
    for (const protection of ['review', 'staged'] as const)
      expect(decide({ protection, canMerge: true })?.action, protection).toBe('submit');
    expect(decide({ protection: 'none', canMerge: false })?.action).toBe('request-merge');
  });

  it('在主干位置、不是分支所有者，或没有编辑权：没有主动作', () => {
    expect(decide({ branch: null })).toBeNull();
    expect(decide({ branch: { owner: false, pushed: true, closed: false } })).toBeNull();
    expect(decide({ canEdit: false })).toBeNull();
  });

  it('分支已合并（或已归档、删除、接替）：没有主动作，即使还有已关闭的变更请求', () => {
    expect(decide({ branch: { owner: true, pushed: true, closed: true } })).toBeNull();
    expect(decide({ prs: [pr('old', 'closed'), pr('done', 'merged')] })).toBeNull();
  });

  it('有审核中的变更请求：查看它，离线与有未推送修改时也是', () => {
    expect(decide({ prs: [pr('old', 'closed'), pr('live', 'review')], unpushed: 2 })).toEqual({
      action: 'view-change-request',
      prId: 'live',
      blocked: null
    });
  });

  it('升级前未送审的那一条：送审（无需审核时请求合并）作用于原来那一条，未推送的修改不并进来', () => {
    expect(decide({ prs: [pr('legacy', 'draft')], unpushed: 1 })).toEqual({
      action: 'submit',
      prId: 'legacy',
      blocked: null
    });
    expect(decide({ prs: [pr('legacy', 'draft')], protection: 'none' })).toMatchObject({
      action: 'request-merge',
      prId: 'legacy'
    });
  });

  it('没有已推送的版本，也没有未推送修改：送审保留、停用，原因是没有可送审的修改', () => {
    expect(decide({ branch: { owner: true, pushed: false, closed: false } })).toEqual({
      action: 'submit',
      prId: null,
      blocked: 'nothing-to-submit'
    });
    expect(decide({ branch: { owner: true, pushed: false, closed: false }, protection: 'none' })).toEqual({
      action: 'request-merge',
      prId: null,
      blocked: 'nothing-to-submit'
    });
  });

  it('有未推送修改：推送并送审；无需审核时推送并请求合并（还没推送过的分支同样）', () => {
    expect(decide({ unpushed: 3 })).toEqual({ action: 'push-and-submit', prId: null, blocked: null });
    expect(decide({ unpushed: 3, protection: 'none' })).toEqual({
      action: 'push-and-request-merge',
      prId: null,
      blocked: null
    });
    expect(decide({ unpushed: 1, branch: { owner: true, pushed: false, closed: false } })).toMatchObject({
      action: 'push-and-submit'
    });
  });

  it('其余：送审；无需审核时请求合并；多级审批与需要审核同样是送审；已关闭的变更请求不挡新的送审', () => {
    expect(decide({})).toEqual({ action: 'submit', prId: null, blocked: null });
    expect(decide({ protection: 'none' })).toEqual({ action: 'request-merge', prId: null, blocked: null });
    expect(decide({ protection: 'staged' })).toMatchObject({ action: 'submit' });
    expect(decide({ prs: [pr('withdrawn', 'closed')] })).toEqual({ action: 'submit', prId: null, blocked: null });
  });
});
