import { sleep } from '@aiao/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterDesktopError } from '../desktop/desktop-error.js';
import { BUSY_RETRY_DEADLINE_MS, PRELUDE_BUSY_BACKOFF_MS, retryWhileSqliteBusy } from '../sqlite-busy.js';

/**
 * @fileoverview 撞锁重试的总时限：宿主或 VFS 已经等过的时间算在内，锁被长占时几秒内报忙。时钟全是假的，不真等。
 */

/** 退避用满时睡过的总时长 */
const BACKOFF_TOTAL_MS = PRELUDE_BUSY_BACKOFF_MS.reduce((total, delay) => total + delay, 0);

/** 桌面宿主报的忙：Electron 与 Tauri 的宿主都用这个错误码 */
const hostBusy = () => new AiaoRxAdapterDesktopError('database_busy', 'database is locked');
/** 页面里的 VFS 报的忙：只有 SQLite 的原文 */
const vfsBusy = () => new Error('database is locked');

describe('retryWhileSqliteBusy 的总时限', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * 每次尝试先等 `waitMs` 再报忙，第 `freeAt` 次拿到锁；跑到有结果为止。
   *
   * @returns 交回的值或错误、试了几次、一共用了多少毫秒
   */
  const contend = async (waitMs: number, busy: () => Error, freeAt = Infinity) => {
    const startedAt = performance.now();
    const run = vi.fn(async () => {
      if (run.mock.calls.length >= freeAt) return 'locked in';
      await sleep(waitMs);
      throw busy();
    });
    const settled = retryWhileSqliteBusy(run).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    return { outcome: await settled, attempts: run.mock.calls.length, elapsed: performance.now() - startedAt };
  };

  it.each([
    ['Electron 宿主在 5 秒预算用完前一刻放弃', 4_900],
    ['Tauri 宿主等满 5 秒', 5_000]
  ])('%s：宿主等过的算在内，不再让它从头等一遍，5 秒左右报忙', async (_host, waitMs) => {
    const { outcome, attempts, elapsed } = await contend(waitMs, hostBusy);

    expect(outcome).toMatchObject({ name: 'AiaoRxAdapterDesktopError', code: 'database_busy' });
    expect(attempts).toBe(1);
    expect(elapsed).toBe(waitMs);
  });

  it.each([500, 1_000, 2_000, 3_500])('宿主的等待改成 %i 毫秒：总共不超过总时限', async waitMs => {
    const { outcome, attempts, elapsed } = await contend(waitMs, hostBusy);

    expect(outcome).toMatchObject({ code: 'database_busy' });
    expect(attempts).toBeGreaterThan(1);
    expect(elapsed).toBeLessThanOrEqual(BUSY_RETRY_DEADLINE_MS);
  });

  it('宿主立刻报忙：照旧用满退避', async () => {
    const { outcome, attempts, elapsed } = await contend(0, hostBusy);

    expect(outcome).toMatchObject({ code: 'database_busy' });
    expect(attempts).toBe(PRELUDE_BUSY_BACKOFF_MS.length + 1);
    expect(elapsed).toBe(BACKOFF_TOTAL_MS);
  });

  it('宿主立刻报忙、最后一次重试之前锁放开了：照旧拿到', async () => {
    const { outcome } = await contend(0, hostBusy, PRELUDE_BUSY_BACKOFF_MS.length + 1);

    expect(outcome).toBe('locked in');
  });

  it('主线程 IndexedDB 每次等 250 毫秒：8 次都试到，约 4.8 秒报忙（US-249）', async () => {
    const { outcome, attempts, elapsed } = await contend(250, vfsBusy);

    expect(outcome).toMatchObject({ message: 'database is locked' });
    expect(attempts).toBe(PRELUDE_BUSY_BACKOFF_MS.length + 1);
    expect(elapsed).toBe(BACKOFF_TOTAL_MS + 250 * attempts);
  });

  it('wa-sqlite 等满 5 秒才报忙、锁随后放开：再试一次就拿到（US-249）', async () => {
    const { outcome, attempts } = await contend(5_000, vfsBusy, 2);

    expect(outcome).toBe('locked in');
    expect(attempts).toBe(2);
  });

  it('wa-sqlite 每次都等满 5 秒：过了总时限不再试', async () => {
    const { outcome, attempts, elapsed } = await contend(5_000, vfsBusy);

    expect(outcome).toMatchObject({ message: 'database is locked' });
    expect(attempts).toBe(2);
    expect(elapsed).toBeLessThanOrEqual(BUSY_RETRY_DEADLINE_MS + 5_000);
  });
});
