import { describe, expect, it } from 'vitest';
import { CollaborationError, type Command, type Identity, type Permission, type Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { MemoryWorkspace } from './memory.testing.js';

/**
 * 邀请：按角色发出、给现有成员的邀请被拦下、拒绝邀请与失效类拒绝的口径（ADMIN-US-245）。
 * 工作台的内存实现与 PostgreSQL 实现跑同一份引擎，这里不起数据库。
 */
const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
const invitee: Identity = { id: 'invitee', email: 'invitee@example.test', verified: true };
const stranger: Identity = { id: 'stranger', email: 'stranger@example.test', verified: true };
const manager: Identity = { id: 'manager', email: 'manager@example.test', verified: true };
const second: Identity = { id: 'second', email: 'second-admin@example.test', verified: true };

let serial = 0;
let now = 1000;
const env = () => ({ now, id: () => `generated-${++serial}` });
const hour = 3_600_000;

function create() {
  const workspace = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  return workspace;
}
type Workbench = ReturnType<typeof create>;
const act = (
  workbench: Workbench,
  command: Omit<Command, 'operationId'> | Record<string, unknown>,
  actor: Identity = admin,
  operationId = `operation-${++serial}`
) => workbench.run(actor, { ...command, operationId } as Command, env());
const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
};
const messageOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error ? error.message : 'unexpected';
  }
  return 'none';
};
const send = (
  workbench: Workbench,
  id: string,
  email: string,
  permissions: readonly Permission[] = rolePresets.editor,
  options: { token?: string; expectedVersion?: number; actor?: Identity; expiresAt?: number } = {}
) =>
  act(
    workbench,
    {
      type: 'invite',
      id,
      email,
      permissions: [...permissions],
      tokenHash: options.token ?? `${id}-token`,
      expiresAt: options.expiresAt ?? now + 5 * hour,
      expectedVersion: options.expectedVersion ?? 0
    },
    options.actor ?? admin
  );
const accept = (workbench: Workbench, id: string, token = `${id}-token`, actor = invitee, operationId?: string) =>
  act(workbench, { type: 'accept_invite', id, tokenHash: token }, actor, operationId);
const decline = (workbench: Workbench, id: string, token = `${id}-token`, actor = invitee, operationId?: string) =>
  act(workbench, { type: 'decline_invite', id, tokenHash: token }, actor, operationId);
/** 自定义权限的成员（升级前或管理员事后调整出来的）直接写进成员表。 */
const addMember = (state: Workspace, user: Identity, permissions: readonly Permission[]) => {
  state.members[user.id] = {
    id: user.id,
    email: user.email,
    permissions: [...permissions],
    generation: 1,
    active: true
  };
};

describe('邀请只接受五个预设角色（AC#1、AC#17）', () => {
  it('五个预设角色都能邀请，存下的权限集合就是预设，重复项不留', async () => {
    const workbench = create();
    for (const [role, permissions] of Object.entries(rolePresets))
      await send(workbench, `invite-${role}`, `person-${role}@example.test`, permissions);
    await send(workbench, 'duplicated', 'duplicated@example.test', ['read', 'read', 'edit', 'comment']);
    expect(Object.values(workbench.state.invitations).map(item => item.permissions)).toEqual([
      ...Object.values(rolePresets),
      rolePresets.editor
    ]);
  });

  it('权限集合不等于任何预设的邀请被拒，不写邀请行也不留审计', async () => {
    const workbench = create();
    const audit = workbench.state.audit.length;
    for (const permissions of [
      ['read', 'edit', 'review', 'comment'],
      ['read', 'manage'],
      ['read', 'merge'],
      ['read', 'edit']
    ] as const)
      expect(await codeOf(send(workbench, 'custom', 'custom@example.test', permissions)), permissions.join()).toBe(
        'invalid'
      );
    expect(await codeOf(send(workbench, 'no-read', 'custom@example.test', ['edit', 'comment']))).toBe('forbidden');
    expect(workbench.state.invitations).toEqual({});
    expect(workbench.state.audit).toHaveLength(audit);
  });

  it('超出邀请人自己权限的角色被拒：持有成员管理权但没有合并权的成员不能邀请合并者与管理员，能邀请编辑者', async () => {
    const workbench = create();
    addMember(workbench.state, manager, ['read', 'edit', 'comment', 'review', 'manage']);
    for (const role of ['admin', 'merger'] as const)
      expect(
        await codeOf(send(workbench, 'over', 'over@example.test', rolePresets[role], { actor: manager })),
        role
      ).toBe('forbidden');
    await send(workbench, 'fine', 'fine@example.test', rolePresets.editor, { actor: manager });
    expect(workbench.state.invitations['fine']).toMatchObject({
      inviterId: 'manager',
      permissions: rolePresets.editor
    });
    expect(workbench.state.invitations['over']).toBeUndefined();
  });

  it('非管理员不能邀请，也不能撤销邀请', async () => {
    const workbench = create();
    addMember(workbench.state, manager, rolePresets.editor);
    expect(await codeOf(send(workbench, 'x', 'x@example.test', rolePresets.viewer, { actor: manager }))).toBe(
      'forbidden'
    );
    await send(workbench, 'kept', 'kept@example.test');
    expect(await codeOf(act(workbench, { type: 'revoke_invite', id: 'kept', expectedVersion: 1 }, manager))).toBe(
      'forbidden'
    );
    expect(workbench.state.invitations['kept'].state).toBe('pending');
  });
});

describe('给已是有效成员的邮箱发邀请被拦下（AC#10）', () => {
  it('邮箱转小写后与有效成员相同即被拒，错误码 exists，不写邀请行、不留审计', async () => {
    const workbench = create();
    await send(workbench, 'first', invitee.email);
    await accept(workbench, 'first');
    const audit = workbench.state.audit.length;
    for (const email of [invitee.email, invitee.email.toUpperCase(), 'Invitee@Example.test'])
      expect(await codeOf(send(workbench, 'again', email, rolePresets.merger)), email).toBe('exists');
    expect(await messageOf(send(workbench, 'again', invitee.email))).toBe(
      '对方已是工作台成员，要改角色请在「成员与权限」页调整'
    );
    expect(workbench.state.invitations['again']).toBeUndefined();
    expect(workbench.state.audit).toHaveLength(audit);
    expect(workbench.state.members[invitee.id].permissions).toEqual(rolePresets.editor);
  });

  it('被移出的成员不再算有效成员：可以重新邀请', async () => {
    const workbench = create();
    await send(workbench, 'first', invitee.email);
    await accept(workbench, 'first');
    await act(workbench, {
      type: 'member',
      userId: invitee.id,
      permissions: [],
      active: false,
      expectedGeneration: 1
    });
    await send(workbench, 'again', invitee.email, rolePresets.viewer);
    expect(workbench.state.invitations['again']).toMatchObject({ state: 'pending', permissions: ['read'] });
  });

  it('加入之前发出的另一份待接受邀请仍可接受，已是成员时不改角色、邀请被消耗', async () => {
    const workbench = create();
    await send(workbench, 'editor', invitee.email, rolePresets.editor);
    await send(workbench, 'merger', invitee.email, rolePresets.merger);
    await accept(workbench, 'editor');
    await accept(workbench, 'merger');
    expect(workbench.state.members[invitee.id].permissions).toEqual(rolePresets.editor);
  });
});

describe('拒绝邀请（AC#3）', () => {
  it('邀请作废为已拒绝、不建立成员关系；持有成员管理权的有效成员各收到一条通知，详情只有邀请标识', async () => {
    const workbench = create();
    addMember(workbench.state, second, rolePresets.admin);
    // 自定义权限的成员管理者也要通知；没有成员管理权的成员与受邀人自己不通知
    addMember(workbench.state, manager, ['read', 'manage']);
    addMember(workbench.state, stranger, rolePresets.editor);
    await send(workbench, 'one', invitee.email);
    now = 2000;
    const result = await decline(workbench, 'one');
    expect(result).toEqual({ invitationId: 'one' });
    expect(workbench.state.invitations['one']).toMatchObject({ state: 'declined', acceptedBy: null });
    expect(workbench.state.members[invitee.id]).toBeUndefined();
    const notices = workbench.state.notifications;
    expect(notices.map(notice => notice.userId).sort()).toEqual(['admin', 'manager', 'second']);
    for (const notice of notices)
      expect(notice).toMatchObject({
        prId: null,
        threadId: null,
        candidateId: null,
        read: false,
        at: 2000,
        kind: 'invite-declined',
        details: { invitationId: 'one' }
      });
    expect(JSON.stringify(notices)).not.toContain(invitee.email);
    now = 1000;
  });

  it('审计有一条拒绝邀请，不含邮箱与令牌摘要', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email);
    await decline(workbench, 'one');
    const event = workbench.state.audit.find(item => item.action === 'decline_invite')!;
    expect(event.actorId).toBe(invitee.id);
    expect(event.details).toMatchObject({ type: 'decline_invite', id: 'one', result: { invitationId: 'one' } });
    expect(JSON.stringify(workbench.state.audit)).not.toContain(invitee.email);
    expect(JSON.stringify(workbench.state.audit)).not.toContain('one-token');
  });

  it('拒绝的人还不是成员：不要求先有查看权；同一操作 ID 重放返回原结果，别人用它被拒；再次拒绝按邀请状态返回原结果且不再通知', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email);
    const first = await decline(workbench, 'one', 'one-token', invitee, 'retry-me');
    const notified = workbench.state.notifications.length;
    expect(await decline(workbench, 'one', 'one-token', invitee, 'retry-me')).toEqual(first);
    expect(await codeOf(decline(workbench, 'one', 'one-token', stranger, 'retry-me'))).toBe('idempotency');
    // 新的操作 ID：邀请已是已拒绝，同一人再拒绝得到原结果，不是错误，也不再产生通知与状态变化
    expect(await decline(workbench, 'one')).toEqual(first);
    expect(workbench.state.notifications).toHaveLength(notified);
    expect(workbench.state.invitations['one'].state).toBe('declined');
  });

  it('已拒绝的邀请再拒绝是纯读：不追加审计与回执、不推进修订号，邀请过期之后同样不写（RV-01a23558153a7b788b7716c64697eb6b）', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email, rolePresets.editor, { expiresAt: now + hour });
    const first = await decline(workbench, 'one', 'one-token', invitee, 'op-0');
    const before = structuredClone(workbench.state);
    for (const operationId of ['op-1', 'op-2', 'op-3'])
      expect(await decline(workbench, 'one', 'one-token', invitee, operationId)).toEqual(first);
    now = 1000 + 30 * 24 * hour;
    expect(await decline(workbench, 'one', 'one-token', invitee, 'op-expired')).toEqual(first);
    now = 1000;
    expect(workbench.state.audit.filter(item => item.action === 'decline_invite')).toHaveLength(1);
    expect(Object.keys(workbench.state.receipts)).toEqual(Object.keys(before.receipts));
    expect(workbench.state.revision).toBe(before.revision);
    expect(workbench.state).toEqual(before);
    expect(workbench.state.members[invitee.id]).toBeUndefined();
  });

  it('身份不满足的拒绝一律被拒、说法相同、邀请不作废也不通知：邮箱不匹配、令牌不对、邀请不存在、邮箱未验证', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email);
    const attempts = [
      decline(workbench, 'one', 'one-token', stranger),
      decline(workbench, 'one', 'wrong-token'),
      decline(workbench, 'missing', 'one-token'),
      decline(workbench, 'one', 'one-token', { ...invitee, verified: false })
    ];
    const messages = await Promise.all(attempts.map(attempt => messageOf(attempt)));
    expect(messages.slice(0, 3)).toEqual(Array(3).fill('邀请无效或登录邮箱不匹配，请切换账号'));
    expect(messages[3]).toBe('需要已验证的用户身份');
    expect(workbench.state.invitations['one'].state).toBe('pending');
    expect(workbench.state.notifications).toEqual([]);
  });

  it('已拒绝的邀请可以由管理员重发：新令牌可以加入，旧令牌不行', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email);
    await decline(workbench, 'one');
    await send(workbench, 'one', invitee.email, rolePresets.editor, { token: 'fresh', expectedVersion: 1 });
    expect(workbench.state.invitations['one']).toMatchObject({ state: 'pending', version: 2 });
    expect(await codeOf(accept(workbench, 'one', 'one-token'))).toBe('forbidden');
    await accept(workbench, 'one', 'fresh');
    expect(workbench.state.members[invitee.id]).toMatchObject({ active: true, permissions: rolePresets.editor });
  });
});

describe('失效类拒绝不说明原因（AC#4～AC#6、AC#12、AC#17）', () => {
  const voided = '邀请已失效，请管理员重新邀请';
  /** 加入与拒绝都按同一个口径判，每个场景都对两条命令各断言一遍，且邀请与成员关系不变。 */
  async function expectRejected(
    workbench: Workbench,
    id: string,
    code: string,
    message: string,
    token = `${id}-token`
  ) {
    const before = structuredClone(workbench.state.invitations[id]);
    const members = Object.keys(workbench.state.members);
    for (const command of [accept, decline]) {
      expect([command.name, await codeOf(command(workbench, id, token))]).toEqual([command.name, code]);
      expect([command.name, await messageOf(command(workbench, id, token))]).toEqual([command.name, message]);
    }
    expect(workbench.state.invitations[id]).toEqual(before);
    expect(Object.keys(workbench.state.members)).toEqual(members);
  }

  it('已撤销、邀请人被降权、邀请人被移出、邀请人失去所邀角色里的某一项：同一个错误码与同一句消息', async () => {
    const workbench = create();
    addMember(workbench.state, second, rolePresets.admin);
    await send(workbench, 'revoked', invitee.email);
    await act(workbench, { type: 'revoke_invite', id: 'revoked', expectedVersion: 1 });
    await expectRejected(workbench, 'revoked', 'voided', voided);
    // 邀请人是 second：先降为编辑者（失去成员管理权）
    await send(workbench, 'demoted', invitee.email, rolePresets.editor, { actor: second });
    await act(workbench, {
      type: 'member',
      userId: second.id,
      permissions: rolePresets.editor,
      active: true,
      expectedGeneration: 1
    });
    await expectRejected(workbench, 'demoted', 'voided', voided);
    // 邀请人被移出
    addMember(workbench.state, manager, rolePresets.admin);
    await send(workbench, 'removed', invitee.email, rolePresets.editor, { actor: manager });
    await act(workbench, { type: 'member', userId: manager.id, permissions: [], active: false, expectedGeneration: 1 });
    await expectRejected(workbench, 'removed', 'voided', voided);
    // 邀请人仍有成员管理权，但失去了合并者角色里的合并权
    const lead: Identity = { id: 'lead', email: 'lead@example.test', verified: true };
    addMember(workbench.state, lead, rolePresets.admin);
    await send(workbench, 'partial', invitee.email, rolePresets.merger, { actor: lead });
    await act(workbench, {
      type: 'member',
      userId: lead.id,
      permissions: ['read', 'edit', 'comment', 'review', 'manage'],
      active: true,
      expectedGeneration: 1
    });
    await expectRejected(workbench, 'partial', 'voided', voided);
  });

  it('已被使用的邀请：接受后被移出的前成员拿着旧链接，与已撤销是同一句', async () => {
    const workbench = create();
    await send(workbench, 'used', invitee.email);
    await accept(workbench, 'used');
    await act(workbench, { type: 'member', userId: invitee.id, permissions: [], active: false, expectedGeneration: 1 });
    await expectRejected(workbench, 'used', 'voided', voided);
    expect(workbench.state.members[invitee.id]).toMatchObject({ active: false, permissions: [] });
  });

  it('已过期与已拒绝各自一句，与失效的说法不同', async () => {
    const workbench = create();
    await send(workbench, 'late', invitee.email, rolePresets.editor, { expiresAt: now + 10_000 });
    now += 20_000;
    await expectRejected(workbench, 'late', 'expired', '邀请已过期，请管理员重发邀请');
    now = 1000;
    await send(workbench, 'refused', invitee.email);
    await decline(workbench, 'refused');
    expect(await codeOf(accept(workbench, 'refused'))).toBe('declined');
    expect(await messageOf(accept(workbench, 'refused'))).toBe('邀请已被拒绝，如需加入请管理员重发邀请');
  });

  it('已撤销且已过期仍是失效，不显示为过期；已拒绝且已过期仍是已拒绝', async () => {
    const workbench = create();
    await send(workbench, 'old', invitee.email, rolePresets.editor, { expiresAt: now + 10_000 });
    await act(workbench, { type: 'revoke_invite', id: 'old', expectedVersion: 1 });
    await send(workbench, 'old-declined', stranger.email, rolePresets.editor, { expiresAt: now + 10_000 });
    await decline(workbench, 'old-declined', 'old-declined-token', stranger);
    now += 20_000;
    expect(await codeOf(accept(workbench, 'old'))).toBe('voided');
    expect(await codeOf(accept(workbench, 'old-declined', 'old-declined-token', stranger))).toBe('declined');
    now = 1000;
  });
});

describe('两个标签页先后加入同一份邀请（AC#9）', () => {
  it('第二次（另一个标签页、另一个幂等键）返回原结果：成员关系只有一条，权限、代数与邀请记录都不变', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email, rolePresets.reviewer);
    const first = await accept(workbench, 'one');
    const member = structuredClone(workbench.state.members[invitee.id]);
    const invitation = structuredClone(workbench.state.invitations['one']);
    const members = Object.keys(workbench.state.members);
    now = 2000;
    const again = await accept(workbench, 'one');
    expect(again).toEqual(first);
    expect(Object.keys(workbench.state.members)).toEqual(members);
    expect(workbench.state.members[invitee.id]).toEqual(member);
    expect(workbench.state.members[invitee.id].permissions).toEqual(rolePresets.reviewer);
    expect(workbench.state.invitations['one']).toEqual(invitation);
  });
  it('同一人再接受已接受的邀请也是纯读：不追加审计与回执、不推进修订号（RV-01a23558153a7b788b7716c64697eb6b 的同类）', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email, rolePresets.reviewer);
    const first = await accept(workbench, 'one');
    const before = structuredClone(workbench.state);
    expect(await accept(workbench, 'one')).toEqual(first);
    expect(workbench.state).toEqual(before);
  });
});

describe('拒绝与接受、撤销、重发按提交顺序裁决（AC#16）', () => {
  it('拒绝先完成：接受被拒，不建立成员关系；接受先完成：拒绝被拒，成员关系保留', async () => {
    const workbench = create();
    await send(workbench, 'declined-first', invitee.email);
    await decline(workbench, 'declined-first');
    expect(await codeOf(accept(workbench, 'declined-first'))).toBe('declined');
    expect(workbench.state.members[invitee.id]).toBeUndefined();
    await send(workbench, 'accepted-first', stranger.email);
    await accept(workbench, 'accepted-first', 'accepted-first-token', stranger);
    expect(await codeOf(decline(workbench, 'accepted-first', 'accepted-first-token', stranger))).toBe('voided');
    expect(workbench.state.members[stranger.id].active).toBe(true);
  });

  it('撤销先完成：拒绝与接受都被拒；拒绝先完成：撤销仍可作废它，不会重新变成待接受', async () => {
    const workbench = create();
    await send(workbench, 'revoked-first', invitee.email);
    await act(workbench, { type: 'revoke_invite', id: 'revoked-first', expectedVersion: 1 });
    expect(await codeOf(decline(workbench, 'revoked-first'))).toBe('voided');
    await send(workbench, 'declined-first', stranger.email);
    await decline(workbench, 'declined-first', 'declined-first-token', stranger);
    await act(workbench, { type: 'revoke_invite', id: 'declined-first', expectedVersion: 1 });
    expect(await codeOf(accept(workbench, 'declined-first', 'declined-first-token', stranger))).toBe('voided');
  });

  it('重发撤销旧版本：拒绝旧令牌被当作身份不符，邀请不受影响', async () => {
    const workbench = create();
    await send(workbench, 'one', invitee.email, rolePresets.editor, { token: 'old' });
    await send(workbench, 'one', invitee.email, rolePresets.editor, { token: 'new', expectedVersion: 1 });
    expect(await codeOf(decline(workbench, 'one', 'old'))).toBe('forbidden');
    expect(workbench.state.invitations['one'].state).toBe('pending');
    await decline(workbench, 'one', 'new');
    expect(workbench.state.invitations['one'].state).toBe('declined');
  });
});
