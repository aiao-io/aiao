/**
 * US-343 AC#1～#6（AC#8：Node 与 Edge Function 两个入口各跑一遍）的真栈用例：一次性 Supabase 栈上装了本包的全部参考 SQL，
 * 命令入口以两种形态部署（`scripts/stack.mjs`）。上传与应用事件直接发 HTTP 到入口；频道全部经 `TeamChannel`（Realtime 私有频道），
 * 另开不经过滤的原始频道作旁证（Realtime 确实送到了、在线列表里的去留是 `TeamChannel` 自己判的）；成员变动经
 * `TeamMembersClient`（PostgREST RPC）。两个入口各用自己的团队。
 */
import type { RealtimeChannel } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { TeamChannel, teamChannelTopic } from '../../channel.js';
import { TeamMembersClient } from '../../members.js';
import type { TeamChangeEvent, TeamChannelState, TeamPermission } from '../../types.js';
import { noteCommit, rootCommit, uploadBody } from '../commit-fixtures.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  holdSession,
  literal,
  member,
  runId,
  team,
  until as untilSql,
  url,
  type Account
} from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

/** 应用登记的在线字段（AC#3）。 */
const presenceFields = ['prId', 'branchId'];

const opened: TeamChannel[] = [];
const raws: { client: ReturnType<typeof clientOf>; channel: RealtimeChannel }[] = [];

afterAll(async () => {
  for (const channel of opened) channel.dispose();
  for (const { client, channel } of raws) await client.removeChannel(channel);
});

/** 等频道的状态满足条件；超时报出当前快照。 */
async function until(
  channel: TeamChannel,
  predicate: (state: TeamChannelState) => boolean,
  timeout = 20_000
): Promise<TeamChannelState> {
  const deadline = Date.now() + timeout;
  while (!predicate(channel.snapshot)) {
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for the channel: ${JSON.stringify(channel.snapshot)}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return channel.snapshot;
}

/** 某个成员的团队频道（登记了 AC#3 的在线字段），加入并等到订阅成功；变更通知逐条记下。 */
async function joined(
  teamId: string,
  who: Account,
  onRevoked?: () => void
): Promise<{ channel: TeamChannel; changes: TeamChangeEvent[] }> {
  const channel = new TeamChannel(clientOf(who.id), {
    teamId,
    session: { userId: who.id, sessionId: randomUUID() },
    presenceFields,
    onRevoked
  });
  opened.push(channel);
  const changes: TeamChangeEvent[] = [];
  channel.changes$.subscribe(event => changes.push(event));
  channel.join();
  await until(channel, state => state.status === 'joined');
  return { channel, changes };
}

/**
 * 不经 `TeamChannel` 的原始频道：用例自己上报任意载荷、读未过滤的 Presence 全集。先把令牌交给 Realtime 再订阅
 * （`accessToken` 回调是异步取的，订阅抢在它前面时第一次加入私有频道会被拒），订阅之前挂上 Presence 的监听（不挂时客户端不开 Presence）。
 */
async function rawChannel(teamId: string, who: Account, sessionId = randomUUID()) {
  const client = clientOf(who.id);
  await client.realtime.setAuth(accessToken(who.id));
  const channel = client.channel(teamChannelTopic(teamId), {
    config: { private: true, presence: { key: sessionId } }
  });
  raws.push({ client, channel });
  channel.on('presence', { event: 'sync' }, () => undefined);
  const statuses: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`raw channel never joined: ${statuses.join(' → ')}`)), 20_000);
    channel.subscribe(status => {
      statuses.push(status);
      if (status !== 'SUBSCRIBED') return;
      clearTimeout(timer);
      resolve();
    });
  });
  return { sessionId, channel };
}

/** 等一个条件成立（轮询）。 */
async function eventually(predicate: () => boolean, what: string, timeout = 20_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** 某个入口上的请求：上传与应用命令。 */
function deskOf(base: string, teamId: string) {
  const prefix = `/teams/${teamId}/apps/notes`;
  const send = async (path: string, body: unknown, userId: string | null) => {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (userId !== null) headers.set('authorization', `Bearer ${accessToken(userId)}`);
    const response = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return {
    upload: (userId: string, body: object) => send(`${prefix}/commits`, body, userId),
    announce: (userId: string) => send('/ext/app/announce', { teamId, appId: 'notes', userId }, null)
  };
}

const refsOf = (changes: readonly TeamChangeEvent[]) =>
  changes.filter(event => event.kinds.includes('refs')).map(event => [event.revision, ...event.ids]);

describe.skipIf(!url || !container).each(entries)(
  'US-343 团队实时补齐（%s 入口，一次性 Supabase 栈）',
  (entry, base) => {
    const tag = entry === 'Node' ? 'n' : 'e';
    const teamId = `rt-${tag}-${runId}`;
    const desk = deskOf(base, teamId);
    let admin: Account;
    let alice: Account;
    let bob: Account;
    let carol: Account;
    let dave: Account;
    let erin: Account;

    beforeAll(async () => {
      [admin, alice, bob, carol, dave, erin] = await Promise.all(
        ['admin', 'alice', 'bob', 'carol', 'dave', 'erin'].map(name => account(`rt-${tag}-${name}`))
      );
      await team(teamId, admin);
      const read: TeamPermission[] = ['read'];
      await member(teamId, alice, ['read', 'edit']);
      await member(teamId, bob, read);
      await member(teamId, carol, read);
      await member(teamId, dave, ['read', 'edit']);
      await member(teamId, erin, read);
    });

    it('AC#1 一台上传到任务分支：另一台收到 changed（refs、引用名、不带修订号）；上传失败时不发', async () => {
      const { changes } = await joined(teamId, bob);
      const first = await desk.upload(
        alice.id,
        uploadBody('tasks/a', null, [rootCommit(), noteCommit('a1', 'root', alice.id)])
      );
      expect(first).toMatchObject({ status: 200, body: { ref: 'tasks/a', head: 'a1', created: 2 } });
      await eventually(() => refsOf(changes).length === 1, 'the upload event');
      expect(changes.at(-1)).toEqual({ revision: null, kinds: ['refs'], ids: ['tasks/a'] });
      // 预期头不对（diverged）：整笔回滚，不发；之后再成功一次，两条之间没有失败那次的通知（同一频道里的广播按序到达）
      const failed = await desk.upload(alice.id, uploadBody('tasks/a', null, [noteCommit('x1', 'root', alice.id)]));
      expect(failed).toMatchObject({ status: 409, body: { error: 'diverged' } });
      const second = await desk.upload(alice.id, uploadBody('tasks/b', null, [noteCommit('b1', 'root', alice.id)]));
      expect(second.status).toBe(200);
      await eventually(() => refsOf(changes).length === 2, 'the second upload event');
      expect(refsOf(changes)).toEqual([
        [null, 'tasks/a'],
        [null, 'tasks/b']
      ]);
    });

    it('AC#2 改权限的成员命令持有团队行时上传：上传不等团队行，照常完成并广播；两者都成功、没有死锁', async () => {
      const { changes } = await joined(teamId, bob);
      const session = holdSession();
      // 与 rx_team_set_permissions() 同一顺序：先锁团队行（FOR NO KEY UPDATE），再改成员行（触发器把团队修订号加一，仍持着团队行）
      session.send(`BEGIN;
SELECT 1 FROM rx_team.teams WHERE team_id = ${literal(teamId)} FOR NO KEY UPDATE;
UPDATE rx_team.members SET permissions = ARRAY['read', 'comment']::text[], generation = generation + 1
  WHERE team_id = ${literal(teamId)} AND user_id = ${literal(carol.id)};`);
      await untilSql(`EXISTS (SELECT 1 FROM pg_locks l WHERE l.relation = 'rx_team.teams'::regclass
      AND l.mode = 'RowExclusiveLock' AND l.granted AND l.pid <> pg_backend_pid())`);
      const startedAt = Date.now();
      // 上传写新提交：外键对团队行取 KEY SHARE，与持着的 FOR NO KEY UPDATE 不冲突
      const uploaded = await desk.upload(alice.id, uploadBody('tasks/c', null, [noteCommit('c1', 'root', alice.id)]));
      expect(uploaded).toMatchObject({ status: 200, body: { ref: 'tasks/c', head: 'c1', created: 1 } });
      // 广播在成员命令提交之前就到了：上传没有排在它后面
      await eventually(() => refsOf(changes).some(([, ref]) => ref === 'tasks/c'), 'the upload event');
      console.info(`${entry}: upload while the team row was held took ${Date.now() - startedAt} ms`);
      session.send('COMMIT;');
      const finished = await session.finish();
      expect(finished.code).toBe(0);
      expect(finished.output).not.toContain('deadlock');
      await eventually(
        () => changes.some(event => event.kinds.includes('members') && event.ids.includes(carol.id)),
        'the member change event'
      );
    });

    it('AC#3 登记在线字段：乙看到甲的 prId 与 branchId；丙上报未登记的字段与超长的值，整条丢弃', async () => {
      const { channel: aliceChannel } = await joined(teamId, alice);
      const { channel: bobChannel } = await joined(teamId, bob);
      aliceChannel.view({ recordId: 'order-42', fields: { prId: 'pr-7', branchId: 'tasks/a' } });
      await until(bobChannel, state =>
        state.presence.some(
          session =>
            session.userId === alice.id &&
            session.recordId === 'order-42' &&
            session.fields?.['prId'] === 'pr-7' &&
            session.fields['branchId'] === 'tasks/a'
        )
      );
      // 丙不经 TeamChannel 直接上报：先一条合规的，乙看得到
      const carolRaw = await rawChannel(teamId, carol);
      await carolRaw.channel.track({ userId: carol.id, recordId: null, fields: { prId: 'pr-8', branchId: null } });
      await until(bobChannel, state =>
        state.presence.some(session => session.userId === carol.id && session.fields?.['prId'] === 'pr-8')
      );
      // 旁证：另开一个原始频道读未过滤的 Presence 全集，确认丙的坏载荷确实送到了
      const observer = await rawChannel(teamId, bob);
      const delivered = (check: (meta: Record<string, unknown>) => boolean) =>
        (observer.channel.presenceState()[carolRaw.sessionId] ?? []).some(meta =>
          check(meta as unknown as Record<string, unknown>)
        );
      const fieldsOf = (meta: Record<string, unknown>) => (meta['fields'] ?? {}) as Record<string, unknown>;
      await carolRaw.channel.track({ userId: carol.id, recordId: null, fields: { prId: 'pr-8', secret: 'x' } });
      await eventually(() => delivered(meta => fieldsOf(meta)['secret'] === 'x'), 'the unregistered field on the wire');
      await until(bobChannel, state => !state.presence.some(session => session.userId === carol.id));
      await carolRaw.channel.track({ userId: carol.id, recordId: null, fields: { prId: 'x'.repeat(300) } });
      await eventually(
        () => delivered(meta => fieldsOf(meta)['prId'] === 'x'.repeat(300)),
        'the long value on the wire'
      );
      expect(bobChannel.snapshot.presence.some(session => session.userId === carol.id)).toBe(false);
      expect(bobChannel.snapshot.presence.some(session => session.userId === alice.id)).toBe(true);
      // 发送前也按登记过滤：甲的频道拒绝未登记的字段，不上报
      expect(() => aliceChannel.view({ recordId: null, fields: { secret: 'x' } })).toThrow(/secret/);
    });

    it('AC#4 命令入口的角色经平台的事件语句发应用类别 notices，频道成员收到；客户端会话被拒', async () => {
      const { changes } = await joined(teamId, bob);
      const sent = await desk.announce(alice.id);
      expect(sent).toEqual({ status: 200, body: { ok: true } });
      await eventually(() => changes.some(event => event.kinds.includes('notices')), 'the notices event');
      expect(changes.find(event => event.kinds.includes('notices'))).toEqual({
        revision: 1,
        kinds: ['notices'],
        ids: [alice.id]
      });
      const { error } = await clientOf(alice.id).rpc('rx_team_broadcast', {
        p_team_id: teamId,
        p_event: 'changed',
        p_payload: { revision: 1, kinds: ['notices'], ids: [alice.id] }
      });
      expect(error?.code).toBe('42501');
      expect(changes.filter(event => event.kinds.includes('notices'))).toHaveLength(1);
    });

    it('AC#5 甲持有 read 与 edit：撤掉 edit 时写明未失去 read、不置 revoked、刷新授权；再撤掉 read 时写明失去 read、置 revoked', async () => {
      let refreshed = 0;
      const { channel } = await joined(teamId, dave, () => refreshed++);
      const members = new TeamMembersClient(clientOf(admin.id));
      const row = (await members.list(teamId)).find(item => item.userId === dave.id);
      const generation = row?.generation ?? 0;
      await members.setPermissions(teamId, dave.id, ['read'], generation);
      const downgraded = await until(channel, state => state.lastRevocation?.userIds.includes(dave.id) === true);
      expect(downgraded.lastRevocation).toEqual({
        revision: downgraded.lastRevocation?.revision,
        userIds: [dave.id],
        keepsRead: [dave.id]
      });
      expect(downgraded.revoked).toBe(false);
      expect(refreshed).toBe(1);
      const { data } = await clientOf(dave.id).rpc('rx_caller_grants');
      expect(data).toContainEqual({ scope: `team:${teamId}`, permissions: ['read'] });
      await members.setPermissions(teamId, dave.id, [], generation + 1);
      const removed = await until(channel, state => state.revoked);
      expect(removed.lastRevocation).toEqual({
        revision: removed.lastRevocation?.revision,
        userIds: [dave.id],
        keepsRead: []
      });
      expect(removed.lastRevocation?.revision).toBeGreaterThan(downgraded.lastRevocation?.revision ?? 0);
      expect(refreshed).toBe(2);
    });

    it('AC#6 甲、乙都在线：管理员撤销甲（失去 read），乙的在线列表立即去掉甲的会话，不等在线超时', async () => {
      const { channel: erinChannel } = await joined(teamId, erin);
      const { channel: bobChannel } = await joined(teamId, bob);
      erinChannel.view({ recordId: 'order-9', fields: {} });
      await until(bobChannel, state => state.presence.some(session => session.userId === erin.id));
      const observer = await rawChannel(teamId, bob);
      const erinOnWire = () =>
        Object.values(observer.channel.presenceState()).some(metas =>
          metas.some(meta => (meta as unknown as Record<string, unknown>)['userId'] === erin.id)
        );
      await eventually(erinOnWire, 'erin in the raw presence');
      const members = new TeamMembersClient(clientOf(admin.id));
      const row = (await members.list(teamId)).find(item => item.userId === erin.id);
      const revokedAt = Date.now();
      await members.setPermissions(teamId, erin.id, [], row?.generation ?? 0);
      await until(bobChannel, state => !state.presence.some(session => session.userId === erin.id), 10_000);
      const elapsed = Date.now() - revokedAt;
      // 甲的连接还挂着（没离开、Realtime 也还没移除她）：去掉她的是乙的 TeamChannel 按撤权事件判的
      expect(erinOnWire()).toBe(true);
      expect(erinChannel.snapshot.status).toBe('joined');
      console.info(`${entry}: revoked member left the presence list after ${elapsed} ms`);
    });
  }
);
