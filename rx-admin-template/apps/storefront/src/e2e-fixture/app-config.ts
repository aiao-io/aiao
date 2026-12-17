import config from '../../app.config.json' with { type: 'json' };
import type { StorefrontConfig } from '../app/app-config.types';

export type { StorefrontConfig, StorefrontLocaleConfig } from '../app/app-config.types';

/**
 * 用例构建里给单页换定时自动同步周期的开关（ADMIN-US-285 AC#3）：全栈用例在载入之前把正整数秒数写进 localStorage 的这个键
 * （`packages/collaboration/e2e/storefront/cart.spec.ts` 的实时通知用例把第二台设备调成 10 分钟，片刻之后出现的改动只能是实时通知
 * 带来的）。页面载入时读一次；正式构建不含本目录。
 */
export const E2E_SYNC_INTERVAL_KEY = 'storefront-e2e.sync-interval-seconds';

/**
 * 读定时周期开关。
 *
 * @returns 写进去的秒数；没有写这个键时为 5（用例构建的缺省周期）
 * @throws Error 键的值不是正整数
 */
export function e2eSyncIntervalSeconds(): number {
  const value = localStorage.getItem(E2E_SYNC_INTERVAL_KEY);
  if (value === null) return 5;
  const seconds = Number(value);
  if (!Number.isInteger(seconds) || seconds <= 0)
    throw new Error(`${E2E_SYNC_INTERVAL_KEY}: not a positive integer ${JSON.stringify(value)}`);
  return seconds;
}

/**
 * 全栈用例的构建（`build-e2e`、`build-e2e-shop`）换上的配置：定时自动同步的周期缩到 5 秒，用例里「一个定时周期之内」不必等满 60 秒；
 * 开关写了秒数时按它（{@link E2E_SYNC_INTERVAL_KEY}）。其余与正式配置相同；正式产物不含本文件。
 */
export const appConfig: StorefrontConfig = { ...config, syncIntervalSeconds: e2eSyncIntervalSeconds() };

/** 在测试页的性能时间线上记录同步范围和通知序号。 */
export function traceSync(event: string, sequence: number): void {
  performance.mark(`storefront:${event}`, { detail: sequence });
}
