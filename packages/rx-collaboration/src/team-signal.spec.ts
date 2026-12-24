import { adminSignalOf, teamSignalPayload } from './team-signal.js';

/**
 * ADMIN-US-290 阶段 E1：Admin 的失效通知改在平台的团队频道 `rx:team:<团队>` 上发。平台的载荷只有修订号、类别与标识，Admin 的类别带
 * `admin:` 前缀、标识按 `app:` / `pr:` / `notice:` 前缀区分；服务端（`admin_private.broadcast()`）与客户端（`WorkspaceFeed`）同一份口径。
 */
describe('团队频道上的 Admin 失效通知（ADMIN-US-290 阶段 E1）', () => {
  const signal = { revision: 7, kinds: ['prs', 'details'] as const, prIds: ['p1', 'p2'], noticeUserIds: ['u1'] };

  it('编码：类别加 admin: 前缀，标识依次是应用、变更请求与通知的收件人', () => {
    expect(teamSignalPayload({ ...signal, kinds: [...signal.kinds] }, 'assets')).toEqual({
      revision: 7,
      kinds: ['admin:prs', 'admin:details'],
      ids: ['app:assets', 'pr:p1', 'pr:p2', 'notice:u1']
    });
  });

  it('解码：只认这个应用的 Admin 事件，编码再解码不变', () => {
    const payload = teamSignalPayload({ ...signal, kinds: [...signal.kinds] }, 'assets');
    expect(adminSignalOf(payload, 'assets')).toEqual({ ...signal, kinds: [...signal.kinds] });
    expect(adminSignalOf(payload, 'other')).toBeUndefined();
  });

  it('平台自己的事件（没有 admin: 类别）、不带修订号的、类别不认识的与标识不合规的都不是 Admin 的失效通知', () => {
    expect(adminSignalOf({ revision: 3, kinds: ['members'], ids: ['user-b'] }, 'assets')).toBeUndefined();
    expect(adminSignalOf({ revision: null, kinds: ['refs'], ids: ['tasks/a'] }, 'assets')).toBeUndefined();
    expect(adminSignalOf({ revision: null, kinds: ['admin:prs'], ids: ['app:assets'] }, 'assets')).toBeUndefined();
    expect(adminSignalOf({ revision: 3, kinds: ['admin:nope'], ids: ['app:assets'] }, 'assets')).toBeUndefined();
    expect(adminSignalOf({ revision: 3, kinds: ['admin:prs'], ids: ['app:assets', 'x:1'] }, 'assets')).toBeUndefined();
    expect(
      adminSignalOf({ revision: 3, kinds: ['admin:prs', 'members'], ids: ['app:assets'] }, 'assets')
    ).toBeUndefined();
  });

  it('没有变更请求与收件人时标识只有应用', () => {
    const empty = { revision: 2, kinds: ['audit' as const], prIds: [], noticeUserIds: [] };
    expect(teamSignalPayload(empty, 'assets')).toEqual({ revision: 2, kinds: ['admin:audit'], ids: ['app:assets'] });
    expect(adminSignalOf(teamSignalPayload(empty, 'assets'), 'assets')).toEqual(empty);
  });
});
