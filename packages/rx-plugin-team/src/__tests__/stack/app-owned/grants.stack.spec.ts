/**
 * US-335 AC#1、#2、#4 的真栈用例（`pnpm nx run rx-plugin-team:test-stack` 的第二组）：一次性 Supabase 栈只装了团队 SQL 里除默认授权
 * 文件（`teamDefaultGrantsFile`）以外的文件（`scripts/stack.mjs` 各装两遍），本用例再装一个测试用的应用授权函数：读同一张成员表
 * `rx_team.members`，对每个可读成员行同时给出 `team:<团队>` 与 `team:<团队>:app:<应用>`（Admin D-42 第 3 项的口径），不交出个人分区。
 *
 * 平台的读取（`rx_team_refs`、`rx_team_commit_page()`、`rx_team_members()`）与团队私有频道按 `team:<团队>` 判读权，测试表的 RLS 按
 * `team:<团队>:app:<应用>` 判读权；都以成员身份经 PostgREST / Realtime 读，不用 mock。团队、成员与提交以迁移所有者在库里建。
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { TeamChannel } from '../../../channel.js';
import { teamDefaultGrantsFile, teamMigrationFiles } from '../../../server.js';
import type { TeamChannelState } from '../../../types.js';
import {
  account,
  clientOf,
  container,
  literal,
  member,
  runId,
  script,
  service,
  sql,
  team,
  until,
  url,
  waitingOn,
  type Account
} from '../stack-env.js';

const packageRoot = path.join(import.meta.dirname, '..', '..', '..', '..');
/** 成员表与作用域那个文件：照装、可以反复执行，不碰授权函数。 */
const scopesFile = 'sql/02-members-scopes.sql';
const app = 'shop';
const teamA = `a335-${runId}`;
const teamB = `b335-${runId}`;
const teamC = `c335-${runId}`;
const root = `c-${runId}`;

/** 测试用的应用授权函数：签名与返回列同平台默认；只读 rx_team.members，团队与团队 × 应用各一行，不交出个人分区。 */
const appGrants = `
CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || m.team_id AS scope, m.permissions FROM rx_team.members m
      WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      SELECT 'team:' || m.team_id || ':app:${app}', m.permissions FROM rx_team.members m
      WHERE m.user_id = auth.uid()::text AND m.can_read
    ) s
    ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO authenticated;`;

/** 应用自己的一张表：RLS 按 team:<团队>:app:<应用> 判读权（与 Admin 的订单、购物车同一写法）。 */
const ordersTable = `
CREATE TABLE public.us335_orders (id text PRIMARY KEY, team_id text NOT NULL, app_id text NOT NULL, title text NOT NULL);
ALTER TABLE public.us335_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.us335_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.us335_orders TO authenticated;
CREATE POLICY us335_orders_read ON public.us335_orders FOR SELECT TO authenticated
  USING (('team:' || team_id || ':app:' || app_id) = ANY ((SELECT public.rx_caller_scopes('read'))::text[]));
INSERT INTO public.us335_orders VALUES
  ('o-a', ${literal(teamA)}, ${literal(app)}, '团队 A 的订单'),
  ('o-a-other', ${literal(teamA)}, 'other', '团队 A 另一个应用的订单'),
  ('o-b', ${literal(teamB)}, ${literal(app)}, '团队 B 的订单'),
  ('o-c', ${literal(teamC)}, ${literal(app)}, '团队 C 的订单');`;

const opened: TeamChannel[] = [];
function channelOf(teamId: string, who: Account): TeamChannel {
  const channel = new TeamChannel(clientOf(who.id), { teamId, session: { userId: who.id, sessionId: randomUUID() } });
  opened.push(channel);
  return channel;
}
async function channelUntil(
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
/**
 * 非成员加入频道：先被拒，之后也一直被拒。客户端的第一次加入可能赶在访问令牌生效之前、以 anon 身份发出（同样被拒），
 * Realtime 客户端约一秒后带令牌重试；守 8 秒，带令牌的那一次也必须被拒，状态不会变成 joined。
 */
async function staysDenied(channel: TeamChannel): Promise<void> {
  channel.join();
  await channelUntil(channel, state => state.status === 'denied');
  const watchedUntil = Date.now() + 8_000;
  while (Date.now() < watchedUntil) {
    expect(channel.snapshot.status).toBe('denied');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
async function ordersOf(who: Account): Promise<string[]> {
  const { data, error } = await clientOf(who.id).from('us335_orders').select('id').order('id');
  expect(error).toBeNull();
  return (data ?? []).map(row => String(row.id));
}
/** 授权函数此刻的定义：OID、`pg_get_functiondef` 与执行权。 */
async function grantsDefinition(): Promise<string[]> {
  const oid = `'public.rx_caller_grants()'::regprocedure`;
  return [
    await sql(`SELECT ${oid}::oid`),
    await sql(`SELECT pg_get_functiondef(${oid})`),
    await sql(`SELECT proacl::text FROM pg_proc WHERE oid = ${oid}`)
  ];
}

/**
 * 在一条单独的连接上重跑一个参考 SQL 文件、停在最后的 `COMMIT;` 之前，确认成员表上的 ACCESS EXCLUSIVE 锁
 * （`ALTER TABLE … ENABLE ROW LEVEL SECURITY`）已经拿到才交回；交回的函数提交并等连接正常结束。
 */
async function rerunHeld(file: string): Promise<() => Promise<void>> {
  const text = await readFile(path.join(packageRoot, file), 'utf8');
  expect(text.endsWith('COMMIT;\n')).toBe(true);
  const holder = spawn(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );
  let stderr = '';
  holder.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const closed = new Promise<number | null>(resolve => holder.once('close', resolve));
  holder.stdin.write(text.slice(0, -'COMMIT;\n'.length));
  // 等不到锁时也要收掉 psql 子进程：留着它会让测试进程一直不退出
  await until(`EXISTS (SELECT 1 FROM pg_locks
    WHERE relation = 'rx_team.members'::regclass AND mode = 'AccessExclusiveLock' AND granted)`).catch(
    async (error: unknown) => {
      holder.stdin.end('ROLLBACK;\n');
      await closed;
      throw new Error(`${String(error)}\n${stderr}`);
    }
  );
  return async () => {
    holder.stdin.end('COMMIT;\n');
    expect({ code: await closed, stderr: stderr.split('\n').filter(line => /ERROR|FATAL/.test(line)) }).toEqual({
      code: 0,
      stderr: []
    });
  };
}

describe.skipIf(!url || !container)(
  'US-335 应用独占 rx_caller_grants()：不装默认授权文件（一次性 Supabase 栈）',
  () => {
    let alice: Account;
    let carol: Account;
    let stranger: Account;
    /** carol 在应用快照里的授权：团队 A 有 read、edit，团队 B 只有 read，各带团队 × 应用一行。 */
    let carolGrants: { scope: string; permissions: string[] }[];

    beforeAll(async () => {
      expect(teamMigrationFiles).toContain(scopesFile);
      expect(scopesFile).not.toBe(teamDefaultGrantsFile);
      // 前置：默认授权文件没装，成员表与作用域那个文件在没有任何 rx_caller_grants() 的库上装成了
      expect(await sql(`SELECT to_regprocedure('public.rx_caller_grants()') IS NULL`)).toBe('t');
      expect(await sql(`SELECT to_regprocedure('public.rx_caller_scopes(text)') IS NOT NULL`)).toBe('t');
      [alice, carol, stranger] = await Promise.all(
        ['us335-alice', 'us335-carol', 'us335-stranger'].map(name => account(name))
      );
      for (const id of [teamA, teamB, teamC]) await team(id, alice);
      await member(teamA, carol, ['read', 'edit']);
      await member(teamB, carol, ['read']);
      await script(`BEGIN;
${appGrants}
${ordersTable}
INSERT INTO rx_team.commits (team_id, app_id, commit_id, parent_ids, kind, message, author_id, created_at, content_fingerprint, uploaded_by)
  VALUES (${literal(teamA)}, ${literal(app)}, ${literal(root)}, '{}', 'baseline', '基线', NULL, '2026-01-01T00:00:00Z', repeat('a', 64), ${literal(alice.id)});
INSERT INTO rx_team.refs (team_id, app_id, ref, head, revision, updated_by)
  VALUES (${literal(teamA)}, ${literal(app)}, 'main', ${literal(root)}, 1, ${literal(alice.id)});
COMMIT;
NOTIFY pgrst, 'reload schema';
`);
      carolGrants = [
        { scope: `team:${teamA}`, permissions: ['read', 'edit'] },
        { scope: `team:${teamA}:app:${app}`, permissions: ['read', 'edit'] },
        { scope: `team:${teamB}`, permissions: ['read'] },
        { scope: `team:${teamB}:app:${app}`, permissions: ['read'] }
      ];
      // 新建的测试表要等 PostgREST 重读 schema 缓存之后才查得到
      const deadline = Date.now() + 30_000;
      while ((await service.from('us335_orders').select('id').limit(1)).error) {
        if (Date.now() > deadline) throw new Error('PostgREST did not pick up public.us335_orders within 30 s');
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    });
    afterAll(() => {
      for (const channel of opened) channel.dispose();
    });

    it('AC#1 平台的读取与团队频道按 team:<团队> 可读，测试表按 team:<团队>:app:<应用> 可读；非成员都读不到', async () => {
      const reader = clientOf(carol.id);
      expect(await reader.from('rx_team_refs').select('team_id, app_id, ref, head')).toEqual(
        expect.objectContaining({ error: null, data: [{ team_id: teamA, app_id: app, ref: 'main', head: root }] })
      );
      const page = await reader.rpc('rx_team_commit_page', {
        p_team_id: teamA,
        p_app_id: app,
        p_ref: 'main',
        p_after: null,
        p_limit: 100
      });
      expect(page.error).toBeNull();
      expect(page.data).toMatchObject({
        head: root,
        more: false,
        remaining: 1,
        commits: [{ commitId: root, kind: 'baseline' }]
      });
      const members = await reader.rpc('rx_team_members', { p_team_id: teamA });
      expect(members.error).toBeNull();
      expect((members.data as { user_id: string }[]).map(row => row.user_id)).toEqual([alice.id, carol.id]);
      // 不是成员的团队照样读不到
      expect((await reader.rpc('rx_team_members', { p_team_id: teamC })).data).toEqual([]);
      // 成员：等到 joined（第一次加入赶在令牌生效之前时先被拒、带令牌重试后加入，同 US-239 的频道用例）
      const member = channelOf(teamA, carol);
      member.join();
      expect((await channelUntil(member, state => state.status === 'joined')).status).toBe('joined');
      // 团队 A 里另一个应用的订单不可读：RLS 认的是团队 × 应用，不是团队
      expect(await ordersOf(carol)).toEqual(['o-a', 'o-b']);

      const outsider = clientOf(stranger.id);
      expect(await outsider.from('rx_team_refs').select('*')).toEqual(
        expect.objectContaining({ error: null, data: [] })
      );
      expect(
        await outsider.rpc('rx_team_commit_page', {
          p_team_id: teamA,
          p_app_id: app,
          p_ref: 'main',
          p_after: null,
          p_limit: 100
        })
      ).toEqual(expect.objectContaining({ error: null, data: null }));
      expect(await outsider.rpc('rx_team_members', { p_team_id: teamA })).toEqual(
        expect.objectContaining({ error: null, data: [] })
      );
      await staysDenied(channelOf(teamA, stranger));
      expect(await ordersOf(stranger)).toEqual([]);
    });

    it('AC#4 rx_caller_scopes(read / edit) 给出应用快照里带对应权限的全部作用域键（含 team:<团队>:app:<应用>），按键排序', async () => {
      const reader = clientOf(carol.id);
      const grants = await reader.rpc('rx_caller_grants');
      expect(grants.error).toBeNull();
      expect(grants.data).toEqual(carolGrants);
      const read = await reader.rpc('rx_caller_scopes', { p_permission: 'read' });
      expect(read.error).toBeNull();
      expect(read.data).toEqual([
        `team:${teamA}`,
        `team:${teamA}:app:${app}`,
        `team:${teamB}`,
        `team:${teamB}:app:${app}`
      ]);
      const edit = await reader.rpc('rx_caller_scopes', { p_permission: 'edit' });
      expect(edit.error).toBeNull();
      expect(edit.data).toEqual([`team:${teamA}`, `team:${teamA}:app:${app}`]);
      expect((await clientOf(stranger.id).rpc('rx_caller_scopes', { p_permission: 'read' })).data).toEqual([]);
    });

    it('AC#2 重跑成员表与作用域那个文件两遍，另一个会话不停调 rx_caller_grants()：始终是应用的版本、没有报错，函数定义前后相同', async () => {
      const before = await grantsDefinition();
      expect(before[1]).toContain(`:app:${app}`);
      const expected = JSON.stringify(carolGrants);
      const seen: string[] = [];
      let calling = true;
      const caller = (async () => {
        const client = clientOf(carol.id);
        while (calling) {
          const { data, error } = await client.rpc('rx_caller_grants');
          seen.push(error ? `error ${error.code} ${error.message}` : JSON.stringify(data));
        }
      })();
      for (let round = 0; round < 2; round++) {
        const commit = await rerunHeld(scopesFile);
        // 重跑停在 COMMIT 之前、成员表的锁还拿着：另一个会话里的 rx_caller_grants() 读成员表，排在重跑后面
        await until(waitingOn('%rx_caller_grants%'));
        await commit();
      }
      calling = false;
      await caller;
      expect(seen.length).toBeGreaterThanOrEqual(2);
      expect([...new Set(seen)]).toEqual([expected]);
      expect(await grantsDefinition()).toEqual(before);
    });
  }
);
