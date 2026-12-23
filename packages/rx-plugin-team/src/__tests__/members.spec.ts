import { TeamCommandError, TeamMembersClient } from '../members.js';
import { FakeSupabase } from './fake-supabase.js';

function client() {
  const supabase = new FakeSupabase();
  return { supabase, members: new TeamMembersClient(supabase.client) };
}

describe('TeamMembersClient：调用参考 SQL 的定义者函数', () => {
  it('列成员：行改成驼峰', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: [{ user_id: 'u1', email: 'a@x.test', permissions: ['read', 'manage'], generation: 2 }],
      error: null
    };
    expect(await members.list('acme')).toEqual([
      { userId: 'u1', email: 'a@x.test', permissions: ['read', 'manage'], generation: 2 }
    ]);
    expect(supabase.calls).toEqual([{ fn: 'rx_team_members', args: { p_team_id: 'acme' } }]);
  });

  it('US-341 列邀请：调 rx_team_invitations，行改成驼峰，状态原样交出（含服务端算出的已过期）', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: [
        {
          invitation_id: 'i1',
          email: 'x@a.test',
          permissions: ['read', 'edit', 'comment'],
          state: 'expired',
          inviter_id: 'u1',
          expires_at: 10,
          version: 2,
          accepted_by: null
        },
        {
          invitation_id: 'i2',
          email: 'y@a.test',
          permissions: ['read'],
          state: 'accepted',
          inviter_id: 'u1',
          expires_at: 20,
          version: 1,
          accepted_by: 'u9'
        }
      ],
      error: null
    };
    expect(await members.listInvitations('acme')).toEqual([
      {
        id: 'i1',
        email: 'x@a.test',
        permissions: ['read', 'edit', 'comment'],
        state: 'expired',
        inviterId: 'u1',
        expiresAt: 10,
        version: 2,
        acceptedBy: null
      },
      {
        id: 'i2',
        email: 'y@a.test',
        permissions: ['read'],
        state: 'accepted',
        inviterId: 'u1',
        expiresAt: 20,
        version: 1,
        acceptedBy: 'u9'
      }
    ]);
    expect(supabase.calls).toEqual([{ fn: 'rx_team_invitations', args: { p_team_id: 'acme' } }]);
  });

  it('US-341 列邀请被拒（服务端未部署等）：同样换成 TeamCommandError', async () => {
    const { supabase, members } = client();
    supabase.next = { data: null, error: { message: 'Could not find the function public.rx_team_invitations' } };
    await expect(members.listInvitations('acme')).rejects.toMatchObject({
      code: 'unknown',
      detail: 'Could not find the function public.rx_team_invitations'
    });
  });

  it('改权限、退出、邀请、撤销、预览、接受、拒绝：函数名与参数', async () => {
    const { supabase, members } = client();
    supabase.next = { data: { ok: true }, error: null };
    await members.setPermissions('acme', 'u2', ['read', 'edit'], 3);
    await members.leave('acme');
    await members.invite('acme', { id: 'i1', email: 'x@a.test', permissions: ['read'], expiresAt: 10 });
    await members.invite('acme', {
      id: 'i1',
      email: 'x@a.test',
      permissions: ['read'],
      expiresAt: 10,
      expectedVersion: 1
    });
    await members.revokeInvitation('acme', 'i1', 2);
    await members.previewInvitation('acme', 'i1', 'token');
    await members.acceptInvitation('acme', 'i1', 'token');
    await members.declineInvitation('acme', 'i1', 'token');
    expect(supabase.calls).toEqual([
      {
        fn: 'rx_team_set_permissions',
        args: { p_team_id: 'acme', p_user_id: 'u2', p_permissions: ['read', 'edit'], p_expected_generation: 3 }
      },
      { fn: 'rx_team_leave', args: { p_team_id: 'acme' } },
      {
        fn: 'rx_team_invite',
        args: {
          p_team_id: 'acme',
          p_invitation_id: 'i1',
          p_email: 'x@a.test',
          p_permissions: ['read'],
          p_expires_at: 10,
          p_expected_version: 0
        }
      },
      {
        fn: 'rx_team_invite',
        args: {
          p_team_id: 'acme',
          p_invitation_id: 'i1',
          p_email: 'x@a.test',
          p_permissions: ['read'],
          p_expires_at: 10,
          p_expected_version: 1
        }
      },
      { fn: 'rx_team_invitation_revoke', args: { p_team_id: 'acme', p_invitation_id: 'i1', p_expected_version: 2 } },
      { fn: 'rx_team_invitation_preview', args: { p_team_id: 'acme', p_invitation_id: 'i1', p_token: 'token' } },
      { fn: 'rx_team_invitation_accept', args: { p_team_id: 'acme', p_invitation_id: 'i1', p_token: 'token' } },
      { fn: 'rx_team_invitation_decline', args: { p_team_id: 'acme', p_invitation_id: 'i1', p_token: 'token' } }
    ]);
  });

  it('服务端的异常消息是错误码：换成 TeamCommandError，细节取 details', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: null,
      error: { message: 'state', details: 'the team needs at least one member holding manage' }
    };
    const error = await members.leave('acme').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TeamCommandError);
    expect(error).toMatchObject({ code: 'state', detail: 'the team needs at least one member holding manage' });
    expect(String(error)).toContain('state: the team needs');
  });

  it('ADMIN-US-290 M10：已知的错误码带上 HTTP 状态与 SQLSTATE', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: null,
      error: { message: 'state', details: 'the last member holding manage cannot leave', code: '22023' },
      status: 400
    };
    await expect(members.leave('acme')).rejects.toMatchObject({
      code: 'state',
      detail: 'the last member holding manage cannot leave',
      status: 400,
      sqlState: '22023'
    });
  });

  it('ADMIN-US-290 M10：没有收到响应（网络中断）时 status 为 0、sqlState 为空串，原始消息在 detail', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: null,
      error: { message: 'TypeError: fetch failed', details: 'TypeError: fetch failed', code: '' },
      status: 0
    };
    await expect(members.leave('acme')).rejects.toMatchObject({
      code: 'unknown',
      detail: 'TypeError: fetch failed',
      status: 0,
      sqlState: ''
    });
  });

  it('ADMIN-US-290 M10：函数的执行权被收回（permission denied）是 unknown，SQLSTATE 42501 照样交出', async () => {
    const { supabase, members } = client();
    supabase.next = {
      data: null,
      error: { message: 'permission denied for function rx_team_leave', details: null, code: '42501' },
      status: 401
    };
    await expect(members.leave('acme')).rejects.toMatchObject({
      code: 'unknown',
      detail: 'permission denied for function rx_team_leave',
      status: 401,
      sqlState: '42501'
    });
  });

  it('没有细节的错误码、认不出的错误（网络、没部署参考 SQL）', async () => {
    const { supabase, members } = client();
    supabase.next = { data: null, error: { message: 'forbidden' } };
    await expect(members.leave('acme')).rejects.toMatchObject({ code: 'forbidden', detail: '', message: 'forbidden' });
    supabase.next = { data: null, error: { message: 'Could not find the function public.rx_team_leave' } };
    await expect(members.leave('acme')).rejects.toMatchObject({
      code: 'unknown',
      detail: 'Could not find the function public.rx_team_leave'
    });
  });
});
