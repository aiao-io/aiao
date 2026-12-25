import { describe, expect, it, vi } from 'vitest';
import * as module from './shell-location.js';
import { locationGrants, ShellLocationSignal, showsSyncGroup } from './shell-location.js';

const space = {
  kind: 'space' as const,
  teamId: 't1',
  appId: 'assets',
  name: '资产团队',
  role: 'editor' as const,
  permissions: ['read', 'edit', 'comment'],
  loading: false,
  databaseConnected: true
};

describe('外壳的位置信号（ADMIN-US-227）', () => {
  it('起始是本机数据；写入相同的位置不通知', () => {
    const signal = new ShellLocationSignal();
    const listener = vi.fn();
    signal.subscribe(listener);
    expect(signal.value).toEqual({ kind: 'local' });
    signal.set({ kind: 'local' });
    expect(listener).not.toHaveBeenCalled();
    signal.set(space);
    signal.set({ ...space });
    expect(listener).toHaveBeenCalledOnce();
    signal.set({ ...space, role: null });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('载入中的工作台与本机数据不挂同步组', () => {
    expect(showsSyncGroup({ kind: 'local' })).toBe(false);
    expect(showsSyncGroup(space)).toBe(true);
    expect(showsSyncGroup({ ...space, loading: true })).toBe(false);
  });

  it('顶栏的位置标识与空间切换器已下线（D-26，ADMIN-US-237）：模块只导出信号与读授权的函数', () => {
    expect(Object.keys(module).sort()).toEqual([
      'ShellLocationSignal',
      'locationGrants',
      'shellLocation',
      'showsSyncGroup'
    ]);
  });

  it('信号里的授权（ADMIN-US-242）：工作台里角色为空即授权未知，否则已知并带权限；本机数据里是未知', () => {
    expect(locationGrants(space)).toEqual({ status: 'known', permissions: ['read', 'edit', 'comment'] });
    expect(locationGrants({ ...space, role: null, permissions: [] })).toEqual({ status: 'unknown', permissions: [] });
    expect(locationGrants({ kind: 'local' })).toEqual({ status: 'unknown', permissions: [] });
  });
});
