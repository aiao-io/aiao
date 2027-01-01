/**
 * 工作台的搜索页（ADMIN-US-247，`/search`）：协作包里的一份原生 DOM，约定同 `mountBranches()`——自己订阅、自己重绘，返回卸载函数；三端由
 * 同一个工作台宿主挂它（路由清单的 `search` 段）。
 *
 * @remarks
 * 范围是工作台当前分支此设备上的数据，含未推送的修改；不搜本机库、别的分支与云端。搜索句柄在本地实体事件与表集变化时自己静默重查
 * （平台搜索插件）；当前数据的位置（分支、轮次、未推送数）变了时本页销毁句柄、立即清掉旧结果，按同一关键词重新查询——句柄没有公开的
 * 刷新方法。卸载即销毁句柄，进行中的查询随之中止（AC#5）。沿用本机库搜索页的 testid：`search-page`、`search-input`、`search-results`、
 * `search-result`；建立索引期间 `search-indexing`，暂不可用 `search-unavailable` 与 `search-retry`（AC#6）。
 */
import { getEntityMetadata } from '@aiao/rx';
import type { Observable, Subscription } from 'rxjs';
import { button, element, userElement } from './elements.js';
import { declaredFieldText, entityText } from './labels.js';
import { steadyPaint } from './press-hold.js';
import { tx, useTranslation, type Translate } from './translate.js';
import type { WorkbenchEntity } from './workbench-overview.js';

/** 一条命中（平台 `SearchResult` 里本页读的字段）。 */
export interface SearchHit {
  readonly entity: string;
  readonly collection: string;
  readonly id: string;
  readonly matchedField: string;
  readonly snippet: string;
}

/** 搜索句柄的状态（平台 `SearchState`）。 */
export type SearchPhase = 'idle' | 'loading' | 'success' | 'empty' | 'error';

/** 本页用到的搜索句柄成员（平台 `SearchHandle` 的子集）。 */
export interface WorkbenchSearchHandle {
  readonly results$: Observable<readonly SearchHit[]>;
  readonly state$: Observable<SearchPhase>;
  readonly error$: Observable<Error | undefined>;
  readonly hasMore$: Observable<boolean>;
  setQuery(query: string): void;
  loadMore(): Promise<void>;
  destroy(): void;
}

/** 搜索来源：装了搜索插件的工作台副本（平台 `SearchSourceLike`）。 */
export interface WorkbenchSearchEngine {
  search(
    query: string,
    options: { readonly debounce: number; readonly pageSize: number; readonly snippetLength: number }
  ): WorkbenchSearchHandle;
}

/**
 * 工作台副本里的搜索此刻可不可用：副本还没打开、正在为搜索建立索引、可用（带搜索来源与出现的实体），或暂不可用（带原因，工厂没装
 * 搜索插件时原因为 null）。
 */
export type WorkbenchSearchAvailability =
  | { readonly state: 'opening' }
  | { readonly state: 'indexing' }
  | { readonly state: 'ready'; readonly engine: WorkbenchSearchEngine; readonly entities: readonly WorkbenchEntity[] }
  | { readonly state: 'unavailable'; readonly reason: string | null };

/** 挂载搜索页的选项。 */
export interface WorkbenchSearchOptions {
  readonly availability: () => WorkbenchSearchAvailability;
  /** 当前数据的位置键：变了即销毁句柄、按同一关键词重查（切换分支、拉取、更新分支、保存与放弃修改） */
  readonly position: () => string;
  /** 订阅可用状态与位置的变化 */
  readonly subscribe: (listener: () => void) => () => void;
  /** 上次输入的关键词（离开搜索页再回来时保留） */
  readonly query: () => string;
  /** 记下输入的关键词 */
  readonly remember: (query: string) => void;
  /** 搜索暂不可用时的重试：带搜索插件重开工作台副本 */
  readonly retry: () => void;
  /** 每页条数（宿主的「搜索每页条数」偏好），默认 20；变了即按同一关键词重查（经 `subscribe` 通知） */
  readonly pageSize?: () => number;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 句柄与它的订阅、来源与位置。 */
interface Live {
  readonly handle: WorkbenchSearchHandle;
  readonly engine: WorkbenchSearchEngine;
  readonly position: string;
  readonly subscription: Subscription;
}

/** 默认每页条数。 */
const defaultPageSize = 20;

/**
 * 挂载工作台的搜索页。
 *
 * @param host - 容器元素
 * @param options - 可用状态、位置、关键词与重试
 * @returns 卸载函数：销毁搜索句柄（中止进行中的查询）并清空容器
 */
export function mountWorkbenchSearch(host: HTMLElement, options: WorkbenchSearchOptions): () => void {
  useTranslation(options.translate);
  const page = element('div', '', 'flex flex-col gap-4');
  page.dataset['testid'] = 'search-page';
  const title = element('h2', '', 'text-xl font-semibold');
  const scope = element('p', '', 'text-sm text-base-content/70');
  scope.dataset['testid'] = 'search-scope';
  const field = element('input', '', 'input w-full max-w-md');
  field.type = 'search';
  field.dataset['testid'] = 'search-input';
  field.value = options.query();
  const notice = element('div', '', 'flex flex-col gap-2 empty:hidden');
  const status = element('p', '', 'text-sm text-base-content/70 empty:hidden');
  status.dataset['testid'] = 'search-state';
  status.setAttribute('role', 'status');
  const list = element('div', '', 'flex flex-col gap-2');
  list.dataset['testid'] = 'search-results';
  const more = element('div', '', 'empty:hidden');
  page.append(title, scope, field, notice, status, list, more);
  host.replaceChildren(page);
  let live: Live | null = null;
  let hits: readonly SearchHit[] = [];
  let phase: SearchPhase = 'idle';
  let failure: Error | undefined;
  let hasMore = false;
  // 「重试」与「加载更多」随每次变化换成新的：指针按着时推迟到松开
  const statics = steadyPaint(renderStatic, notice);
  const results = steadyPaint(renderResults, more);

  const drop = () => {
    live?.subscription.unsubscribe();
    live?.handle.destroy();
    live = null;
    hits = [];
    phase = 'idle';
    failure = undefined;
    hasMore = false;
  };
  const attach = (engine: WorkbenchSearchEngine, position: string) => {
    const pageSize = options.pageSize?.() ?? defaultPageSize;
    const handle = engine.search('', { debounce: 300, pageSize, snippetLength: 64 });
    const subscription = handle.results$.subscribe(next => {
      hits = next;
      results.follow();
    });
    subscription.add(
      handle.state$.subscribe(next => {
        phase = next;
        results.follow();
      })
    );
    subscription.add(
      handle.error$.subscribe(next => {
        failure = next;
        results.follow();
      })
    );
    subscription.add(
      handle.hasMore$.subscribe(next => {
        hasMore = next;
        results.follow();
      })
    );
    live = { handle, engine, position, subscription };
    if (field.value.trim()) handle.setQuery(field.value);
  };
  /** 按可用状态与位置跟上：来源或位置变了就换一个句柄（旧结果立即清掉）。 */
  const follow = () => {
    const availability = options.availability();
    const engine = availability.state === 'ready' ? availability.engine : null;
    // 每页条数并进位置：偏好变了同样换一个句柄、按同一关键词重查
    const position = engine ? `${options.position()}|${options.pageSize?.() ?? defaultPageSize}` : '';
    if (live?.engine === engine && live?.position === position) {
      statics.follow();
      return;
    }
    drop();
    if (engine) attach(engine, position);
    statics.follow();
    results.follow();
  };
  function renderStatic(): void {
    const availability = options.availability();
    title.textContent = tx('搜索');
    scope.textContent = tx('范围是当前分支在此设备上的数据，含未推送的修改');
    field.placeholder = tx('输入关键词搜索记录');
    field.setAttribute('aria-label', tx('搜索记录'));
    field.disabled = availability.state === 'unavailable';
    notice.replaceChildren(...noticeOf(availability));
  }
  function noticeOf(availability: WorkbenchSearchAvailability): HTMLElement[] {
    if (availability.state === 'opening') return [line('search-opening', '正在打开工作台副本…')];
    if (availability.state === 'indexing') return [line('search-indexing', '正在为搜索建立索引，完成后即可搜索')];
    if (availability.state !== 'unavailable') return [];
    const box = element(
      'div',
      '',
      'alert alert-warning alert-soft text-base-content flex flex-wrap items-center gap-2 text-sm'
    );
    box.dataset['testid'] = 'search-unavailable';
    box.setAttribute('role', 'alert');
    const reason =
      availability.reason === null ?
        tx('搜索暂不可用：此工作台副本没有装上搜索')
      : tx('搜索暂不可用：为搜索建立索引失败（{v0}）。实体页、概览、推送与拉取照常可用', { v0: availability.reason });
    box.append(
      element('span', reason, 'flex-1', true),
      button('重试', () => options.retry(), false, { tone: 'default', size: 'xs', testid: 'search-retry' })
    );
    return [box];
  }
  function renderResults(): void {
    const availability = options.availability();
    const entities = availability.state === 'ready' ? availability.entities : [];
    const shown = hits.flatMap(item => {
      const entity = entities.find(candidate => candidate.name === item.entity);
      return entity ? [resultNode(entity, item)] : [];
    });
    list.replaceChildren(...shown);
    status.textContent = statusText();
    more.replaceChildren(
      ...(hasMore && live ?
        [
          button('加载更多', () => live?.handle.loadMore(), phase === 'loading', {
            size: 'sm',
            testid: 'search-load-more'
          })
        ]
      : [])
    );
  }
  function statusText(): string {
    if (phase === 'loading') return tx('正在搜索…');
    if (phase === 'error') return tx('搜索失败：{v0}', { v0: failure?.message ?? '' });
    if (phase === 'empty' && field.value.trim()) return tx('没有找到匹配的记录');
    return '';
  }
  field.addEventListener('input', () => {
    options.remember(field.value);
    live?.handle.setQuery(field.value);
  });
  follow();
  const unsubscribe = options.subscribe(follow);
  const unsubscribeLanguage = options.subscribeLanguage?.(() => {
    statics.follow();
    results.follow();
  });
  return () => {
    statics.dispose();
    results.dispose();
    unsubscribe();
    unsubscribeLanguage?.();
    drop();
    host.replaceChildren();
  };
}

/** 一条结果：实体 · 命中字段，下面是摘要（用户内容）。结果今天不可点（与本机库的搜索页一致）。 */
function resultNode(entity: WorkbenchEntity, item: SearchHit): HTMLElement {
  const node = element('div', '', 'flex flex-col gap-1 rounded-box bg-base-200 p-3');
  node.dataset['testid'] = 'search-result';
  node.dataset['entity'] = `${entity.namespace}/${entity.name}`;
  node.dataset['recordId'] = item.id;
  const declared = getEntityMetadata(entity.type).propertyMap.get(item.matchedField)?.displayName ?? item.matchedField;
  const where = `${tx(entityText(entity.name))} · ${tx(declaredFieldText(entity.name, item.matchedField, declared))}`;
  node.append(
    element('span', where, 'text-sm font-medium', true),
    userElement('span', item.snippet, 'text-sm text-base-content/70')
  );
  return node;
}

/** 一行说明。 */
function line(testid: string, text: string): HTMLElement {
  const node = element('p', text, 'text-sm text-base-content/70');
  node.dataset['testid'] = testid;
  node.setAttribute('role', 'status');
  return node;
}
