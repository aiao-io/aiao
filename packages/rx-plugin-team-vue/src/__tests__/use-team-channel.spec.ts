/**
 * `useTeamChannel` 的 Vue 绑定契约。三端同名同结构、逐条对齐：
 * - `packages/rx-plugin-team-angular/src/__tests__/use-team-channel.spec.ts`
 * - `packages/rx-plugin-team-react/src/__tests__/use-team-channel.spec.ts`
 */
import { TeamChannel, type TeamChannelState } from '@aiao/rx-plugin-team';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { effectScope } from 'vue';
import { useTeamChannel, type TeamChannelSource } from '../index';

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

/**
 * US-343 AC#7 的桩 Realtime：`TeamChannel` 真的跑，只有 Supabase 的频道换成一个由用例触发订阅成功、Presence 同步与广播的桩。
 * 三端用例里一字不差。
 */
function realtime() {
  const handlers: { type: string; event: string; callback: (message: unknown) => void }[] = [];
  let status: (value: string) => void = () => undefined;
  let presence: Record<string, unknown[]> = {};
  const channel = {
    on(type: string, filter: { event: string }, callback: (message: unknown) => void) {
      handlers.push({ type, event: filter.event, callback });
      return channel;
    },
    subscribe(callback: (value: string) => void) {
      status = callback;
      return channel;
    },
    presenceState: () => presence,
    track: async () => 'ok'
  };
  const client = { channel: () => channel, removeChannel: async () => 'ok' };
  const emit = (type: string, event: string, message: unknown) =>
    handlers.filter(handler => handler.type === type && handler.event === event).forEach(h => h.callback(message));
  return {
    client: client as unknown as ConstructorParameters<typeof TeamChannel>[0],
    subscribed: () => status('SUBSCRIBED'),
    sync: (state: Record<string, unknown[]>) => {
      presence = state;
      emit('presence', 'sync', {});
    },
    broadcast: (event: string, payload: unknown) => emit('broadcast', event, { payload })
  };
}

/** 乙的频道：登记了 `prId` 与 `branchId` 两个在线字段，撤权回调记下事件。三端用例里一字不差。 */
function teamChannelOf(server: ReturnType<typeof realtime>, revocations: unknown[]) {
  return new TeamChannel(server.client, {
    teamId: 'acme',
    session: { userId: 'user-b', sessionId: 'session-b' },
    presenceFields: ['prId', 'branchId'],
    onRevoked: event => revocations.push(event)
  });
}

/** 甲带着两个登记字段在线；丙上报了未登记的字段与超长的值。三端用例里一字不差。 */
const online = {
  'session-a': [{ userId: 'user-a', recordId: 'order-42', fields: { prId: 'pr-7', branchId: 'tasks/a' } }],
  'session-c': [{ userId: 'user-c', recordId: null, fields: { secret: 'x', prId: 'x'.repeat(257) } }]
};
const alicePresence = {
  sessionId: 'session-a',
  userId: 'user-a',
  recordId: 'order-42',
  fields: { prId: 'pr-7', branchId: 'tasks/a' }
};

function mount(channel: TeamChannelSource) {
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

  it('US-343 AC#7：扩展的在线字段、区分后的撤权状态与在线列表（经真的 TeamChannel）', () => {
    const server = realtime();
    const revocations: unknown[] = [];
    const channel = teamChannelOf(server, revocations);
    const { resource } = mount(channel);
    channel.join();
    server.subscribed();
    server.sync(online);
    // AC#3：读到甲的 prId 与 branchId；丙的那条整条丢弃
    expect(resource.presence.value).toEqual([alicePresence]);
    // AC#5：只被降级（写明仍持有 read）：不置 revoked，照样回调
    server.broadcast('revoked', { revision: 3, userIds: ['user-b'], keepsRead: ['user-b'] });
    expect(resource.revoked.value).toBe(false);
    expect(resource.lastRevocation.value).toEqual({ revision: 3, userIds: ['user-b'], keepsRead: ['user-b'] });
    expect(revocations).toHaveLength(1);
    // AC#6：甲失去 read，他的会话立即从在线列表去掉
    server.broadcast('revoked', { revision: 4, userIds: ['user-a'], keepsRead: [] });
    expect(resource.presence.value).toEqual([]);
    // AC#5：再失去 read，置 revoked
    server.broadcast('revoked', { revision: 5, userIds: ['user-b'], keepsRead: [] });
    expect(resource.revoked.value).toBe(true);
    expect(revocations).toHaveLength(2);
  });
});
