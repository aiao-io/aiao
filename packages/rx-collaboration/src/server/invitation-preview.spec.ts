import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity, Permission } from '../model.js';
import { rolePresets } from '../roles.js';

/**
 * 邀请预览读取函数 `public.admin_invitation_preview()` 的口径（ADMIN-US-245 AC#17、AC#18）：在 PGlite 上执行迁移里的真实函数，
 * 用最小的 `auth`、平台 `rx_team` 与 `admin_private` 桩表代替 Supabase（ADMIN-US-290 阶段 M 起预览按团队读平台的团队、成员与邀请表；
 * 真实栈上的同类用例见 `team-members.integration.spec.ts`）。
 * 预览与加入同一口径（预览说可加入的邀请，平台的接受命令真的成功；预览给出的失效状态，接受给出同名的错误码）在真实栈上逐个场景对照，
 * 见 `team-members.integration.spec.ts`。同一份迁移另外重写平台自己的预览 `public.rx_team_invitation_preview()`，两个共用一个准入函数
 * （ADMIN-US-291）；准入函数本身在真实栈上验，见 `install-host.integration.spec.ts`。邀请状态约束与预览函数由 `@aiao/supabase-sql` 的邀请模板生成（US-915），通知的类别与详情
 * 拆在紧随其后的 `202612020245_notification_kinds.sql`，两份按名称顺序一起执行。
 */
const migration = ['202612020245_invitation_preview_decline.sql', '202612020245_notification_kinds.sql']
  .map(name =>
    readFileSync(new URL(`../../../../rx-admin-template/supabase/migrations/${name}`, import.meta.url), 'utf8')
  )
  .join('\n');
const stubs = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE SCHEMA admin_private;
CREATE SCHEMA rx_team;
CREATE TABLE rx_team.teams (team_id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE rx_team.members (
  team_id text NOT NULL, user_id text NOT NULL, email text NOT NULL, permissions text[] NOT NULL,
  generation integer NOT NULL DEFAULT 1, active boolean NOT NULL,
  can_read boolean GENERATED ALWAYS AS (active AND 'read' = ANY (permissions)) STORED,
  PRIMARY KEY (team_id, user_id));
CREATE TABLE rx_team.invitations (
  team_id text NOT NULL, id text NOT NULL, email text NOT NULL, permissions text[] NOT NULL,
  inviter_id text NOT NULL, token_hash text NOT NULL, version integer NOT NULL, expires_at bigint NOT NULL,
  state text NOT NULL, accepted_by text, seq bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (team_id, id), CHECK (state IN ('pending', 'revoked', 'accepted', 'declined')));
CREATE TABLE admin_private.workspaces (team_id text NOT NULL, app_id text NOT NULL, name text NOT NULL, PRIMARY KEY (team_id, app_id));
CREATE VIEW admin_private.memberships AS
  SELECT w.team_id, w.app_id, m.user_id, m.email, m.permissions, m.generation, m.active, m.can_read
  FROM rx_team.members m JOIN admin_private.workspaces w ON w.team_id = m.team_id;
CREATE TABLE admin_private.notifications (
  team_id text NOT NULL, app_id text NOT NULL, id text NOT NULL, user_id text NOT NULL, pr_id text NOT NULL,
  thread_id text, candidate_id text, read boolean NOT NULL, at bigint NOT NULL,
  seq bigint GENERATED ALWAYS AS IDENTITY, PRIMARY KEY (team_id, app_id, id));
CREATE FUNCTION admin_private.can_read(wanted_team text, wanted_app text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team AND m.app_id = wanted_app
    AND m.user_id = auth.uid()::text AND m.can_read) $$;
CREATE FUNCTION admin_private.caller_verified() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION admin_private.invitation_preview_admitted(p_team_id text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('test.admitted', true), ''), 'true')::boolean
    OR p_team_id = current_setting('test.unasked_team', true) $$;
CREATE FUNCTION admin_private.caller_can_read() RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg('team:' || m.team_id || ':app:' || m.app_id), ARRAY[]::text[])
  FROM admin_private.memberships m WHERE m.user_id = auth.uid()::text AND m.can_read $$;
`;

const invitee: Identity = { id: '00000000-0000-4000-8000-0000000000a1', email: 'invitee@example.test', verified: true };
const inviterId = '00000000-0000-4000-8000-0000000000b2';
const adminId = '00000000-0000-4000-8000-0000000000c3';
const strangerId = '00000000-0000-4000-8000-0000000000d4';
const now = Date.now();
const day = 86_400_000;
/** 邀请的令牌：协作包的预览收它的摘要，平台的预览收它自己。 */
const secret = 'token';
const digest = createHash('sha256').update(secret).digest('hex');

/** 一个场景：邀请的状态与有效期、邀请人此刻的权限（null 为已被移出）、调用者是不是成员。 */
interface Scenario {
  state: 'pending' | 'revoked' | 'accepted' | 'declined';
  expiresAt?: number;
  permissions?: readonly Permission[];
  inviter?: readonly Permission[] | null;
  member?: readonly Permission[];
}
const defaults = { expiresAt: now + day, permissions: rolePresets.merger, inviter: rolePresets.admin };

let database: PGlite;
beforeAll(async () => {
  database = new PGlite();
  await database.exec(stubs);
  await database.exec(migration);
  // 重跑不报错、不改结构（迁移全部幂等）
  await database.exec(migration);
}, 60_000);
afterAll(async () => {
  await database.close();
});

let counter = 0;
const insertMember = (id: string, email: string, permissions: readonly Permission[], active: boolean) =>
  database.query(
    `INSERT INTO rx_team.members(team_id, user_id, email, permissions, active) VALUES ($1, $2, $3, $4, $5)`,
    [teamId, id, email, permissions, active]
  );
let teamId = 'team';
/** 为一个场景建一个独立的工作区（团队标识各不相同），返回预览要用的邀请标识。 */
async function seed(scenario: Scenario): Promise<string> {
  teamId = `team-${++counter}`;
  const { state, expiresAt, permissions, inviter, member } = { ...defaults, ...scenario };
  await database.query(`INSERT INTO rx_team.teams(team_id, name) VALUES ($1, $2)`, [teamId, '资产工作台']);
  await database.query(`INSERT INTO admin_private.workspaces(team_id, app_id, name) VALUES ($1, 'assets', $2)`, [
    teamId,
    '资产工作台'
  ]);
  await insertMember(adminId, 'admin@example.test', rolePresets.admin, true);
  if (inviter !== null) await insertMember(inviterId, 'inviter@example.test', inviter, true);
  else await insertMember(inviterId, 'inviter@example.test', [], false);
  if (member) await insertMember(invitee.id, invitee.email, member, true);
  await database.query(
    `INSERT INTO rx_team.invitations(team_id, id, email, permissions, inviter_id, token_hash, version, expires_at, state)
     VALUES ($1, 'invite', $2, $3, $4, $5, 1, $6, $7)`,
    [teamId, invitee.email, permissions, inviterId, digest, expiresAt, state]
  );
  return 'invite';
}
/** 以某个登录用户的身份调用预览（`uid` 为 null 即未登录）。 */
async function preview(uid: string | null, id = 'invite', hash = digest, team = teamId) {
  await database.query(`SELECT set_config('test.uid', $1, false)`, [uid ?? '']);
  const { rows } = await database.query<{ result: unknown }>(
    `SELECT public.admin_invitation_preview($1, $2, $3) AS result`,
    [team, id, hash]
  );
  return rows[0].result;
}
/** 以同一个受邀人调用平台自己的预览（收令牌），只取状态。 */
async function platformStatus(id: string, token = secret): Promise<string | null> {
  await database.query(`SELECT set_config('test.uid', $1, false)`, [invitee.id]);
  const { rows } = await database.query<{ status: string | null }>(
    `SELECT public.rx_team_invitation_preview($1, $2, $3) ->> 'status' AS status`,
    [teamId, id, token]
  );
  return rows[0].status;
}
const caller = async (confirmed = true, email = invitee.email) => {
  await database.query(
    `INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET email = $2, email_confirmed_at = $3`,
    [invitee.id, email, confirmed ? new Date() : null]
  );
};

describe('迁移本身', () => {
  it('通知表变更请求列可空、有类别与详情两列且旧行取默认类别（邀请状态约束自 ADMIN-US-290 阶段 M 起由平台的团队 SQL 03 建）', async () => {
    await database.exec(`INSERT INTO admin_private.workspaces(team_id, app_id, name) VALUES ('t0', 'assets', 'w')`);
    await database.exec(`INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, read, at)
      VALUES ('t0', 'assets', 'n1', 'u', 'pr', false, 1)`);
    const { rows } = await database.query<{ kind: string; details: unknown }>(
      `SELECT kind, details FROM admin_private.notifications WHERE id = 'n1'`
    );
    expect(rows).toEqual([{ kind: 'change-request', details: {} }]);
    // 没有变更请求的通知只能是别的类别；变更请求类的通知仍必须带变更请求
    await database.exec(`INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, read, at, kind, details)
      VALUES ('t0', 'assets', 'n2', 'u', NULL, false, 1, 'invite-declined', '{"invitationId": "i"}')`);
    await expect(
      database.exec(`INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, read, at)
        VALUES ('t0', 'assets', 'n3', 'u', NULL, false, 1)`)
    ).rejects.toThrow();
  });

  it('两个预览都只授给登录用户：匿名角色与公共角色没有执行权', async () => {
    for (const name of ['admin_invitation_preview', 'rx_team_invitation_preview']) {
      const { rows } = await database.query<{ anon: boolean; authenticated: boolean; public: boolean }>(
        `SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated,
                has_function_privilege('public', $1, 'EXECUTE') AS public`,
        [`public.${name}(text, text, text)`]
      );
      expect(rows[0], name).toEqual({ anon: false, authenticated: true, public: false });
    }
  });
});

describe('身份不满足一律返回空，不区分原因（AC#7、AC#17）', () => {
  it('未登录、令牌摘要不对、邮箱不匹配、邮箱未验证、邀请不存在、工作区不存在', async () => {
    const id = await seed({ state: 'pending' });
    await caller();
    expect(await preview(invitee.id, id)).toMatchObject({ status: 'joinable' });
    expect(await preview(null, id)).toBeNull();
    expect(await preview(invitee.id, id, 'e'.repeat(64))).toBeNull();
    expect(await preview(invitee.id, 'other')).toBeNull();
    expect(await preview(invitee.id, id, digest, 'no-such-team')).toBeNull();
    // 别的账号（邮箱不匹配）
    await database.query(
      `INSERT INTO auth.users(id, email, email_confirmed_at) VALUES ($1, 'other@example.test', now())`,
      [strangerId]
    );
    expect(await preview(strangerId, id)).toBeNull();
    // 邮箱未验证、邮箱大小写不同但验证过
    await caller(false);
    expect(await preview(invitee.id, id)).toBeNull();
    await caller(true, ' Invitee@Example.TEST ');
    expect(await preview(invitee.id, id)).toMatchObject({ status: 'joinable' });
    await caller();
  });
});

describe('宿主应用不放行的账号（ADMIN-US-291）', () => {
  it('不论邀请处于什么状态、是不是成员，两个预览一律返回空，与不能用的链接一样；放行之后照常；准入按团队问，不看准入的团队照常', async () => {
    const admitted = (value: boolean) =>
      database.query("SELECT set_config('test.admitted', $1, false)", [value ? 'true' : 'false']);
    await caller();
    const cases: [Scenario, string][] = [
      [{ state: 'pending' }, 'joinable'],
      [{ state: 'declined' }, 'declined'],
      [{ state: 'pending', member: rolePresets.editor }, 'member']
    ];
    for (const [scenario, status] of cases) {
      const id = await seed(scenario);
      await admitted(false);
      expect(await preview(invitee.id, id), status).toBeNull();
      expect(await platformStatus(id), status).toBeNull();
      await database.query("SELECT set_config('test.unasked_team', $1, false)", [teamId]);
      expect(await preview(invitee.id, id)).toMatchObject({ status });
      expect(await platformStatus(id)).toBe(status);
      await database.query("SELECT set_config('test.unasked_team', '', false)");
      await admitted(true);
      expect(await preview(invitee.id, id)).toMatchObject({ status });
      expect(await platformStatus(id)).toBe(status);
      expect(await platformStatus(id, 'other')).toBeNull();
    }
  });
});

describe('身份满足之后：可加入与已是成员有内容，其余只有状态（AC#2、AC#4、AC#6、AC#8、AC#12、AC#14）', () => {
  it('可加入：工作台名、邀请人邮箱、权限集合与有效期，没有归档状态等其他字段', async () => {
    const id = await seed({ state: 'pending', permissions: rolePresets.editor });
    await caller();
    const result = (await preview(invitee.id, id)) as Record<string, unknown>;
    expect(result).toEqual({
      status: 'joinable',
      workbench: '资产工作台',
      inviter: 'inviter@example.test',
      permissions: rolePresets.editor,
      expiresAt: defaults.expiresAt
    });
  });

  it('已是成员：状态 member，带他当前的权限与邀请的权限；无论邀请本身处于什么状态', async () => {
    for (const state of ['pending', 'accepted', 'revoked', 'declined'] as const) {
      const id = await seed({ state, permissions: rolePresets.merger, member: rolePresets.editor });
      await caller();
      expect(await preview(invitee.id, id), state).toEqual({
        status: 'member',
        workbench: '资产工作台',
        currentPermissions: rolePresets.editor,
        permissions: rolePresets.merger
      });
    }
  });

  it('只有状态、不带工作台名、邀请人与角色：已过期、已拒绝、已撤销、邀请人失权、已被使用的前成员', async () => {
    const cases: [string, Scenario, string][] = [
      ['已过期', { state: 'pending', expiresAt: now - 1000 }, 'expired'],
      ['已拒绝', { state: 'declined' }, 'declined'],
      ['已撤销', { state: 'revoked' }, 'voided'],
      ['已被使用而调用者已不是成员', { state: 'accepted' }, 'voided'],
      ['邀请人被移出', { state: 'pending', inviter: null }, 'voided'],
      ['邀请人只剩编辑权（没有成员管理权）', { state: 'pending', inviter: rolePresets.editor }, 'voided'],
      [
        '邀请人仍有成员管理权，但失去了合并者角色里的合并权',
        { state: 'pending', inviter: ['read', 'edit', 'comment', 'review', 'manage'] },
        'voided'
      ],
      ['已撤销且已过期仍是失效', { state: 'revoked', expiresAt: now - 1000 }, 'voided'],
      ['已拒绝且已过期仍是已拒绝', { state: 'declined', expiresAt: now - 1000 }, 'declined'],
      ['已过期时不看邀请人（不透露邀请人失权）', { state: 'pending', expiresAt: now - 1000, inviter: null }, 'expired']
    ];
    await caller();
    for (const [label, scenario, status] of cases) {
      const id = await seed(scenario);
      expect(await preview(invitee.id, id), label).toEqual({ status });
    }
  });
});
