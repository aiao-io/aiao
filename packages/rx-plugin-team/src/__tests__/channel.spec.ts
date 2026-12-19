import {
  parseTeamChange,
  parseTeamRevocation,
  TeamChannel,
  teamChannelTopic,
  teamPresenceOf,
  teamScope
} from '../channel.js';
import type { TeamChannelState } from '../types.js';
import { FakeSupabase } from './fake-supabase.js';

const session = { userId: 'user-a', sessionId: 'session-a' };

function open(onRevoked = vi.fn()) {
  const supabase = new FakeSupabase();
  const channel = new TeamChannel(supabase.client, { teamId: 'acme', session, onRevoked });
  const states: TeamChannelState[] = [];
  channel.state$.subscribe(state => states.push(state));
  return { supabase, channel, states, onRevoked };
}

describe('频道名与作用域键', () => {
  it('频道名是 rx:team:<团队>，去掉 rx: 就是授权快照里的作用域键', () => {
    expect(teamChannelTopic('acme_1-x')).toBe('rx:team:acme_1-x');
    expect(teamScope('acme')).toBe('team:acme');
  });

  it('团队标识含冒号等字符时拒绝（两个团队的频道名不能撞）', () => {
    expect(() => teamChannelTopic('a:b')).toThrow(/Invalid team id/);
    expect(() => teamChannelTopic('')).toThrow(/Invalid team id/);
    expect(() => new TeamChannel(new FakeSupabase().client, { teamId: 'a b', session })).toThrow(/Invalid team id/);
  });
});

describe('载荷解析：只认修订号、类别与标识', () => {
  it('合规的 changed / revoked 载荷', () => {
    expect(parseTeamChange({ revision: 3, kinds: ['members'], ids: ['u1'] })).toEqual({
      revision: 3,
      kinds: ['members'],
      ids: ['u1']
    });
    expect(parseTeamRevocation({ revision: 4, userIds: ['u1'] })).toEqual({ revision: 4, userIds: ['u1'] });
  });

  it('不合规的载荷整条丢弃', () => {
    expect(parseTeamChange({ revision: 0, kinds: [], ids: [] })).toBeUndefined();
    expect(parseTeamChange({ revision: 1, kinds: [1], ids: [] })).toBeUndefined();
    expect(parseTeamChange('x')).toBeUndefined();
    expect(parseTeamRevocation({ revision: 1.5, userIds: [] })).toBeUndefined();
    expect(parseTeamRevocation(null)).toBeUndefined();
  });

  it('Presence 按会话展开，取每个会话最后一次上报，丢掉形状不合规的会话，按会话标识排序', () => {
    expect(
      teamPresenceOf({
        'session-b': [{ userId: 'user-b', recordId: null }],
        'session-a': [
          { userId: 'user-a', recordId: 'old' },
          { userId: 'user-a', recordId: 'order-42' }
        ],
        'bad session': [{ userId: 'user-c', recordId: null }],
        'session-d': [{ userId: 'user d', recordId: null }],
        'session-e': [{ userId: 'user-e', recordId: 5 }],
        'session-f': []
      })
    ).toEqual([
      { sessionId: 'session-a', userId: 'user-a', recordId: 'order-42' },
      { sessionId: 'session-b', userId: 'user-b', recordId: null }
    ]);
  });
});

describe('TeamChannel', () => {
  it('加入私有频道，以会话标识为 Presence 的键；订阅成功后上报当前位置', () => {
    const { supabase, channel, states } = open();
    expect(channel.snapshot.status).toBe('idle');
    channel.view({ recordId: 'order-1' });
    channel.join();
    expect(supabase.last.topic).toBe('rx:team:acme');
    expect(supabase.last.options).toEqual({ config: { private: true, presence: { key: 'session-a' } } });
    expect(channel.snapshot.status).toBe('joining');
    supabase.last.status('SUBSCRIBED');
    expect(channel.snapshot.status).toBe('joined');
    expect(supabase.last.tracked).toEqual([{ userId: 'user-a', recordId: 'order-1' }]);
    expect(states.map(state => state.status)).toEqual(['idle', 'joining', 'joined']);
  });

  it('位置不变不重复上报；断线重连（再次订阅成功）后重新上报', () => {
    const { supabase, channel } = open();
    channel.join();
    supabase.last.status('SUBSCRIBED');
    channel.view({ recordId: 'order-2' });
    channel.view({ recordId: 'order-2' });
    supabase.last.status('SUBSCRIBED');
    expect(supabase.last.tracked).toEqual([
      { userId: 'user-a', recordId: null },
      { userId: 'user-a', recordId: 'order-2' },
      { userId: 'user-a', recordId: 'order-2' }
    ]);
  });

  it('加入被拒、被服务端关闭与超时：状态分别是 denied、denied、timed-out，在线列表清空', () => {
    const { supabase, channel } = open();
    channel.join();
    supabase.last.presence = { s: [{ userId: 'u', recordId: null }] };
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence).toHaveLength(1);
    supabase.last.status('CHANNEL_ERROR');
    expect(channel.snapshot).toMatchObject({ status: 'denied', presence: [] });
    supabase.last.status('CLOSED');
    expect(channel.snapshot.status).toBe('denied');
    supabase.last.status('TIMED_OUT');
    expect(channel.snapshot.status).toBe('timed-out');
    supabase.last.status('SOMETHING_ELSE');
    expect(channel.snapshot.status).toBe('joining');
  });

  it('变更通知进状态与事件流；不合规的载荷丢弃', () => {
    const { supabase, channel } = open();
    const changes: unknown[] = [];
    channel.changes$.subscribe(event => changes.push(event));
    channel.join();
    supabase.last.emit('broadcast', 'changed', { payload: { revision: 2, kinds: ['members'], ids: ['user-b'] } });
    supabase.last.emit('broadcast', 'changed', { payload: { revision: 'x' } });
    supabase.last.emit('broadcast', 'changed', 'not an object');
    expect(changes).toEqual([{ revision: 2, kinds: ['members'], ids: ['user-b'] }]);
    expect(channel.snapshot.lastChange).toEqual({ revision: 2, kinds: ['members'], ids: ['user-b'] });
  });

  it('撤权事件：点名本会话成员时标记 revoked 并回调；点名别人只进事件流', () => {
    const { supabase, channel, onRevoked } = open();
    const revocations: unknown[] = [];
    channel.revocations$.subscribe(event => revocations.push(event));
    channel.join();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 5, userIds: ['user-b'] } });
    expect(channel.snapshot.revoked).toBe(false);
    expect(onRevoked).not.toHaveBeenCalled();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 6, userIds: ['user-a'] } });
    expect(channel.snapshot).toMatchObject({ revoked: true, lastRevocation: { revision: 6, userIds: ['user-a'] } });
    expect(onRevoked).toHaveBeenCalledWith({ revision: 6, userIds: ['user-a'] });
    supabase.last.emit('broadcast', 'revoked', { payload: { userIds: ['user-a'] } });
    expect(revocations).toHaveLength(2);
  });

  it('没有撤权回调时照样标记 revoked', () => {
    const supabase = new FakeSupabase();
    const channel = new TeamChannel(supabase.client, { teamId: 'acme', session });
    channel.join();
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 1, userIds: ['user-a'] } });
    expect(channel.snapshot.revoked).toBe(true);
  });

  it('离开之后移除频道，旧频道迟到的回调一律丢弃；重新加入换一个新频道', () => {
    const { supabase, channel } = open();
    channel.join();
    const first = supabase.last;
    first.status('SUBSCRIBED');
    channel.leave();
    expect(supabase.removed).toEqual([first]);
    expect(channel.snapshot.status).toBe('idle');
    first.status('SUBSCRIBED');
    first.emit('broadcast', 'changed', { payload: { revision: 9, kinds: [], ids: [] } });
    first.emit('broadcast', 'revoked', { payload: { revision: 9, userIds: ['user-a'] } });
    first.emit('presence', 'sync');
    expect(channel.snapshot).toMatchObject({ status: 'idle', lastChange: null, revoked: false });
    channel.view({ recordId: 'later' });
    expect(first.tracked).toHaveLength(1);
    channel.join();
    expect(supabase.channels).toHaveLength(2);
    channel.join();
    expect(supabase.removed).toHaveLength(2);
  });

  it('dispose 离开频道并结束三条流', () => {
    const { channel } = open();
    const done: string[] = [];
    channel.state$.subscribe({ complete: () => done.push('state') });
    channel.changes$.subscribe({ complete: () => done.push('changes') });
    channel.revocations$.subscribe({ complete: () => done.push('revocations') });
    channel.leave();
    channel.dispose();
    expect(done).toEqual(['state', 'changes', 'revocations']);
  });

  it('dispose 之后不能再加入：join() 报错，不打开状态流照不到的 Realtime 订阅', () => {
    const { supabase, channel } = open();
    channel.join();
    channel.dispose();
    expect(() => channel.join()).toThrow(/rx:team:acme is disposed/);
    expect(supabase.channels).toHaveLength(1);
    expect(supabase.removed).toEqual(supabase.channels);
    expect(channel.snapshot.status).toBe('idle');
  });
});
