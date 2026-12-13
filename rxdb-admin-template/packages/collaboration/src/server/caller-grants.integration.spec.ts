import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { permissions, teamAccessScope, type Command, type Identity, type Member, type Permission } from '../model.js';
import { roleOf } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { authorize } from './access.js';
import { applyMigrations } from './migrate.js';
import { emptyState } from './pg-workspace.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * ADMIN-US-224 AC#7：团队库的授权快照来源 `public.rxdb_caller_grants()` 与领域引擎的 `authorize()` 同口径。
 *
 * 平台的 Supabase 适配器在团队库连接、刷新时读这个函数（平台 US-029），本机写判定与三端显隐都按它；服务端命令按 `authorize()` 裁决。
 * 两边读同一份成员数据（`admin_private.memberships` 与 `auth.users` 的邮箱验证），对六项权限逐项比对：同一个人在同一个团队应用上，
 * 函数交出的权限里有它 ⇔ `authorize()` 放行。身份按 PostgREST 的做法注入（同 `read-projections.integration.spec.ts`）。
 */
const run = promisify(execFile);
const container = `admin-caller-grants-${randomUUID()}`;
let pool: pg.Pool;
let repository: CollaborationRepository;
let started = false;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('grants-admin');
const editor = person('grants-editor');
const reviewer = person('grants-reviewer');
const reader = person('grants-reader');
const revoked = person('grants-revoked');
const noRead = person('grants-no-read');
const unverified = person('grants-unverified');
const outsider = person('grants-outsider');
const people = [admin, editor, reviewer, reader, revoked, noRead, unverified, outsider];

const teamId = randomUUID();
const own = { teamId, appId: 'assets' };
const otherApp = { teamId, appId: 'other-app' };
const workspaces = [own, otherApp];

const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (actor: Identity, data: Record<string, unknown>, workspace = own) =>
  repository.operation(actor, workspace.teamId, workspace.appId, command(data));

/** 以 PostgREST 的方式在一个只读事务里扮演某个登录用户（同 read-projections.integration.spec.ts 的 `as`） */
async function as<T>(who: Identity | 'anon', work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (who === 'anon') await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
    }
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** 调用者经 `rxdb_caller_grants()` 拿到的授权 */
const grantsOf = (who: Identity) =>
  as(who, async client => {
    const { rows } = await client.query<{ scope: string; permissions: string[] }>(
      'SELECT scope, permissions FROM public.rxdb_caller_grants()'
    );
    return rows;
  });

/** 引擎看到的身份：`verified` 取自 `auth.users.email_confirmed_at`，与 GoTrue 交给命令入口的一致 */
async function identityOf(who: Identity): Promise<Identity> {
  const { rows } = await pool.query<{ verified: boolean }>(
    'SELECT email_confirmed_at IS NOT NULL AS verified FROM auth.users WHERE id = $1',
    [who.id]
  );
  return { ...who, verified: rows[0]?.verified === true };
}

/** 引擎读到的成员：与命令事务里装载的同一张表 */
async function membersOf(workspace: { teamId: string; appId: string }): Promise<Record<string, Member>> {
  const { rows } = await pool.query<{
    user_id: string;
    email: string;
    permissions: Permission[];
    generation: number;
    active: boolean;
  }>(
    'SELECT user_id, email, permissions, generation, active FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2',
    [workspace.teamId, workspace.appId]
  );
  return Object.fromEntries(
    rows.map(row => [
      row.user_id,
      {
        id: row.user_id,
        email: row.email,
        permissions: row.permissions,
        generation: row.generation,
        active: row.active
      }
    ])
  );
}

const engineAllows = (members: Record<string, Member>, workspace: { teamId: string; appId: string }) => {
  const state = { ...emptyState(workspace.teamId, workspace.appId), members };
  return (who: Identity, permission: Permission): boolean => {
    try {
      authorize(state, who, permission);
      return true;
    } catch {
      return false;
    }
  };
};

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split(':').at(-1)),
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000
  };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 4 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
    // GoTrue 维护的邮箱验证列：裸镜像的 auth.users 没有它，这里按 GoTrue 的口径补上并登记每个人
    await superuser.query('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz');
    for (const who of people) {
      await superuser.query('INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, $3)', [
        who.id,
        who.email,
        who === unverified ? null : new Date()
      ]);
    }
  } finally {
    await superuser.end();
  }
  await applyMigrations(pool);
  repository = new CollaborationRepository(pool);
  for (const workspace of workspaces) {
    await repository.initialize({
      ...workspace,
      name: workspace.appId,
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
  }
  // 邀请只接受五个预设角色（ADMIN-US-245）：矩阵里不是预设的权限组合，先以只读成员加入，再由管理员用成员命令改成所需的权限
  // （改完成员的代数是 2）
  const join = async (who: Identity, granted: string[], workspace = own) => {
    const id = randomUUID();
    const custom = roleOf(granted as Permission[]) === 'custom';
    await op(
      admin,
      {
        type: 'invite',
        id,
        email: who.email,
        permissions: custom ? ['read'] : granted,
        tokenHash: `token-hash-${id}`,
        expiresAt: Date.now() + 3600000,
        expectedVersion: 0
      },
      workspace
    );
    await op(who, { type: 'accept_invite', id, tokenHash: `token-hash-${id}` }, workspace);
    if (custom)
      await op(
        admin,
        { type: 'member', userId: who.id, permissions: granted, active: true, expectedGeneration: 1 },
        workspace
      );
  };
  await join(editor, ['read', 'edit']);
  await join(reviewer, ['read', 'comment', 'review']);
  await join(reader, ['read']);
  await join(revoked, ['read', 'edit']);
  await join(noRead, ['read', 'edit']);
  await join(unverified, ['read', 'edit']);
  // 另一个应用里编辑者只能看：同一个团队、不同应用是两个作用域
  await join(editor, ['read'], otherApp);
  await op(admin, {
    type: 'member',
    userId: revoked.id,
    permissions: ['read', 'edit'],
    active: false,
    expectedGeneration: 2
  });
  // 只有 edit、没有 read 的成员行：引擎与授权函数都不放行（can_read 为假）
  await pool.query(
    "UPDATE admin_private.memberships SET permissions = ARRAY['edit'] WHERE team_id = $1 AND app_id = $2 AND user_id = $3",
    [own.teamId, own.appId, noRead.id]
  );
}, 90000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['stop', container]);
});

describe('rxdb_caller_grants() 与 authorize() 同口径（ADMIN-US-224 AC#7）', () => {
  it('每个人、每个团队应用、六项权限逐项比对：函数交出的权限里有它 ⇔ authorize() 放行', async () => {
    const mismatches: string[] = [];
    let granted = 0;
    for (const workspace of workspaces) {
      const allows = engineAllows(await membersOf(workspace), workspace);
      const scope = teamAccessScope(workspace);
      for (const who of people) {
        const rows = await grantsOf(who);
        const identity = await identityOf(who);
        for (const permission of permissions) {
          const sql = rows.some(row => row.scope === scope && row.permissions.includes(permission));
          if (sql) granted++;
          if (sql !== allows(identity, permission)) {
            mismatches.push(`${who.email} ${workspace.appId} ${permission}: sql=${sql}`);
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
    // 矩阵不是空的：管理员在两个应用上各六项、编辑者 read+edit 与另一个应用的 read、审核者三项、只读者一项
    expect(granted).toBe(6 + 6 + 2 + 1 + 3 + 1);
  });

  it('作用域键是团队库的库级作用域；只交出调用者自己的成员行，被撤、没有 read、邮箱未验证与非成员都没有', async () => {
    expect(await grantsOf(editor)).toEqual([
      { scope: teamAccessScope(own), permissions: ['read', 'edit'] },
      { scope: teamAccessScope(otherApp), permissions: ['read'] }
    ]);
    for (const who of [revoked, noRead, unverified, outsider]) {
      expect(await grantsOf(who), who.email).toEqual([]);
    }
  });

  it('未登录（anon）调用被拒：函数只授给 authenticated', async () => {
    const error = await as('anon', client => client.query('SELECT * FROM public.rxdb_caller_grants()')).catch(
      (caught: unknown) => caught
    );

    expect(String(error)).toMatch(/permission denied/);
  });
});
