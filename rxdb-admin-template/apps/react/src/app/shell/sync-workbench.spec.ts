import { defaultSyncWorkbench } from '@rxdb-admin-template/collaboration';
import {
  assertSpaceAccessBinding,
  assertSyncWorkbenchBinding,
  installSpaceAccessFixture,
  installSyncGroupFixture,
  resetSyncWorkbenches,
  spaceAccessFixtures
} from '@rxdb-admin-template/collaboration/testing';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpaceAccess, useSyncWorkbench } from './sync-workbench';

/** React 的状态键是普通只读值：容器判定恒真。 */
const isContainer = (): boolean => true;

/** 记下内核上的每次订阅与取消订阅，用来确认卸载后不再挂着监听。 */
function watchSubscriptions(): { subscribed: () => number; unsubscribed: () => number } {
  const workbench = defaultSyncWorkbench();
  const subscribe = workbench.subscribe.bind(workbench);
  let subscribed = 0;
  let unsubscribed = 0;
  vi.spyOn(workbench, 'subscribe').mockImplementation(listener => {
    subscribed++;
    const stop = subscribe(listener);
    return () => {
      unsubscribed++;
      return stop();
    };
  });
  return { subscribed: () => subscribed, unsubscribed: () => unsubscribed };
}

describe('React 同步工作台绑定（ADMIN-US-227 AC#5）', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetSyncWorkbenches();
  });

  it('useSyncWorkbench、useSpaceAccess 零入参，返回键与内核键清单相同，命令是函数', () => {
    const workbench = renderHook(() => useSyncWorkbench());
    assertSyncWorkbenchBinding(
      {
        where: 'react/shell/sync-workbench.ts › useSyncWorkbench',
        binding: useSyncWorkbench,
        result: workbench.result.current
      },
      isContainer
    );
    const access = renderHook(() => useSpaceAccess());
    assertSpaceAccessBinding(
      {
        where: 'react/shell/sync-workbench.ts › useSpaceAccess',
        binding: useSpaceAccess,
        result: access.result.current
      },
      isContainer
    );
  });

  it('内核快照变化时重新渲染：待拉取从尚未检查变为 2，同步按钮的动作由推送变为拉取', () => {
    const fixture = installSyncGroupFixture();
    const { result } = renderHook(() => useSyncWorkbench());
    expect(result.current.action).toBe('push');
    act(() => fixture.set({ pullable: 2 }));
    expect(result.current).toMatchObject({ action: 'pull', pullable: 2 });
  });

  it('主动作（ADMIN-US-262）经同名键 mainAction 读到：没有时为 null，内核给出推送并送审后跟随', () => {
    const fixture = installSyncGroupFixture();
    const { result } = renderHook(() => useSyncWorkbench());
    expect(result.current.mainAction).toBeNull();
    act(() => fixture.set({ mainAction: { action: 'push-and-submit', prId: null, disabledReason: null } }));
    expect(result.current.mainAction).toEqual({ action: 'push-and-submit', prId: null, disabledReason: null });
  });

  it('六个授权快照夹具下 useSpaceAccess 读到的角色依次为管理员、合并者、编辑者、审核者、只读成员、自定义（AC#5）', () => {
    const roles = spaceAccessFixtures.map(fixture => {
      installSpaceAccessFixture(fixture.permissions);
      const { result, unmount } = renderHook(() => useSpaceAccess());
      const role = result.current.role;
      unmount();
      resetSyncWorkbenches();
      return role;
    });
    expect(roles).toEqual(['admin', 'merger', 'editor', 'reviewer', 'viewer', 'custom']);
  });

  it('没有进入空间时 useSpaceAccess 读到未知授权：没有角色，任何权限为否', () => {
    const { result } = renderHook(() => useSpaceAccess());
    expect(result.current.space).toBeNull();
    expect(result.current.status).toBe('unknown');
    expect(result.current.role).toBeNull();
    expect(result.current.permissions).toEqual([]);
    expect(result.current.can('edit')).toBe(false);
  });

  it('卸载后取消在内核上的订阅', () => {
    const subscriptions = watchSubscriptions();
    const workbench = renderHook(() => useSyncWorkbench());
    const access = renderHook(() => useSpaceAccess());
    expect(subscriptions.subscribed()).toBeGreaterThanOrEqual(2);
    workbench.unmount();
    access.unmount();
    expect(subscriptions.unsubscribed()).toBe(subscriptions.subscribed());
  });
});
