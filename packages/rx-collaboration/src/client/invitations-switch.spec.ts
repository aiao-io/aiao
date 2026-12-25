import { afterEach, describe, expect, it } from 'vitest';
import { invitationsEnabled, setInvitationsEnabled } from '../invitations-switch.js';
import { spaceFeatureState, type SpaceGrants } from '../space-features.js';
import { carriesInvitation, createInvitationLink } from './invitation-link.js';
import { filterSpaceMenu, spaceRouteOf, workbenchPath } from './space-directory.js';

afterEach(() => setInvitationsEnabled(true));

const admin: SpaceGrants = {
  status: 'known',
  permissions: ['read', 'edit', 'comment', 'review', 'merge', 'manage']
};
const link = createInvitationLink('https://a.test/', { teamId: 'team', appId: 'app', id: 'id', token: 'token' });

describe('不用邀请的部署（setInvitationsEnabled(false)）', () => {
  it('默认开着：两页都可用、地址不改', () => {
    expect(invitationsEnabled()).toBe(true);
    for (const key of ['invite', 'invitations'] as const) {
      expect(spaceFeatureState(key, admin), key).toEqual({ state: 'available' });
      expect(spaceRouteOf(workbenchPath(key)).redirect, key).toBeNull();
    }
  });

  it('关掉之后两页对管理员也不出现，原因是没有启用而不是缺权限；其余设置页不受影响', () => {
    setInvitationsEnabled(false);
    for (const key of ['invite', 'invitations'] as const)
      expect(spaceFeatureState(key, admin), key).toEqual({ state: 'hidden', reason: 'turned-off' });
    for (const key of ['members', 'protection', 'usage'] as const)
      expect(spaceFeatureState(key, admin), key).toEqual({ state: 'available' });
    const menu = ['space-members', 'space-invite', 'space-invitations', 'space-protection'].map(id => ({ id }));
    expect(filterSpaceMenu<{ id: string; children?: never }>(menu, admin, {}).map(item => item.id)).toEqual([
      'space-members',
      'space-protection'
    ]);
  });

  it('关掉之后直接打开两页的地址同没有交付的页面一样回到第一段', () => {
    setInvitationsEnabled(false);
    for (const path of ['/invite', '/invitations']) expect(spaceRouteOf(path).redirect, path).toBe('/entities');
    expect(spaceRouteOf('/members').redirect).toBeNull();
  });

  it('关掉之后不认地址里的邀请：登录页不提示、进来也不打开落地卡片', () => {
    const before = carriesInvitation(link);
    setInvitationsEnabled(false);
    expect([before, carriesInvitation(link)]).toEqual([true, false]);
  });
});
