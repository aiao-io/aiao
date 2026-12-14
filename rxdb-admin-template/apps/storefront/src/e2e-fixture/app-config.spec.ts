import { afterEach, describe, expect, it } from 'vitest';
import config from '../../app.config.json' with { type: 'json' };
import { appConfig, E2E_SYNC_INTERVAL_KEY, e2eSyncIntervalSeconds } from './app-config';

/**
 * 用例构建（`build-e2e`、`build-e2e-shop`）换上的配置：定时自动同步缺省 5 秒；单页可以经开关换成别的周期（ADMIN-US-285 AC#3：
 * 第二台设备把定时调得很长，片刻之后出现的改动只能是实时通知带来的）。
 */
describe('用例构建的定时同步周期', () => {
  afterEach(() => localStorage.clear());

  it('没写开关：5 秒；其余配置与正式配置相同', () => {
    expect(e2eSyncIntervalSeconds()).toBe(5);
    expect(appConfig).toEqual({ ...config, syncIntervalSeconds: 5 });
  });

  it('开关写了正整数秒数：这一页按它定时', () => {
    localStorage.setItem(E2E_SYNC_INTERVAL_KEY, '600');
    expect(e2eSyncIntervalSeconds()).toBe(600);
  });

  it.each(['0', '-5', '1.5', 'abc', ''])('开关的值不是正整数（%j）：报错，不悄悄沿用 5 秒', value => {
    localStorage.setItem(E2E_SYNC_INTERVAL_KEY, value);
    expect(() => e2eSyncIntervalSeconds()).toThrow(E2E_SYNC_INTERVAL_KEY);
  });
});
