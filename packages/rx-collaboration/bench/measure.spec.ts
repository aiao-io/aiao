import { describe, expect, it } from 'vitest';
import { percentile, round } from './measure.js';

/** 几份基准共用的纯函数。只由基准自己的 vitest 配置（`vitest.bench.config.mts`）运行，不进 `test` 与 `test-integration`。 */
describe('基准共用的小函数', () => {
  it('分位数取最近秩，不要求输入有序', () => {
    const values = Array.from({ length: 100 }, (_, index) => 100 - index);
    expect([0.5, 0.95, 0.99].map(p => percentile(values, p))).toEqual([50, 95, 99]);
    expect(percentile([7], 0.99)).toBe(7);
  });

  it('按给定的位数取整', () => {
    expect([round(1.256, 2), round(1.24, 1), round(3, 2)]).toEqual([1.26, 1.2, 3]);
  });
});
