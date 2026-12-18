/**
 * @fileoverview 按实体仓库装配的列表控制器（US-403 AC#14）。
 *
 * 三端默认 `EntityList` 共用这一份装配：活查询取数（固定条件 AND 用户条件，排序按列表视图），撤销 / 重做接历史作用域，
 * 合并写入经 `entityManager.mutations` 一次落库，删除调用实体自己的 `remove()`，重排落到 `Repository.reorder()`。
 * 组件只同步输入、报告错误。
 */
import { getEntityMetadata, type AiaoRx, type EntityType, type OrderBy } from '@aiao/rx';
import {
  deriveRowCapabilities,
  type EntityCapabilities,
  type EntityCapabilityContext
} from '../entity-capabilities.js';
import { QueryTableController } from '../entity-table/headless.js';
import { createEntityListCursorWatch, type EntityListCursorRepository } from './cursor-watch.js';
import type { EntityListControllerOptions, EntityListHistorySource } from './headless.js';
import { applyEntityRowChanges } from './row-changes.js';
import type { EntityInstance, FilterQuery } from './types.js';

/** 无限滚动每次多取的条数，与 `findByCursor` 缺省的一页同一口径。 */
const PAGE_SIZE = 100;

/** {@link RepositoryListController} 的构造选项：默认 `EntityList` 三端从组件输入里取这些值。 */
export interface RepositoryListControllerOptions {
  /** 实体所在的数据库 */
  readonly rx: Pick<AiaoRx, 'entityManager'>;
  /** 当前实体类；未注册实体或独立数据源时为 `undefined`：没有活查询与重排，记录为空 */
  readonly entity: EntityType | undefined;
  /** 固定条件（如详情页关系视图按父实体过滤），与用户条件 AND 合并，并据此判定能否重排 */
  readonly fixedQuery?: FilterQuery;
  /** 撤销 / 重做的历史来源，通常为 `rx.versionManager.history()` */
  readonly history: EntityListHistorySource;
  /** 初始的用户条件，之后经 `setQuery` 同步 */
  readonly query: FilterQuery;
  /** 初始的用户排序（空即默认顺序），之后经 `setSorts` 同步 */
  readonly sorts: readonly OrderBy[];
  /** 初始的分组字段，之后经 `setGroupBy` 同步 */
  readonly groupBy: string | null;
  /** 初始的能力上下文与实体级能力，之后经 `setCapabilityContext` 同步 */
  readonly capabilityContext: EntityCapabilityContext;
  readonly capabilities: EntityCapabilities | undefined;
  /** 合并写入落库失败：字段已还原，这一批照常结算，错误交给宿主报告 */
  readonly onUpdateError: (error: unknown) => void;
}

/** 活查询排序与按行能力在构造之后还会变的那部分输入。 */
interface RepositoryListView {
  groupBy: string | null;
  capabilityContext: EntityCapabilityContext;
}

/** 由构造选项与可变的展示输入生成列表控制器选项。 */
function repositoryListOptions(
  options: RepositoryListControllerOptions,
  view: RepositoryListView
): EntityListControllerOptions<EntityInstance> {
  const { rx, entity, fixedQuery } = options;
  const metadata = entity ? getEntityMetadata(entity) : undefined;
  const repository = entity ? rx.entityManager.getRepository(entity) : undefined;
  return {
    query: options.query,
    sorts: options.sorts,
    pageSize: PAGE_SIZE,
    // 关联选择弹窗里先勾选、再筛选找下一条：勾选跨筛选与排序保留，与默认列表改用控制器之前一致
    retainSelection: true,
    capabilities: options.capabilities,
    history: options.history,
    watch:
      repository &&
      createEntityListCursorWatch(repository as unknown as EntityListCursorRepository<EntityInstance>, {
        metadata,
        fixedQuery,
        groupBy: () => view.groupBy
      }),
    onCreate: async data => {
      const created = new (entity as unknown as new (data: Record<string, unknown>) => EntityInstance)(data);
      await created.save();
      return created;
    },
    onUpdateMany: rows =>
      applyEntityRowChanges(rows, records =>
        rx.entityManager.mutations({
          create: new Map(),
          update: new Map([[entity as EntityType, records as Set<never>]]),
          remove: new Map()
        })
      ).catch(options.onUpdateError),
    onDelete: record => record.remove(),
    reorder: metadata && {
      metadata,
      fixedQuery,
      canEditRow: record => deriveRowCapabilities(metadata, record, view.capabilityContext).canEdit,
      commit: ({ id, prevId, nextId }) => repository!.reorder(id as never, { prevId, nextId } as never)
    }
  };
}

/**
 * 按实体仓库装配的列表控制器（默认 `EntityList` 用）：活查询模式的查询表格控制器，另收分组字段与能力上下文两项展示输入。
 *
 * @remarks 有订阅者时才订阅活查询。查询、排序经 `setQuery` / `setSorts` 同步，与普通列表控制器一致。
 *
 * @example
 * ```typescript
 * const list = createRepositoryListController({
 *   rx,
 *   entity: Todo,
 *   history: rx.versionManager.history(),
 *   query: { combinator: 'and', rules: [] },
 *   sorts: [],
 *   groupBy: null,
 *   capabilityContext: { grants: rx.grants.snapshot },
 *   capabilities: deriveEntityCapabilities(getEntityMetadata(Todo), { grants: rx.grants.snapshot }),
 *   onUpdateError: console.error
 * });
 * ```
 */
export class RepositoryListController extends QueryTableController<EntityInstance> {
  readonly #view: RepositoryListView;

  constructor(options: RepositoryListControllerOptions) {
    const view: RepositoryListView = { groupBy: options.groupBy, capabilityContext: options.capabilityContext };
    super(repositoryListOptions(options, view));
    this.#view = view;
  }

  /** 分组字段排在活查询排序的最前：变了就按新分组重新订阅，期间保留已显示的记录。 */
  setGroupBy(groupBy: string | null): void {
    if (this.#view.groupBy === groupBy) return;
    this.#view.groupBy = groupBy;
    this.refresh().catch(() => undefined);
  }

  /**
   * 替换能力上下文与实体级能力：按行能力随之重读，重排判定重新发布。
   * @remarks 授权快照或外部只读变化时实体级能力不一定变，按行能力却可能变了，所以总是重新发布。
   */
  setCapabilityContext(context: EntityCapabilityContext, capabilities: EntityCapabilities | undefined): void {
    this.#view.capabilityContext = context;
    this.setCapabilities(capabilities);
  }
}

/** 创建按实体仓库装配的列表控制器，见 {@link RepositoryListController}。 */
export function createRepositoryListController(options: RepositoryListControllerOptions): RepositoryListController {
  return new RepositoryListController(options);
}
