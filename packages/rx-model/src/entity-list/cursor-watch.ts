/**
 * @fileoverview 默认列表的活查询数据源（US-403 AC#14）：把实体游标查询接进列表控制器的 `watch`。
 *
 * 三端默认 `EntityList` 共用：固定条件与用户条件 AND 合并，排序按列表视图生成（分组优先、唯一键收尾），
 * 订阅 `findByCursor` 的前 `limit` 条，每次推送即当前窗口的完整结果。
 */
import type { EntityMetadata, OrderBy } from '@aiao/rx';
import { map, type Observable } from 'rxjs';
import type { EntityListLoadResult, EntityListWatchContext } from './headless.js';
import { buildListViewOrderBy, createListViewState } from './list-view.js';
import type { EntityInstance, FilterQuery } from './types.js';

/** 列表游标查询的选项：条件、排序与条数。 */
export interface EntityListCursorQuery {
  readonly where: FilterQuery;
  readonly orderBy: OrderBy[];
  readonly limit: number;
}

/** 默认列表活查询用到的仓库能力；`Repository.findByCursor` 即满足（实体类型不同，调用方需断言）。 */
export interface EntityListCursorRepository<T> {
  findByCursor(options: EntityListCursorQuery): Observable<T[]>;
}

/** {@link createEntityListCursorWatch} 的选项。 */
export interface EntityListCursorWatchOptions {
  /** 实体元数据：未按列排序时的默认顺序（手动排序实体按手动顺序，其余 `id desc`）；未注册实体为 `undefined` */
  readonly metadata: EntityMetadata | undefined;
  /** 固定条件（如详情页关系视图按父实体过滤），与列表的用户条件 AND 合并 */
  readonly fixedQuery?: FilterQuery;
  /** 读取当前分组字段，分组字段排在最前；分组变化后调用控制器的 `refresh()` 按新分组重新订阅 */
  readonly groupBy?: () => string | null;
}

const EMPTY_FILTER: FilterQuery = { combinator: 'and', rules: [] };

/** 固定条件与用户条件 AND 合并；任一方没有规则时只用另一方，保留它自己的组合方式。 */
const mergeWhere = (fixed: FilterQuery | undefined, user: FilterQuery | undefined): FilterQuery => {
  const query = user ?? EMPTY_FILTER;
  if (!fixed || fixed.rules.length === 0) return query;
  if (query.rules.length === 0) return fixed;
  return { combinator: 'and', rules: [...fixed.rules, ...query.rules] };
};

/**
 * 创建默认列表的活查询数据源，交给列表控制器的 `watch`。
 *
 * @param repository - 实体仓库（`rx.entityManager.getRepository(cls)`）
 * @param options - 元数据、固定条件与分组字段
 * @returns 按控制器上下文订阅游标查询的函数；上下文的 `query` 是用户条件，`sorts` 是用户排序（空即默认顺序）
 *
 * @example
 * ```typescript
 * const list = createEntityListController({
 *   watch: createEntityListCursorWatch(repository, { metadata, fixedQuery }),
 *   pageSize: 100
 * });
 * ```
 */
export function createEntityListCursorWatch<T extends EntityInstance>(
  repository: EntityListCursorRepository<T>,
  options: EntityListCursorWatchOptions
): (context: EntityListWatchContext) => Observable<EntityListLoadResult<T>> {
  const { metadata, fixedQuery, groupBy } = options;
  return context => {
    const view = { ...createListViewState(), sorts: [...context.sorts], groupBy: groupBy?.() ?? null };
    return repository
      .findByCursor({
        where: mergeWhere(fixedQuery, context.query as FilterQuery | undefined),
        orderBy: buildListViewOrderBy(view, metadata),
        limit: context.limit
      })
      .pipe(map(records => ({ records })));
  };
}
