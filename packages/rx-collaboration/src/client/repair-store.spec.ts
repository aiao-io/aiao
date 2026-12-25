import { describe, expect, it } from 'vitest';
import type { MirrorPackage } from './local-copy-repair.js';
import { indexedDbRepairStore, memoryRepairStore, repairDatabaseName, repairKey } from './repair-store.js';

const scope = { userId: 'u1', teamId: 't1', appId: 'assets' };
const other = { userId: 'u2', teamId: 't1', appId: 'assets' };
const pack = (step: MirrorPackage['step']): MirrorPackage => ({
  kind: 'mirror',
  step,
  origin: 'task/a/1',
  taskId: 'n1',
  branchId: 'task/n1/2',
  name: '找回',
  head: 'h',
  changes: [{ operation: 'insert', entity: 'AssetCategory', id: 'r1', fields: { name: '甲' } }],
  units: ['["AssetCategory","r1","u1"]'],
  order: ['AssetCategory'],
  revision: { head: 1, workingTree: 3 }
});

describe('修复包的存储（ADMIN-US-236 步骤二）', () => {
  it('按 身份 × 工作台 一份：存、读、覆盖、删除；别的身份读不到', async () => {
    const store = memoryRepairStore();
    expect(await store.get(scope)).toBeUndefined();
    await store.put(scope, pack('captured'));
    await store.put(scope, pack('written'));
    expect(await store.get(scope)).toEqual(pack('written'));
    expect(await store.get(other)).toBeUndefined();
    await store.delete(scope);
    expect(await store.get(scope)).toBeUndefined();
    await store.delete(scope);
  });

  it('存进去的是副本（同 IndexedDB 的结构化克隆）：之后改动传入或读出的对象不影响存着的那份', async () => {
    const store = memoryRepairStore();
    const value = structuredClone(pack('captured'));
    await store.put(scope, value);
    (value.changes as unknown[]).length = 0;
    const read = (await store.get(scope)) as MirrorPackage;
    expect(read.changes).toHaveLength(1);
    (read.changes as unknown[]).length = 0;
    expect(((await store.get(scope)) as MirrorPackage).changes).toHaveLength(1);
  });

  it('键是身份、工作台、应用三项的 JSON 数组；库名与团队库不同（移除团队库副本删不到它）', () => {
    expect(repairKey(scope)).toBe('["u1","t1","assets"]');
    expect(repairDatabaseName).toBe('admin-collaboration-repair');
    expect(repairDatabaseName).not.toMatch(/\.sqlite/);
  });

  it('运行时没有 IndexedDB：不给存储（修复入口停用并写明原因），不退回 localStorage', () => {
    expect(indexedDbRepairStore(undefined)).toBeNull();
  });

  it('IndexedDB：第一次打开时建对象仓库；写入以 strict 持久性提交、等事务完成才兑现；每次存取用完即关库', async () => {
    const idb = fakeIndexedDb();
    const store = indexedDbRepairStore(idb.factory)!;
    await store.put(scope, pack('captured'));
    expect(idb.log).toEqual([
      'open admin-collaboration-repair@1',
      'upgrade packages',
      'readwrite strict',
      'put ["u1","t1","assets"]',
      'complete',
      'close'
    ]);
    expect(await store.get(scope)).toEqual(pack('captured'));
    expect(await store.get(other)).toBeUndefined();
    await store.delete(scope);
    expect(await store.get(scope)).toBeUndefined();
    expect(idb.log.filter(line => line === 'close')).toHaveLength(5);
    expect(idb.log.filter(line => line.startsWith('upgrade'))).toHaveLength(1);
  });

  it('IndexedDB 的事务中止：存取以它的错误拒绝，不当作已落盘', async () => {
    const idb = fakeIndexedDb();
    const store = indexedDbRepairStore(idb.factory)!;
    idb.abortNext = new Error('QuotaExceededError');
    await expect(store.put(scope, pack('captured'))).rejects.toThrow('QuotaExceededError');
    expect(idb.log.at(-1)).toBe('close');
  });
});

/** 内存里的最小 IndexedDB：只有修复包存储用到的打开、建仓库、事务与按键存取，回调都异步触发；记下调用顺序供断言。 */
function fakeIndexedDb() {
  const data = new Map<string, unknown>();
  const log: string[] = [];
  let created = false;
  const state = { abortNext: null as Error | null };
  const request = <T>(result: () => T) => {
    const target = { result: undefined as T, error: null as unknown, onsuccess: null as null | (() => void) };
    queueMicrotask(() => {
      target.result = result();
      target.onsuccess?.();
    });
    return target;
  };
  const database = {
    createObjectStore: (name: string) => {
      created = true;
      log.push(`upgrade ${name}`);
    },
    transaction: (_name: string, mode: string, options: { durability?: string }) => {
      log.push(`${mode} ${options.durability}`);
      const failure = state.abortNext;
      state.abortNext = null;
      const transaction = {
        error: failure,
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
        objectStore: () => ({
          get: (key: string) => request(() => structuredClone(data.get(key))),
          put: (value: unknown, key: string) => {
            log.push(`put ${key}`);
            return request(() => (failure ? undefined : void data.set(key, structuredClone(value))));
          },
          delete: (key: string) => request(() => void data.delete(key))
        })
      };
      setTimeout(() => {
        if (failure) return transaction.onabort?.();
        log.push('complete');
        transaction.oncomplete?.();
      });
      return transaction;
    },
    close: () => log.push('close')
  };
  const factory = {
    open: (name: string, version: number) => {
      log.push(`open ${name}@${version}`);
      const opening = {
        result: database,
        error: null,
        onsuccess: null as null | (() => void),
        onupgradeneeded: null as null | (() => void)
      };
      queueMicrotask(() => {
        if (!created) opening.onupgradeneeded?.();
        opening.onsuccess?.();
      });
      return opening;
    }
  } as unknown as IDBFactory;
  return {
    factory,
    log,
    set abortNext(error: Error) {
      state.abortNext = error;
    }
  };
}
