import { describe, expect, it, vi } from 'vitest';
import { SpaceRouteBridge } from './space-route.js';

describe('地址与协作界面之间的桥（ADMIN-US-237）', () => {
  it('按站点根下的地址给出位置；地址变了才通知，同一个位置不重复通知；导航交给应用的路由', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/pull/p1', go);
    expect(bridge.current()).toEqual({ section: 'pulls', changeId: 'p1', search: '' });
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/pull/p1');
    expect(listener).not.toHaveBeenCalled();
    // 详情的页签写在查询里（D-33）：换页签也通知，变更请求不变
    bridge.follow('/pull/p1?tab=files');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.current()).toEqual({ section: 'pulls', changeId: 'p1', search: '?tab=files' });
    listener.mockClear();
    bridge.follow('/branches');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.current().section).toBe('branches');
    bridge.navigate('/');
    expect(go).toHaveBeenLastCalledWith('/', false);
  });

  it('旧的历史页地址（2026-12-08 并进「我的修改」页）：替换成历史页签并带上要定位的版本，不通知；带 view=changes 的同样替换（分支改动页已下线）', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/pulls', go);
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/history');
    expect(go).toHaveBeenLastCalledWith('/my-changes/history', true);
    bridge.follow('/history?branch=x&version=v1');
    expect(go).toHaveBeenLastCalledWith('/my-changes/history?version=v1', true);
    bridge.follow('/history?branch=x&view=changes&version=v1');
    expect(go).toHaveBeenLastCalledWith('/my-changes/history?version=v1', true);
    expect(go).toHaveBeenCalledTimes(3);
    expect(listener).not.toHaveBeenCalled();
    expect(bridge.current().section).toBe('pulls');
    // 挂载时就是旧地址：位置先按「我的修改」页的历史页签（分区 history）给出，随后的 follow 替换地址
    expect(new SpaceRouteBridge('/history?version=v1', vi.fn()).current().section).toBe('history');
    expect(new SpaceRouteBridge('/history?branch=x&view=changes', vi.fn()).current().section).toBe('history');
  });

  it('「我的修改」页的页签用路径（2026-12-11）：/my-changes/history 是分区 history，切换页签即换分区、通知协作界面；要定位的版本写在查询里，只换版本也通知', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/my-changes', go);
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/my-changes/history');
    expect(go).not.toHaveBeenCalled();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.current()).toEqual({ section: 'history', changeId: null, search: '' });
    bridge.follow('/my-changes/history?version=v1');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(bridge.current()).toEqual({ section: 'history', changeId: null, search: '?version=v1' });
    bridge.follow('/my-changes');
    expect(listener).toHaveBeenCalledTimes(3);
    expect(bridge.current().section).toBe('my-changes');
    // 直接打开历史页签的地址
    expect(new SpaceRouteBridge('/my-changes/history?version=v1', vi.fn()).current()).toEqual({
      section: 'history',
      changeId: null,
      search: '?version=v1'
    });
  });

  it('同一分区里只换了查询也通知（历史页签要定位的版本写在查询里）；查询不变、只换片段不通知', () => {
    const bridge = new SpaceRouteBridge('/my-changes/history', vi.fn());
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/my-changes/history?version=v1');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.current()).toEqual({ section: 'history', changeId: null, search: '?version=v1' });
    bridge.follow('/my-changes/history?version=v1');
    bridge.follow('/my-changes/history?version=v1#row');
    expect(listener).toHaveBeenCalledTimes(1);
    bridge.follow('/my-changes/history');
    expect(listener).toHaveBeenCalledTimes(2);
    // 挂载时的地址已带查询（直接打开带版本标识的地址）：同一个地址不重复通知
    const deep = new SpaceRouteBridge('/my-changes/history?version=v1', vi.fn());
    const quiet = vi.fn();
    deep.subscribe(quiet);
    deep.follow('/my-changes/history?version=v1');
    expect(quiet).not.toHaveBeenCalled();
    expect(deep.current()).toEqual({ section: 'history', changeId: null, search: '?version=v1' });
  });

  it('位置带上地址的查询（ADMIN-US-259：审计页的筛选写在查询里）：只换查询时位置里的查询跟着变并通知，同一个地址不重复通知；片段不算', () => {
    const bridge = new SpaceRouteBridge('/audit?category=members&actor=u-yi#top', vi.fn());
    expect(bridge.current()).toEqual({ section: 'audit', changeId: null, search: '?category=members&actor=u-yi' });
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/audit?category=members&actor=u-yi');
    expect(listener).not.toHaveBeenCalled();
    bridge.follow('/audit?category=branches');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.current().search).toBe('?category=branches');
    // 去掉筛选回到全部：查询为空串
    bridge.follow('/audit');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(bridge.current()).toEqual({ section: 'audit', changeId: null, search: '' });
    // 只有问号、没有参数的地址与没有查询相同
    bridge.follow('/audit?');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(bridge.current().search).toBe('');
  });

  it('段不在路由清单里时替换成第一段，不通知；已交付的分支页（ADMIN-US-253）不替换', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/audit', go);
    const listener = vi.fn();
    bridge.subscribe(listener);
    bridge.follow('/retired');
    expect(go).toHaveBeenLastCalledWith('/entities', true);
    bridge.follow('/branches');
    expect(go).toHaveBeenCalledTimes(1);
    expect(bridge.current().section).toBe('branches');
  });

  it('登记进工作台的自定义页面（ADMIN-US-242 AC#6）：它的段不被替换成第一段，位置是自定义页面', () => {
    const go = vi.fn();
    const pages = [
      { segment: 'report', menu: { key: 'space-report', label: '报表', group: 'collaboration' as const } }
    ];
    const bridge = new SpaceRouteBridge('/report', go, pages);
    expect(bridge.current()).toEqual({ section: 'page', changeId: null, search: '' });
    bridge.follow('/audit');
    bridge.follow('/report');
    expect(go).not.toHaveBeenCalled();
    expect(bridge.current().section).toBe('page');
    // 没有登记的段照旧回到第一段
    new SpaceRouteBridge('/report', go).follow('/report');
    expect(go).toHaveBeenLastCalledWith('/entities', true);
  });
});
