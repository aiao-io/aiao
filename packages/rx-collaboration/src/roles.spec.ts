import { describe, expect, it } from 'vitest';
import { permissions, type Permission } from './model.js';
import {
  canAdjustMember,
  canGrant,
  defaultInviteRoles,
  dropsLastFullMember,
  inviteRoleChoice,
  isFullAccess,
  keepsFullMember,
  roleDescription,
  roleIds,
  roleLabel,
  roleOf,
  rolePresets,
  type MemberChange
} from './roles.js';

describe('角色常量（ADMIN-US-227、契约 C08）', () => {
  it('五个预设对应六项权限的固定组合', () => {
    expect(rolePresets).toEqual({
      admin: [...permissions],
      merger: ['read', 'edit', 'comment', 'review', 'merge'],
      editor: ['read', 'edit', 'comment'],
      reviewer: ['read', 'comment', 'review'],
      viewer: ['read']
    });
    expect(roleIds).toEqual(['admin', 'merger', 'editor', 'reviewer', 'viewer']);
  });

  it('roleOf 精确匹配预设，顺序与重复不影响结果', () => {
    expect(roleOf(['manage', 'merge', 'review', 'comment', 'edit', 'read'])).toBe('admin');
    expect(roleOf(['edit', 'read', 'comment', 'read'])).toBe('editor');
    expect(roleOf(['review', 'read', 'comment'])).toBe('reviewer');
    expect(roleOf(['read'])).toBe('viewer');
    expect(roleOf(['read', 'edit', 'comment', 'review', 'merge'])).toBe('merger');
  });

  it('不等于任何预设时是「自定义」，空集合也是', () => {
    const custom: Permission[][] = [[], ['read', 'edit'], ['read', 'comment'], ['read', 'review'], ['edit']];
    for (const set of custom) expect(roleOf(set), JSON.stringify(set)).toBe('custom');
  });

  it('显示名是中文原文，未知时不臆造', () => {
    expect(roleIds.map(roleLabel)).toEqual(['管理员', '合并者', '编辑者', '审核者', '只读成员']);
    expect(roleLabel('custom')).toBe('自定义');
  });

  it('五个角色各有一句说明（中文原文），自定义没有', () => {
    expect(roleIds.map(roleDescription)).toEqual([
      '管理成员、权限与主干保护，并拥有合并者的全部能力',
      '编辑、评论、审核，并能把修改合并到主干',
      '编辑数据、推送自己的分支并送审，可以评论',
      '查看与评论，批准或退回修改，不能编辑',
      '只能查看'
    ]);
  });
});

describe('可否授予与可否调整（ADMIN-US-241、契约 C08）', () => {
  it('canGrant：要授予的权限都在操作者权限里才可以；顺序与重复不影响', () => {
    expect(canGrant(rolePresets.admin, rolePresets.admin)).toBe(true);
    expect(canGrant(rolePresets.merger, rolePresets.editor)).toBe(true);
    expect(canGrant(['manage', 'read'], ['read', 'manage', 'read'])).toBe(true);
    expect(canGrant(rolePresets.merger, rolePresets.admin)).toBe(false);
    expect(canGrant(['read', 'manage'], ['read', 'manage', 'merge'])).toBe(false);
    expect(canGrant(rolePresets.viewer, rolePresets.editor)).toBe(false);
    // 没有要授予的权限时恒可以（停用成员不带权限）
    expect(canGrant([], [])).toBe(true);
  });

  it('管理员能授予五个角色；每个角色能授予的恰是权限不超出自己的那些预设', () => {
    for (const actor of roleIds)
      for (const target of roleIds) {
        const subset = rolePresets[target].every(permission => rolePresets[actor].includes(permission));
        expect(canGrant(rolePresets[actor], rolePresets[target]), `${actor} → ${target}`).toBe(subset);
      }
    expect(roleIds.every(target => canGrant(rolePresets.admin, rolePresets[target]))).toBe(true);
    expect(roleIds.filter(target => canGrant(rolePresets.merger, rolePresets[target]))).toEqual([
      'merger',
      'editor',
      'reviewer',
      'viewer'
    ]);
  });

  it('canAdjustMember 与 canGrant 是同一个子集判断：成员当前的权限是操作者权限的子集才可以调整或移除', () => {
    const sets: Permission[][] = [
      ...roleIds.map(role => [...rolePresets[role]]),
      ['read', 'manage'],
      ['read', 'comment', 'merge'],
      []
    ];
    for (const actor of sets)
      for (const member of sets)
        expect(canAdjustMember(actor, member), `${actor} → ${member}`).toBe(canGrant(actor, member));
    // 只持有成员管理的自定义成员不能调整唯一的管理员与合并者
    expect(canAdjustMember(['read', 'manage'], rolePresets.admin)).toBe(false);
    expect(canAdjustMember(['read', 'manage'], rolePresets.merger)).toBe(false);
    expect(canAdjustMember(['read', 'manage'], ['read'])).toBe(true);
    // 调整自己：自己的权限总是自己的子集
    expect(canAdjustMember(rolePresets.admin, rolePresets.admin)).toBe(true);
  });
});

describe('六项俱全的成员（ADMIN-US-241、契约 C08）', () => {
  const member = (id: string, permissions: readonly Permission[], active = true) => ({ id, permissions, active });
  const removal = (userId: string): MemberChange => ({ userId, active: false, permissions: [] });

  it('isFullAccess：六项权限俱全才是，缺任何一项都不是', () => {
    expect(isFullAccess(rolePresets.admin)).toBe(true);
    expect(isFullAccess([...permissions].reverse())).toBe(true);
    for (const missing of permissions)
      expect(isFullAccess(permissions.filter(permission => permission !== missing)), `缺 ${missing}`).toBe(false);
    expect(isFullAccess(rolePresets.merger)).toBe(false);
    expect(isFullAccess([])).toBe(false);
  });

  it('唯一的六项俱全成员降级、停用或移除（含他自己退出）之后不再有：不保持', () => {
    const members = [member('a', rolePresets.admin), member('m', rolePresets.merger)];
    expect(keepsFullMember(members, { userId: 'a', active: true, permissions: rolePresets.merger })).toBe(false);
    expect(keepsFullMember(members, { userId: 'a', active: false, permissions: rolePresets.admin })).toBe(false);
    expect(keepsFullMember(members, removal('a'))).toBe(false);
    // 把另一名成员升为管理员的同时没有人降级：保持；他被升为管理员后，原来的管理员才能降级
    expect(keepsFullMember(members, { userId: 'm', active: true, permissions: rolePresets.admin })).toBe(true);
    expect(keepsFullMember(members, removal('m'))).toBe(true);
  });

  it('另有一名六项俱全的有效成员时，任何一人降级或移除都保持', () => {
    const members = [member('a', rolePresets.admin), member('b', rolePresets.admin)];
    expect(keepsFullMember(members, removal('a'))).toBe(true);
    expect(keepsFullMember(members, { userId: 'b', active: true, permissions: rolePresets.viewer })).toBe(true);
  });

  it('只持有成员管理的自定义成员不算：唯一的管理员降级仍被判为不保持，哪怕工作台里「有管理员」', () => {
    const members = [member('a', rolePresets.admin), member('c', ['read', 'edit', 'comment', 'review', 'manage'])];
    expect(keepsFullMember(members, { userId: 'a', active: true, permissions: rolePresets.editor })).toBe(false);
    expect(keepsFullMember(members, removal('a'))).toBe(false);
  });

  it('停用的成员不算：停用成员存储的六项权限不保持任何人', () => {
    const members = [member('a', rolePresets.admin), member('gone', rolePresets.admin, false)];
    expect(keepsFullMember(members, removal('a'))).toBe(false);
    // 重新启用并给满权限的成员算：变动后的状态才是准
    expect(keepsFullMember(members, { userId: 'gone', active: true, permissions: rolePresets.admin })).toBe(true);
  });

  it('变动的成员不在清单里（新加入）时按变动后的状态算；清单可以是迭代器', () => {
    expect(keepsFullMember([], { userId: 'new', active: true, permissions: rolePresets.admin })).toBe(true);
    expect(keepsFullMember([], { userId: 'new', active: true, permissions: rolePresets.merger })).toBe(false);
    expect(
      keepsFullMember(new Set([member('a', rolePresets.admin)]), { userId: 'x', active: true, permissions: [] })
    ).toBe(true);
  });

  it('dropsLastFullMember 只拦「从有到无」：本来有、变动后没有才算；升级前就没有六项俱全成员的工作台不拦（否则没人授得出管理员，成员命令全被拒）', () => {
    const members = [member('a', rolePresets.admin), member('m', rolePresets.merger)];
    expect(dropsLastFullMember(members, removal('a'))).toBe(true);
    expect(dropsLastFullMember(members, { userId: 'a', active: true, permissions: rolePresets.merger })).toBe(true);
    expect(dropsLastFullMember(members, removal('m'))).toBe(false);
    const legacy = [
      member('lead', ['read', 'edit', 'comment', 'review', 'manage']),
      member('m', rolePresets.merger),
      member('v', rolePresets.viewer)
    ];
    expect(dropsLastFullMember(legacy, removal('v'))).toBe(false);
    expect(dropsLastFullMember(legacy, { userId: 'm', active: true, permissions: rolePresets.editor })).toBe(false);
    expect(dropsLastFullMember(new Set(legacy), removal('lead'))).toBe(false);
  });

  it('不改动输入', () => {
    const members = [member('a', rolePresets.admin)];
    const change: MemberChange = { userId: 'a', active: false, permissions: [] };
    dropsLastFullMember(members, change);
    keepsFullMember(members, change);
    expect(members).toEqual([member('a', rolePresets.admin)]);
    expect(change).toEqual({ userId: 'a', active: false, permissions: [] });
  });
});

describe('邀请的默认角色与退选（ADMIN-US-245）', () => {
  const manager: Permission[] = ['read', 'edit', 'comment', 'review', 'manage'];
  it('默认角色随主干保护：无需审核是合并者，需要审核与多级审批是编辑者', () => {
    expect(defaultInviteRoles).toEqual({ none: 'merger', review: 'editor', staged: 'editor' });
  });

  it('默认角色邀请人授得了就预选它，与默认角色相同', () => {
    expect(inviteRoleChoice(rolePresets.admin, 'none')).toEqual({ role: 'merger', defaultRole: 'merger' });
    expect(inviteRoleChoice(rolePresets.admin, 'review')).toEqual({ role: 'editor', defaultRole: 'editor' });
    expect(inviteRoleChoice(rolePresets.admin, 'staged')).toEqual({ role: 'editor', defaultRole: 'editor' });
    expect(inviteRoleChoice(manager, 'review')).toEqual({ role: 'editor', defaultRole: 'editor' });
  });

  it('默认角色授不了时按合并者、编辑者、只读成员依次退到第一个授得了的角色，并保留默认角色供说明原因', () => {
    // 没有合并权的成员管理者：无需审核的默认是合并者，授不了，退到编辑者
    expect(inviteRoleChoice(manager, 'none')).toEqual({ role: 'editor', defaultRole: 'merger' });
    // 只有查看与成员管理：合并者与编辑者都授不了，退到只读成员
    expect(inviteRoleChoice(['read', 'manage'], 'none')).toEqual({ role: 'viewer', defaultRole: 'merger' });
    // 默认是编辑者而编辑者授不了：从编辑者往后退，不会退回更高的合并者
    expect(inviteRoleChoice(['read', 'comment', 'review', 'manage'], 'review')).toEqual({
      role: 'viewer',
      defaultRole: 'editor'
    });
  });

  it('预选的角色恰好是邀请人授得了的：与服务端 invite() 用同一个 canGrant', () => {
    for (const level of ['none', 'review', 'staged'] as const)
      for (const actor of [rolePresets.admin, manager, ['read', 'manage'] as Permission[]]) {
        const { role } = inviteRoleChoice(actor, level);
        expect(canGrant(actor, rolePresets[role]), `${level} ${actor.join()}`).toBe(true);
      }
  });
});
