/**
 * US-239 AC#1～#7 的真栈用例：一次性 Supabase 栈（GoTrue、PostgREST、Realtime v2.102.3、supabase/postgres）上只装本包的参考 SQL，
 * 由 `scripts/stack.mjs` 起栈并经环境变量给出连接信息（`pnpm nx run rx-plugin-team:test-stack`）。
 *
 * 账号经 GoTrue 的管理接口建（邮箱已验证或未验证），访问令牌按栈的 JWT 密钥签发（与适配器的真栈用例同一做法），PostgREST 与
 * Realtime 都据它切换到 authenticated；团队与第一批成员以迁移所有者在库里建（自助建团队不在范围内）。命令全部经
 * `TeamMembersClient`（PostgREST RPC），频道全部经 `TeamChannel`（Realtime 私有频道），不用 mock。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { execFile } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, Socket, type Server } from 'node:net';
import { promisify } from 'node:util';
import { TeamChannel } from '../../channel.js';
import { TeamCommandError, TeamMembersClient } from '../../members.js';
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '../../plugin.js';
import type { TeamChannelState, TeamPermission } from '../../types.js';

const run = promisify(execFile);
const url = process.env['TEAM_STACK_URL'] ?? '';
const anonKey = process.env['TEAM_STACK_ANON_KEY'] ?? '';
const serviceKey = process.env['TEAM_STACK_SERVICE_KEY'] ?? '';
const jwtSecret = process.env['TEAM_STACK_JWT_SECRET'] ?? '';
const container = process.env['TEAM_STACK_DB_CONTAINER'] ?? '';
const runId = randomUUID().slice(0, 8);
const all: TeamPermission[] = ['read', 'edit', 'comment', 'review', 'merge', 'manage'];

const base64Url = (value: Buffer | string) => Buffer.from(value).toString('base64url');
/** 以栈的 JWT 密钥签发 authenticated 访问令牌（与 GoTrue 签发的同形）。 */
function accessToken(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64Url(
    JSON.stringify({ sub: userId, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })
  )}`;
  return `${unsigned}.${createHmac('sha256', jwtSecret).update(unsigned).digest('base64url')}`;
}

/** 以某个用户身份连栈的客户端；`endpoint` 可以换成本机的转发端口（断线用例）。 */
function clientOf(userId: string, endpoint = url): SupabaseClient {
  return createClient(endpoint, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => accessToken(userId)
  });
}

/** 以迁移所有者（或超级用户）在库里执行 SQL。 */
async function sql(query: string, user = 'postgres'): Promise<string> {
  const { stdout } = await run('docker', [
    'exec',
    container,
    'psql',
    '-X',
    '-tA',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    user,
    '-d',
    'postgres',
    '-c',
    query
  ]);
  return stdout.trim();
}
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

interface Account {
  id: string;
  email: string;
}
const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
async function account(name: string, verified = true): Promise<Account> {
  const email = `${name}-${runId}@team.test`;
  const { data, error } = await service.auth.admin.createUser({ email, email_confirm: verified });
  expect(error).toBeNull();
  return { id: data.user?.id ?? '', email };
}
async function team(teamId: string, admin: Account): Promise<void> {
  await sql(
    `SELECT rx_team.ensure_team(${literal(teamId)}, ${literal(`团队 ${teamId}`)}, ${literal(admin.id)}, ${literal(admin.email)})`
  );
}
async function member(teamId: string, who: Account, permissions: readonly TeamPermission[]): Promise<void> {
  await sql(`INSERT INTO rx_team.members (team_id, user_id, email, permissions, generation, active)
    VALUES (${literal(teamId)}, ${literal(who.id)}, ${literal(who.email)}, ARRAY[${permissions.map(literal).join(', ')}]::text[], 1, true)`);
}
async function verified(who: Account, value: boolean): Promise<void> {
  await sql(
    `UPDATE auth.users SET email_confirmed_at = ${value ? 'now()' : 'NULL'} WHERE id = ${literal(who.id)}`,
    'supabase_admin'
  );
}
async function failure(promise: Promise<unknown>): Promise<TeamCommandError> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommandError);
  return error as TeamCommandError;
}
const membersOf = (who: Account) => new TeamMembersClient(clientOf(who.id));
async function grantsOf(who: Account): Promise<{ scope: string; permissions: string[] }[]> {
  const { data, error } = await clientOf(who.id).rpc('rx_caller_grants');
  expect(error).toBeNull();
  return data as { scope: string; permissions: string[] }[];
}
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
const opened: TeamChannel[] = [];
function channelOf(teamId: string, who: Account, client = clientOf(who.id), onRevoked?: () => void): TeamChannel {
  const channel = new TeamChannel(client, { teamId, session: { userId: who.id, sessionId: randomUUID() }, onRevoked });
  opened.push(channel);
  return channel;
}

/** 团队里的一条笔记：按 `team:<团队>` 作用域判定本机写权限（授权快照来自远端的 `rx_caller_grants()`）。 */
class TeamNote extends EntityBase {
  declare title: string;
  declare teamId: string;
}
Entity({
  name: 'TeamNote',
  tableName: 'team_notes',
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  access: { scope: { property: 'teamId', prefix: 'team:' } },
  permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } },
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'teamId', type: PropertyType.string }
  ]
})(TeamNote);

/** 以某个用户身份连栈的 AiaoRx：本地库 PGlite（内存），远端只接身份与授权，装上团队插件。 */
async function databaseOf(who: Account, client: SupabaseClient): Promise<AiaoRx> {
  const rx = new AiaoRx({
    dbName: `team-${runId}-${who.id.slice(0, 8)}`,
    context: { userId: who.id },
    identity: { scope: url, subject: who.id },
    entities: [TeamNote],
    sync: { type: SyncType.None, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client }));
  rx.use(aiaoRxPluginTeam, { supabase: client });
  await rx.connect('pglite');
  await rx.connect('supabase');
  return rx;
}
const scopesOf = (rx: AiaoRx) => rx.grants.snapshot.grants.map(grant => grant.scope);

describe.skipIf(!url || !container)('US-239 团队成员、邀请与协作实时（一次性 Supabase 栈）', () => {
  const teamId = `t-${runId}`;
  const soloId = `solo-${runId}`;
  let alice: Account;
  let bob: Account;
  let carol: Account;
  let dave: Account;
  let xavier: Account;
  let yvonne: Account;
  let stranger: Account;
  let erin: Account;

  beforeAll(async () => {
    [alice, bob, carol, dave, xavier, yvonne, stranger, erin] = await Promise.all(
      ['alice', 'bob', 'carol', 'dave', 'x', 'y', 'stranger', 'erin'].map(name => account(name))
    );
    await team(teamId, alice);
    await member(teamId, bob, ['read', 'manage']);
    await member(teamId, carol, ['read', 'edit']);
    await member(teamId, dave, ['read']);
    await member(teamId, erin, ['read', 'edit']);
    await team(soloId, alice);
  });
  afterAll(() => {
    for (const channel of opened) channel.dispose();
  });

  it('AC#1 成员只有 read 与 manage：给别人授予 edit 被拒（不能授予自己没有的权限）；有这项权限的管理员可以授予', async () => {
    const [, , carolRow, daveRow] = await membersOf(bob).list(teamId);
    const denied = await failure(
      membersOf(bob).setPermissions(teamId, daveRow.userId, ['read', 'edit'], daveRow.generation)
    );
    expect(denied.code).toBe('forbidden');
    // 也不能调整权限比自己多的成员
    const above = await failure(membersOf(bob).setPermissions(teamId, carolRow.userId, ['read'], carolRow.generation));
    expect(above.code).toBe('forbidden');
    const granted = await membersOf(alice).setPermissions(teamId, daveRow.userId, ['read', 'edit'], daveRow.generation);
    expect(granted.generation).toBe(daveRow.generation + 1);
    const stale = await failure(membersOf(alice).setPermissions(teamId, daveRow.userId, ['read'], daveRow.generation));
    expect(stale.code).toBe('conflict');
    await membersOf(alice).setPermissions(teamId, daveRow.userId, ['read'], granted.generation);
  });

  it('AC#2 团队只剩一个 manage：撤掉他的 manage、他退出都被拒', async () => {
    const [aliceRow] = await membersOf(alice).list(soloId);
    expect(aliceRow.permissions).toEqual(all);
    expect(
      (await failure(membersOf(alice).setPermissions(soloId, alice.id, ['read', 'edit'], aliceRow.generation))).code
    ).toBe('state');
    expect((await failure(membersOf(alice).setPermissions(soloId, alice.id, [], aliceRow.generation))).code).toBe(
      'state'
    );
    expect((await failure(membersOf(alice).leave(soloId))).code).toBe('state');
    // 有第二名 manage 之后就可以退出
    expect((await membersOf(alice).list(soloId)).map(row => row.permissions)).toEqual([all]);
  });

  it('AC#3 邀请目标是 x：用 y 或未验证的邮箱接受被拒且不消耗邀请；x 接受后成为成员，重复接受返回原结果', async () => {
    const issued = await membersOf(alice).invite(teamId, {
      id: `inv-x-${runId}`,
      email: xavier.email,
      permissions: ['read', 'edit'],
      expiresAt: Date.now() + 86_400_000
    });
    expect((await failure(membersOf(yvonne).acceptInvitation(teamId, issued.invitationId, issued.token))).code).toBe(
      'forbidden'
    );
    await verified(xavier, false);
    expect((await failure(membersOf(xavier).acceptInvitation(teamId, issued.invitationId, issued.token))).code).toBe(
      'forbidden'
    );
    expect(await membersOf(xavier).previewInvitation(teamId, issued.invitationId, issued.token)).toBeNull();
    await verified(xavier, true);
    // 没被消耗：预览仍可加入
    expect(await membersOf(xavier).previewInvitation(teamId, issued.invitationId, issued.token)).toMatchObject({
      status: 'joinable',
      team: `团队 ${teamId}`,
      inviter: alice.email,
      permissions: ['read', 'edit']
    });
    const accepted = await membersOf(xavier).acceptInvitation(teamId, issued.invitationId, issued.token);
    expect(accepted).toEqual({ teamId, userId: xavier.id });
    expect(await membersOf(xavier).acceptInvitation(teamId, issued.invitationId, issued.token)).toEqual(accepted);
    expect(await grantsOf(xavier)).toContainEqual({ scope: `team:${teamId}`, permissions: ['read', 'edit'] });
    // 用过的链接别人再用：失效
    expect((await failure(membersOf(yvonne).acceptInvitation(teamId, issued.invitationId, issued.token))).code).toBe(
      'forbidden'
    );
    // 令牌只存摘要
    expect(await sql(`SELECT count(*) FROM rx_team.invitations WHERE token_hash = ${literal(issued.token)}`)).toBe('0');
  });

  it('AC#4 邀请被重发：用旧链接接受被拒，新链接可用', async () => {
    const id = `inv-y-${runId}`;
    const invitation = {
      id,
      email: yvonne.email,
      permissions: ['read'] as TeamPermission[],
      expiresAt: Date.now() + 86_400_000
    };
    const first = await membersOf(alice).invite(teamId, invitation);
    const resent = await membersOf(alice).invite(teamId, { ...invitation, expectedVersion: first.version });
    expect(resent.version).toBe(first.version + 1);
    expect(resent.token).not.toBe(first.token);
    // 带过期版本号的重发被拒（经 PostgREST，错误码不是会被自动重试的序列化失败）
    expect(
      (await failure(membersOf(alice).invite(teamId, { ...invitation, expectedVersion: first.version }))).code
    ).toBe('conflict');
    expect((await failure(membersOf(yvonne).acceptInvitation(teamId, id, first.token))).code).toBe('forbidden');
    expect(await membersOf(yvonne).acceptInvitation(teamId, id, resent.token)).toEqual({ teamId, userId: yvonne.id });
  });

  it('AC#5 成员被撤权：撤权事件到达他的客户端，下一次读授权快照不再含该作用域', async () => {
    let refreshed = 0;
    const channel = channelOf(teamId, carol, clientOf(carol.id), () => refreshed++);
    channel.join();
    await until(channel, state => state.status === 'joined');
    expect(await grantsOf(carol)).toContainEqual({ scope: `team:${teamId}`, permissions: ['read', 'edit'] });
    const carolRow = (await membersOf(alice).list(teamId)).find(row => row.userId === carol.id);
    await membersOf(alice).setPermissions(teamId, carol.id, [], carolRow?.generation ?? 0);
    const state = await until(channel, current => current.revoked);
    expect(state.lastRevocation?.userIds).toEqual([carol.id]);
    expect(refreshed).toBe(1);
    expect((await grantsOf(carol)).map(grant => grant.scope)).not.toContain(`team:${teamId}`);
    // 变更通知也到了：只有修订号、类别与成员标识
    expect(state.lastChange).toEqual({ revision: state.lastRevocation?.revision, kinds: ['members'], ids: [carol.id] });
    channel.leave();
  });

  it('AC#5 经插件：撤权事件到达时插件调 rx.grants.refresh()，真实 AiaoRx 的授权快照不再含该作用域、本机写随之被拒', async () => {
    const client = clientOf(erin.id);
    const rx = await databaseOf(erin, client);
    try {
      expect(rx.grants.snapshot).toMatchObject({ status: 'known', source: 'remote' });
      expect(scopesOf(rx)).toContain(`team:${teamId}`);
      const [team] = rx.getPlugins('team') as AiaoRxPluginTeam[];
      const channel = team.channel(teamId, { userId: erin.id, sessionId: randomUUID() });
      channel.join();
      await until(channel, state => state.status === 'joined');
      const erinRow = (await membersOf(alice).list(teamId)).find(row => row.userId === erin.id);
      await membersOf(alice).setPermissions(teamId, erin.id, ['read'], erinRow?.generation ?? 0);
      await until(channel, state => state.revoked);
      // 降权（去掉 edit）也是撤权：快照里该作用域只剩 read
      await vi.waitFor(
        () => expect(rx.grants.snapshot.grants).toContainEqual({ scope: `team:${teamId}`, permissions: ['read'] }),
        {
          timeout: 10_000
        }
      );
      const note = new TeamNote();
      note.title = 'after revoke';
      note.teamId = teamId;
      await expect(note.save()).rejects.toThrow();
      await membersOf(alice).setPermissions(teamId, erin.id, [], (erinRow?.generation ?? 0) + 1);
      await vi.waitFor(() => expect(scopesOf(rx)).not.toContain(`team:${teamId}`), { timeout: 10_000 });
    } finally {
      await rx.destroy();
    }
  });

  it('AC#6 两个成员在同一团队频道：一个打开某条记录，另一个看到他在线与所看的记录；断线后在超时内消失', async () => {
    const watcher = channelOf(teamId, alice);
    watcher.join();
    await until(watcher, state => state.status === 'joined');
    // 干净断开：离开频道 / 关掉连接，服务端立即移除
    const viewer = channelOf(teamId, dave);
    viewer.join();
    await until(viewer, state => state.status === 'joined');
    viewer.view({ recordId: 'order-42' });
    await until(watcher, state =>
      state.presence.some(entry => entry.userId === dave.id && entry.recordId === 'order-42')
    );
    viewer.leave();
    await until(watcher, state => !state.presence.some(entry => entry.userId === dave.id));
    // 网络中断（没有 FIN）：经本机转发连栈，切断时只丢掉客户端一侧、不给服务端发 FIN，服务端靠空闲超时移除
    const relay = await tcpRelay(new URL(url));
    try {
      const silent = channelOf(teamId, dave, clientOf(dave.id, `http://127.0.0.1:${relay.port}`));
      silent.join();
      await until(silent, state => state.status === 'joined');
      silent.view({ recordId: 'order-43' });
      await until(watcher, state =>
        state.presence.some(entry => entry.userId === dave.id && entry.recordId === 'order-43')
      );
      const cutAt = Date.now();
      relay.cut();
      await until(watcher, state => !state.presence.some(entry => entry.userId === dave.id), 150_000);
      console.info(`no-FIN disconnect: presence removed after ${Math.round((Date.now() - cutAt) / 1000)} s`);
    } finally {
      relay.close();
    }
  });

  it('AC#7 非成员订阅团队频道被拒；被移出的成员、邮箱未验证的成员同样被拒', async () => {
    const outsider = channelOf(teamId, stranger);
    outsider.join();
    expect((await until(outsider, state => state.status !== 'joining')).status).toBe('denied');
    const removed = channelOf(teamId, carol);
    removed.join();
    expect((await until(removed, state => state.status !== 'joining')).status).toBe('denied');
    await verified(dave, false);
    const unverified = channelOf(teamId, dave);
    unverified.join();
    expect((await until(unverified, state => state.status !== 'joining')).status).toBe('denied');
    await verified(dave, true);
    // 团队频道的广播只由服务端写入：登录用户调不了广播入口（只授给 service_role），service_role 只能发合规的载荷
    const { error } = await clientOf(alice.id).rpc('rx_team_broadcast', {
      p_team_id: teamId,
      p_event: 'changed',
      p_payload: { revision: 1, kinds: [], ids: [] }
    });
    expect(error?.code).toBe('42501');
    const invalid = await service.rpc('rx_team_broadcast', {
      p_team_id: teamId,
      p_event: 'changed',
      p_payload: { revision: 1, body: 'business content' }
    });
    expect(invalid.error?.message).toBe('invalid');
    expect(
      (
        await service.rpc('rx_team_broadcast', {
          p_team_id: teamId,
          p_event: 'changed',
          p_payload: { revision: 1, kinds: ['orders'], ids: ['o-1'] }
        })
      ).error
    ).toBeNull();
  });
});

/** 本机 TCP 转发：`cut()` 之后丢掉客户端一侧，服务端一侧的连接留着不关（不发 FIN），模拟网络中断。 */
async function tcpRelay(target: URL): Promise<{ port: number; cut: () => void; close: () => void }> {
  const pairs: { client: Socket; upstream: Socket }[] = [];
  const server: Server = createServer(client => {
    const upstream = new Socket();
    upstream.connect(Number(target.port), target.hostname);
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('error', () => undefined);
    upstream.on('error', () => undefined);
    pairs.push({ client, upstream });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    cut: () => {
      // 不再接新连接：客户端的自动重连连不上，服务端那一侧的旧连接留着、不发 FIN
      server.close();
      for (const { client, upstream } of pairs) {
        client.unpipe(upstream);
        upstream.unpipe(client);
        upstream.pause();
        client.destroy();
      }
    },
    close: () => {
      for (const { upstream } of pairs) upstream.destroy();
      server.close(() => undefined);
    }
  };
}
