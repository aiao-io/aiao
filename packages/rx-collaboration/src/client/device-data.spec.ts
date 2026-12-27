import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

// 平台的按身份移除（US-042）换成直接调本地适配器删库：这里只看对话框的顺序与失败处理，平台那一侧的释放、核对与独占由平台的用例覆盖
vi.mock('@aiao/rx', async original => ({
  ...(await original<typeof import('@aiao/rx')>()),
  removeAiaoRxIdentityData: async ({ databases }: { databases: readonly LocalCopy[] }) => {
    for (const rx of databases) await (await rx.getAdapter(rx.config.sync.local.adapter)).dropStorage();
    return { status: 'removed', databases: [] };
  }
}));

/** 本文件的假实例：只有删库用到的那几样 */
interface LocalCopy {
  readonly config: { readonly sync: { readonly local: { readonly adapter: string } } };
  getAdapter(name: string): Promise<{ dropStorage(): Promise<void> }>;
}

import { answerTabs, type TabState } from './account-channel.js';
import { appLocalData, registerAppLocalData, type AppLocalData } from './app-local-data.js';
import { recordStock, registerStock, stockCopies } from './app-local-data.testing.js';
import { openDeviceData, type DeviceDataOptions } from './device-data.js';
import { SpaceLock, spaceKey } from './space-lock.js';
import { MemoryChannelHub, MemoryLocks } from './space-lock.testing.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import type { TeamDatabaseFactory } from './team-database.js';
import { accountHub, memoryStorage } from './team.testing.js';
import { disposeUiSdkDom, installUiSdkDom } from './ui-sdk-dom.testing.js';

let window: Window;
beforeEach(async () => {
  window = new Window();
  await installUiSdkDom(window);
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});

const entry = (taskId: string, unpushed: number, userId = 'alice'): TaskEntry => ({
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
  locked: false,
  verifiedAt: 1
});

/** 此设备上 alice 有工作台副本（3 项未推送）与本机数据，bob 也有一份副本；`prepare` 在打开对话框之前再往本机记录里写东西。 */
function scene(
  overrides: Partial<DeviceDataOptions> = {},
  prepare?: (storage: ReturnType<typeof memoryStorage>) => void,
  removeAllOnOpen = false
) {
  const storage = memoryStorage();
  const session = memoryStorage();
  const ledger = new TaskLedger(storage);
  ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
  ledger.write(entry('a', 3).context, () => entry('a', 3));
  ledger.markOpened({ userId: 'alice', teamId: 'team', appId: 'app' }, Date.UTC(2026, 11, 2, 8, 0));
  ledger.rememberWorkbench('bob', { teamId: 'team', appId: 'app', name: '资产工作台' });
  ledger.write(entry('b', 5, 'bob').context, () => entry('b', 5, 'bob'));
  session.setItem(`admin-collaboration-form:${JSON.stringify(['alice', 'team', 'app'])}`, '{}');
  session.setItem(`admin-collaboration-form:conflicts:${JSON.stringify(['alice', 'team', 'app', 'pr:123'])}`, '{}');
  session.setItem(`admin-collaboration-form:${JSON.stringify(['bob', 'team', 'app'])}`, '{}');
  prepare?.(storage);
  const hub = accountHub();
  const events: string[] = [];
  const dropStorage = vi.fn(async () => {
    events.push('drop');
  });
  const factory = vi.fn(() => ({
    config: { sync: { local: { adapter: 'sqlite-wasm' } } },
    getAdapter: async () => ({ dropStorage, storageUsage: async () => 12.5 * 1_048_576 })
  }));
  const logout = vi.fn(async () => {
    events.push('logout');
  });
  const locks = new MemoryLocks();
  const options: DeviceDataOptions = {
    userId: 'alice',
    identity: () => ({ scope: 'https://backend.example', subject: 'alice' }),
    storage,
    session,
    teamDatabase: async () => factory as unknown as TeamDatabaseFactory,
    channel: () => hub.open(),
    online: () => true,
    assertCanLogout: () => events.push('preflight'),
    logout,
    leaveWait: 50,
    askWait: 20,
    locks,
    closeWait: 50,
    ...overrides
  };
  const closed = openDeviceData(options, removeAllOnOpen);
  const dialog = () => document.querySelector<HTMLElement>('[data-testid="device-data"]')!;
  const q = (testid: string, root: ParentNode = document) =>
    root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const all = (testid: string) => [...dialog().querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)];
  /** 另一个标签页（加载了内核）：按给定状态应答，收到离开时记下 */
  const tab = (state: TabState, id = 'tab-2') => {
    const left = vi.fn(async () => undefined);
    const kept = vi.fn();
    answerTabs(hub.open(), id, { state: () => state, leave: left, kept });
    return { left, kept };
  };
  /** 另一个页面开着 alice 的工作台库（持有「库开着」锁）：交回放开的函数 */
  const holdOpen = () =>
    new SpaceLock(
      spaceKey({ userId: 'alice', teamId: 'team', appId: 'app' }),
      'tab-x',
      locks,
      new MemoryChannelHub().open()
    ).holdOpen();
  return { storage, session, ledger, dropStorage, factory, logout, events, closed, dialog, q, all, tab, holdOpen };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 80));

describe('「此设备上的数据」（ADMIN-US-234 AC#5）', () => {
  it('只列当前账号的工作台副本：写明未推送项数、状态与上次打开时间，没有本机数据那一行（ADMIN-US-267 AC#2）；顶部是整个站点的占用估算（MB）', async () => {
    const { all, q, dialog } = scene();
    await settle();
    const rows = all('device-data-row');
    expect(rows.map(row => [row.dataset['rowKind'], row.dataset['state']])).toEqual([['workbench', 'normal']]);
    expect(dialog().querySelector('[data-row-kind="local"]')).toBeNull();
    expect(dialog().textContent).not.toContain('本机数据');
    expect(rows[0].dataset['unpushed']).toBe('3');
    expect(rows[0].textContent).toContain('资产工作台');
    expect(rows[0].textContent).toContain('未推送 3 项');
    expect(rows[0].textContent).toContain('上次打开');
    await vi.waitFor(() => expect(q('device-data-usage')?.textContent).toBe('工作台副本在此设备上占用约 12.5 MB'));
  });

  it('持久存储的结果写在顶部：获准写明不会被自动清理、主动清除仍会丢失（ADMIN-US-234 AC#10）', async () => {
    const storage = memoryStorage();
    storage.setItem('admin-collaboration-persistence:alice', 'true');
    const { q, dialog } = scene({ storage });
    await settle();
    expect(q('storage-persistence', dialog())?.dataset['persisted']).toBe('true');
  });

  it('移除工作台副本：确认框写明将永久丢失 3 项、可取消；确认后删库，之后才清这个工作台的本机记录，那一行消失，别的账号不变', async () => {
    const { q, all, dropStorage, factory, storage, ledger } = scene();
    q('device-data-remove')!.click();
    await settle();
    const confirm = q('device-data-remove-confirm')!;
    expect(q('device-data-remove-loss', confirm)?.dataset['unpushed']).toBe('3');
    // ADMIN-US-268 AC#3：补写云端重建的范围——只取回已推送的内容，未推送的修改只能凭导出的清单人工补回
    expect(q('device-data-remove-rebuild', confirm)?.textContent).toBe(
      '从云端重建只取回已推送的内容；未推送的修改只能凭导出的清单人工补回'
    );
    q('device-data-cancel', confirm)!.click();
    await settle();
    expect(dropStorage).not.toHaveBeenCalled();
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-removed')).not.toBeNull());
    expect(factory).toHaveBeenCalledWith(
      { userId: 'alice', teamId: 'team', appId: 'app' },
      { scope: 'https://backend.example', subject: 'alice' }
    );
    expect(dropStorage).toHaveBeenCalledOnce();
    expect(all('device-data-row')).toEqual([]);
    expect(ledger.list('alice')).toEqual([]);
    expect(ledger.workbench('alice')).toBeNull();
    expect(ledger.list('bob')).toHaveLength(1);
    expect(storage.getItem('admin-collaboration-form:x')).toBeNull();
  });

  it('另一个标签页开着工作台：确认框写明有 1 个标签页会离开；确认后它先离开，随后删库（AC#6）', async () => {
    const { q, tab, dropStorage } = scene();
    const other = tab({ workbench: true, unsaved: false, path: '/workbench/entities' });
    q('device-data-remove')!.click();
    await settle();
    const confirm = q('device-data-remove-confirm')!;
    expect(q('device-data-remove-tabs', confirm)?.dataset['tabs']).toBe('1');
    q('device-data-confirm', confirm)!.click();
    await vi.waitFor(() => expect(dropStorage).toHaveBeenCalledOnce());
    expect(other.left).toHaveBeenCalledOnce();
    expect(other.left.mock.invocationCallOrder[0]).toBeLessThan(dropStorage.mock.invocationCallOrder[0]);
  });

  it('另一个标签页有未保存的输入：移除被拦下并指出那个页面，不弹确认、不删库（AC#6）', async () => {
    const { q, tab, dropStorage } = scene();
    tab({ workbench: true, unsaved: true, path: '/workbench/entities/asset' });
    q('device-data-remove')!.click();
    await settle();
    expect(q('device-data-remove-confirm')).toBeNull();
    expect(q('device-data-blocked')?.textContent).toContain('/workbench/entities/asset');
    expect(dropStorage).not.toHaveBeenCalled();
  });

  it('仍有页面开着工作台的库（没有应答离开的标签页）：不发出删除，那一行标为失败并写明原因与下一步，副本与本机记录原样，离开过的标签页回到工作台；放开之后重试成功才清（AC#6）', async () => {
    const { q, tab, dropStorage, ledger, holdOpen } = scene();
    const other = tab({ workbench: true, unsaved: false, path: '/w' });
    const release = holdOpen();
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-failure')).not.toBeNull());
    const row = document.querySelector<HTMLElement>('[data-row-kind="workbench"]')!;
    expect(row.dataset['state']).toBe('failed');
    expect(q('device-data-failure')!.textContent).toContain('工作台仍在其他标签页里开着：关闭那些标签页后重试');
    expect(dropStorage).not.toHaveBeenCalled();
    expect(ledger.list('alice')).toHaveLength(1);
    await vi.waitFor(() => expect(other.kept).toHaveBeenCalledOnce());
    release();
    q('device-data-retry')!.click();
    await vi.waitFor(() => expect(q('device-data-removed')).not.toBeNull());
    expect(dropStorage).toHaveBeenCalledOnce();
    expect(ledger.list('alice')).toEqual([]);
  });

  it('删库本身失败：那一行标为失败，副本与本机记录原样，离开过的标签页回到工作台（AC#6）', async () => {
    const { q, tab, dropStorage, ledger } = scene();
    const other = tab({ workbench: true, unsaved: false, path: '/w' });
    dropStorage.mockRejectedValueOnce(new Error('删不掉'));
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-failure')).not.toBeNull());
    expect(q('device-data-failure')!.textContent).toContain('重试');
    expect(ledger.list('alice')).toHaveLength(1);
    await vi.waitFor(() => expect(other.kept).toHaveBeenCalledOnce());
  });

  it('确认框用标题栏的「关闭」关掉与取消一样：不删库，联络其他标签页的频道随之关上', async () => {
    const channel = accountHub().open();
    const close = vi.spyOn(channel, 'close');
    const { q, dropStorage } = scene({ channel: () => channel });
    q('device-data-remove')!.click();
    await settle();
    q('dialog-close', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(q('device-data-remove-confirm')).toBeNull();
    expect(dropStorage).not.toHaveBeenCalled();
  });

  it('离线也可以移除：确认框另写明再次进入工作台需要联网（AC#6）', async () => {
    const { q } = scene({ online: () => false });
    q('device-data-remove')!.click();
    await settle();
    expect(q('device-data-remove-offline', q('device-data-remove-confirm')!)).not.toBeNull();
  });
});

describe('退出账号时自动清理（ADMIN-US-234 AC#1）', () => {
  it('未保存输入拦截时不删数据；修正输入后重试清理', async () => {
    const guard = vi.fn().mockImplementationOnce(() => {
      throw new Error('先在编辑界面里保存或取消未保存的输入');
    });
    const { closed, q, dropStorage, logout, events, ledger, session } = scene(
      { assertCanLogout: guard },
      undefined,
      true
    );

    await vi.waitFor(() => expect(q('device-data-step')?.dataset['state']).toBe('failed'));
    expect(events).toEqual([]);
    expect(dropStorage).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
    expect(ledger.list('alice')).toHaveLength(1);
    expect(session.getItem(`admin-collaboration-form:${JSON.stringify(['alice', 'team', 'app'])}`)).toBe('{}');
    expect(session.getItem(`admin-collaboration-form:${JSON.stringify(['bob', 'team', 'app'])}`)).toBe('{}');
    guard.mockImplementation(() => undefined);
    q('device-data-retry')!.click();
    await closed;

    expect(events).toEqual(['drop', 'logout']);
    expect(guard).toHaveBeenCalledTimes(2);
    expect(dropStorage).toHaveBeenCalledOnce();
    expect(logout).toHaveBeenCalledOnce();
  });

  it('先检查未保存输入，再移除当前账号的副本与记录，最后才退出，不再二次确认', async () => {
    const { closed, dialog, q, dropStorage, logout, events, ledger, session } = scene({}, undefined, true);
    await vi.waitFor(() => expect(q('device-data-step')?.dataset['step']).toBe('preflight'));
    expect(dialog().querySelector('[data-testid="device-data-remove-all-confirm"]')).toBeNull();
    await closed;

    expect(events).toEqual(['preflight', 'drop', 'logout']);
    expect(dropStorage).toHaveBeenCalledOnce();
    expect(logout).toHaveBeenCalledOnce();
    expect(ledger.list('alice')).toEqual([]);
    expect(ledger.list('bob')).toHaveLength(1);
    expect(session.getItem(`admin-collaboration-form:${JSON.stringify(['alice', 'team', 'app'])}`)).toBeNull();
    expect(
      session.getItem(`admin-collaboration-form:conflicts:${JSON.stringify(['alice', 'team', 'app', 'pr:123'])}`)
    ).toBeNull();
    expect(session.getItem(`admin-collaboration-form:${JSON.stringify(['bob', 'team', 'app'])}`)).toBe('{}');
  });
});

describe('全部移除并退出（ADMIN-US-234 AC#7）', () => {
  it('确认框只列工作台副本与将丢失的项数，不提此设备上的旧本机库（ADMIN-US-267 AC#4）；确认后逐项移除、最后退出账号', async () => {
    const { q, dropStorage, logout, ledger } = scene();
    q('device-data-remove-all')!.click();
    await settle();
    const confirm = q('device-data-remove-all-confirm')!;
    const items = [...confirm.querySelectorAll<HTMLElement>('[data-testid="device-data-remove-all-item"]')];
    expect(items.map(item => [item.dataset['rowKind'], item.dataset['unpushed'] ?? null])).toEqual([
      ['workbench', '3']
    ]);
    expect(confirm.textContent).not.toContain('本机库');
    expect(confirm.textContent).not.toContain('本机数据');
    expect(q('device-data-backup', confirm)).toBeNull();
    q('device-data-confirm', confirm)!.click();
    await vi.waitFor(() => expect(logout).toHaveBeenCalledOnce());
    expect(dropStorage).toHaveBeenCalledOnce();
    expect(ledger.list('alice')).toEqual([]);
    expect(ledger.list('bob')).toHaveLength(1);
  });

  it('某一项失败：停在那一项、逐项显示结果，账号不退出；从失败的那一项重试，已移除的不再做', async () => {
    const { q, all, dropStorage, logout } = scene();
    dropStorage.mockRejectedValueOnce(new Error('删不掉'));
    q('device-data-remove-all')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-all-confirm')!)!.click();
    await vi.waitFor(() =>
      expect(all('device-data-step').map(step => [step.dataset['step'], step.dataset['state']])).toEqual([
        ['preflight', 'done'],
        ['workbench', 'failed'],
        ['records', 'pending'],
        ['logout', 'pending']
      ])
    );
    expect(logout).not.toHaveBeenCalled();
    q('device-data-retry')!.click();
    await vi.waitFor(() => expect(logout).toHaveBeenCalledOnce());
    expect(dropStorage).toHaveBeenCalledTimes(2);
  });
});

describe('应用自己的本机数据（ADMIN-US-284 AC#12）', () => {
  /** alice 打开过应用的页面：应用的库里有 2 个未推送的操作；bob 也有一份应用的库记录。 */
  function withStock(prepare?: (ledger: TaskLedger) => void) {
    const dropStock = vi.fn(async () => undefined);
    const stock = vi.fn(() => ({
      config: { sync: { local: { adapter: 'sqlite-wasm' } } },
      getAdapter: async () => ({ dropStorage: dropStock })
    }));
    onTestFinished(registerStock(async () => stock as unknown as Awaited<ReturnType<AppLocalData['database']>>));
    const view = scene({}, storage => {
      recordStock(storage, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
      recordStock(storage, { userId: 'bob', teamId: 'team', appId: 'app' }, 4);
      prepare?.(new TaskLedger(storage));
    });
    return { ...view, dropStock, stock };
  }

  it('列出应用的库与它的未推送条数，状态跟随工作台副本；别的账号的不列', async () => {
    const { all } = withStock();
    await settle();
    const rows = all('device-data-row');
    expect(rows.map(row => [row.dataset['rowKind'], row.dataset['state'], row.dataset['unpushed']])).toEqual([
      ['workbench', 'normal', '3'],
      ['stock', 'normal', '2']
    ]);
    expect(rows[1].textContent).toContain('未推送的盘点 2 条');
  });

  it('被移出或退出账号之后（工作台副本已锁定）：应用的库那一行同样写明已锁定、仍列出未推送条数，可以随工作台副本移除（AC#11）', async () => {
    const { all, q, dropStock } = withStock(ledger => ledger.lock('alice'));
    await settle();
    const rows = all('device-data-row');
    expect(rows.map(row => [row.dataset['rowKind'], row.dataset['state'], row.dataset['unpushed']])).toEqual([
      ['workbench', 'locked', '3'],
      ['stock', 'locked', '2']
    ]);
    expect(rows[1].textContent).toContain('已锁定');
    q('device-data-remove')!.click();
    await settle();
    const confirm = q('device-data-remove-confirm')!;
    expect(q('device-data-remove-stock', confirm)?.dataset['unpushed']).toBe('2');
    q('device-data-confirm', confirm)!.click();
    await vi.waitFor(() => expect(q('device-data-removed')).not.toBeNull());
    expect(dropStock).toHaveBeenCalledOnce();
  });

  it('移除工作台副本时两个库一起移除：确认框写明将丢失的操作条数；应用的库先删，之后清应用数据的记录', async () => {
    const { q, all, dropStorage, dropStock, stock, storage } = withStock();
    q('device-data-remove')!.click();
    await settle();
    const confirm = q('device-data-remove-confirm')!;
    expect(q('device-data-remove-stock', confirm)?.dataset['unpushed']).toBe('2');
    q('device-data-confirm', confirm)!.click();
    await vi.waitFor(() => expect(q('device-data-removed')).not.toBeNull());
    expect(stock).toHaveBeenCalledWith(
      { userId: 'alice', teamId: 'team', appId: 'app' },
      { scope: 'https://backend.example', subject: 'alice' }
    );
    expect(dropStock.mock.invocationCallOrder[0]).toBeLessThan(dropStorage.mock.invocationCallOrder[0]);
    expect(all('device-data-row')).toEqual([]);
    expect(stockCopies(storage, 'alice')).toEqual([]);
    expect(stockCopies(storage, 'bob')).toHaveLength(1);
  });

  it('应用的库删不掉时工作台副本与两边的记录都不动，可以重试', async () => {
    const { q, dropStorage, dropStock, storage, ledger } = withStock();
    dropStock.mockRejectedValueOnce(new Error('删不掉'));
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-failure')).not.toBeNull());
    expect(q('device-data-failure')!.textContent).toContain('副本与本机记录保持原样');
    expect(dropStorage).not.toHaveBeenCalled();
    expect(stockCopies(storage, 'alice')).toHaveLength(1);
    expect(ledger.list('alice')).toHaveLength(1);
  });

  it('应用的库已经删掉、工作台副本删不掉：应用的记录随它的库清掉，提示写明已移除哪一份、不说记录都没动；重试只删工作台副本', async () => {
    const { q, all, dropStorage, dropStock, storage, ledger } = withStock();
    dropStorage.mockRejectedValueOnce(new Error('删不掉'));
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-failure')).not.toBeNull());
    expect(q('device-data-failure')!.textContent).toContain('已移除：库存库；工作台副本与它的记录保持原样');
    expect(q('device-data-failure')!.textContent).not.toContain('副本与本机记录保持原样');
    expect(stockCopies(storage, 'alice')).toEqual([]);
    expect(all('device-data-row').map(row => row.dataset['rowKind'])).toEqual(['workbench']);
    expect(ledger.list('alice')).toHaveLength(1);
    q('device-data-retry')!.click();
    await vi.waitFor(() => expect(q('device-data-removed')).not.toBeNull());
    expect(dropStock).toHaveBeenCalledOnce();
    expect(dropStorage).toHaveBeenCalledTimes(2);
    expect(ledger.list('alice')).toEqual([]);
  });

  it('两份应用数据里第二份删不掉：第一份的记录已清，第二份与工作台副本都不动', async () => {
    const { q, all, dropStorage, dropStock } = withStock();
    const [first] = appLocalData();
    const refuse = async () => {
      throw new Error('删不掉');
    };
    const second = () => ({
      config: { sync: { local: { adapter: 'sqlite-wasm' } } },
      getAdapter: async () => ({ dropStorage: refuse })
    });
    onTestFinished(
      registerAppLocalData({
        ...first,
        key: 'ledger',
        copies: () => [{ teamId: 'team', appId: 'app', unpushed: 1 }],
        clear: () => expect.unreachable('第二份没有删掉，记录不能清'),
        database: async () => second as unknown as Awaited<ReturnType<AppLocalData['database']>>
      })
    );
    q('device-data-remove')!.click();
    await settle();
    q('device-data-confirm', q('device-data-remove-confirm')!)!.click();
    await vi.waitFor(() => expect(q('device-data-failure')).not.toBeNull());
    expect(q('device-data-failure')!.textContent).toContain('已移除：库存库；');
    expect(all('device-data-row').map(row => row.dataset['rowKind'])).toEqual(['workbench', 'ledger']);
    expect(dropStock).toHaveBeenCalledOnce();
    expect(dropStorage).not.toHaveBeenCalled();
  });

  it('全部移除并退出：确认框另列应用的库将丢失的条数，移除之后清掉当前账号的应用的库记录', async () => {
    const { q, logout, storage, dropStock } = withStock();
    q('device-data-remove-all')!.click();
    await settle();
    const confirm = q('device-data-remove-all-confirm')!;
    const items = [...confirm.querySelectorAll<HTMLElement>('[data-testid="device-data-remove-all-item"]')];
    expect(items.map(item => [item.dataset['rowKind'], item.dataset['unpushed']])).toEqual([
      ['workbench', '3'],
      ['stock', '2']
    ]);
    q('device-data-confirm', confirm)!.click();
    await vi.waitFor(() => expect(logout).toHaveBeenCalledOnce());
    expect(dropStock).toHaveBeenCalledOnce();
    expect(stockCopies(storage, 'alice')).toEqual([]);
    expect(stockCopies(storage, 'bob')).toHaveLength(1);
  });
});
