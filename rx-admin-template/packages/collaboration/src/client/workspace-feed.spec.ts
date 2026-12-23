import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceFeed, type FeedEvents } from './workspace-feed.js';

type Handler = (message: Record<string, unknown>) => void;
/** 假的 Realtime 客户端：记下每个频道的配置、各事件的回调与上报的在线状态，测试直接驱动这些回调。 */
function setup() {
  const channels: {
    topic: string;
    options: unknown;
    broadcast: Record<string, Handler>;
    sync: () => void;
    status: (value: string) => void;
    state: Record<string, Record<string, unknown>[]>;
    tracked: unknown[];
  }[] = [];
  const auth = {
    channel: vi.fn((topic: string, options: unknown) => {
      const record = {
        topic,
        options,
        broadcast: {} as Record<string, Handler>,
        sync: (() => undefined) as () => void,
        status: (() => undefined) as (value: string) => void,
        state: {} as Record<string, Record<string, unknown>[]>,
        tracked: [] as unknown[]
      };
      channels.push(record);
      const channel = {
        on: vi.fn((type: string, filter: { event: string }, callback: Handler & (() => void)) => {
          if (type === 'broadcast') record.broadcast[filter.event] = callback;
          if (type === 'presence' && filter.event === 'sync') record.sync = callback;
          return channel;
        }),
        subscribe: vi.fn((callback: (value: string) => void) => {
          record.status = callback;
          return channel;
        }),
        presenceState: () => record.state,
        track: vi.fn(async (payload: unknown) => {
          record.tracked.push(payload);
          return 'ok';
        })
      };
      return channel;
    }),
    removeChannel: vi.fn().mockResolvedValue('ok')
  };
  const events = {
    changed: vi.fn(),
    revoked: vi.fn(),
    presence: vi.fn(),
    status: vi.fn()
  } satisfies FeedEvents;
  const feed = new WorkspaceFeed(auth as unknown as SupabaseClient, events);
  return { channels, auth, events, feed };
}
const session = { userId: 'alice', sessionId: 'session-1' };
/** 服务端在团队频道上发的 Admin 失效通知（`admin_private.broadcast()` 的编码，见 `team-signal.ts`）。 */
const signal = {
  id: 'message-id',
  revision: 7,
  kinds: ['admin:details', 'admin:audit'],
  ids: ['app:assets', 'pr:pr', 'notice:bob']
};

describe('团队频道上的失效通知、撤权与在线状态（ADMIN-US-290 阶段 E1：平台的 TeamChannel）', () => {
  it('加入平台的团队私有频道 rx:team:<团队>，在线状态以会话为键；每次订阅成功（含断线重连）都重新上报当前查看位置', () => {
    const { channels, auth, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    expect(auth.channel).toHaveBeenCalledWith('rx:team:team', {
      config: { private: true, presence: { key: 'session-1' } }
    });
    feed.view({ prId: 'pr', recordId: null, branchId: null });
    expect(channels[0].tracked).toEqual([]);
    channels[0].status('SUBSCRIBED');
    const report = (prId: string | null, recordId: string | null, branchId: string | null) => ({
      userId: 'alice',
      recordId,
      fields: { appId: 'assets', prId, branchId }
    });
    expect(channels[0].tracked).toEqual([report('pr', null, null)]);
    feed.view({ prId: 'pr', recordId: null, branchId: null });
    expect(channels[0].tracked).toHaveLength(1);
    feed.view({ prId: 'pr', recordId: 'record-1', branchId: null });
    // 所在分支变化（切换分支、首次推送登记，ADMIN-US-254 AC#2）同样重新上报
    feed.view({ prId: 'pr', recordId: 'record-1', branchId: 'task-1' });
    expect(channels[0].tracked).toEqual([
      report('pr', null, null),
      report('pr', 'record-1', null),
      report('pr', 'record-1', 'task-1')
    ]);
    channels[0].status('CHANNEL_ERROR');
    feed.view({ prId: null, recordId: null, branchId: null });
    expect(channels[0].tracked).toHaveLength(3);
    channels[0].status('SUBSCRIBED');
    expect(channels[0].tracked.at(-1)).toEqual(report(null, null, null));
    channels[0].status('TIMED_OUT');
    expect(events.status.mock.calls.map(call => call[0])).toEqual([
      'SUBSCRIBED',
      'CHANNEL_ERROR',
      'SUBSCRIBED',
      'TIMED_OUT'
    ]);
  });
  it('加入之后被服务端关闭：平台换一个新频道重新加入，期间报 CLOSED，重新订阅成功之后报 SUBSCRIBED 并重新上报位置', () => {
    const { channels, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    feed.view({ prId: 'pr', recordId: null, branchId: null });
    channels[0].status('SUBSCRIBED');
    channels[0].status('CLOSED');
    expect(channels).toHaveLength(2);
    channels[1].status('SUBSCRIBED');
    expect(events.status.mock.calls.map(call => call[0])).toEqual(['SUBSCRIBED', 'CLOSED', 'SUBSCRIBED']);
    expect(channels[1].tracked).toEqual([
      { userId: 'alice', recordId: null, fields: { appId: 'assets', prId: 'pr', branchId: null } }
    ]);
  });
  it('只转交这个工作台的 Admin 失效通知（解码成 Admin 的形状）；平台自己的事件、别的应用的与不合规的载荷都丢弃', () => {
    const { channels, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    channels[0].broadcast['changed']({ event: 'changed', payload: signal });
    expect(events.changed).toHaveBeenCalledWith({
      revision: 7,
      kinds: ['details', 'audit'],
      prIds: ['pr'],
      noticeUserIds: ['bob']
    });
    for (const payload of [
      { ...signal, revision: 0 },
      { ...signal, revision: '7' },
      { ...signal, kinds: ['admin:comments'] },
      { ...signal, ids: ['app:other', 'pr:pr'] },
      { revision: 8, kinds: ['members'], ids: ['user-b'] },
      { kinds: ['refs'], ids: ['tasks/a'] }
    ])
      channels[0].broadcast['changed']({ event: 'changed', payload });
    expect(events.changed).toHaveBeenCalledTimes(1);
  });
  it('撤权：只转交失去 read 的成员（平台的 keepsRead 里的只被降级，不转交）；不合规的载荷丢弃', () => {
    const { channels, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    channels[0].broadcast['revoked']({ event: 'revoked', payload: { id: 'x', revision: 9, userIds: ['bob'] } });
    channels[0].broadcast['revoked']({
      event: 'revoked',
      payload: { revision: 10, userIds: ['carol', 'dave'], keepsRead: ['carol'] }
    });
    channels[0].broadcast['revoked']({
      event: 'revoked',
      payload: { revision: 11, userIds: ['erin'], keepsRead: ['erin'] }
    });
    channels[0].broadcast['revoked']({ event: 'revoked', payload: { revision: 9 } });
    expect(events.revoked.mock.calls).toEqual([[['bob']], [['dave']]]);
  });
  it('在线会话按 Presence 全集展开，只保留这个工作台的、形状合规的会话与查看位置；失去 read 的成员立即从在线列表去掉', () => {
    const { channels, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    channels[0].status('SUBSCRIBED');
    const here = { appId: 'assets', prId: null, branchId: null };
    channels[0].state = {
      'session-1': [{ userId: 'alice', recordId: null, fields: here, presence_ref: 'a' }],
      'session-2': [
        { userId: 'bob', recordId: 'record-1', fields: { ...here, prId: 'pr', branchId: 'task-1' }, presence_ref: 'b' }
      ],
      // 频道按团队：同一团队另一个应用的工作台里的会话不算（它的变更请求与分支不是这个工作台的）
      'session-6': [{ userId: 'grace', recordId: null, fields: { ...here, appId: 'planning' }, presence_ref: 'g' }],
      'session-7': [{ userId: 'heidi', recordId: null, fields: { prId: null, branchId: null }, presence_ref: 'h' }],
      // 在线字段同样按平台的规则校验（ADMIN-US-254 AC#2）：未登记的字段或不合规的取值整条丢弃
      'session-8': [{ userId: 'frank', recordId: null, fields: { prId: null, other: 'x' }, presence_ref: 'i' }],
      'session-4': [{ recordId: null, fields: { prId: null, branchId: null }, presence_ref: 'd' }],
      'bad key!': [{ userId: 'dave', recordId: null, fields: { prId: null, branchId: null }, presence_ref: 'e' }],
      'session-5': [{ userId: 'eve<img>', recordId: null, fields: { prId: null, branchId: null }, presence_ref: 'f' }]
    };
    channels[0].sync();
    expect(events.presence).toHaveBeenLastCalledWith([
      { userId: 'alice', sessionId: 'session-1', prId: null, recordId: null, branchId: null },
      { userId: 'bob', sessionId: 'session-2', prId: 'pr', recordId: 'record-1', branchId: 'task-1' }
    ]);
    channels[0].broadcast['revoked']({ event: 'revoked', payload: { revision: 3, userIds: ['bob'], keepsRead: [] } });
    expect(events.presence).toHaveBeenLastCalledWith([
      { userId: 'alice', sessionId: 'session-1', prId: null, recordId: null, branchId: null }
    ]);
  });
  it('切换团队或停止后撤销旧频道，旧频道迟到的消息、在线状态与状态变化一律丢弃', () => {
    const { channels, auth, events, feed } = setup();
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    feed.start({ teamId: 'other', appId: 'assets' }, session);
    expect(auth.removeChannel).toHaveBeenCalledTimes(1);
    expect(channels[1].topic).toBe('rx:team:other');
    events.status.mockClear();
    events.presence.mockClear();
    channels[0].broadcast['changed']({ event: 'changed', payload: signal });
    channels[0].broadcast['revoked']({ event: 'revoked', payload: { revision: 9, userIds: ['alice'] } });
    channels[0].sync();
    channels[0].status('CLOSED');
    expect(events.changed).not.toHaveBeenCalled();
    expect(events.revoked).not.toHaveBeenCalled();
    expect(events.presence).not.toHaveBeenCalled();
    expect(events.status).not.toHaveBeenCalled();
    feed.stop();
    expect(auth.removeChannel).toHaveBeenCalledTimes(2);
    channels[1].status('SUBSCRIBED');
    feed.view({ prId: 'pr', recordId: null, branchId: null });
    expect(channels[1].tracked).toEqual([]);
    expect(events.status).not.toHaveBeenCalled();
  });
  it('是否加入了频道：开始之后即为是（订阅还没成功、断线重试中也是），停止之后为否', () => {
    const { channels, feed } = setup();
    expect(feed.active).toBe(false);
    feed.start({ teamId: 'team', appId: 'assets' }, session);
    expect(feed.active).toBe(true);
    channels[0].status('CHANNEL_ERROR');
    expect(feed.active).toBe(true);
    feed.stop();
    expect(feed.active).toBe(false);
  });
});
