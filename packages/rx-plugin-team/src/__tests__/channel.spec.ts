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

  it('ADMIN-US-290 E1 平台后续：加入之后被服务端关闭（CLOSED）时换一个新频道重新加入并重新上报位置；还没加入就被关闭的照旧是 denied', () => {
    const { supabase, channel } = open();
    channel.join();
    channel.view({ recordId: 'order-42' });
    const first = supabase.last;
    first.status('SUBSCRIBED');
    expect(first.tracked).toEqual([{ userId: 'user-a', recordId: 'order-42' }]);
    first.presence = { s: [{ userId: 'u', recordId: null }] };
    first.emit('presence', 'sync');
    first.status('CLOSED');
    expect(supabase.removed).toEqual([first]);
    expect(supabase.channels).toHaveLength(2);
    expect(channel.snapshot).toMatchObject({ status: 'joining', presence: [] });
    // 旧频道迟到的回调一律丢弃
    first.emit('broadcast', 'changed', { payload: { revision: 9, kinds: [], ids: [] } });
    expect(channel.snapshot.lastChange).toBeNull();
    const second = supabase.last;
    second.status('SUBSCRIBED');
    expect(channel.snapshot.status).toBe('joined');
    expect(second.tracked).toEqual([{ userId: 'user-a', recordId: 'order-42' }]);
    // 重新加入的频道还没加入就被关闭（例如令牌已被吊销）：denied，不再空转
    second.status('CLOSED');
    const third = supabase.last;
    third.status('CLOSED');
    expect(supabase.channels).toHaveLength(3);
    expect(channel.snapshot.status).toBe('denied');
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

describe('US-343 团队实时补齐', () => {
  const fields = ['prId', 'branchId'] as const;

  function openWith(presenceFields: readonly string[] = fields, onRevoked = vi.fn()) {
    const supabase = new FakeSupabase();
    const channel = new TeamChannel(supabase.client, { teamId: 'acme', session, onRevoked, presenceFields });
    channel.join();
    supabase.last.status('SUBSCRIBED');
    return { supabase, channel, onRevoked };
  }

  it('AC#1 上传之后的 changed 不带团队修订号：解析为 revision: null，照样进状态与事件流', () => {
    expect(parseTeamChange({ kinds: ['refs'], ids: ['tasks/a'] })).toEqual({
      revision: null,
      kinds: ['refs'],
      ids: ['tasks/a']
    });
    expect(parseTeamChange({ revision: null, kinds: ['refs'], ids: ['tasks/a'] })).toBeUndefined();
    const { supabase, channel } = openWith([]);
    const changes: unknown[] = [];
    channel.changes$.subscribe(event => changes.push(event));
    supabase.last.emit('broadcast', 'changed', { payload: { kinds: ['refs'], ids: ['tasks/a'] } });
    expect(channel.snapshot.lastChange).toEqual({ revision: null, kinds: ['refs'], ids: ['tasks/a'] });
    expect(changes).toEqual([{ revision: null, kinds: ['refs'], ids: ['tasks/a'] }]);
  });

  it('AC#3 登记了在线字段：view 带上它们一并上报（没给的报 null），其他成员读到', () => {
    const { supabase, channel } = openWith();
    expect(supabase.last.tracked).toEqual([
      { userId: 'user-a', recordId: null, fields: { prId: null, branchId: null } }
    ]);
    channel.view({ recordId: 'order-1', fields: { prId: 'pr-7', branchId: 'tasks/a' } });
    channel.view({ recordId: 'order-1', fields: { branchId: 'tasks/a', prId: 'pr-7' } });
    channel.view({ recordId: 'order-1', fields: { prId: 'pr-7' } });
    expect(supabase.last.tracked.slice(1)).toEqual([
      { userId: 'user-a', recordId: 'order-1', fields: { prId: 'pr-7', branchId: 'tasks/a' } },
      { userId: 'user-a', recordId: 'order-1', fields: { prId: 'pr-7', branchId: null } }
    ]);
    supabase.last.presence = {
      'session-b': [{ userId: 'user-b', recordId: 'order-1', fields: { prId: 'pr-7', branchId: 'tasks/a' } }]
    };
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence).toEqual([
      { sessionId: 'session-b', userId: 'user-b', recordId: 'order-1', fields: { prId: 'pr-7', branchId: 'tasks/a' } }
    ]);
  });

  it('AC#3 收到的在线信息带未登记的字段或超长的值：整条丢弃；缺登记的字段按 null；字段不是对象也丢弃', () => {
    const presence = teamPresenceOf(
      {
        'session-a': [{ userId: 'user-a', recordId: null, fields: { prId: 'pr-1', branchId: 'tasks/a' } }],
        'session-b': [{ userId: 'user-b', recordId: null }],
        'session-c': [{ userId: 'user-c', recordId: null, fields: { prId: 'pr-1', secret: 'x' } }],
        'session-d': [{ userId: 'user-d', recordId: null, fields: { prId: 'x'.repeat(257) } }],
        'session-e': [{ userId: 'user-e', recordId: null, fields: { prId: 7 } }],
        'session-f': [{ userId: 'user-f', recordId: null, fields: ['pr-1'] }],
        'session-g': [{ userId: 'user-g', recordId: null, fields: { prId: 'x'.repeat(256), branchId: null } }]
      },
      fields
    );
    expect(presence).toEqual([
      { sessionId: 'session-a', userId: 'user-a', recordId: null, fields: { prId: 'pr-1', branchId: 'tasks/a' } },
      { sessionId: 'session-b', userId: 'user-b', recordId: null, fields: { prId: null, branchId: null } },
      { sessionId: 'session-g', userId: 'user-g', recordId: null, fields: { prId: 'x'.repeat(256), branchId: null } }
    ]);
    // 没登记字段时与之前相同：在线信息里的 fields 不看、也不交出
    expect(teamPresenceOf({ 'session-c': [{ userId: 'user-c', recordId: null, fields: { secret: 'x' } }] })).toEqual([
      { sessionId: 'session-c', userId: 'user-c', recordId: null }
    ]);
  });

  it('AC#3 发送前按登记过滤：未登记的字段、超长或不是字符串的值报错，不上报', () => {
    const { supabase, channel } = openWith();
    expect(() => channel.view({ recordId: null, fields: { secret: 'x' } })).toThrow(/secret/);
    expect(() => channel.view({ recordId: null, fields: { prId: 'x'.repeat(257) } })).toThrow(/prId/);
    expect(() => channel.view({ recordId: null, fields: { prId: 7 as unknown as string } })).toThrow(/prId/);
    expect(supabase.last.tracked).toHaveLength(1);
    const plain = openWith([]);
    expect(() => plain.channel.view({ recordId: null, fields: { prId: 'pr-1' } })).toThrow(/prId/);
    plain.channel.view({ recordId: null, fields: {} });
    expect(plain.supabase.last.tracked).toEqual([{ userId: 'user-a', recordId: null }]);
  });

  it('AC#3 登记的字段名要合规、不重复、至多 16 个', () => {
    const client = new FakeSupabase().client;
    const make = (presenceFields: readonly string[]) =>
      new TeamChannel(client, { teamId: 'acme', session, presenceFields });
    expect(() => make(['pr id'])).toThrow(/presence field/);
    expect(() => make(['prId', 'prId'])).toThrow(/presence field/);
    expect(() => make(Array.from({ length: 17 }, (_, index) => `f${index}`))).toThrow(/presence field/);
    expect(() => make(Array.from({ length: 16 }, (_, index) => `f${index}`))).not.toThrow();
  });

  it('AC#5 撤权写明是否失去 read：只被降级时不置 revoked、照样回调（刷新授权），失去 read 才置 revoked', () => {
    expect(parseTeamRevocation({ revision: 4, userIds: ['u1'], keepsRead: ['u1'] })).toEqual({
      revision: 4,
      userIds: ['u1'],
      keepsRead: ['u1']
    });
    expect(parseTeamRevocation({ revision: 4, userIds: ['u1'], keepsRead: 'u1' })).toBeUndefined();
    const { supabase, channel, onRevoked } = openWith([]);
    supabase.last.emit('broadcast', 'revoked', {
      payload: { revision: 5, userIds: ['user-a'], keepsRead: ['user-a'] }
    });
    expect(channel.snapshot).toMatchObject({
      revoked: false,
      lastRevocation: { revision: 5, userIds: ['user-a'], keepsRead: ['user-a'] }
    });
    expect(onRevoked).toHaveBeenCalledTimes(1);
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 6, userIds: ['user-a'], keepsRead: [] } });
    expect(channel.snapshot).toMatchObject({ revoked: true, lastRevocation: { revision: 6, keepsRead: [] } });
    expect(onRevoked).toHaveBeenCalledTimes(2);
  });

  it('AC#6 别人失去 read：他的会话立即从在线列表去掉；只被降级的照常显示；他的会话没了之后不再记着', () => {
    const { supabase, channel } = openWith([]);
    const online = {
      'session-b': [{ userId: 'user-b', recordId: null }],
      'session-c': [{ userId: 'user-c', recordId: 'order-1' }],
      'session-c2': [{ userId: 'user-c', recordId: null }]
    };
    supabase.last.presence = online;
    supabase.last.emit('presence', 'sync');
    supabase.last.emit('broadcast', 'revoked', {
      payload: { revision: 7, userIds: ['user-b'], keepsRead: ['user-b'] }
    });
    expect(channel.snapshot.presence.map(entry => entry.sessionId)).toEqual(['session-b', 'session-c', 'session-c2']);
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 8, userIds: ['user-c'], keepsRead: [] } });
    expect(channel.snapshot.presence.map(entry => entry.sessionId)).toEqual(['session-b']);
    expect(channel.snapshot.revoked).toBe(false);
    // 被撤销者的旧连接还挂着（在线超时之前）：之后的同步照样去掉
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence.map(entry => entry.sessionId)).toEqual(['session-b']);
    // 旧连接断开之后不再记着他：重新加入团队、重新上线就照常显示
    supabase.last.presence = { 'session-b': online['session-b'] };
    supabase.last.emit('presence', 'sync');
    supabase.last.presence = online;
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence.map(entry => entry.sessionId)).toEqual(['session-b', 'session-c', 'session-c2']);
  });

  it('AC#6 不带 keepsRead 的撤权（服务端语句、旧版 SQL）按失去 read 算：别人从在线列表去掉，自己置 revoked', () => {
    const { supabase, channel } = openWith([]);
    supabase.last.presence = { 'session-b': [{ userId: 'user-b', recordId: null }] };
    supabase.last.emit('presence', 'sync');
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 9, userIds: ['user-b', 'user-a'] } });
    expect(channel.snapshot).toMatchObject({ presence: [], revoked: true });
  });

  it('AC#6 离开再加入：还挂着的被撤销会话在新频道的同步里照样去掉', () => {
    const { supabase, channel } = openWith([]);
    const online = { 'session-b': [{ userId: 'user-b', recordId: null }] };
    supabase.last.emit('broadcast', 'revoked', { payload: { revision: 3, userIds: ['user-b'], keepsRead: [] } });
    channel.leave();
    channel.join();
    supabase.last.status('SUBSCRIBED');
    supabase.last.presence = online;
    supabase.last.emit('presence', 'sync');
    expect(channel.snapshot.presence).toEqual([]);
  });
});
