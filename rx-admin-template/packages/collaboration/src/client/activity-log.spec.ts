import { describe, expect, it, vi } from 'vitest';
import { ActivityLog, activityLimit, type SyncActivity } from './activity-log.js';
import type { AttentionStorage } from './attention.js';

/** 内存里的键值存储。 */
function memoryStorage(): AttentionStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: index => [...map.keys()][index] ?? null,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: key => void map.delete(key)
  };
}

const scope = { userId: 'u1', teamId: 't1', appId: 'assets' };
const round = (at: number, overrides: Partial<SyncActivity> = {}): SyncActivity => ({
  at,
  command: 'push',
  kind: 'success',
  count: 1,
  branch: '调整报价',
  message: '已推送 1 项到分支「调整报价」，主干未变。下一步：送审',
  ...overrides
});

describe('最近活动（ADMIN-US-231 AC#7）', () => {
  it('按 用户 × 工作台 单独一个键，新的在前，只留最近 20 轮；刷新（换一个实例）之后仍在', () => {
    const storage = memoryStorage();
    const log = new ActivityLog(storage, scope);
    for (let index = 0; index < 21; index++) log.append(round(index));
    expect(activityLimit).toBe(20);
    const reopened = new ActivityLog(storage, scope).list();
    expect(reopened).toHaveLength(20);
    expect(reopened[0].at).toBe(20);
    // 最早的 1 轮不再出现
    expect(reopened.at(-1)?.at).toBe(1);
    expect([...storage.map.keys()]).toEqual([log.key]);
    expect(log.key).toBe('admin-collaboration-activity-v1:["u1","t1","assets"]');
    // 不同用户或工作台互不相见
    expect(new ActivityLog(storage, { ...scope, userId: 'u2' }).list()).toEqual([]);
  });

  it('不存记录取值：只有时间、方向、数量、分支名与结果文案', () => {
    const storage = memoryStorage();
    new ActivityLog(storage, scope).append(round(1, { command: 'pull', count: 2, branch: '' }));
    expect(Object.keys(JSON.parse(storage.map.values().next().value!)[0]).sort()).toEqual(
      ['at', 'branch', 'command', 'count', 'kind', 'message'].sort()
    );
  });

  it('其他标签页追加的经 storage 事件读到；别的键的事件不通知；读不出来的记录清掉', () => {
    const storage = memoryStorage();
    const events = new EventTarget();
    const log = new ActivityLog(storage, scope, events);
    const listener = vi.fn();
    const unsubscribe = log.subscribe(listener);
    log.append(round(1));
    expect(listener).toHaveBeenCalledTimes(1);
    events.dispatchEvent(Object.assign(new Event('storage'), { key: log.key }));
    events.dispatchEvent(Object.assign(new Event('storage'), { key: 'other' }));
    events.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    events.dispatchEvent(Object.assign(new Event('storage'), { key: log.key }));
    expect(listener).toHaveBeenCalledTimes(3);
    storage.setItem(log.key, '{"broken"');
    expect(log.list()).toEqual([]);
    expect(storage.getItem(log.key)).toBeNull();
    storage.setItem(log.key, JSON.stringify([{ at: 'x' }]));
    expect(log.list()).toEqual([]);
  });
});
