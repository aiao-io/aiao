import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  configureStaleDays,
  defaultStaleDays,
  snooze,
  snoozedToday,
  staleReminder,
  staleUnpushed
} from './stale-reminder.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  configureStaleDays(undefined);
});

const day = 86_400_000;
const now = Date.UTC(2026, 11, 10, 12, 0);
const entry = (taskId: string, unpushed: number, since?: number, userId = 'alice'): TaskEntry => ({
  context: { userId, teamId: 'team', appId: 'app', taskId },
  name: `分支${taskId}`,
  nameSource: 'user',
  base: 'root',
  branchId: `task/${taskId}/1`,
  remoteHead: 'root',
  registered: true,
  createdAt: 1,
  unpushed,
  unpushedSince: since,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: 1
});

function ledgerWith(...entries: TaskEntry[]) {
  const storage = memoryStorage();
  const ledger = new TaskLedger(storage);
  for (const item of entries) ledger.write(item.context, () => item);
  return storage;
}

describe('长期未推送提醒（ADMIN-US-234 AC#8）', () => {
  it('缺省阈值 7 天：只算保存后超过阈值还没推送的分支，项数相加，天数取最早的那一项；别的账号不算', () => {
    expect(defaultStaleDays).toBe(7);
    const storage = ledgerWith(
      entry('a', 2, now - 9 * day),
      entry('b', 1, now - 8 * day),
      entry('c', 4, now - 2 * day),
      entry('d', 0),
      entry('e', 5, now - 30 * day, 'bob')
    );
    expect(staleUnpushed(storage, 'alice', now)).toEqual({ count: 3, days: 9, taskId: 'a' });
    expect(staleUnpushed(ledgerWith(entry('c', 4, now - 2 * day)), 'alice', now)).toBeNull();
  });

  it('阈值配置为 1 天后按 1 天生效', () => {
    const storage = ledgerWith(entry('c', 4, now - 2 * day));
    configureStaleDays(1);
    expect(staleUnpushed(storage, 'alice', now)).toEqual({ count: 4, days: 2, taskId: 'c' });
  });

  it('「稍后」按账号记下本机日期：同一本机日期内不再弹出，次日再次弹出', () => {
    const storage = memoryStorage();
    expect(snoozedToday(storage, 'alice', now)).toBe(false);
    snooze(storage, 'alice', now);
    expect(snoozedToday(storage, 'alice', now + 60_000)).toBe(true);
    expect(snoozedToday(storage, 'bob', now)).toBe(false);
    expect(snoozedToday(storage, 'alice', now + day)).toBe(false);
  });

  it('提醒写明项数与停留天数，动作是去推送、导出与稍后；只给的动作才出现', () => {
    const push = vi.fn();
    const later = vi.fn();
    const stale = { count: 3, days: 9, taskId: 'a' };
    const node = staleReminder(stale, { push, later, failed: vi.fn() });
    expect(node.dataset['testid']).toBe('stale-reminder');
    expect(node.textContent).toContain('有 3 项修改已在此设备上停留 9 天未推送');
    node.querySelector<HTMLElement>('[data-testid="stale-reminder-push"]')!.click();
    node.querySelector<HTMLElement>('[data-testid="stale-reminder-later"]')!.click();
    expect(push).toHaveBeenCalledOnce();
    expect(later).toHaveBeenCalledOnce();
    expect(node.querySelector('[data-testid="unpushed-export"]')).not.toBeNull();
    const inPage = staleReminder(stale, { failed: vi.fn() });
    expect(inPage.querySelector('[data-testid="stale-reminder-push"]')).toBeNull();
    expect(inPage.querySelector('[data-testid="stale-reminder-later"]')).toBeNull();
  });
});
