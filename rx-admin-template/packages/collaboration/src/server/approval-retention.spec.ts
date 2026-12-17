import { describe, expect, it } from 'vitest';
import type { ChangeSet, StoredCandidate } from '../model.js';
import { retainedApprovalBase } from './approval-retention.js';

const change: ChangeSet = {
  namespace: 'assets',
  entity: 'Asset',
  entityId: 'a',
  operation: 'update',
  patch: { price: 120, name: 'Approved' },
  inversePatch: { price: 100, name: 'Original' }
};
const original: StoredCandidate = {
  id: 'first',
  prId: 'pr',
  base: 'base',
  source: 'source',
  target: 'main1',
  schemaVersion: 1,
  policyVersion: 2,
  resolutions: [],
  conflicts: [],
  checks: [],
  actorId: 'author',
  at: 10,
  overrides: [],
  changes: [change]
};
const refreshed = (changes: Partial<StoredCandidate> = {}): StoredCandidate => ({
  ...original,
  id: 'refreshed',
  target: 'main2',
  ...changes
});

describe('主干干净前进时的批准基准（ADMIN-US-264）', () => {
  it('先后两次只改动无关主干内容时都沿用签发批准的预览', () => {
    const next = refreshed();
    expect(retainedApprovalBase(true, original, next)).toBe(original.id);
    expect(retainedApprovalBase(true, { ...next, approvalBaseId: original.id }, refreshed({ target: 'main3' }))).toBe(
      original.id
    );
  });

  it('规范化字段键、变更单元和冲突选择的顺序', () => {
    const second = { ...change, entityId: 'b' };
    const first = {
      ...original,
      resolutions: [
        { key: 'a/price', choice: 'source' },
        { key: 'b/name', choice: 'target' }
      ],
      changes: [change, second]
    } satisfies StoredCandidate;
    const next = refreshed({
      changes: [second, { ...change, patch: { name: 'Approved', price: 120 } }],
      resolutions: [...first.resolutions].reverse()
    });
    expect(retainedApprovalBase(true, first, next)).toBe(first.id);
  });

  it('开关默认关闭且没有上一份预览就为新预览建立自己的基准', () => {
    expect(retainedApprovalBase(false, original, refreshed())).toBeUndefined();
    expect(retainedApprovalBase(true, undefined, refreshed())).toBeUndefined();
  });

  it.each([
    ['来源更新', { source: 'source2' }],
    ['主干未前进', { target: 'main1' }],
    ['换了变更请求', { prId: 'different-pr' }],
    ['起点改变', { base: 'new-base' }],
    ['策略启用或修订', { policyVersion: 3 }],
    ['数据模式改变', { schemaVersion: 2 }],
    ['冲突选择改变', { resolutions: [{ key: 'a/price', choice: 'custom', value: 999 }] }],
    ['主干已含来源修改', { changes: [] }],
    ['替换的旧值不同', { changes: [{ ...change, inversePatch: { price: 99, name: 'Original' } }] }],
    ['最终写入值不同', { changes: [{ ...change, patch: { price: 999, name: 'Approved' } }] }],
    ['检查有问题', { checks: [{ recordId: 'a', field: 'price', message: 'invalid' }] }],
    [
      '有未解决冲突',
      { conflicts: [{ key: 'a/price', recordId: 'a', field: 'price', base: 100, source: 120, target: 999 }] }
    ]
  ] satisfies Array<[string, Partial<StoredCandidate>]>)('%s 时形成独立的批准基准', (_name, next) => {
    expect(retainedApprovalBase(true, original, refreshed(next))).toBeUndefined();
  });

  it('上一份预览没有通过时无法因刷新转为获批准', () => {
    expect(
      retainedApprovalBase(
        true,
        {
          ...original,
          checks: [{ recordId: 'a', field: 'price', message: 'invalid' }]
        },
        refreshed()
      )
    ).toBeUndefined();
  });
});
