/**
 * @fileoverview US-217 备份 / 恢复的跨上下文锁：立即尝试、拿不到不排队、释放幂等。
 */

import { describe, expect, it } from 'vitest';
import { hasAiaoRxBackupWebLocks, tryAcquireAiaoRxBackupLock } from '../../backup/backup-lock.js';

const lockName = (): string => `rx-backup-lock-spec:${crypto.randomUUID()}`;

describe('tryAcquireAiaoRxBackupLock', () => {
  it('浏览器环境提供 Web Locks', () => {
    expect(hasAiaoRxBackupWebLocks()).toBe(true);
  });

  it('独占锁被占时立即返回 null，释放后可再获取', async () => {
    const name = lockName();
    const first = await tryAcquireAiaoRxBackupLock(name, 'exclusive');
    expect(first).not.toBeNull();
    await expect(tryAcquireAiaoRxBackupLock(name, 'exclusive')).resolves.toBeNull();
    await expect(tryAcquireAiaoRxBackupLock(name, 'shared')).resolves.toBeNull();
    await first?.release();
    await first?.release();
    const second = await tryAcquireAiaoRxBackupLock(name, 'exclusive');
    expect(second).not.toBeNull();
    await second?.release();
  });

  it('共享锁之间互不阻塞，但挡住独占锁', async () => {
    const name = lockName();
    const a = await tryAcquireAiaoRxBackupLock(name, 'shared');
    const b = await tryAcquireAiaoRxBackupLock(name, 'shared');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    await expect(tryAcquireAiaoRxBackupLock(name, 'exclusive')).resolves.toBeNull();
    await a?.release();
    await b?.release();
    const exclusive = await tryAcquireAiaoRxBackupLock(name, 'exclusive');
    expect(exclusive).not.toBeNull();
    await exclusive?.release();
  });
});
