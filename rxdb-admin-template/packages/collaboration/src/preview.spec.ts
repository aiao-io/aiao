import { describe, expect, it } from 'vitest';
import type { PreviewStamp } from './model.js';
import { previewCurrent, previewState, type PreviewNow } from './preview.js';

/**
 * 「预览待刷新」的口径（ADMIN-US-262 步骤三，契约 C04 修订第 ① 项、D-19）：服务端的 `currentCandidate()` 与审核者刷新的限制、
 * 变更请求页与列表上的 `preview-stale` 用同一份纯函数，比较预览记下的分支版本、主干版本、策略修订与数据模式版本。
 */
const stamp: PreviewStamp = { id: 'cand', source: 's1', target: 'main-1', policyVersion: 2, schemaVersion: 1 };
const now: PreviewNow = { source: 's1', target: 'main-1', policyVersion: 2, schemaVersion: 1 };

describe('预览是否仍是当前的（ADMIN-US-262 步骤三）', () => {
  it('记下的分支版本、主干版本、策略修订与数据模式版本都与现值相同才是当前的；任一项不同即不是', () => {
    expect(previewCurrent(stamp, now)).toBe(true);
    for (const changed of [
      { source: 's2' },
      { target: 'main-2' },
      { policyVersion: 3 },
      { schemaVersion: 2 }
    ] satisfies Partial<PreviewNow>[])
      expect(previewCurrent(stamp, { ...now, ...changed }), JSON.stringify(changed)).toBe(false);
  });

  it('预览的状态：没有预览为 missing；有预览、仍是当前的为 current；主干前进、主干保护或数据模式改了之后为 stale', () => {
    expect(previewState(null, now)).toBe('missing');
    expect(previewState(stamp, now)).toBe('current');
    expect(previewState(stamp, { ...now, target: 'main-2' })).toBe('stale');
    expect(previewState(stamp, { ...now, policyVersion: 3 })).toBe('stale');
    expect(previewState(stamp, { ...now, schemaVersion: 2 })).toBe('stale');
  });
});
