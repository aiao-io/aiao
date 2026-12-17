import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Identity } from '../model.js';
import { mountAccount } from './account-menu.js';
import type { AuthSession } from './session.js';
import type { DeviceDataOptions } from './device-data.js';
import { ShellLocationSignal } from './shell-location.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';

const deviceData = vi.hoisted(() => {
  const calls: Array<[DeviceDataOptions, boolean | undefined]> = [];
  const open = vi.fn(async (options: DeviceDataOptions, removeAllOnOpen?: boolean) => {
    calls.push([options, removeAllOnOpen]);
  });
  return { calls, open };
});
vi.mock('./device-data.js', () => ({ openDeviceData: deviceData.open }));

let window: Window;
beforeEach(() => {
  window = new Window();
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('Node', window.Node);
  deviceData.open.mockClear();
  deviceData.calls.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

class FakeSession extends EventTarget {
  user: Identity | null = { id: 'alice', email: 'alice@example.test', verified: true };
  online = true;
  assertCanLogout = vi.fn();
  logoutAfterCheck = vi.fn(async () => this.logout());
  logout = vi.fn(async () => undefined);
}

const setup = (
  session: FakeSession,
  storage = { ledger: memoryStorage(), intents: memoryStorage() }
) => {
  const host = document.createElement('span');
  document.body.append(host);
  const dispose = mountAccount(host, {
    session: session as unknown as AuthSession,
    location: new ShellLocationSignal(),
    navigate: vi.fn(),
    currentUrl: () => '/',
    storage,
    deviceData: { teamDatabase: async () => (() => undefined) as never }
  });
  return {
    dispose,
    signOut: () => host.querySelector<HTMLButtonElement>('button')?.click(),
    item: (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === name)
  };
};

describe('退出账号时清理当前账号的本机数据', () => {
  it('没有未推送内容时直接启动清理流程，最后一步才退出会话', async () => {
    const session = new FakeSession();
    const { dispose, item } = setup(session);

    item('退出账号')!.click();
    await vi.waitFor(() => expect(deviceData.open).toHaveBeenCalledOnce());

    const [options, removeAllOnOpen] = deviceData.calls[0]!;
    expect(removeAllOnOpen).toBe(true);
    expect(options.userId).toBe('alice');
    expect(options.assertCanLogout).toBeTypeOf('function');
    options.assertCanLogout();
    expect(session.assertCanLogout).toHaveBeenCalledOnce();
    expect(options.logout).toBeTypeOf('function');
    await options.logout();
    expect(session.logout).toHaveBeenCalledOnce();
    dispose();
  });

  it('有未推送内容时用户确认后才启动清理，取消退出不触碰数据', async () => {
    const session = new FakeSession();
    const storage = { ledger: memoryStorage(), intents: memoryStorage() };
    const entry: TaskEntry = {
      context: { userId: 'alice', teamId: 'team', appId: 'app', taskId: 'branch' },
      name: '分支甲',
      nameSource: 'user',
      base: 'root',
      branchId: 'task/branch/1',
      remoteHead: 'root',
      registered: true,
      createdAt: 1,
      unpushed: 2,
      behind: 0,
      uploads: [],
      locked: false,
      verifiedAt: 1
    };
    new TaskLedger(storage.ledger).write(entry.context, () => entry);
    const { dispose, item } = setup(session, storage);

    item('退出账号')!.click();
    const confirm = () => document.querySelector<HTMLElement>('[data-testid="sign-out-confirm"]');
    await vi.waitFor(() => expect(confirm()).not.toBeNull());
    expect(deviceData.open).not.toHaveBeenCalled();
    confirm()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-cancel"]')!.click();
    await vi.waitFor(() => expect(confirm()).toBeNull());
    expect(deviceData.open).not.toHaveBeenCalled();
    expect(session.logout).not.toHaveBeenCalled();

    item('退出账号')!.click();
    await vi.waitFor(() => expect(confirm()).not.toBeNull());
    confirm()!.querySelector<HTMLButtonElement>('[data-testid="sign-out-anyway"]')!.click();
    await vi.waitFor(() => expect(deviceData.open).toHaveBeenCalledOnce());
    expect(deviceData.calls[0]![1]).toBe(true);
    dispose();
  });
});
