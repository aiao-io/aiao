/**
 * `useTeamChannel` 的 Vue 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-channel.spec.ts`
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-channel.spec.ts`
 */
import type { TeamChannelState } from '@aiao/rx-plugin-team';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { effectScope } from 'vue';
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
  const scope = effectScope();
  const resource = scope.run(() => useTeamChannel(channel));
  if (!resource) throw new Error('effect scope did not run');
  return { scope, resource };
}

describe('useTeamChannel（Vue）', () => {
  it('挂载当场就是当前快照', () => {
    const { resource } = mount(source({ ...idle, status: 'joined' }));
    expect(resource.status.value).toBe('joined');
    expect(resource.presence.value).toEqual([]);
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
    expect(resource.presence.value).toEqual([{ sessionId: 's1', userId: 'u1', recordId: 'order-42' }]);
    expect(resource.lastChange.value).toEqual({ revision: 2, kinds: ['members'], ids: ['u2'] });
    expect(resource.lastRevocation.value).toEqual({ revision: 2, userIds: ['u2'] });
    expect(resource.revoked.value).toBe(true);
  });

  it('卸载后退订状态流', () => {
    const channel = source();
    const { scope } = mount(channel);
    expect(channel.state$.observed).toBe(true);
    scope.stop();
    expect(channel.state$.observed).toBe(false);
  });

  it('频道已结束（dispose）时挂载：交出最后的快照，不报错', () => {
    const channel = source({ ...idle, lastChange: { revision: 3, kinds: ['members'], ids: ['u2'] } });
    channel.state$.complete();
    const { resource } = mount(channel);
    expect(resource.status.value).toBe('idle');
    expect(resource.lastChange.value).toEqual({ revision: 3, kinds: ['members'], ids: ['u2'] });
    expect(channel.state$.observed).toBe(false);
  });
});
