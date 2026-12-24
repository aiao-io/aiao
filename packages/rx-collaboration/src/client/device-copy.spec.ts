import { describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ removeAiaoRxIdentityData: vi.fn() }));
vi.mock('@aiao/rx', async original => ({ ...(await original<typeof import('@aiao/rx')>()), ...platform }));

import { writePendingReads } from './access-change.js';
import { ActivityLog } from './activity-log.js';
import { AttentionStore } from './attention.js';
import {
  clearWorkbenchStorage,
  dropWorkbenchCopy,
  registerWorkbenchDropper,
  workbenchCopy,
  workbenchDropper
} from './device-copy.js';
import { localCopyItem } from './local-copy-item.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';
import { memoryStorage } from './team.testing.js';

const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
const identity = { scope: 'https://backend.example', subject: 'alice' };
const entry = (taskId: string, unpushed: number, locked = false, userId = 'alice'): TaskEntry => ({
  context: { userId, teamId: 'team', appId: 'app', taskId },
  name: `分支${taskId}`,
  nameSource: 'user',
  base: 'root',
  branchId: `task/${taskId}/1`,
  remoteHead: 'root',
  registered: true,
  createdAt: 1,
  unpushed,
  behind: 0,
  uploads: [],
  locked,
  verifiedAt: 1
});

describe('工作台副本（ADMIN-US-234 AC#5～AC#7）', () => {
  it('副本的汇总只读本机记录：工作台名、各分支未推送项数之和、任一分支锁定即已锁定、上次打开时间；没进入过时为 null', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(workbenchCopy(storage, 'alice')).toBeNull();
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    ledger.write(entry('a', 3).context, () => entry('a', 3));
    ledger.write(entry('b', 1).context, () => entry('b', 1));
    ledger.write(entry('c', 5, false, 'bob').context, () => entry('c', 5, false, 'bob'));
    ledger.markOpened(scope, 99);
    expect(workbenchCopy(storage, 'alice')).toEqual({
      teamId: 'team',
      appId: 'app',
      name: '资产工作台',
      unpushed: 4,
      locked: false,
      openedAt: 99
    });
    ledger.write(entry('b', 1).context, () => entry('b', 1, true));
    expect(workbenchCopy(storage, 'alice')?.locked).toBe(true);
    expect(workbenchCopy(storage, 'carol')).toBeNull();
  });

  it('本机记录里有形状不对的条目（旧版本遗留、被改写：缺 context、缺未推送数）：汇总按没有这条算，不抛出，「将永久丢失 N 项」的 N 不出现 NaN', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    ledger.write(entry('a', 3).context, () => entry('a', 3));
    const keyOf = (taskId: string) =>
      `admin-collaboration-branch-v1:${JSON.stringify(['alice', 'team', 'app', taskId])}`;
    // 存储里写的是 JSON：值为 undefined 的键序列化时不写，等于这个字段缺失
    storage.setItem(keyOf('b'), JSON.stringify({ ...entry('b', 1), unpushed: undefined }));
    expect(workbenchCopy(storage, 'alice')).toMatchObject({ unpushed: 3, locked: false });
    storage.setItem(keyOf('c'), JSON.stringify({ ...entry('c', 2), context: undefined }));
    expect(() => workbenchCopy(storage, 'alice')).not.toThrow();
    expect(workbenchCopy(storage, 'alice')).toMatchObject({ unpushed: 3, locked: false });
  });

  it('清掉工作台在此设备上的全部本机存储：本机记录、需要处理落盘条目与最近活动；别的账号不动', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    ledger.write(entry('a', 3).context, () => entry('a', 3));
    ledger.markSpaceLoaded(scope);
    const attention = new AttentionStore(storage, scope);
    attention.register({
      id: 'x',
      kind: 'uncertain',
      branchId: null,
      blocks: false,
      createdAt: 1,
      reason: '原因',
      actions: []
    } as never);
    new ActivityLog(storage, scope).append({
      at: 1,
      command: 'push',
      kind: 'success',
      count: 1,
      branch: '',
      message: ''
    });
    const bob = { ...scope, userId: 'bob' };
    new ActivityLog(storage, bob).append({
      at: 1,
      command: 'push',
      kind: 'success',
      count: 1,
      branch: '',
      message: ''
    });
    // 权限变化条目消失后待补发的已读（ADMIN-US-233）
    writePendingReads(storage, scope, ['n1']);
    expect([...storage.keys()].some(key => key.includes('"alice"'))).toBe(true);
    clearWorkbenchStorage(storage, scope);
    expect([...storage.keys()].filter(key => key.includes('"alice"'))).toEqual([]);
    expect([...storage.keys()].filter(key => key.includes('"bob"'))).toHaveLength(1);
  });

  it('重新载入本机副本（ADMIN-US-236）时保留需要处理的条目：本机记录与最近活动照清，进入记录仍指向这个工作台', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    ledger.write(entry('a', 3).context, () => entry('a', 3));
    ledger.markSpaceLoaded(scope);
    const attention = new AttentionStore(storage, scope);
    attention.register(
      localCopyItem({
        subkind: 'reload',
        unfinished: false,
        cause: 'precondition_mismatch',
        at: 1,
        unpushed: 0,
        branches: [],
        current: null,
        branchId: null,
        commitId: null
      })
    );
    new ActivityLog(storage, scope).append({
      at: 1,
      command: 'push',
      kind: 'success',
      count: 1,
      branch: '',
      message: ''
    });
    clearWorkbenchStorage(storage, scope, { keepAttention: true });
    expect(ledger.list('alice')).toEqual([]);
    expect(ledger.spaceLoaded(scope)).toBe(false);
    expect(new ActivityLog(storage, scope).list()).toEqual([]);
    expect(new AttentionStore(storage, scope).list().map(item => item.id)).toEqual(['local-copy:reload']);
    expect(ledger.workbench('alice')).toMatchObject({ teamId: 'team', appId: 'app', name: '资产工作台' });
  });

  it('移除副本的入口登记（账号菜单持有团队库工厂）：只撤自己登记的那一个；没有登记时为 undefined', async () => {
    expect(workbenchDropper()).toBeUndefined();
    const first = vi.fn(async () => undefined);
    const second = vi.fn(async () => undefined);
    const undoFirst = registerWorkbenchDropper(first);
    const undoSecond = registerWorkbenchDropper(second);
    undoFirst();
    await workbenchDropper()?.(scope);
    expect(second).toHaveBeenCalledWith(scope);
    expect(first).not.toHaveBeenCalled();
    undoSecond();
    expect(workbenchDropper()).toBeUndefined();
  });

  it('移除走平台的按身份移除：按作用域与身份建一个未连接的实例交给它、带确认；适配器删不掉存储时拒绝', async () => {
    platform.removeAiaoRxIdentityData.mockResolvedValue({ status: 'removed', databases: ['team'] });
    const adapter: { dropStorage?: () => Promise<void>; canDropStorage?: () => boolean } = {
      dropStorage: vi.fn(async () => undefined),
      canDropStorage: () => true
    };
    const getAdapter = vi.fn(async () => adapter);
    const rx = { config: { sync: { local: { adapter: 'sqlite-wasm' } } }, getAdapter };
    const factory = vi.fn(() => rx);
    await dropWorkbenchCopy(factory as unknown as TeamDatabaseFactory, scope, identity);
    expect(factory).toHaveBeenCalledWith(scope, identity);
    expect(getAdapter).toHaveBeenCalledWith('sqlite-wasm');
    expect(platform.removeAiaoRxIdentityData).toHaveBeenCalledWith({ identity, databases: [rx], discardPending: true });

    adapter.canDropStorage = () => false;
    await expect(dropWorkbenchCopy(factory as unknown as TeamDatabaseFactory, scope, identity)).rejects.toMatchObject({
      code: 'configuration'
    });
    delete adapter.dropStorage;
    await expect(dropWorkbenchCopy(factory as unknown as TeamDatabaseFactory, scope, identity)).rejects.toMatchObject({
      code: 'configuration'
    });
    expect(platform.removeAiaoRxIdentityData).toHaveBeenCalledOnce();
  });

  it('还有页面开着工作台的库：平台整次拒绝，这里抛 locked、什么都不清', async () => {
    platform.removeAiaoRxIdentityData.mockResolvedValueOnce({ status: 'blocked', database: 'team', reason: 'timeout' });
    const factory = () => ({
      config: { sync: { local: { adapter: 'sqlite-wasm' } } },
      getAdapter: async () => ({ dropStorage: async () => undefined })
    });
    await expect(dropWorkbenchCopy(factory as unknown as TeamDatabaseFactory, scope, identity)).rejects.toMatchObject({
      code: 'locked',
      message: '工作台仍在其他标签页里开着：关闭那些标签页后重试'
    });
  });

  it('删库失败原样抛出，什么都不清（调用方据此保留副本与本机记录）', async () => {
    const failure = new Error('IndexedDB database "x" is still open elsewhere');
    platform.removeAiaoRxIdentityData.mockRejectedValueOnce(failure);
    const factory = () => ({
      config: { sync: { local: { adapter: 'sqlite-wasm' } } },
      getAdapter: async () => ({ dropStorage: async () => undefined })
    });
    await expect(dropWorkbenchCopy(factory as unknown as TeamDatabaseFactory, scope, identity)).rejects.toBe(failure);
  });
});
