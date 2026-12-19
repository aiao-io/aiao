/**
 * `useTeamChannel` 的 Angular 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-channel.spec.ts`
 * - `packages/rx-plugin-team-vue/src/__tests__/use-team-channel.spec.ts`
 */
import type { TeamChannelState } from '@aiao/rx-plugin-team';
import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { useTeamChannel } from '../index';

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

function mount(channel: ReturnType<typeof source>) {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  const resource = runInInjectionContext(injector, () => useTeamChannel(channel));
  return { injector, resource };
}

describe('useTeamChannel（Angular）', () => {
  it('挂载当场就是当前快照', () => {
    const { resource } = mount(source({ ...idle, status: 'joined' }));
    expect(resource.status()).toBe('joined');
    expect(resource.presence()).toEqual([]);
  });

  it('在线成员、变更通知与撤权事件随状态流更新', () => {
    const channel = source();
    const { resource } = mount(channel);
    channel.state$.next({
      status: 'joined',
      presence: [{ sessionId: 's1', userId: 'u1', recordId: 'order-42' }],
      lastChange: { revision: 2, kinds: ['members'], ids: ['u2'] },
      lastRevocation: { revision: 2, userIds: ['u2'] },
      revoked: true
    });
    expect(resource.presence()).toEqual([{ sessionId: 's1', userId: 'u1', recordId: 'order-42' }]);
    expect(resource.lastChange()).toEqual({ revision: 2, kinds: ['members'], ids: ['u2'] });
    expect(resource.lastRevocation()).toEqual({ revision: 2, userIds: ['u2'] });
    expect(resource.revoked()).toBe(true);
  });

  it('卸载后退订状态流', () => {
    const channel = source();
    const { injector } = mount(channel);
    expect(channel.state$.observed).toBe(true);
    injector.destroy();
    expect(channel.state$.observed).toBe(false);
  });

  it('频道已结束（dispose）时挂载：交出最后的快照，不报错', () => {
    const channel = source({ ...idle, lastChange: { revision: 3, kinds: ['members'], ids: ['u2'] } });
    channel.state$.complete();
    const { resource } = mount(channel);
    expect(resource.status()).toBe('idle');
    expect(resource.lastChange()).toEqual({ revision: 3, kinds: ['members'], ids: ['u2'] });
    expect(channel.state$.observed).toBe(false);
  });
});
