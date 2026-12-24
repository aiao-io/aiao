import { mailboxOf } from '@aiao/supabase-dev';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ownerEmail } from '../../deploy/scripts/lib/paths.mjs';
import {
  allPermissions,
  developmentAccounts,
  ensureAuthUsers,
  ensureMemberships,
  memberAccounts,
  ownerAccount,
  rolePresets,
  sqlTeamMembers
} from './accounts.mjs';

const product = path.resolve(import.meta.dirname, '../..');
const supabaseUrl = 'http://127.0.0.1:4500';
const serviceKey = 'service-key-for-test';

describe('测试账号的定义', () => {
  it('管理员就是本地栈的初始管理员，其余账号的收件箱互不相同', () => {
    assert.deepEqual(developmentAccounts, [ownerAccount, ...memberAccounts]);
    assert.equal(ownerAccount.email, ownerEmail);
    assert.deepEqual(ownerAccount.permissions, allPermissions);
    const mailboxes = developmentAccounts.map(account => mailboxOf(account.email));
    assert.equal(new Set(mailboxes).size, mailboxes.length);
  });

  it('权限表与协作包的权限一致，每个账号都有查看权限', async () => {
    const model = await readFile(path.join(product, '../packages/rx-collaboration/src/model.ts'), 'utf8');
    const declared = /export const permissions = \[([^\]]+)\] as const;/.exec(model)?.[1];
    assert.deepEqual(
      allPermissions,
      [...declared.matchAll(/'(\w+)'/g)].map(match => match[1])
    );
    for (const account of developmentAccounts) {
      assert.ok(account.permissions.includes('read'), account.email);
      assert.ok(
        account.permissions.every(permission => allPermissions.includes(permission)),
        account.email
      );
    }
  });

  it('覆盖发起、审核、合并与只读几种协作角色', () => {
    const holders = permission =>
      developmentAccounts.filter(account => account.permissions.includes(permission)).map(account => account.key);
    assert.deepEqual(holders('edit'), ['owner', 'merger', 'editor']);
    assert.deepEqual(holders('review'), ['owner', 'merger', 'reviewer']);
    assert.deepEqual(holders('merge'), ['owner', 'merger']);
    assert.deepEqual(
      developmentAccounts.filter(account => account.permissions.length === 1).map(account => account.key),
      ['viewer']
    );
  });

  it('五个角色预设与计划「角色与显隐」一致，每个账号的权限都取自其中一个预设（ADMIN-US-225）', () => {
    assert.deepEqual(rolePresets, {
      admin: allPermissions,
      merger: ['read', 'edit', 'comment', 'review', 'merge'],
      editor: ['read', 'edit', 'comment'],
      reviewer: ['read', 'comment', 'review'],
      viewer: ['read']
    });
    assert.deepEqual(
      developmentAccounts.map(account => [account.key, account.role]),
      [
        ['owner', '管理员'],
        ['merger', '合并者'],
        ['editor', '编辑者'],
        ['reviewer', '审核者'],
        ['viewer', '只读成员']
      ]
    );
    assert.deepEqual(ownerAccount.permissions, rolePresets.admin);
    for (const account of memberAccounts) assert.deepEqual(account.permissions, rolePresets[account.key], account.key);
  });
});

/** Auth 管理接口的替身：按方法与路径应答，记下每个请求。 */
function authAdmin(users, { failCreate = false } = {}) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const target = new URL(url);
    requests.push({ method, path: `${target.pathname}${target.search}`, headers: init.headers, body: init.body });
    if (method === 'GET') return Response.json({ users });
    if (method === 'PUT') return Response.json({ id: target.pathname.split('/').at(-1) });
    if (failCreate) return Response.json({ msg: 'boom' }, { status: 500 });
    return Response.json({ id: `id-${JSON.parse(init.body).email}` });
  };
  return { fetch, requests };
}

describe('在 Auth 里准备测试账号', () => {
  it('已有账号保留 ID、重新确认邮箱；缺的账号新建并确认邮箱', async () => {
    const { fetch, requests } = authAdmin([{ id: 'existing-owner', email: ownerEmail }]);
    const ids = await ensureAuthUsers([ownerEmail, 'editor@admin-template.local'], { supabaseUrl, serviceKey, fetch });
    assert.deepEqual(
      [...ids],
      [
        [ownerEmail, 'existing-owner'],
        ['editor@admin-template.local', 'id-editor@admin-template.local']
      ]
    );
    assert.deepEqual(
      requests.map(({ method, path: target }) => `${method} ${target}`),
      ['GET /auth/v1/admin/users?per_page=1000', 'PUT /auth/v1/admin/users/existing-owner', 'POST /auth/v1/admin/users']
    );
    assert.deepEqual(JSON.parse(requests[1].body), { email_confirm: true });
    assert.deepEqual(JSON.parse(requests[2].body), { email: 'editor@admin-template.local', email_confirm: true });
    for (const request of requests) {
      assert.equal(request.headers.apikey, serviceKey);
      assert.equal(request.headers.authorization, `Bearer ${serviceKey}`);
    }
  });

  it('管理接口出错时报出方法、路径与状态码', async () => {
    const { fetch } = authAdmin([], { failCreate: true });
    await assert.rejects(
      ensureAuthUsers(['editor@admin-template.local'], { supabaseUrl, serviceKey, fetch }),
      /POST \/auth\/v1\/admin\/users.*500/
    );
  });
});

describe('让测试账号成为团队成员', () => {
  const workspace = { teamId: 'admin-template-local', appId: 'assets' };
  const owner = { id: 'owner-id', email: ownerEmail, verified: true };
  const members = [
    { id: 'editor-id', email: 'editor@admin-template.local', permissions: ['read', 'edit', 'comment'] },
    { id: 'viewer-id', email: 'viewer@admin-template.local', permissions: ['read'] }
  ];
  /** 平台成员与邀请 RPC 的替身：邀请返回服务端令牌（每次不同），记下每一次调用。 */
  const recorder = () => {
    const calls = [];
    let issued = 0;
    return {
      calls,
      invite: async (actor, teamId, invitation) => {
        calls.push(['invite', actor, teamId, invitation]);
        return { token: `server-token-${++issued}` };
      },
      accept: async (actor, teamId, id, token) => void calls.push(['accept', actor, teamId, id, token])
    };
  };

  it('不是有效成员的账号：管理员经平台的邀请 RPC 发邀请（七天之内过期），账号本人带服务端令牌接受，与页面走同一条写路径（ADMIN-US-290 阶段 M）', async () => {
    const teamMembers = recorder();
    const started = Date.now();
    const added = await ensureMemberships({ teamMembers, workspace, owner, members, activeMembers: new Set() });
    assert.deepEqual(added, ['editor@admin-template.local', 'viewer@admin-template.local']);
    assert.equal(teamMembers.calls.length, 4);
    const [[, inviter, teamId, invite], [, invitee, acceptedTeam, acceptedId, token]] = teamMembers.calls;
    assert.deepEqual([inviter, teamId], [owner, workspace.teamId]);
    assert.equal(invite.email, 'editor@admin-template.local');
    assert.deepEqual(invite.permissions, ['read', 'edit', 'comment']);
    assert.equal(invite.expectedVersion, 0);
    assert.ok(invite.expiresAt > started && invite.expiresAt <= started + 7 * 86_400_000);
    assert.deepEqual(invitee, { id: 'editor-id', email: 'editor@admin-template.local' });
    assert.deepEqual([acceptedTeam, acceptedId, token], [workspace.teamId, invite.id, 'server-token-1']);
    assert.notEqual(teamMembers.calls[2][3].id, invite.id);
    assert.equal(teamMembers.calls[3][4], 'server-token-2');
  });

  it('已是有效成员的账号保持原样（包括在页面上改过的权限）', async () => {
    const teamMembers = recorder();
    const added = await ensureMemberships({
      teamMembers,
      workspace,
      owner,
      members,
      activeMembers: new Set(['editor-id', 'viewer-id'])
    });
    assert.deepEqual(added, []);
    assert.equal(teamMembers.calls.length, 0);
  });
});

describe('经迁移所有者的连接以账号本人的身份调平台的成员与邀请 RPC（sqlTeamMembers）', () => {
  /** 假连接池：记下每一条语句，调用函数时给出结果。 */
  const fakePool = ({ fail } = {}) => {
    const statements = [];
    const client = {
      released: 0,
      query: async (sql, values) => {
        statements.push({ sql, values });
        if (fail && sql.startsWith('SELECT public.')) throw Object.assign(new Error('forbidden'), { code: 'P0001' });
        if (sql.startsWith('SELECT public.rx_team_invite')) return { rows: [{ result: { token: 'f'.repeat(64) } }] };
        if (sql.startsWith('SELECT public.')) return { rows: [{ result: { teamId: 't', userId: 'u' } }] };
        return { rows: [] };
      },
      release: () => void client.released++
    };
    return { statements, client, pool: { connect: async () => client } };
  };

  it('邀请：一个事务里切到 authenticated、写入本人的 JWT 声明，按参数名调 rx_team_invite，提交后交回服务端令牌', async () => {
    const { statements, client, pool } = fakePool();
    const issued = await sqlTeamMembers(pool).invite({ id: 'owner-id', email: ownerEmail }, 'team', {
      id: 'invite-1',
      email: 'editor@admin-template.local',
      permissions: ['read', 'edit', 'comment'],
      expiresAt: 1,
      expectedVersion: 0
    });
    assert.deepEqual(issued, { token: 'f'.repeat(64) });
    assert.deepEqual(
      statements.map(({ sql }) => sql),
      [
        'BEGIN',
        'SET LOCAL ROLE authenticated',
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        'SELECT public.rx_team_invite(p_team_id => $1, p_invitation_id => $2, p_email => $3, p_permissions => $4, p_expires_at => $5, p_expected_version => $6) AS result',
        'COMMIT'
      ]
    );
    assert.deepEqual(JSON.parse(statements[2].values[0]), {
      sub: 'owner-id',
      role: 'authenticated',
      aud: 'authenticated'
    });
    assert.equal(statements[2].values[1], 'owner-id');
    assert.deepEqual(statements[3].values, [
      'team',
      'invite-1',
      'editor@admin-template.local',
      ['read', 'edit', 'comment'],
      1,
      0
    ]);
    assert.equal(client.released, 1);
  });

  it('调整权限：调 rx_team_set_permissions，交回平台的结果（基准脚本测调整权限用它）', async () => {
    const { statements, pool } = fakePool();
    const result = await sqlTeamMembers(pool).setPermissions(
      { id: 'owner-id', email: ownerEmail },
      'team',
      'editor-id',
      ['read'],
      3
    );
    assert.deepEqual(result, { teamId: 't', userId: 'u' });
    assert.equal(
      statements[3].sql,
      'SELECT public.rx_team_set_permissions(p_team_id => $1, p_user_id => $2, p_permissions => $3, p_expected_generation => $4) AS result'
    );
    assert.deepEqual(statements[3].values, ['team', 'editor-id', ['read'], 3]);
  });

  it('接受：调 rx_team_invitation_accept；失败时回滚、原样抛出数据库的错误，连接照样归还', async () => {
    const ok = fakePool();
    await sqlTeamMembers(ok.pool).accept(
      { id: 'editor-id', email: 'editor@admin-template.local' },
      'team',
      'invite-1',
      'tok'
    );
    assert.equal(
      ok.statements[3].sql,
      'SELECT public.rx_team_invitation_accept(p_team_id => $1, p_invitation_id => $2, p_token => $3) AS result'
    );
    assert.deepEqual(ok.statements[3].values, ['team', 'invite-1', 'tok']);
    const failing = fakePool({ fail: true });
    await assert.rejects(
      sqlTeamMembers(failing.pool).accept({ id: 'editor-id', email: 'e' }, 'team', 'invite-1', 'tok'),
      error => error.code === 'P0001' && error.message === 'forbidden'
    );
    assert.equal(failing.statements.at(-1).sql, 'ROLLBACK');
    assert.equal(failing.client.released, 1);
  });
});
