import { Window } from 'happy-dom';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PullRequest } from '../model.js';
import { spaceFeatureState, type SpaceFeatureKey, type SpaceGrants } from '../space-features.js';
import type { CollaborationController } from './controller.js';
import type { SyncWorkbench, SyncWorkbenchState } from './sync-workbench.js';
import { teamSearchIndexing, type TeamSearchStatus } from './team-database.js';
import { assetEntities } from './team-entities.testing.js';
import { workbenchPages } from './workbench-pages.js';

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
});
afterEach(() => {
  teamSearchIndexing.set(false);
  vi.unstubAllGlobals();
});

const pr = (id: string, authorId: string, status: PullRequest['status'] = 'review'): PullRequest => ({
  id,
  taskId: 't',
  authorId,
  title: id,
  description: '',
  target: 'shared',
  status,
  revision: 1,
  candidateId: null,
  subscribers: [],
  autoMerge: null
});

/** 内核、控制器与工作台副本的替身：只有接线读的部分。 */
function harness() {
  const kernelListeners = new Set<() => void>();
  const counted: string[] = [];
  const state = {
    branch: { id: 'b1', name: '我的分支', state: 'local' } as SyncWorkbenchState['branch'],
    round: 0,
    pushable: 2,
    pullable: 3 as number | null,
    checkedAt: 1_700_000_000_000 as number | null,
    online: true
  };
  const workbench = {
    get state() {
      return state as unknown as SyncWorkbenchState;
    },
    subscribe: (listener: () => void) => {
      kernelListeners.add(listener);
      return () => void kernelListeners.delete(listener);
    }
  } as unknown as SyncWorkbench;
  const plugins = { search: 1 };
  const rxdb = {
    config: { entities: assetEntities, dbName: 'team-db' },
    getPlugins: (name: string) => (name === 'search' ? Array.from({ length: plugins.search }) : []),
    search: vi.fn(() => ({
      results$: new BehaviorSubject([]),
      state$: new BehaviorSubject('idle'),
      error$: new BehaviorSubject(undefined),
      hasMore$: new BehaviorSubject(false),
      setQuery: vi.fn(),
      loadMore: vi.fn(),
      destroy: vi.fn()
    })),
    entityManager: {
      getRepository: (type: { name: string }) => ({
        count: () => {
          counted.push(type.name);
          return new BehaviorSubject(7);
        }
      })
    }
  };
  const controllerState = {
    database: undefined as { rxdb: typeof rxdb; search: TeamSearchStatus } | undefined,
    grants: { status: 'known', permissions: ['read', 'review'] } as SpaceGrants,
    snapshot: { prs: [pr('a', 'other'), pr('b', 'me'), pr('c', 'other', 'merged')] } as { prs: PullRequest[] } | null,
    // 待我审核取变更请求收件箱（ADMIN-US-265）
    reviewInbox: { ids: ['a'], readAt: 1 } as { ids: string[]; readAt: number } | null
  };
  class FakeController extends EventTarget {
    readonly user = { id: 'me' };
    get snapshot() {
      return controllerState.snapshot;
    }
    get reviewInbox() {
      return controllerState.reviewInbox;
    }
    teamDatabase = () => controllerState.database;
    grants = () => controllerState.grants;
    feature = (key: SpaceFeatureKey) => spaceFeatureState(key, controllerState.grants);
  }
  const controller = new FakeController() as unknown as CollaborationController;
  const navigate = vi.fn();
  const retrySearch = vi.fn();
  const settingListeners = new Set<() => void>();
  const settings = { pageSize: 20 };
  const pages = workbenchPages({
    workbench,
    controller,
    navigate,
    retrySearch,
    settings: {
      searchPageSize: () => settings.pageSize,
      subscribe: listener => {
        settingListeners.add(listener);
        return () => void settingListeners.delete(listener);
      }
    },
    visibility: { namespaces: ['assets'], access: { 'assets/AssetEvent': { requires: ['edit'] } } }
  });
  const kernel = () => kernelListeners.forEach(listener => listener());
  const open = (search: TeamSearchStatus = { state: 'ready' }) => {
    controllerState.database = { rxdb, search };
    controller.dispatchEvent(new Event('change'));
  };
  const settingsChanged = () => settingListeners.forEach(listener => listener());
  return {
    pages,
    state,
    controllerState,
    controller,
    kernel,
    open,
    rxdb,
    plugins,
    counted,
    navigate,
    retrySearch,
    settings,
    settingsChanged
  };
}

describe('协作界面里的概览与搜索页接线（ADMIN-US-247）', () => {
  it('AC#3 概览读内核与控制器：当前分支名、↑N、↓N、上次检查时间；待我审核取变更请求收件箱（ADMIN-US-265）；统计卡只列侧栏出现的实体', () => {
    const h = harness();
    h.open();
    const node = h.pages.dashboard();
    const item = (name: string) => node.querySelector<HTMLElement>(`[data-item="${name}"]`)!;
    expect(item('branch').textContent).toContain('我的分支');
    expect(item('pushable').dataset['value']).toBe('2');
    expect(item('pullable').dataset['value']).toBe('3');
    expect(item('pending-review').dataset['value']).toBe('1');
    const cards = [...node.querySelectorAll<HTMLElement>('[data-testid="dashboard-metric-card"]')];
    // AC#8 维护记录的菜单声明了只读成员没有的 edit：统计卡不出现
    expect(cards.map(card => card.dataset['entity'])).toEqual(['assets/Asset', 'assets/AssetCategory']);
    expect(cards.every(card => card.dataset['count'] === '7')).toBe(true);
    // 快捷操作按 2026-12-11 拍板不回
    expect(node.querySelector('[data-testid="dashboard-quick-actions"]')).toBeNull();
  });

  it('ADMIN-US-267 既有用例：宿主设置——搜索每页条数随宿主偏好更新', () => {
    const h = harness();
    h.open();
    h.pages.search();
    expect(h.rxdb.search).toHaveBeenLastCalledWith('', expect.objectContaining({ pageSize: 20 }));
    h.settings.pageSize = 5;
    h.settingsChanged();
    expect(h.rxdb.search).toHaveBeenLastCalledWith('', expect.objectContaining({ pageSize: 5 }));
  });

  it('在主干上写「主干」；切换分支（位置变了）重新订阅计数，位置没变不重订', () => {
    const h = harness();
    h.open();
    const node = h.pages.dashboard();
    expect(h.counted).toHaveLength(2);
    h.kernel();
    expect(h.counted).toHaveLength(2);
    h.state.branch = { id: 'main', name: '', state: 'trunk' } as SyncWorkbenchState['branch'];
    h.kernel();
    expect(h.counted).toHaveLength(4);
    expect(node.querySelector('[data-item="branch"]')?.textContent).toContain('主干');
  });

  it('收件箱为空时待我审核为 0；收件箱或工作台元数据还没读到时写明尚未读到', () => {
    const h = harness();
    h.controllerState.reviewInbox = { ids: [], readAt: 1 };
    h.open();
    expect(h.pages.dashboard().querySelector<HTMLElement>('[data-item="pending-review"]')?.dataset['value']).toBe('0');
    h.controllerState.reviewInbox = null;
    h.kernel();
    expect(h.pages.dashboard().querySelector('[data-item="pending-review"]')?.textContent).toContain('尚未读到');
    h.controllerState.reviewInbox = { ids: [], readAt: 1 };
    h.controllerState.snapshot = null;
    h.kernel();
    expect(h.pages.dashboard().querySelector('[data-item="pending-review"]')?.textContent).toContain('尚未读到');
  });

  it('AC#6 搜索页：副本还没打开时按「正在建立索引」与「正在打开」写明；打开之后可用；搜索暂不可用时写明原因并经重试重开', () => {
    const h = harness();
    teamSearchIndexing.set(true);
    const node = h.pages.search();
    expect(node.querySelector('[data-testid="search-indexing"]')).not.toBeNull();
    teamSearchIndexing.set(false);
    expect(node.querySelector('[data-testid="search-opening"]')).not.toBeNull();
    h.open();
    expect(node.querySelector('[data-testid="search-opening"]')).toBeNull();
    expect(h.rxdb.search).toHaveBeenCalledTimes(1);
    h.open({ state: 'unavailable', reason: 'backfill failed' });
    expect(node.querySelector('[data-testid="search-unavailable"]')?.textContent).toContain('backfill failed');
    node.querySelector<HTMLButtonElement>('[data-testid="search-retry"]')!.click();
    expect(h.retrySearch).toHaveBeenCalledTimes(1);
  });

  it('搜索的关键词在离开搜索页再回来时保留；sweep 卸掉不再显示的页、下次重新挂上', () => {
    const h = harness();
    h.open();
    const first = h.pages.search();
    const field = first.querySelector<HTMLInputElement>('[data-testid="search-input"]')!;
    field.value = '办公';
    field.dispatchEvent(new window.Event('input') as unknown as Event);
    h.pages.sweep([]);
    const second = h.pages.search();
    expect(second).not.toBe(first);
    expect(second.querySelector<HTMLInputElement>('[data-testid="search-input"]')!.value).toBe('办公');
    h.pages.dispose();
    expect(second.childElementCount).toBe(0);
  });
});
