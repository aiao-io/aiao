import { TeamCommandError } from '@aiao/rx-plugin-team';
import { describe, expect, it, vi } from 'vitest';
import { CollaborationError, type Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { retryPolicy } from './api.js';
import { TeamMembers, type TeamMembersApi } from './team-members.js';
import { MemoryTeamMembers } from './team-members.testing.js';

/**
 * 成员与邀请命令的客户端适配层（ADMIN-US-290 阶段 M，构建计划 T11）：离线不发出；平台的错误按 M11 换成协作错误；没有收到响应、网关 503 与
 * 504 按命令入口的 `retryPolicy` 用同样的参数自动重发（最多 4 次）；单次等待超时按没有收到响应处理。
 */
const failing = (status: number, sqlState = '', code: TeamCommandError['code'] = 'unknown', detail = '') =>
  new TeamCommandError(code, detail, status, sqlState);

/** 每个方法都是 `vi.fn` 的平台客户端替身。 */
function api(overrides: Partial<Record<keyof TeamMembersApi, (...args: never[]) => Promise<unknown>>> = {}) {
  const fake = {
    invite: vi.fn(async () => ({ invitationId: 'inv', version: 1, token: 'a'.repeat(64) })),
    revokeInvitation: vi.fn(async () => ({ version: 2 })),
    acceptInvitation: vi.fn(async () => ({ teamId: 'team', userId: 'user' })),
    declineInvitation: vi.fn(async () => ({ invitationId: 'inv' })),
    setPermissions: vi.fn(async () => ({ generation: 2, previousPermissions: ['read' as const] })),
    leave: vi.fn(async () => ({ generation: 3 })),
    ...overrides
  };
  return fake as unknown as { [K in keyof TeamMembersApi]: ReturnType<typeof vi.fn> & TeamMembersApi[K] };
}
function members(client: TeamMembersApi, online = true, timeoutMs?: number) {
  const waits: number[] = [];
  const adapter = new TeamMembers({
    api: () => client,
    online: () => online,
    wait: async ms => {
      waits.push(ms);
    },
    timeoutMs
  });
  return { adapter, waits };
}
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (error: unknown) => (error instanceof CollaborationError ? error.code : `unexpected: ${String(error)}`)
  );

describe('成员与邀请命令的适配层（ADMIN-US-290 阶段 M，T11）', () => {
  it('六个动作原样交给平台客户端，成功时交回平台的结果（邀请带服务端生成的令牌）', async () => {
    const client = api();
    const { adapter } = members(client);
    await expect(
      adapter.invite('team', {
        id: 'inv',
        email: 'a@example.test',
        permissions: ['read'],
        expiresAt: 1,
        expectedVersion: 0
      })
    ).resolves.toEqual({ invitationId: 'inv', version: 1, token: 'a'.repeat(64) });
    await adapter.revokeInvitation('team', 'inv', 1);
    await adapter.acceptInvitation('team', 'inv', 'token');
    await adapter.declineInvitation('team', 'inv', 'token');
    await adapter.setPermissions('team', 'user', ['read', 'edit'], 4);
    await adapter.leave('team');
    expect(client.invite).toHaveBeenCalledWith('team', {
      id: 'inv',
      email: 'a@example.test',
      permissions: ['read'],
      expiresAt: 1,
      expectedVersion: 0
    });
    expect(client.revokeInvitation).toHaveBeenCalledWith('team', 'inv', 1);
    expect(client.acceptInvitation).toHaveBeenCalledWith('team', 'inv', 'token');
    expect(client.declineInvitation).toHaveBeenCalledWith('team', 'inv', 'token');
    expect(client.setPermissions).toHaveBeenCalledWith('team', 'user', ['read', 'edit'], 4);
    expect(client.leave).toHaveBeenCalledWith('team');
  });

  it('离线时不发出：以 offline 拒绝，平台客户端一次都没调用', async () => {
    const client = api();
    const { adapter } = members(client, false);
    expect(await codeOf(adapter.leave('team'))).toBe('offline');
    expect(client.leave).not.toHaveBeenCalled();
  });

  it('网关 503（没有 SQLSTATE）按 retryPolicy 用同样的参数重发 4 次，按 0.5、1、2 秒退避，用尽之后是 unavailable', async () => {
    const setPermissions = vi.fn(async () => {
      throw failing(503);
    });
    const client = api({ setPermissions });
    const { adapter, waits } = members(client);
    expect(await codeOf(adapter.setPermissions('team', 'user', ['read'], 7))).toBe('unavailable');
    expect(setPermissions).toHaveBeenCalledTimes(retryPolicy.attempts);
    expect(new Set(setPermissions.mock.calls.map(call => JSON.stringify(call))).size).toBe(1);
    expect(waits).toEqual([500, 1000, 2000]);
  });

  it('没有收到响应与 504 同样重发；重发途中成功即交回结果', async () => {
    const invite = vi
      .fn()
      .mockRejectedValueOnce(failing(0))
      .mockRejectedValueOnce(failing(504))
      .mockResolvedValueOnce({ invitationId: 'inv', version: 3, token: 'b'.repeat(64) });
    const { adapter, waits } = members(api({ invite }));
    await expect(
      adapter.invite('team', {
        id: 'inv',
        email: 'a@example.test',
        permissions: ['read'],
        expiresAt: 1,
        expectedVersion: 2
      })
    ).resolves.toMatchObject({ version: 3 });
    expect(invite).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([500, 1000]);
  });

  it('函数没有执行权（42501）只发一次，是确定失败的 failed；语句超时（57014）只发一次，是 unavailable；平台拒绝只发一次', async () => {
    const denied = vi.fn(async () => {
      throw failing(403, '42501', 'unknown', 'permission denied for function rx_team_invite');
    });
    expect(
      await codeOf(
        members(api({ invite: denied })).adapter.invite('team', {
          id: 'inv',
          email: 'a@example.test',
          permissions: ['read'],
          expiresAt: 1
        })
      )
    ).toBe('failed');
    expect(denied).toHaveBeenCalledTimes(1);
    const timedOut = vi.fn(async () => {
      throw failing(500, '57014', 'unknown', 'canceling statement due to statement timeout');
    });
    expect(await codeOf(members(api({ leave: timedOut })).adapter.leave('team'))).toBe('unavailable');
    expect(timedOut).toHaveBeenCalledTimes(1);
    const stale = vi.fn(async () => {
      throw failing(400, 'P0001', 'conflict', 'the member changed since it was read');
    });
    expect(await codeOf(members(api({ setPermissions: stale })).adapter.setPermissions('team', 'u', [], 1))).toBe(
      'stale'
    );
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it('单次调用超过时限不再等它：按没有收到响应重发，用尽之后是 unavailable（结果不确定，调用方按读回核对）', async () => {
    vi.useFakeTimers();
    try {
      const leave = vi.fn(() => new Promise<never>(() => undefined));
      const { adapter, waits } = members(api({ leave }), true, 1000);
      const outcome = codeOf(adapter.leave('team'));
      await vi.advanceTimersByTimeAsync(1000 * retryPolicy.attempts);
      expect(await outcome).toBe('unavailable');
      expect(leave).toHaveBeenCalledTimes(retryPolicy.attempts);
      expect(waits).toEqual([500, 1000, 2000]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('经平台成员命令的内存替身走真实规则（ADMIN-US-290 阶段 M）', () => {
  const admin = { id: 'admin', email: 'admin@example.test', verified: true };
  const bob = { id: 'bob', email: 'Bob@Example.test', verified: true };
  function world() {
    const state = {
      teamId: 'team',
      members: { admin: { ...admin, permissions: [...rolePresets.admin], generation: 1, active: true } }
    } as unknown as Workspace;
    let caller = admin;
    const fake = new MemoryTeamMembers(
      state,
      () => caller,
      () => 1000
    );
    const adapter = new TeamMembers({ api: () => fake, online: () => true, wait: async () => undefined });
    return { state, fake, adapter, as: (who: typeof admin) => (caller = who) };
  }

  it('邀请交回平台生成的 64 位十六进制令牌；受邀人用它接受之后成为成员，邮箱存小写；重复接受返回原结果', async () => {
    const { state, fake, adapter, as } = world();
    const issued = await adapter.invite('team', {
      id: 'i',
      email: bob.email,
      permissions: rolePresets.editor,
      expiresAt: 5000,
      expectedVersion: 0
    });
    expect(issued).toMatchObject({ invitationId: 'i', version: 1 });
    expect(issued.token).toMatch(/^[0-9a-f]{64}$/);
    expect(fake.summaries()).toEqual([
      expect.objectContaining({ id: 'i', email: 'bob@example.test', state: 'pending' })
    ]);
    expect(JSON.stringify(fake.summaries())).not.toContain(issued.token);
    as(bob);
    await adapter.acceptInvitation('team', 'i', issued.token);
    await adapter.acceptInvitation('team', 'i', issued.token);
    expect(state.members['bob']).toMatchObject({
      email: 'bob@example.test',
      permissions: rolePresets.editor,
      generation: 1
    });
  });

  it('平台的拒绝经适配层换成协作错误：自定义组合 invalid、已是成员 exists、版本已过期 stale、唯一的管理员降级 state、令牌不对 forbidden', async () => {
    const { adapter, as } = world();
    const invite = (input: Partial<Parameters<TeamMembersApi['invite']>[1]>) =>
      adapter.invite('team', {
        id: 'i',
        email: 'c@example.test',
        permissions: rolePresets.viewer,
        expiresAt: 5000,
        expectedVersion: 0,
        ...input
      });
    expect(await codeOf(invite({ permissions: ['read', 'edit'] }))).toBe('invalid');
    expect(await codeOf(invite({ email: admin.email }))).toBe('exists');
    await invite({});
    expect(await codeOf(invite({}))).toBe('stale');
    expect(await codeOf(adapter.setPermissions('team', 'admin', rolePresets.editor, 1))).toBe('state');
    as({ id: 'c', email: 'c@example.test', verified: true });
    expect(await codeOf(adapter.acceptInvitation('team', 'i', 'wrong'))).toBe('forbidden');
  });
});

describe('适配层自动重发之后收到平台的 conflict：第一次可能已生效，按结果不确定交回（ADMIN-US-290 阶段 M 评审）', () => {
  const admin = { id: 'admin', email: 'admin@example.test', verified: true };
  /** 内存替身前面加一层：前 `lost` 次调用照常在「服务端」生效，应答却丢了（与 postgrest-js 报的状态 0 同形）。 */
  function lossy(fake: MemoryTeamMembers, lost: number, status = 0): TeamMembersApi {
    let remaining = lost;
    const call =
      <A extends unknown[], R>(work: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        const result = await work(...args);
        if (remaining-- > 0) throw failing(status);
        return result;
      };
    return {
      invite: call(fake.invite.bind(fake)),
      revokeInvitation: call(fake.revokeInvitation.bind(fake)),
      acceptInvitation: call(fake.acceptInvitation.bind(fake)),
      declineInvitation: call(fake.declineInvitation.bind(fake)),
      setPermissions: call(fake.setPermissions.bind(fake)),
      leave: call(fake.leave.bind(fake))
    };
  }
  function world(lost: number, status = 0) {
    const state = {
      teamId: 'team',
      members: {
        admin: { ...admin, permissions: [...rolePresets.admin], generation: 1, active: true },
        bob: {
          id: 'bob',
          email: 'bob@example.test',
          verified: true,
          permissions: [...rolePresets.editor],
          generation: 1,
          active: true
        }
      }
    } as unknown as Workspace;
    const fake = new MemoryTeamMembers(
      state,
      () => admin,
      () => 1000
    );
    const adapter = new TeamMembers({
      api: () => lossy(fake, lost, status),
      online: () => true,
      wait: async () => undefined
    });
    return { state, fake, adapter };
  }
  const invitation = {
    id: 'i',
    email: 'c@example.test',
    permissions: rolePresets.viewer,
    expiresAt: 5000,
    expectedVersion: 0
  };

  it('邀请：第一次已存下（版本 1）、应答丢了，重发被版本比较拒绝——交回 unavailable，不是 stale', async () => {
    const { fake, adapter } = world(1);
    expect(await codeOf(adapter.invite('team', invitation))).toBe('unavailable');
    expect(fake.summaries()).toEqual([expect.objectContaining({ id: 'i', version: 1, state: 'pending' })]);
  });

  it('管理员去掉自己的成员管理：第一次已生效、应答丢了，重发时平台先核对操作者已没有管理权回 forbidden——同样交回 unavailable', async () => {
    const { state, fake, adapter } = world(0);
    // 先让 bob 也成为全权管理员，去掉自己的管理权才不撞「最后一名管理员」
    await adapter.setPermissions('team', 'bob', [...rolePresets.admin], 1);
    const lostOnce = new TeamMembers({
      api: () => lossy(fake, 1, 503),
      online: () => true,
      wait: async () => undefined
    });
    expect(await codeOf(lostOnce.setPermissions('team', 'admin', [...rolePresets.merger], 1))).toBe('unavailable');
    expect(state.members['admin']).toEqual(
      expect.objectContaining({ permissions: [...rolePresets.merger], generation: 2 })
    );
  });

  it('撤销：第一次已撤销、应答丢了（网关 504），重发被版本比较拒绝——交回 unavailable', async () => {
    const { fake, adapter } = world(0);
    await adapter.invite('team', invitation);
    const lostOnce = new TeamMembers({
      api: () => lossy(fake, 1, 504),
      online: () => true,
      wait: async () => undefined
    });
    expect(await codeOf(lostOnce.revokeInvitation('team', 'i', 1))).toBe('unavailable');
    expect(fake.summaries()).toEqual([expect.objectContaining({ id: 'i', version: 2, state: 'revoked' })]);
  });

  it('调整权限：第一次已生效（代次 2）、应答丢了（网关 503），重发被代次比较拒绝——交回 unavailable', async () => {
    const { state, adapter } = world(1, 503);
    expect(await codeOf(adapter.setPermissions('team', 'bob', rolePresets.viewer, 1))).toBe('unavailable');
    expect(state.members['bob']).toMatchObject({ permissions: rolePresets.viewer, generation: 2 });
  });

  it('单次等待超时之后重发被比较交换拒绝，同样交回 unavailable；第一次就被拒（没有重发）仍是确定的 stale', async () => {
    vi.useFakeTimers();
    try {
      let first = true;
      const setPermissions = vi.fn(() => {
        if (!first) return Promise.reject(failing(400, 'P0001', 'conflict', 'the member changed since it was read'));
        first = false;
        return new Promise<never>(() => undefined);
      });
      const { adapter } = members(api({ setPermissions }), true, 1000);
      const outcome = codeOf(adapter.setPermissions('team', 'bob', ['read'], 1));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await outcome).toBe('unavailable');
      expect(setPermissions).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    const { adapter } = world(0);
    expect(await codeOf(adapter.setPermissions('team', 'bob', rolePresets.viewer, 7))).toBe('stale');
  });
});
