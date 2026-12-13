/**
 * 协作界面里的概览与搜索页（ADMIN-US-247）：把同步工作台内核、控制器与工作台副本接到 {@link mountWorkbenchDashboard} 与
 * {@link mountWorkbenchSearch}。两页同「分支」页：在重绘之间复用同一个元素，离开分区时卸载；搜索的关键词在离开搜索页再回来时保留
 * （同一个协作界面之内）。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rxdb';
import type { Observable } from 'rxjs';
import { noSpaceAccess } from '../space-features.js';
import type { CollaborationController } from './controller.js';
import { element } from './elements.js';
import type { SyncWorkbench } from './sync-workbench.js';
import { teamSearchIndexing } from './team-database.js';
import type { Translate } from './translate.js';
import { mountWorkbenchDashboard, type WorkbenchDashboardData } from './workbench-dashboard.js';
import {
  pendingReviewCount,
  visibleWorkbenchEntities,
  type WorkbenchEntity,
  type WorkbenchEntityVisibility
} from './workbench-overview.js';
import { workbenchSearchEngine } from './workbench-palette.js';
import { mountWorkbenchSearch, type WorkbenchSearchAvailability } from './workbench-search.js';

/**
 * 宿主交给概览与搜索页的设置（ADMIN-US-247、ADMIN-US-267）：搜索每页条数取外壳偏好；变化经 `subscribe` 通知，两页随之重绘或重查。
 * 概览按 2026-12-11 拍板已不含快捷操作，不再需要宿主的入口。
 */
export interface WorkbenchPageSettings {
  /** 搜索每页条数（外壳偏好「搜索每页条数」，已归一到允许的范围） */
  readonly searchPageSize: () => number;
  /** 订阅设置的变化 */
  readonly subscribe: (listener: () => void) => () => void;
}

/** 接线要用到的东西。 */
export interface WorkbenchPagesInput {
  readonly workbench: SyncWorkbench;
  readonly controller: CollaborationController;
  readonly navigate: (path: string) => void;
  /** 实体的可见范围；不给时工作台副本注册的实体都出现、没有所需权限的声明 */
  readonly visibility?: WorkbenchEntityVisibility;
  /** 搜索暂不可用时的重试：带搜索插件重开工作台副本 */
  readonly retrySearch: () => void;
  /** 宿主的设置；不给时每页 20 条 */
  readonly settings?: WorkbenchPageSettings;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 两页的挂载与卸载。 */
export interface WorkbenchPages {
  /** 概览页的元素（重绘之间复用） */
  dashboard(): HTMLElement;
  /** 搜索页的元素（重绘之间复用） */
  search(): HTMLElement;
  /** 这一屏不再显示的页卸载掉 */
  sweep(shown: readonly HTMLElement[]): void;
  /** 全部卸载 */
  dispose(): void;
}

/**
 * 接上概览与搜索页。
 *
 * @param input - 内核、控制器、导航与可见范围
 * @returns 两页的挂载与卸载
 */
export function workbenchPages(input: WorkbenchPagesInput): WorkbenchPages {
  const { workbench, controller } = input;
  let query = '';
  let memo: { readonly rxdb: unknown; readonly grants: string; readonly entities: readonly WorkbenchEntity[] } | null =
    null;
  const mounted = new Map<'dashboard' | 'search', { node: HTMLElement; dispose: () => void }>();

  /** 出现的实体：库与授权不变时是同一个数组（概览据此判断要不要重订计数，搜索页据此列结果）。 */
  const entities = (): readonly WorkbenchEntity[] | null => {
    const database = controller.teamDatabase();
    if (!database) return null;
    const grants = controller.grants();
    const key = JSON.stringify(grants);
    if (memo?.rxdb === database.rxdb && memo.grants === key) return memo.entities;
    const registered = database.rxdb.config.entities;
    memo = {
      rxdb: database.rxdb,
      grants: key,
      entities: visibleWorkbenchEntities(registered, visibilityOf(registered), grants)
    };
    return memo.entities;
  };
  const visibilityOf = (registered: readonly EntityType[]): WorkbenchEntityVisibility =>
    input.visibility ?? {
      namespaces: [...new Set(registered.map(type => getEntityMetadata(type).namespace))],
      access: noSpaceAccess
    };
  /** 当前数据的位置：分支、轮次与 ↑N；换了库也算（概览据此重订计数，搜索页据此决定要不要换句柄重查）。 */
  const position = (): string => {
    const { branch, round, pushable } = workbench.state;
    return JSON.stringify([branch?.id ?? null, round, pushable, controller.teamDatabase()?.rxdb.config.dbName ?? null]);
  };
  const data = (): WorkbenchDashboardData => {
    const state = workbench.state;
    const user = controller.user;
    const snapshot = controller.snapshot;
    return {
      entities: entities(),
      indexing: teamSearchIndexing.value,
      branch: !state.branch || state.branch.state === 'trunk' ? null : state.branch.name,
      pushable: state.pushable,
      pullable: state.pullable,
      checkedAt: state.checkedAt,
      pendingReview: user && snapshot ? pendingReviewCount(controller.reviewInbox) : null,
      reviewVisible: controller.feature('browse-changes').state === 'available',
      online: state.online
    };
  };
  const count = (entity: WorkbenchEntity): Observable<number> =>
    controller
      .teamDatabase()!
      .rxdb.entityManager.getRepository(entity.type)
      .count({ where: { combinator: 'and', rules: [] } } as never);
  const subscribe = (listener: () => void): (() => void) => {
    const unsubscribers = [
      workbench.subscribe(listener),
      teamSearchIndexing.subscribe(listener),
      ...(input.settings ? [input.settings.subscribe(listener)] : [])
    ];
    controller.addEventListener('change', listener);
    return () => {
      unsubscribers.forEach(unsubscribe => unsubscribe());
      controller.removeEventListener('change', listener);
    };
  };
  const availability = (): WorkbenchSearchAvailability => {
    const database = controller.teamDatabase();
    if (!database) return { state: teamSearchIndexing.value ? 'indexing' : 'opening' };
    if (database.search.state === 'unavailable') return database.search;
    const engine = workbenchSearchEngine(database.rxdb);
    return engine ? { state: 'ready', engine, entities: entities() ?? [] } : { state: 'unavailable', reason: null };
  };
  const page = (name: 'dashboard' | 'search'): HTMLElement => {
    const existing = mounted.get(name);
    if (existing) return existing.node;
    const node = element('div');
    const shared = { subscribe, position, translate: input.translate, subscribeLanguage: input.subscribeLanguage };
    const dispose =
      name === 'dashboard' ?
        mountWorkbenchDashboard(node, { ...shared, data, count, navigate: input.navigate })
      : mountWorkbenchSearch(node, {
          ...shared,
          availability,
          query: () => query,
          remember: next => {
            query = next;
          },
          retry: input.retrySearch,
          pageSize: input.settings?.searchPageSize
        });
    mounted.set(name, { node, dispose });
    return node;
  };
  const drop = (name: 'dashboard' | 'search') => {
    mounted.get(name)?.dispose();
    mounted.delete(name);
  };
  return {
    dashboard: () => page('dashboard'),
    search: () => page('search'),
    sweep: shown => {
      for (const [name, item] of [...mounted]) if (!shown.includes(item.node)) drop(name);
    },
    dispose: () => {
      for (const name of [...mounted.keys()]) drop(name);
    }
  };
}
