import { Window } from 'happy-dom';
import { BehaviorSubject, type Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLabels } from './labels.js';
import { press } from './press.testing.js';
import { assetEntities } from './team-entities.testing.js';
import { mountWorkbenchDashboard, type WorkbenchDashboardData } from './workbench-dashboard.js';
import { visibleWorkbenchEntities, type WorkbenchEntity } from './workbench-overview.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
  useLabels({
    entity: entity => ({ AssetCategory: '分类', Asset: '资产', AssetEvent: '维护记录' })[entity] ?? entity,
    field: (_, __, declared) => declared
  });
});
afterEach(() => {
  useLabels(undefined);
  vi.unstubAllGlobals();
});

const entities = visibleWorkbenchEntities(
  assetEntities,
  { namespaces: ['assets'], access: {} },
  {
    status: 'known',
    permissions: ['read']
  }
);

/** 挂上概览：数据与位置可由用例改，改完调 `changed()`；计数按实体名各一个可推送的流。 */
function mount(patch: Partial<WorkbenchDashboardData> = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const listeners = new Set<() => void>();
  const counts = new Map<string, BehaviorSubject<number>>();
  const subscribed: string[] = [];
  const state = {
    data: {
      entities,
      indexing: false,
      branch: '我的分支',
      pushable: 2,
      pullable: 3,
      checkedAt: Date.UTC(2026, 0, 2, 3, 4),
      pendingReview: 1,
      reviewVisible: true,
      online: true,
      ...patch
    } as WorkbenchDashboardData,
    position: 'b1|0|2'
  };
  const navigate = vi.fn();
  const count = (entity: WorkbenchEntity): Observable<number> => {
    subscribed.push(entity.name);
    const subject = new BehaviorSubject(entity.name.length);
    counts.set(entity.name, subject);
    return subject;
  };
  const dispose = mountWorkbenchDashboard(host, {
    data: () => state.data,
    count,
    position: () => state.position,
    subscribe: listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    navigate
  });
  const changed = () => listeners.forEach(listener => listener());
  const item = (name: string) =>
    host.querySelector<HTMLElement>(`[data-testid="dashboard-sync-item"][data-item="${name}"]`);
  const card = (name: string) =>
    host.querySelector<HTMLElement>(`[data-testid="dashboard-metric-card"][data-entity="assets/${name}"]`);
  return { host, state, changed, navigate, counts, subscribed, item, card, dispose };
}

describe('工作台的概览 /dashboard（ADMIN-US-247）', () => {
  it('2026-12-11 拍板：快捷操作不回——页面上没有快捷操作区与「快捷操作」文案', () => {
    const page = mount();
    expect(page.host.querySelector('[data-testid="dashboard-quick-actions"]')).toBeNull();
    expect(page.host.textContent).not.toContain('快捷操作');
  });

  it('ADMIN-US-267 既有用例：不显示连接提示与自己的「概览」标题（外壳页签栏已有）；统计卡下给出记录总数，副本打开前不给总数', () => {
    const page = mount();
    const status = () => page.host.querySelector('[data-testid="dashboard-connection-status"]');
    const total = () => page.host.querySelector('[data-testid="dashboard-total"]')?.textContent;
    expect(status()).toBeNull();
    expect(page.host.querySelector('h1')).toBeNull();
    // 三个实体的初值是实体名的长度：Asset 5、AssetCategory 13、AssetEvent 10
    expect(total()).toBe('记录总数：28');
    page.counts.get('Asset')!.next(0);
    expect(total()).toBe('记录总数：23');
    expect(page.host.querySelector('[data-testid="dashboard-empty"]')).toBeNull();
    page.state.data = { ...page.state.data, entities: null };
    page.changed();
    expect(status()).toBeNull();
    expect(total()).toBeUndefined();
  });

  it('ADMIN-US-267 既有用例：各实体的记录数都是 0 时给出空态', () => {
    const page = mount();
    for (const subject of page.counts.values()) subject.next(0);
    expect(page.host.querySelector('[data-testid="dashboard-total"]')?.textContent).toBe('记录总数：0');
    expect(page.host.querySelector('[data-testid="dashboard-empty"]')?.textContent).toContain('当前分支还没有记录');
  });

  it('AC#3 每张统计卡是当前分支该实体的记录数（条），统计卡区不写「记录数」标题与「当前分支」说明；点卡进入该实体在站点根下的页面', () => {
    const page = mount();
    expect(page.host.querySelector('[data-testid="dashboard-page"]')).not.toBeNull();
    expect(page.host.querySelector('[data-testid="dashboard-metrics-scope"]')).toBeNull();
    expect(page.host.querySelector('[data-testid="dashboard-metrics"] h2')).toBeNull();
    const cards = [...page.host.querySelectorAll<HTMLElement>('[data-testid="dashboard-metric-card"]')];
    expect(cards.map(node => node.dataset['entity'])).toEqual([
      'assets/Asset',
      'assets/AssetCategory',
      'assets/AssetEvent'
    ]);
    expect(page.card('Asset')?.dataset['count']).toBe('5');
    expect(page.card('Asset')?.textContent).toContain('资产');
    expect(page.card('Asset')?.textContent).toContain('5 条');
    page.counts.get('Asset')!.next(6);
    expect(page.card('Asset')?.dataset['count']).toBe('6');
    page.card('AssetEvent')!.click();
    expect(page.navigate).toHaveBeenCalledWith('/entities/assets/AssetEvent');
  });

  it('AC#3 分支状态四项：当前分支名、未推送（↑N）、待拉取（↓N，附上次检查时间）、待我审核；点开各自的页面；页面不出现「最近活动」', () => {
    const page = mount();
    expect(page.item('branch')?.textContent).toContain('我的分支');
    expect(page.item('pushable')?.dataset['value']).toBe('2');
    expect(page.item('pullable')?.dataset['value']).toBe('3');
    expect(page.item('pullable')?.textContent).toContain('上次检查');
    expect(page.item('pending-review')?.dataset['value']).toBe('1');
    expect(page.host.textContent).not.toContain('最近活动');
    page.item('pushable')!.click();
    page.item('pullable')!.click();
    page.item('pending-review')!.click();
    expect(page.navigate.mock.calls.map(call => call[0])).toEqual([
      '/my-changes',
      '/my-changes/history',
      '/pulls?group=review'
    ]);
  });

  it('在主干上：当前分支写「主干」；↓N 尚未检查时写明', () => {
    const page = mount({ branch: null, pullable: null, checkedAt: null });
    expect(page.item('branch')?.textContent).toContain('主干');
    expect(page.item('pullable')?.textContent).toContain('尚未检查');
  });

  it('AC#7 离线：统计卡与未推送照常；待拉取与待我审核显示上次的值并标明离线', () => {
    const page = mount({ online: false });
    expect(page.card('Asset')?.dataset['count']).toBe('5');
    expect(page.item('pushable')?.dataset['value']).toBe('2');
    expect(page.item('pullable')?.dataset['value']).toBe('3');
    expect(page.item('pullable')?.querySelector('[data-testid="dashboard-offline"]')).not.toBeNull();
    expect(page.item('pending-review')?.querySelector('[data-testid="dashboard-offline"]')).not.toBeNull();
    expect(page.item('pushable')?.querySelector('[data-testid="dashboard-offline"]')).toBeNull();
  });

  it('AC#8 没有浏览变更请求的权限时不出现「待我审核」；还没读到时写明', () => {
    expect(mount({ reviewVisible: false }).item('pending-review')).toBeNull();
    expect(mount({ pendingReview: null }).item('pending-review')?.textContent).toContain('尚未读到');
  });

  it('AC#2 数据换了（切换分支、拉取、放弃修改）：重新订阅各实体的计数；位置没变时不重订', () => {
    const page = mount();
    expect(page.subscribed).toHaveLength(3);
    page.changed();
    expect(page.subscribed).toHaveLength(3);
    page.state.position = 'b2|0|0';
    page.changed();
    expect(page.subscribed).toHaveLength(6);
  });

  it('AC#6 副本还没打开：写明正在打开，带搜索打开时写明正在为搜索建立索引，不出现空白页', () => {
    const page = mount({ entities: null, indexing: true });
    expect(page.host.querySelector('[data-testid="dashboard-opening"]')).not.toBeNull();
    expect(page.host.querySelector('[data-testid="search-indexing"]')?.textContent).toContain('正在为搜索建立索引');
    expect(page.item('pushable')).not.toBeNull();
  });

  it('卸载：退订计数、清空容器', () => {
    const page = mount();
    const subject = page.counts.get('Asset')!;
    page.dispose();
    expect(subject.observed).toBe(false);
    expect(page.host.childElementCount).toBe(0);
  });
});

describe('按下与松开之间来了刷新（每次刷新整页换成新的元素）', () => {
  it('按住分支状态的一项、按住统计卡时来了刷新：照常跳转，松开之后换上新的数', async () => {
    const page = mount();
    press(
      () => page.item('pushable'),
      '未推送',
      () => {
        page.state.data = { ...page.state.data, pushable: 5 };
        page.changed();
      }
    );
    expect(page.navigate).toHaveBeenLastCalledWith('/my-changes');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(page.item('pushable')?.dataset['value']).toBe('5');
    press(
      () => page.card('Asset'),
      '资产',
      () => page.counts.get('Asset')!.next(8)
    );
    expect(page.navigate).toHaveBeenLastCalledWith('/entities/assets/Asset');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(page.card('Asset')?.dataset['count']).toBe('8');
    page.dispose();
  });
});
