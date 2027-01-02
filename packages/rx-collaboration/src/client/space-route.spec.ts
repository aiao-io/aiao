import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setBasePath } from './base-path.js';
import { SpaceRouteBridge } from './space-route.js';

/** 浏览器当前的地址（带站点的源），用例按需要改。 */
const browser = { href: '' };
beforeEach(() => {
  browser.href = 'https://app.test/';
  vi.stubGlobal('location', browser);
});
afterEach(() => {
  setBasePath('/');
  vi.unstubAllGlobals();
});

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
    browser.href = 'https://app.test/branches';
    bridge.navigate('/');
    expect(go).toHaveBeenLastCalledWith('/', false);
  });

  it('要去的就是浏览器现在的地址：替换当前这一条历史，不再新增一条；还没到那个地址、或只差查询与片段的照常新增', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/pull/p1?tab=files', go);
    browser.href = 'https://app.test/pull/p1?tab=files';
    bridge.navigate('/pull/p1?tab=commits');
    expect(go).toHaveBeenLastCalledWith('/pull/p1?tab=commits', false);
    // 浏览器到了新地址，应用的路由还没告诉桥（React 的副作用要等重绘）：界面这时重绘又请求一次同一个地址
    browser.href = 'https://app.test/pull/p1?tab=commits';
    expect(bridge.current().search).toBe('?tab=files');
    bridge.navigate('/pull/p1?tab=commits');
    expect(go).toHaveBeenLastCalledWith('/pull/p1?tab=commits', true);
    for (const other of ['/pull/p1', '/pull/p1?tab=files', '/pull/p1?tab=commits#diff', '/pull/p2?tab=commits']) {
      bridge.navigate(other);
      expect(go, other).toHaveBeenLastCalledWith(other, false);
    }
    expect(go).toHaveBeenCalledTimes(6);
  });

  it('替换导航：不管浏览器在哪个地址，都替换当前这一条历史', () => {
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/pulls', go);
    browser.href = 'https://app.test/pulls';
    bridge.replace('/dashboard');
    bridge.replace('/pulls');
    expect(go.mock.calls).toEqual([
      ['/dashboard', true],
      ['/pulls', true]
    ]);
  });

  it('应用部署在子路径下、地址里有还没编码的字符：照样认得出是同一个地址', () => {
    setBasePath('/admin/');
    const go = vi.fn();
    const bridge = new SpaceRouteBridge('/pulls', go);
    browser.href = 'https://app.test/admin/audit?actor=%E4%B9%99&q=it%27s';
    bridge.navigate("/audit?actor=乙&q=it's");
    expect(go).toHaveBeenLastCalledWith("/audit?actor=乙&q=it's", true);
    // 站点根下的同名地址不是这个应用的
    browser.href = 'https://app.test/audit';
    bridge.navigate('/audit');
    expect(go).toHaveBeenLastCalledWith('/audit', false);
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
