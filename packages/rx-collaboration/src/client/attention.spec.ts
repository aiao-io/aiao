import { describe, expect, it, vi } from 'vitest';
import {
  attentionActions,
  attentionKinds,
  AttentionStore,
  mergeAttention,
  type AttentionItem,
  type AttentionStorage
} from './attention.js';

/** 内存里的 `localStorage`：按插入顺序列键。 */
class MemoryStorage implements AttentionStorage {
  readonly #items = new Map<string, string>();
  get length() {
    return this.#items.size;
  }
  key(index: number) {
    return [...this.#items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }
  removeItem(key: string) {
    this.#items.delete(key);
  }
}

const space = { userId: 'u1', teamId: 't1', appId: 'assets' };
const item = (id: string, createdAt: number, branchId: string | null = 'b1'): AttentionItem => ({
  id,
  kind: 'diverged',
  branchId,
  branchName: branchId ? '调价' : null,
  createdAt,
  reason: '此分支已分叉',
  actions: [attentionActions.fork, attentionActions['discard-follow']],
  details: [{ label: '错误码', value: 'diverged' }],
  blocks: true,
  relatesTo: null
});

describe('需要处理条目的存储（ADMIN-US-227）', () => {
  it('登记、按产生时间列出、移除', () => {
    const store = new AttentionStore(new MemoryStorage(), space);
    store.register(item('b', 20));
    store.register(item('a', 10, null));
    expect(store.list().map(entry => entry.id)).toEqual(['a', 'b']);
    store.remove('a');
    expect(store.list().map(entry => entry.id)).toEqual(['b']);
  });

  it('同一个标识再登记一次只留一条（取后一次）', () => {
    const store = new AttentionStore(new MemoryStorage(), space);
    store.register(item('a', 10));
    store.register({ ...item('a', 10), reason: '更新后的原因' });
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0].reason).toBe('更新后的原因');
  });

  it('刷新（新建实例）后条目仍在；按 用户 × 空间 隔离', () => {
    const storage = new MemoryStorage();
    new AttentionStore(storage, space).register(item('a', 10));
    expect(new AttentionStore(storage, space).list().map(entry => entry.id)).toEqual(['a']);
    expect(new AttentionStore(storage, { ...space, teamId: 't2' }).list()).toEqual([]);
    expect(new AttentionStore(storage, { ...space, userId: 'u2' }).list()).toEqual([]);
  });

  it('每个条目单独成键：另一个实例交错登记与移除不互相覆盖', () => {
    const storage = new MemoryStorage();
    const first = new AttentionStore(storage, space);
    const second = new AttentionStore(storage, space);
    first.register(item('a', 10));
    second.register(item('b', 20));
    first.remove('a');
    expect(second.list().map(entry => entry.id)).toEqual(['b']);
  });

  it('坏掉的条目不让列表失败：跳过并清掉', () => {
    const storage = new MemoryStorage();
    const store = new AttentionStore(storage, space);
    store.register(item('a', 10));
    storage.setItem(`${store.keyPrefix}broken`, '{not json');
    expect(store.list().map(entry => entry.id)).toEqual(['a']);
    expect(storage.getItem(`${store.keyPrefix}broken`)).toBeNull();
  });

  it('订阅：本实例的登记与移除、其他标签页对本空间条目的改动都会通知；别的空间不通知', () => {
    const storage = new MemoryStorage();
    const events = new EventTarget();
    const store = new AttentionStore(storage, space, events);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.register(item('a', 10));
    store.remove('a');
    expect(listener).toHaveBeenCalledTimes(2);
    const foreign = Object.assign(new Event('storage'), { key: `${store.keyPrefix}x` });
    events.dispatchEvent(foreign);
    expect(listener).toHaveBeenCalledTimes(3);
    const other = Object.assign(new Event('storage'), {
      key: 'admin-collaboration-attention-v1:["u1","t2","assets"]:x'
    });
    events.dispatchEvent(other);
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    store.register(item('b', 20));
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('条目形状的扩展、类型表与合集（ADMIN-US-232）', () => {
  it('动作带标识、词条与是否需要在线：放弃只清本机记录，不需要联网；类型表登记分叉（落盘）与结果不确定（派生）', () => {
    expect(Object.values(attentionActions).map(action => [action.id, action.online])).toEqual([
      ['fork', true],
      ['discard-follow', true],
      ['confirm', true],
      ['retry', true],
      ['resend', true],
      ['abandon', false],
      ['export', false],
      ['discard', false],
      ['move', true],
      ['open-branch', false],
      ['dismiss', false],
      ['move-mirror', false],
      ['reload', true],
      ['resume', true],
      // 已被接替的分支（ADMIN-US-256 步骤三）：搬到更新后的分支要从云端取回它
      ['move-successor', true],
      // 已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：逐项选择后搬到新分支，同 `move` 要先确认本机主干已是最新
      ['move-resolve', true]
    ]);
    expect(attentionKinds).toEqual({
      diverged: { source: 'stored', blocks: true },
      uncertain: { source: 'derived', blocks: false },
      permission: { source: 'derived', blocks: false },
      merged: { source: 'derived', blocks: false },
      'local-copy': { source: 'stored', blocks: false },
      // 已被接替的分支（ADMIN-US-256 步骤三）：由本机记录与团队页现算，不拦命令（推送本来就以 branch-closed 停用）
      succeeded: { source: 'derived', blocks: false },
      // ADMIN-US-253：分支已在另一台设备删除
      'branch-deleted': { source: 'derived', blocks: false },
      // ADMIN-US-248：推送因超过配额或本人份额被拒，只有本机知道，落盘、不拦命令
      'quota-exceeded': { source: 'stored', blocks: false },
      // ADMIN-US-254：分支已移交给他人，此设备还有未推送修改
      'branch-transferred': { source: 'derived', blocks: false }
    });
  });

  it('本机副本需要修复（ADMIN-US-236）：落盘的 local-copy 条目带子类，刷新后读回；三个动作与 ADMIN-US-235 的「搬到新分支」是不同的标识', () => {
    expect(attentionActions['move-mirror']).toEqual({ id: 'move-mirror', label: '搬到新分支', online: false });
    expect(attentionActions.reload).toEqual({ id: 'reload', label: '重新载入本机副本', online: true });
    expect(attentionActions.resume).toEqual({ id: 'resume', label: '继续修复', online: true });
    expect(attentionActions['move-mirror'].id).not.toBe(attentionActions.move.id);
    const storage = new MemoryStorage();
    new AttentionStore(storage, space).register({
      ...item('local-copy:mirror', 3, null),
      kind: 'local-copy',
      subkind: 'mirror',
      actions: [attentionActions['move-mirror']],
      blocks: false
    });
    expect(new AttentionStore(storage, space).list()).toMatchObject([
      { id: 'local-copy:mirror', kind: 'local-copy', subkind: 'mirror', actions: [{ id: 'move-mirror' }] }
    ]);
  });

  it('落盘的条目带子类、技术详情与对应事件，刷新后原样读回；形状不完整（阶段 1 的旧形状、没有动作）的跳过并清掉', () => {
    const storage = new MemoryStorage();
    const store = new AttentionStore(storage, space);
    store.register({ ...item('a', 10), subkind: 'mirror', relatesTo: 'pr-1' });
    expect(new AttentionStore(storage, space).list()[0]).toMatchObject({
      subkind: 'mirror',
      relatesTo: 'pr-1',
      details: [{ label: '错误码', value: 'diverged' }]
    });
    storage.setItem(
      `${store.keyPrefix}old`,
      JSON.stringify({ id: 'old', kind: 'diverged', createdAt: 1, reason: 'x', ways: ['fork'] })
    );
    storage.setItem(`${store.keyPrefix}empty`, JSON.stringify({ ...item('empty', 2), actions: [] }));
    expect(store.list().map(entry => entry.id)).toEqual(['a']);
    expect(storage.getItem(`${store.keyPrefix}old`)).toBeNull();
  });

  it('合集：落盘与派生的条目按产生时间并列，同一标识只留先出现的那条', () => {
    const merged = mergeAttention([item('b', 20), item('a', 30)], [item('c', 10), item('b', 5)]);
    expect(merged.map(entry => [entry.id, entry.createdAt])).toEqual([
      ['c', 10],
      ['b', 20],
      ['a', 30]
    ]);
  });

  it('移除不存在的条目不通知订阅者', () => {
    const store = new AttentionStore(new MemoryStorage(), space);
    const listener = vi.fn();
    store.subscribe(listener);
    store.remove('missing');
    expect(listener).not.toHaveBeenCalled();
  });
});
