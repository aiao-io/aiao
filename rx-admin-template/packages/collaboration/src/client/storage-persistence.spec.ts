import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { persistenceNote, persistenceOf, requestPersistence, type PersistenceApi } from './storage-persistence.js';
import { memoryStorage } from './team.testing.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

/** 浏览器的持久存储接口替身：`granted` 是站点当前是否已获准，`answer` 是这次申请的结果。 */
function api(granted: boolean, answer: boolean) {
  const persisted = vi.fn(async () => granted);
  const persist = vi.fn(async () => answer);
  return { api: { persisted, persist } satisfies PersistenceApi, persisted, persist };
}

describe('持久存储（ADMIN-US-234 AC#10）', () => {
  it('已获准时不再申请，只记下获准；未获准时申请一次并按账号记下结果', async () => {
    const storage = memoryStorage();
    const granted = api(true, false);
    await expect(requestPersistence(granted.api, storage, 'alice')).resolves.toBe(true);
    expect(granted.persist).not.toHaveBeenCalled();
    expect(persistenceOf(storage, 'alice')).toBe(true);
    const denied = api(false, false);
    await expect(requestPersistence(denied.api, storage, 'bob')).resolves.toBe(false);
    expect(denied.persist).toHaveBeenCalledOnce();
    expect(persistenceOf(storage, 'bob')).toBe(false);
    expect(persistenceOf(storage, 'carol')).toBeNull();
  });

  it('浏览器没有这个接口或申请被拒绝出错时按未获准处理', async () => {
    const storage = memoryStorage();
    await expect(requestPersistence(undefined, storage, 'alice')).resolves.toBe(false);
    expect(persistenceOf(storage, 'alice')).toBe(false);
    const failing: PersistenceApi = {
      persisted: async () => false,
      persist: () => Promise.reject(new Error('not allowed'))
    };
    await expect(requestPersistence(failing, storage, 'bob')).resolves.toBe(false);
    expect(persistenceOf(storage, 'bob')).toBe(false);
  });

  it('风险说明：获准写明不会被自动清理、主动清除仍会丢失；未获准写明可能被自动清理；带 data-persisted', () => {
    const granted = persistenceNote(true);
    expect(granted.dataset['testid']).toBe('storage-persistence');
    expect(granted.dataset['persisted']).toBe('true');
    expect(granted.textContent).toBe('此设备的数据不会被浏览器自动清理；主动清除站点数据仍会丢失');
    const denied = persistenceNote(false);
    expect(denied.dataset['persisted']).toBe('false');
    expect(denied.textContent).toBe('浏览器可能在存储紧张或长期未使用时自动清理此设备的数据');
  });
});
