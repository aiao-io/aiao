import { describe, expect, it } from 'vitest';

import type { Notice } from '../model.js';
import { coveredNotices, noticeReadsKey, pendingReads, permissionItem, writePendingReads } from './access-change.js';
import { memoryStorage } from './team.testing.js';

describe('权限变化的需要处理条目（ADMIN-US-233）', () => {
  const base = {
    grants: 'known' as const,
    canEdit: false,
    role: 'viewer' as const,
    pushable: 3,
    branch: { id: 'task-1', name: '调价' },
    since: 1000
  };

  it('没有编辑权且当前分支还有未推送修改：一条不带分支、不拦命令的条目，写明新角色与项数、恢复编辑权后即可推送，动作是导出修改清单与放弃修改', () => {
    const item = permissionItem(base);
    expect(item).toMatchObject({
      id: 'permission',
      kind: 'permission',
      branchId: null,
      branchName: null,
      createdAt: 1000,
      blocks: false,
      relatesTo: null,
      values: { v1: 3 },
      terms: { v0: '只读成员' }
    });
    expect(item!.reason).toContain('恢复编辑权后即可推送');
    expect(item!.actions.map(action => action.id)).toEqual(['export', 'discard']);
    expect(item!.actions.every(action => !action.online)).toBe(true);
  });
  it('仍有编辑权、没有未推送修改、授权未知或不在分支上：没有条目', () => {
    expect(permissionItem({ ...base, canEdit: true })).toBeNull();
    expect(permissionItem({ ...base, pushable: 0 })).toBeNull();
    expect(permissionItem({ ...base, grants: 'unknown' })).toBeNull();
    expect(permissionItem({ ...base, branch: null })).toBeNull();
  });
  it('有这次降权的角色变更通知：写明调整人，条目承接这条通知（relatesTo），通知页不再单列（AC#1）', () => {
    const item = permissionItem({ ...base, notice: { id: 'n1', actor: 'admin@example.test' } });
    expect(item).toMatchObject({ relatesTo: 'n1', values: { v1: 3, v2: 'admin@example.test' } });
    expect(item!.reason).toContain('{v2} 把你改为{v0}');
  });
  it('权限组合不等于任何预设：角色写「自定义」', () => {
    expect(permissionItem({ ...base, role: 'custom' })?.terms).toEqual({ v0: '自定义' });
  });
});

describe('同一事件只进一个入口：权限变化条目覆盖的角色变更通知（ADMIN-US-233 AC#1、AC#3）', () => {
  const role = (id: string, permissions: string[], read = false): Notice =>
    ({
      id,
      userId: 'alice',
      prId: null,
      threadId: null,
      candidateId: null,
      read,
      at: 1,
      kind: 'role-changed',
      details: { actorId: 'admin', from: 'editor', to: 'viewer', permissions }
    }) as Notice;

  it('覆盖全部未读、变更后没有编辑权的角色变更通知（连续两次降权两条都覆盖）；恢复编辑权的、已读的与别的类别不覆盖', () => {
    const other = { ...role('x', ['read']), kind: 'protection' } as unknown as Notice;
    expect(
      coveredNotices([
        role('a', ['read', 'comment', 'review']),
        role('b', ['read']),
        role('c', ['read', 'edit']),
        role('d', ['read'], true),
        other
      ])
    ).toEqual(['a', 'b']);
  });

  it('条目在离线时消失：待标已读的通知按 身份 × 工作台 记在本机记录里，清空时删掉这一项', () => {
    const storage = memoryStorage();
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    expect(pendingReads(storage, scope)).toEqual([]);
    writePendingReads(storage, scope, ['a', 'b']);
    expect(pendingReads(storage, scope)).toEqual(['a', 'b']);
    expect(pendingReads(storage, { ...scope, userId: 'bob' })).toEqual([]);
    writePendingReads(storage, scope, []);
    expect(storage.length).toBe(0);
  });

  it('本机记录里的值不可信（同源扩展改写、旧版本写下别的形状）：不是 JSON 或不是数组时按没有待补发处理，不抛出；数组里不是字符串的项丢弃', () => {
    const storage = memoryStorage();
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    const key = noticeReadsKey(scope);
    for (const damaged of ['{不是 JSON', '', '{"a":1}', '"a"', '5', 'null', 'true']) {
      storage.setItem(key, damaged);
      expect(() => pendingReads(storage, scope), damaged).not.toThrow();
      expect(pendingReads(storage, scope), damaged).toEqual([]);
    }
    storage.setItem(key, JSON.stringify(['a', 1, null, { id: 'x' }, 'b']));
    expect(pendingReads(storage, scope)).toEqual(['a', 'b']);
  });

  it('坏值不拦住后续记录：读到的是空，下一次写入就覆盖坏值，补发完成后随之删掉这一项', () => {
    const storage = memoryStorage();
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    storage.setItem(noticeReadsKey(scope), '{不是 JSON');
    writePendingReads(storage, scope, [...pendingReads(storage, scope), 'n1']);
    expect(pendingReads(storage, scope)).toEqual(['n1']);
    writePendingReads(storage, scope, []);
    expect(storage.length).toBe(0);
  });
});
