/**
 * `useTeamChannel` 的 React 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-channel.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-channel.spec.ts`
 */
import type { TeamChannelState } from '@aiao/rx-plugin-team';
import { act, cleanup, renderHook } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { useTeamChannel } from '../index.js';

const idle: TeamChannelState = { status: 'idle', presence: [], lastChange: null, lastRevocation: null, revoked: false };

/** 频道桩：只有状态流与当前快照，与 `TeamChannel` 的这两个成员同形。 */
function source(initial: TeamChannelState = idle) {
  const state$ = new BehaviorSubject(initial);
  return {
    state$,
    get snapshot() {
      return state$.value;
    }
  };
}

afterEach(() => cleanup());

describe('useTeamChannel（React）', () => {
  it('挂载当场就是当前快照', () => {
    const channel = source({ ...idle, status: 'joined' });
    const { result } = renderHook(() => useTeamChannel(channel));
    expect(result.current.status).toBe('joined');
    expect(result.current.presence).toEqual([]);
  });

  it('在线成员、变更通知与撤权事件随状态流更新', () => {
    const channel = source();
    const { result } = renderHook(() => useTeamChannel(channel));
    act(() =>
      channel.state$.next({
        status: 'joined',
        presence: [{ sessionId: 's1', userId: 'u1', recordId: 'order-42' }],
        lastChange: { revision: 2, kinds: ['members'], ids: ['u2'] },
        lastRevocation: { revision: 2, userIds: ['u2'] },
        revoked: true
      })
    );
    expect(result.current.presence).toEqual([{ sessionId: 's1', userId: 'u1', recordId: 'order-42' }]);
    expect(result.current.lastChange).toEqual({ revision: 2, kinds: ['members'], ids: ['u2'] });
    expect(result.current.lastRevocation).toEqual({ revision: 2, userIds: ['u2'] });
    expect(result.current.revoked).toBe(true);
  });

  it('卸载后退订状态流', () => {
    const channel = source();
    const { unmount } = renderHook(() => useTeamChannel(channel));
    expect(channel.state$.observed).toBe(true);
    unmount();
    expect(channel.state$.observed).toBe(false);
  });

  it('频道已结束（dispose）时挂载：交出最后的快照，不报错', () => {
    const channel = source({ ...idle, lastChange: { revision: 3, kinds: ['members'], ids: ['u2'] } });
    channel.state$.complete();
    const { result } = renderHook(() => useTeamChannel(channel));
    expect(result.current.status).toBe('idle');
    expect(result.current.lastChange).toEqual({ revision: 3, kinds: ['members'], ids: ['u2'] });
    expect(channel.state$.observed).toBe(false);
  });
});
