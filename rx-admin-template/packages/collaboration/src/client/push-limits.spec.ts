import { describe, expect, it } from 'vitest';
import { batchCount, commitLimit, currentPushLimits, oversizeReason, pushLimits } from './push-limits.js';
import { testPointsKey } from './test-points.js';

describe('推送的上限与分批（ADMIN-US-229 AC#7）', () => {
  it('批数按明细的先后贪心装箱：条数与字节数两条上限都不超；没有明细时为 0', () => {
    const limits = { changes: 2, bytes: 1_000_000 };
    expect(batchCount([], limits)).toBe(0);
    expect(batchCount([1, 2], limits)).toBe(1);
    expect(batchCount([1, 2, 3, 4, 5], limits)).toBe(3);
    const bytes = { changes: 100, bytes: 4096 + 20 };
    expect(batchCount(['x'.repeat(8), 'y'.repeat(8), 'z'.repeat(8)], bytes)).toBe(2);
  });

  it('只有单条修改本身就超过字节上限时拆不开，写明原因；其余超限都能拆', () => {
    expect(oversizeReason([1, 2, 3], { changes: 1, bytes: 1_000_000 })).toBeNull();
    expect(oversizeReason(['x'.repeat(100)], { changes: 100, bytes: 4096 + 10 })).toContain(
      '有一条修改超过单次推送的上限'
    );
  });

  it('交给平台的拆分上限去掉信封；用例可经测试时限调小，生产里取默认值', () => {
    expect(commitLimit({ changes: 3, bytes: 10_000 })).toEqual({ maxEntries: 3, maxBytes: 10_000 - 4096 });
    expect(currentPushLimits()).toEqual(pushLimits);
    Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 5 });
    try {
      expect(currentPushLimits()).toEqual({ changes: 5, bytes: pushLimits.bytes });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });
});
