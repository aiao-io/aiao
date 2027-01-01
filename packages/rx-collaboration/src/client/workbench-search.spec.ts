import { Window } from 'happy-dom';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLabels } from './labels.js';
import { press } from './press.testing.js';
import { assetEntities } from './team-entities.testing.js';
import { visibleWorkbenchEntities } from './workbench-overview.js';
import {
  mountWorkbenchSearch,
  type SearchHit,
  type SearchPhase,
  type WorkbenchSearchAvailability,
  type WorkbenchSearchEngine,
  type WorkbenchSearchHandle
} from './workbench-search.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS', 'Event', 'InputEvent'] as const)
    vi.stubGlobal(name, window[name]);
  useLabels({ entity: entity => ({ AssetCategory: '分类', Asset: '资产' })[entity] ?? entity, field: (_, __, d) => d });
});
afterEach(() => {
  useLabels(undefined);
  vi.unstubAllGlobals();
});

/** 搜索句柄的替身：记下查询词与是否已销毁，结果与状态由用例推送。 */
class FakeHandle implements WorkbenchSearchHandle {
  readonly results$ = new BehaviorSubject<readonly SearchHit[]>([]);
  readonly state$ = new BehaviorSubject<SearchPhase>('idle');
  readonly error$ = new BehaviorSubject<Error | undefined>(undefined);
  readonly hasMore$ = new BehaviorSubject(false);
  readonly queries: string[] = [];
  destroyed = false;
  loadMore = vi.fn(async () => undefined);
  setQuery(query: string): void {
    this.queries.push(query);
  }
  destroy(): void {
    this.destroyed = true;
  }
  /** 推一批结果（状态随之为 success / empty）。 */
  settle(hits: readonly SearchHit[]): void {
    this.results$.next(hits);
    this.state$.next(hits.length ? 'success' : 'empty');
  }
}

/** 搜索来源的替身：每次 `search()` 交出一个新句柄。 */
function engine() {
  const handles: FakeHandle[] = [];
  const source: WorkbenchSearchEngine = {
    search: vi.fn(() => {
      const handle = new FakeHandle();
      handles.push(handle);
      return handle;
    })
  };
  return { source, handles, last: () => handles.at(-1)! };
}

const hit = (entity: string, id: string, snippet: string, matchedField = 'name'): SearchHit => ({
  entity,
  collection: entity.toLowerCase(),
  id,
  matchedField,
  snippet
});

/** 挂上搜索页：可用状态、位置键与查询词都可由用例改，改完调 `changed()`。 */
function mount(initial: { availability?: WorkbenchSearchAvailability; query?: string } = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const listeners = new Set<() => void>();
  const searchEngine = engine();
  const entities = visibleWorkbenchEntities(
    assetEntities,
    { namespaces: ['assets'], access: {} },
    {
      status: 'known',
      permissions: ['read']
    }
  ).filter(entity => entity.name !== 'AssetEvent');
  const state = {
    availability:
      initial.availability ??
      ({ state: 'ready', engine: searchEngine.source, entities } as WorkbenchSearchAvailability),
    position: 'branch-a|0',
    query: initial.query ?? '',
    pageSize: 20
  };
  const retry = vi.fn();
  const dispose = mountWorkbenchSearch(host, {
    availability: () => state.availability,
    position: () => state.position,
    subscribe: listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    query: () => state.query,
    remember: query => {
      state.query = query;
    },
    retry,
    pageSize: () => state.pageSize
  });
  const changed = () => listeners.forEach(listener => listener());
  const input = () => host.querySelector<HTMLInputElement>('[data-testid="search-input"]')!;
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new Event('input'));
  };
  const results = () =>
    [...host.querySelectorAll<HTMLElement>('[data-testid="search-result"]')].map(node => node.textContent);
  return { host, state, changed, type, input, results, retry, dispose, engine: searchEngine, entities };
}

describe('工作台的搜索页 /search（ADMIN-US-247）', () => {
  it('AC#1 输入关键词：交给当前分支的搜索句柄；每条结果写明实体与命中字段，只列侧栏出现的实体', () => {
    const page = mount();
    expect(page.host.querySelector('[data-testid="search-page"]')).not.toBeNull();
    expect(page.host.querySelector('[data-testid="search-scope"]')?.textContent).toContain('当前分支');
    // 一级标题由外壳给出（ADMIN-US-291 AC#24）
    expect([page.host.querySelectorAll('h1').length, page.host.querySelectorAll('h2').length]).toEqual([0, 1]);
    page.type('办公');
    const handle = page.engine.last();
    expect(handle.queries).toEqual(['办公']);
    expect(page.state.query).toBe('办公');
    handle.settle([
      hit('AssetCategory', 'c1', '办公设备'),
      hit('Asset', 'a1', '办公桌'),
      hit('AssetEvent', 'e1', '办公室维修', 'summary')
    ]);
    expect(page.results()).toEqual(['分类 · 分类名办公设备', '资产 · 名称办公桌']);
    const first = page.host.querySelector<HTMLElement>('[data-testid="search-result"]')!;
    expect(first.dataset['entity']).toBe('assets/AssetCategory');
    expect(first.dataset['recordId']).toBe('c1');
  });

  it('AC#2 数据换了（保存、放弃、拉取、更新分支、切换分支）：不重新输入，销毁旧句柄、立即清掉旧结果，按同一关键词重查', () => {
    const page = mount();
    page.type('办公');
    const before = page.engine.last();
    before.settle([hit('Asset', 'a1', '办公桌')]);
    page.state.position = 'branch-b|0';
    page.changed();
    expect(before.destroyed).toBe(true);
    expect(page.results()).toEqual([]);
    const after = page.engine.last();
    expect(after).not.toBe(before);
    expect(after.queries).toEqual(['办公']);
    // 旧句柄迟到的结果不再出现
    before.settle([hit('Asset', 'a2', '旧分支的办公椅')]);
    expect(page.results()).toEqual([]);
    after.settle([hit('Asset', 'b1', '新分支的办公桌')]);
    expect(page.results()).toEqual(['资产 · 名称新分支的办公桌']);
  });

  it('ADMIN-US-267 既有用例：每页条数取宿主的偏好；偏好变了不重新输入，按同一关键词以新的每页条数重查', () => {
    const page = mount();
    page.type('资产');
    expect(page.engine.source.search).toHaveBeenLastCalledWith('', expect.objectContaining({ pageSize: 20 }));
    const first = page.engine.last();
    page.state.pageSize = 5;
    page.changed();
    expect(first.destroyed).toBe(true);
    expect(page.engine.source.search).toHaveBeenLastCalledWith('', expect.objectContaining({ pageSize: 5 }));
    expect(page.engine.last().queries).toEqual(['资产']);
  });

  it('位置没变的通知不重建句柄', () => {
    const page = mount();
    page.type('办公');
    page.changed();
    expect(page.engine.handles).toHaveLength(1);
  });

  it('回到搜索页：保留上次的关键词，挂上即按它查询', () => {
    const page = mount({ query: '办公' });
    expect(page.input().value).toBe('办公');
    expect(page.engine.last().queries).toEqual(['办公']);
  });

  it('AC#5 离开搜索页（切到本机库子树、页面卸载）：进行中的查询被中止（句柄销毁），不报错', () => {
    const page = mount();
    page.type('办公');
    const handle = page.engine.last();
    page.dispose();
    expect(handle.destroyed).toBe(true);
    expect(page.host.childElementCount).toBe(0);
  });

  it('查询进行中、没有结果、失败时写明状态', () => {
    const page = mount();
    page.type('办公');
    const handle = page.engine.last();
    handle.state$.next('loading');
    expect(page.host.querySelector('[data-testid="search-state"]')?.textContent).toBe('正在搜索…');
    handle.settle([]);
    expect(page.host.querySelector('[data-testid="search-state"]')?.textContent).toBe('没有找到匹配的记录');
    handle.error$.next(new Error('boom'));
    handle.state$.next('error');
    expect(page.host.querySelector('[data-testid="search-state"]')?.textContent).toBe('搜索失败：boom');
  });

  it('还有下一页时给出「加载更多」', () => {
    const page = mount();
    page.type('办公');
    const handle = page.engine.last();
    handle.settle([hit('Asset', 'a1', '办公桌')]);
    handle.hasMore$.next(true);
    const more = page.host.querySelector<HTMLButtonElement>('[data-testid="search-load-more"]')!;
    more.click();
    expect(handle.loadMore).toHaveBeenCalledTimes(1);
  });

  it('AC#6 建立索引期间：写明正在为搜索建立索引，不出现空白页；完成后按已输入的关键词查询', () => {
    const page = mount({ availability: { state: 'indexing' } });
    expect(page.host.querySelector('[data-testid="search-indexing"]')?.textContent).toContain('正在为搜索建立索引');
    page.type('办公');
    expect(page.engine.handles).toHaveLength(0);
    page.state.availability = { state: 'ready', engine: page.engine.source, entities: page.entities };
    page.changed();
    expect(page.host.querySelector('[data-testid="search-indexing"]')).toBeNull();
    expect(page.engine.last().queries).toEqual(['办公']);
  });

  it('AC#6 建立失败：写明搜索暂不可用与原因并给出重试，输入框停用', () => {
    const page = mount({ availability: { state: 'unavailable', reason: 'backfill failed' } });
    const unavailable = page.host.querySelector<HTMLElement>('[data-testid="search-unavailable"]')!;
    expect(unavailable.textContent).toContain('搜索暂不可用');
    expect(unavailable.textContent).toContain('backfill failed');
    expect(page.input().disabled).toBe(true);
    page.host.querySelector<HTMLButtonElement>('[data-testid="search-retry"]')!.click();
    expect(page.retry).toHaveBeenCalledTimes(1);
  });

  it('副本还没打开：写明正在打开，不出现空白页', () => {
    const page = mount({ availability: { state: 'opening' } });
    expect(page.host.querySelector('[data-testid="search-opening"]')).not.toBeNull();
  });
});

describe('按下与松开之间来了刷新（「重试」与「加载更多」每次换成新的）', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const button = (host: HTMLElement, testid: string) => host.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

  it('按住「加载更多」时搜索句柄推了一次新结果：照常加载，松开之后列出新结果', async () => {
    const page = mount({ query: '办公' });
    const handle = page.engine.last();
    handle.settle([hit('Asset', 'a1', '办公桌')]);
    handle.hasMore$.next(true);
    press(
      () => button(page.host, 'search-load-more'),
      '加载更多',
      () => handle.settle([hit('Asset', 'a1', '办公桌'), hit('Asset', 'a2', '办公椅')])
    );
    expect(handle.loadMore).toHaveBeenCalledOnce();
    await settle();
    expect(page.results()).toHaveLength(2);
    page.dispose();
  });

  it('按住「重试」时来了刷新：照常重试，松开之后换上新的原因', async () => {
    const page = mount({ availability: { state: 'unavailable', reason: '空间不足' } });
    press(
      () => button(page.host, 'search-retry'),
      '重试',
      () => {
        page.state.availability = { state: 'unavailable', reason: '文件损坏' };
        page.changed();
      }
    );
    expect(page.retry).toHaveBeenCalledOnce();
    await settle();
    expect(button(page.host, 'search-unavailable')?.textContent).toContain('文件损坏');
    page.dispose();
  });
});
