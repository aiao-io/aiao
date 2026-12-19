/**
 * @fileoverview 按身份移除本机的全部库（US-042）：编排本身——核对、待推送内容、释放与删除的顺序。
 *
 * @remarks
 * 存储用替身：`dropStorage()` 只记下被删的库名。「另一个标签页」是同一进程里连着同名库的另一个实例：
 * 它有自己的 `BroadcastChannel` 对象与共享锁，与跨标签页走的是同一套 API。真实存储上的同一组用例见各后端的共享套件。
 */

import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError } from '../../AiaoRxError.js';
import { removeAiaoRxIdentityData } from '../../device-data/remove-identity-data.js';
import { storagePresenceLockName } from '../../device-data/storage-presence.js';
import { SyncType } from '../../entity/metadata-options.interface.js';
import type { AiaoRxStorageState } from '../../rx-adapter.js';
import type { AiaoRxIdentity } from '../../system/identity-binding.js';
import { MockLocalAdapter } from '../fixtures/test-db-setup.js';

const SCOPE = 'https://project-a.supabase.co';
const A: AiaoRxIdentity = { scope: SCOPE, subject: 'user-a' };
const B: AiaoRxIdentity = { scope: SCOPE, subject: 'user-b' };

/** 替身存储：删过哪些库 */
const dropped: string[] = [];
/** 替身存储：本机有哪些库（`inspectStorage()` 的答案） */
const stored = new Set<string>();

class DroppableAdapter extends MockLocalAdapter {
  override canDropStorage(): boolean {
    return true;
  }
  override async dropStorage(): Promise<void> {
    dropped.push(this.rx.config.dbName);
    stored.delete(this.rx.config.dbName);
  }
  override async inspectStorage(): Promise<AiaoRxStorageState> {
    return stored.has(this.rx.config.dbName) ? 'populated' : 'missing';
  }
}

const opened: AiaoRx[] = [];
let sequence = 0;

const database = (
  name: string,
  identity: AiaoRxIdentity,
  options: { onStorageReleaseRequest?: () => boolean | Promise<boolean> } = {}
): AiaoRx => {
  const rx = new AiaoRx({
    dbName: name,
    identity,
    entities: [],
    sync: { local: { adapter: 'local' }, type: SyncType.None },
    ...options
  });
  rx.adapter('local', db => new DroppableAdapter(db));
  opened.push(rx);
  stored.add(rx.config.dbName);
  return rx;
};

const isConnected = (rx: AiaoRx): Promise<boolean> => firstValueFrom(rx.connected$);

const unique = (base: string): string => `${base}-${++sequence}-${Math.random().toString(36).slice(2, 8)}`;

afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
  dropped.length = 0;
  stored.clear();
  vi.restoreAllMocks();
});

describe('removeAiaoRxIdentityData', () => {
  it('AC#2：删掉 A 的全部库；B 的库不动', async () => {
    const main = database(unique('main'), A);
    const spaceOne = database(unique('space-one'), A);
    const spaceTwo = database(unique('space-two'), A);
    const other = database(unique('other'), B);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [main, spaceOne, spaceTwo] });

    const names = [main, spaceOne, spaceTwo].map(rx => rx.config.dbName);
    expect(result).toEqual({ status: 'removed', databases: names });
    expect(dropped).toEqual(names);
    expect(stored.has(other.config.dbName)).toBe(true);
  });

  it('AC#2：混进一个别的身份的库时整次拒绝，一个都不删', async () => {
    const mine = database(unique('mine'), A);
    const theirs = database(unique('theirs'), B);

    await expect(removeAiaoRxIdentityData({ identity: A, databases: [mine, theirs] })).rejects.toThrow(
      /not declared for this identity/
    );
    expect(dropped).toEqual([]);
  });

  it('核对：实例还连着、库名重复、适配器删不掉时都在删之前拒绝', async () => {
    const connected = database(unique('connected'), A);
    await connected.connect('local');
    await expect(removeAiaoRxIdentityData({ identity: A, databases: [connected] })).rejects.toThrow(/unconnected/);

    const twice = database(unique('twice'), A);
    await expect(removeAiaoRxIdentityData({ identity: A, databases: [twice, twice] })).rejects.toThrow(
      /more than once/
    );

    const stuck = database(unique('stuck'), A);
    const adapter = (await stuck.getAdapter('local')) as DroppableAdapter;
    vi.spyOn(adapter, 'canDropStorage').mockReturnValue(false);
    await expect(removeAiaoRxIdentityData({ identity: A, databases: [stuck] })).rejects.toBeInstanceOf(AiaoRxError);
    expect(dropped).toEqual([]);
  });

  it('AC#3：另一个标签页连着 A 的库，收到广播放开连接之后才删', async () => {
    const name = unique('shared');
    const otherTab = database(name, A);
    await otherTab.connect('local');
    const target = database(name, A);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [target], discardPending: true });

    expect(result.status).toBe('removed');
    expect(dropped).toEqual([target.config.dbName]);
    expect(await isConnected(otherTab)).toBe(false);
  });

  it('AC#3：另一个标签页不肯放开时整次拒绝并说明是哪个库，一个也不删', async () => {
    const free = database(unique('free'), A);
    const name = unique('busy');
    const otherTab = database(name, A, { onStorageReleaseRequest: () => false });
    await otherTab.connect('local');
    const busy = database(name, A);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [free, busy], discardPending: true });

    expect(result).toEqual({ status: 'blocked', database: busy.config.dbName, reason: 'refused' });
    expect(dropped).toEqual([]);
    expect(await isConnected(otherTab)).toBe(true);
  });

  it('AC#3：被挂起、收不到广播的标签页还开着库时，到时整次拒绝', async () => {
    const target = database(unique('suspended'), A);
    let unlock!: () => void;
    const held = new Promise<void>(resolve => (unlock = resolve));
    const granted = new Promise<void>(resolve => {
      void navigator.locks.request(storagePresenceLockName(target.config.dbName), { mode: 'shared' }, () => {
        resolve();
        return held;
      });
    });
    await granted;

    const result = await removeAiaoRxIdentityData({
      identity: A,
      databases: [target],
      discardPending: true,
      releaseTimeout: 50
    });
    unlock();

    expect(result).toEqual({ status: 'blocked', database: target.config.dbName, reason: 'timeout' });
    expect(dropped).toEqual([]);
  });

  it('AC#4：有待推送内容时返回结果列出这些库、不删；带确认再调用才删', async () => {
    const clean = database(unique('clean'), A);
    const dirty = database(unique('dirty'), A);
    const countPending = vi.fn(async (rx: AiaoRx) => (rx === dirty ? 3 : 0));

    const first = await removeAiaoRxIdentityData({ identity: A, databases: [clean, dirty], countPending });

    expect(first).toEqual({ status: 'pending', databases: [{ dbName: dirty.config.dbName, pending: 3 }] });
    expect(dropped).toEqual([]);
    expect([await isConnected(clean), await isConnected(dirty)]).toEqual([false, false]);

    const second = await removeAiaoRxIdentityData({
      identity: A,
      databases: [clean, dirty],
      countPending,
      discardPending: true
    });

    expect(second.status).toBe('removed');
    expect(dropped).toEqual([clean.config.dbName, dirty.config.dbName]);
  });

  it('本机没有的库不打开：不为数一遍待推送内容建出空库', async () => {
    const absent = database(unique('absent'), A);
    stored.delete(absent.config.dbName);
    const countPending = vi.fn(async () => 0);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [absent], countPending });

    expect(result.status).toBe('removed');
    expect(countPending).not.toHaveBeenCalled();
  });
});
