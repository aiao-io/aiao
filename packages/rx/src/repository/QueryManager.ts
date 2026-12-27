import { isEqual, performChunk } from '@aiao/utils';
import { Observable } from 'rxjs';
import type { AiaoRx } from '../AiaoRx.js';
import type { AiaoRxEntityId, EntityType, EntityUpdateData } from '../entity/entity.interface.js';
import merge_create from '../query/merge_create.js';
import merge_remove from '../query/merge_remove.js';
import merge_update from '../query/merge_update.js';
import { isStaleEventPayload, readUpdatedAtTime } from '../query/stale-event.utils.js';
import {
  AiaoRxEntityLocalCreatedEventData,
  AiaoRxEntityLocalEventData,
  AiaoRxEntityLocalRemovedEventData,
  AiaoRxEntityLocalUpdatedEventData,
  ENTITY_LOCAL_CREATE_EVENT,
  ENTITY_LOCAL_REMOVE_EVENT,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent
} from '../rx-events.js';
import { deterministicStringify, getEntityStatus, tryGetEntityMetadata } from '../rx-utils.js';
import type { WorktreeTableSet } from '../system/worktree-table-set.js';
import { restoreEventDates } from './event-date-payload.utils.js';
import { Fingerprint } from './fingerprint.utils.js';
import { QueryOptions } from './QueryManager.interface.js';
import { QueryTask, type QueryTaskOptions } from './QueryTask.js';

/**
 * 判断一份增量负载相对缓存实体是否改动了**可见值**。
 *
 * 只看负载里出现过的键：没出现的键这次根本不写，谈不上变化。用 `isEqual` 而不是 `!==`，
 * 与 Proxy 的 set 陷阱同口径 —— 那里也是「值真的不同才记成改动」。
 */
const hasVisibleChange = (entity: object, payload: object): boolean => {
  const current = entity as Record<string, unknown>;
  const incoming = payload as Record<string, unknown>;
  return Object.keys(incoming).some(key => !isEqual(current[key], incoming[key]));
};

/**
 * 判断一份 UPDATE 事件负载是否只改了 `updatedAt` 一个字段。
 *
 * 这类 patch 对「不读 updatedAt」的查询毫无意义：不会改变任何匹配状态、不会改变排序，
 * 纯属无谓刷新。但反过来，只要查询自己读了 `updatedAt` —— `where` 按时间窗过滤，
 * 或者 `orderBy` 按时间戳排序 —— 就必须收下它，否则永远看不到只 bump 时间戳的变更。
 */
const isUpdatedAtOnlyPatch = (entity: AiaoRxEntityLocalEventData): boolean => {
  const patch = (entity as { patch?: Record<string, unknown> }).patch;
  if (!patch) return false;
  const keys = Object.keys(patch);
  return keys.length === 1 && keys[0] === 'updatedAt';
};

/**
 * 规则或排序字段读的是不是某个实体的 `updatedAt`。
 *
 * @remarks
 * 主实体写成 `updatedAt`，经关系读写成以 `.updatedAt` 结尾的路径（`author.updatedAt`）。
 * 不追究路径落在哪个实体上：判错的代价只是多合并一次，判漏则是查询停在旧答案上。
 */
const readsUpdatedAt = (field: unknown): boolean =>
  typeof field === 'string' && (field === 'updatedAt' || field.endsWith('.updatedAt'));

/**
 * 判断 `where` 是否读了任何实体的 `updatedAt`：递归穿透嵌套规则组，以及 EXISTS / NOT EXISTS
 * 的子查询（规则上的 `where`）。
 */
const whereReadsUpdatedAt = (where: unknown): boolean => {
  if (!where || typeof where !== 'object') return false;
  const rules = (where as { rules?: unknown[] }).rules;
  if (!Array.isArray(rules)) return false;
  return rules.some(rule => {
    const item = rule as { field?: unknown; rules?: unknown[]; where?: unknown };
    if (Array.isArray(item.rules)) return whereReadsUpdatedAt(item);
    return readsUpdatedAt(item.field) || whereReadsUpdatedAt(item.where);
  });
};

/**
 * 收集 `where` 在主实体上直接读的字段名：穿透嵌套规则组；跨关系的路径（`author.name`）与
 * EXISTS 子查询（规则上的 `where`）读的是别的实体，不算。
 */
const whereColumns = (where: unknown, columns = new Set<string>()): Set<string> => {
  const rules = (where as { rules?: unknown[] } | undefined)?.rules;
  if (!Array.isArray(rules)) return columns;
  for (const rule of rules) {
    const item = rule as { field?: unknown; rules?: unknown[]; where?: unknown };
    if (Array.isArray(item.rules)) whereColumns(item, columns);
    else if (item.where === undefined && typeof item.field === 'string' && !item.field.includes('.')) {
      columns.add(item.field);
    }
  }
  return columns;
};

/**
 * 收集 `orderBy` 在主实体上直接读的字段名：只看顶层的 `field`（排序没有嵌套规则组）；
 * 带 `.` 的跨关系路径读的是别的实体，不算。
 */
const orderByColumns = (orderBy: unknown, columns = new Set<string>()): Set<string> => {
  if (!Array.isArray(orderBy)) return columns;
  for (const item of orderBy) {
    const field = (item as { field?: unknown }).field;
    if (typeof field === 'string' && !field.includes('.')) columns.add(field);
  }
  return columns;
};

/**
 * 判断一组排序规则是否读了任何实体的 `updatedAt`。
 *
 * @remarks
 * 只看 `orderBy` 顶层的 `field`：排序不像 `where` 那样有嵌套规则组。
 */
const orderByReadsUpdatedAt = (orderBy: unknown): boolean =>
  Array.isArray(orderBy) && orderBy.some(item => readsUpdatedAt((item as { field?: unknown }).field));

export type MergeQueryTaskCreateFn<T extends EntityType = EntityType> = (
  task: QueryTask<T>,
  entities: AiaoRxEntityLocalCreatedEventData<T>[]
) => void;

export type MergeQueryTaskUpdateFn<T extends EntityType = EntityType> = (
  task: QueryTask<T>,
  entities: AiaoRxEntityLocalUpdatedEventData<T>[]
) => void;

export type MergeQueryTaskRemoveFn<T extends EntityType = EntityType> = (
  task: QueryTask<T>,
  entities: AiaoRxEntityLocalRemovedEventData<T>[]
) => void;

interface CreateTaskOptions<T extends EntityType, RT> {
  /**
   * 查询选项
   */
  options: QueryOptions<T>;
  /**
   * 查询执行函数，见 {@link QueryTaskOptions.runner}
   */
  runner: QueryTaskOptions<T, RT>['runner'];
  /**
   * 结果指纹计算方法
   */
  getFingerprint: (result: RT) => Fingerprint[];
  /**
   * 不由 where 表达的额外实体依赖
   */
  relationEntityTypes?: Iterable<EntityType>;
  /**
   * 是否把结果按实体或实体数组自动缓存
   * @default true
   */
  autoCache?: boolean;
}

/**
 * 查询缓存管理器
 *
 * 用于管理查询任务的缓存和执行
 * - 需要根据查询条件记录观察表的依赖关系
 * - 统一计算何时 js 计算，何时重新执行 sql，减少适配器的开发难度
 * - 未来配置 Repository 里的规则，与远程进行 pull/push
 *
 * 核心功能：
 * 1. 查询结果缓存：相同查询条件复用缓存结果
 * 2. 订阅管理：管理多个观察者的订阅和取消订阅
 * 3. 自动清理：当没有观察者时自动清理缓存
 * 4. 响应式刷新：支持手动刷新和自动刷新查询结果
 */
export class QueryManager<T extends EntityType> {
  /** 查询任务缓存 Map，key 为查询条件的 hash 值 */
  readonly #query_task_map = new Map<string, QueryTask<T>>();
  /** where 依赖计数 Map，key 为实体类型，value 为依赖该实体的查询任务数量 */
  readonly #dep_entity_type_map = new Map<EntityType, number>();

  #query_task_merge_create_map = new Map<string, MergeQueryTaskCreateFn<T>>();
  #query_task_merge_update_map = new Map<string, MergeQueryTaskUpdateFn<T>>();
  #query_task_merge_remove_map = new Map<string, MergeQueryTaskRemoveFn<T>>();

  #need_change_handler!: (event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent) => void;

  /**
   * 本实体类型每一行最近见过的版本（`updatedAt` 毫秒数），只记 UPDATE 的新态与 DELETE 前的最后一版。
   *
   * @remarks
   * 变更事件分批投递，不同写入路径之间不保序：撤销直接派发的 DELETE 可以先于原先那次保存的
   * CREATE 送达。CREATE 的 JS 增量合并照单全收的话，已经删掉、改过的行就按过期负载回到结果里。
   * 见过不早于 CREATE 负载的版本，说明这条 CREATE 已经过期，交回 SQL 重算——判多只是多查一次，
   * 判漏是结果里多一行库里没有的数据。迟到窗口是毫秒级，只留最近 {@link QueryManager.#MAX_SEEN_VERSIONS} 行。
   */
  readonly #seen_versions = new Map<AiaoRxEntityId, number>();

  static readonly #MAX_SEEN_VERSIONS = 1024;

  /**
   * 构造函数
   *
   * @param rx AiaoRx 实例，用于访问数据库和事件系统
   * @param EntityType 实体类型，用于标识当前管理的实体
   */
  constructor(
    protected readonly rx: AiaoRx,
    protected readonly EntityType: T
  ) {
    // 初始化数据库变更监听
    this.#init_db_changes();
    this.#dep_entity_type_map.set(this.EntityType, 1);
  }

  destroy() {
    this.rx.removeEventListener(ENTITY_LOCAL_CREATE_EVENT, this.#need_change_handler);
    this.rx.removeEventListener(ENTITY_LOCAL_UPDATE_EVENT, this.#need_change_handler);
    this.rx.removeEventListener(ENTITY_LOCAL_REMOVE_EVENT, this.#need_change_handler);
    // 逐个 clean 再 clear：只 clear() 的话 destroy$ 永不触发 —— 查询管道继续跑、
    // 观察者永远等不到 complete、依赖计数也不会归还。clean() 会回调 #on_clean 删表项，
    // 因此先快照再遍历。
    for (const task of Array.from(this.#query_task_map.values())) {
      task.clean();
    }
    this.#query_task_map.clear();
    this.#seen_versions.clear();
  }

  /**
   * 创建查询任务
   *
   * 此方法根据查询选项创建或复用缓存的查询任务
   * - 使用查询类型和选项的 hash 值作为缓存 key
   * - 如果缓存中已存在相同的查询，直接返回缓存的任务
   * - 每个查询任务管理多个观察者，当最后一个观察者取消订阅时自动清理任务
   *
   * @param taskOptions 查询任务选项
   * @returns 查询任务对象，包含 result$ 用于订阅查询结果
   */
  public createTask<RT = unknown>(taskOptions: CreateTaskOptions<T, RT>): QueryTask<T, RT> {
    // 根据查询类型和选项生成唯一的缓存键
    const cacheKey = deterministicStringify(taskOptions.options);
    const cachedTask = this.#resolve_task(cacheKey, taskOptions);
    // 创建结果流，管理观察者的生命周期
    cachedTask.result$ = this.#create_result_stream(cacheKey, taskOptions);
    return cachedTask;
  }

  /**
   * 本管理器当前是否有查询依赖该实体类型（US-023）。
   *
   * @param entityType - 待判定的实体类型
   * @returns 依赖计数表里存在该键时为 `true`
   *
   * @remarks
   * 依赖集由每个任务的 `where` 推导（见 `entity_type_dependencies`），因此「A 的查询
   * 引用了 B」在这里表现为 A 的管理器持有 B 的计数。本仓储自身的实体类型在构造期就
   * 计过一次，永远为 `true`。
   *
   * 内部接口：给 `Repository` 判断一次失效上报要不要往下走，不属于公开 API。
   */
  hasDependency(entityType: EntityType): boolean {
    return this.#dep_entity_type_map.has(entityType);
  }

  /**
   * 重跑依赖了给定实体类型之一的查询任务（US-023）。
   *
   * @param entityTypes - 被上报失效的实体类型集合
   *
   * @remarks
   * 按**任务粒度**匹配而不是一刀切全表重跑：`QueryTask.relationEntityTypes` 是该任务
   * 自己的依赖集（构造期必含自身实体类型），与入参有交集才重跑。同一个仓储上
   * `where` 各不相同的查询，只有真的引用了被上报实体的那些才回远端。
   *
   * 内部接口：给 `Repository` 的失效监听器调用，不属于公开 API。
   */
  refreshDependentTasks(entityTypes: ReadonlySet<EntityType>): void {
    for (const task of Array.from(this.#query_task_map.values())) {
      for (const dependency of task.relationEntityTypes) {
        if (entityTypes.has(dependency)) {
          task.refresh();
          break;
        }
      }
    }
  }

  /**
   * 重跑全部查询任务（US-314 B1.4）。
   *
   * @remarks
   * 本实例换挂了一套业务表，所有结果都可能换了一份，没有「只重跑相关的」可言。
   * 内部接口：给 `Repository.refreshAllQueries` 调用，不属于公开 API。
   */
  refreshAllTasks(): void {
    for (const task of Array.from(this.#query_task_map.values())) task.refresh();
  }

  /**
   * 重读全部查询任务：别的标签页离开，它最后几笔写入可能没来得及通知（US-009）。
   *
   * @remarks
   * 与 {@link QueryManager.refreshAllTasks} 的差别见 {@link QueryTask.reread}：失败时保留当前结果与订阅。
   * 内部接口：给 `Repository.rereadAllQueries` 调用，不属于公开 API。
   */
  rereadAllTasks(): void {
    for (const task of Array.from(this.#query_task_map.values())) task.reread();
  }

  registerMergeCreateFn(taskType: string, fn: MergeQueryTaskCreateFn<T>) {
    this.#query_task_merge_create_map.set(taskType, fn);
  }

  registerMergeUpdateFn(taskType: string, fn: MergeQueryTaskUpdateFn<T>) {
    this.#query_task_merge_update_map.set(taskType, fn);
  }

  registerMergeRemoveFn(taskType: string, fn: MergeQueryTaskRemoveFn<T>) {
    this.#query_task_merge_remove_map.set(taskType, fn);
  }

  /**
   * 创建新的查询任务
   *
   * @param taskOptions 查询任务选项
   * @param cacheKey 缓存键
   * @returns 新创建的查询任务
   */
  /**
   * 取回该 cacheKey 当前**存活**的任务，没有就新建并入表
   *
   * @remarks
   * 「不在表里」有两种成因：首次查询，或上一批订阅者全部退订后任务被 `clean()` 摘掉。
   * 两者都必须新建 —— 被 clean 的任务其管道已被 `takeUntil(destroy$)` 终结、
   * `#is_first_run` 永久为 `true`，复用它只会先推一个陈旧结果、然后永远不再更新。
   *
   * @param cacheKey 缓存键
   * @param taskOptions 查询任务选项
   * @returns 存活的查询任务
   */
  #resolve_task<RT>(cacheKey: string, taskOptions: CreateTaskOptions<T, RT>): QueryTask<T, RT> {
    const cached = this.#query_task_map.get(cacheKey) as unknown as QueryTask<T, RT> | undefined;
    if (cached) return cached;
    const task = this.#create_new_task(cacheKey, taskOptions);
    this.#query_task_map.set(cacheKey, task as unknown as QueryTask<T>);
    return task;
  }

  #create_new_task<RT>(cacheKey: string, options: CreateTaskOptions<T, RT>): QueryTask<T, RT> {
    // 直接创建查询任务实例
    const task = new QueryTask<T, RT>({
      cacheKey,
      ...options,
      entityType: this.EntityType,
      rx: this.rx,
      depEntityTypeMap: this.#dep_entity_type_map,
      serialize: this.#serialize,
      onClean: this.#detach_task,
      onError: this.#detach_task
    });
    return task;
  }

  /**
   * 把任务从缓存表摘下，按身份比对。
   *
   * @remarks
   * 两个调用点：任务被清理，或一轮查询失败（错误会终结它的全部观察者，分发途中重订阅的
   * 要落到新任务上重新执行）。同一键下可能已经是接替它的新任务，只按键删会把新任务一起摘掉。
   */
  #detach_task = (key: string, task: object): void => {
    if (this.#query_task_map.get(key) === task) this.#query_task_map.delete(key);
  };

  #serialize = (data: AiaoRxEntityLocalEventData<T>): InstanceType<T> => {
    const entityType = data.entityType || this.rx.schemaManager.getEntityType(data.entity, data.namespace)!;
    // 按负载形态取值，不按负载里的 `type`：CREATE / UPDATE 的 `patch` 非空，DELETE 的 `patch` 为 `null`、
    // 字段在 `inversePatch` 里（见各事件载荷的契约）。`AiaoRxChange` 元事件的 `type` 写的是那条变更行记录的
    // 业务操作——记录一次删除的变更行，CREATE 元事件的 `type` 是 `'DELETE'`、整行却在 `patch` 里，
    // 按 `type` 取值会合出一个只有 id 的实体
    const payload = { id: data.id, ...(data.patch ?? data.inversePatch) };
    // 载荷可能来自变更记录的原始 JSON（合并 / 拉取路径），日期是字符串；先还原成 `Date`，
    // 下面的单调性守卫与可见值比较、以及造出的实体才有统一的类型。
    // 探测元数据而不是直取：未装饰 `@Entity` 的类型（查询管线单测里的替身）没有元数据，也就没有日期属性可还原
    const metadata = tryGetEntityMetadata(entityType);
    const entityData = (metadata ? restoreEventDates(metadata, payload) : payload) as EntityUpdateData<T>;
    // P0-004 单调性守卫：命中缓存时 `createEntityRef` 会走 `EntityStatus.replace`，
    // 而 `replace` 的 `Object.assign(this.target, data)` **绕过 Proxy**，同时把 `_origin`
    // 重设为新 target、`_modified` 归零。事件迟到时这会把用户尚未保存的编辑连同 origin
    // 一起打回旧值；用户再编辑成同一个值会被 proxy 的 `isEqual` 判成「没变」→ patch 为空
    // → `save()` **静默 no-op**。即写丢了且全程无错误。
    const cached = this.rx.entityManager.getEntityRef(entityType, data.id);
    if (cached && isStaleEventPayload(cached, entityData)) return cached as InstanceType<T>;

    // 外部事件的 patch 不保证带 `updatedAt`（`notifyExternalUpdate` 允许只发业务字段，
    // 上面 `_need_change` 还会专门丢掉「只有 updatedAt」的 patch），指纹的前两段（id@updatedAt）
    // 表达不了这次变化。而下面 `createEntityRef` 命中缓存时走的是 `EntityStatus.replace`——
    // 那条路径**故意不推进内容修订号**，因为它同时服务查询结果回填（含 SQL 派生列如
    // `hasChildren`/`level`），在那里推进会让树查询自激发射。
    //
    // 所以「这是外部事件」这个信息只有这里知道：在写入前比出可见值到底变没变，变了就显式补一位，
    // 否则 `QueryTask.#next` 把「值变了」判成「结果没变」，活查询订阅者永远停在旧值上。
    //
    // 本地 UPDATE 走到这里时缓存实体早已是新值（用户经 Proxy 改的），diff 为空、不会多发一次。
    //
    // 事件晚于另一个查询的回填时，这里同样比不出差异；那种情况各查询是否还欠一次推送不一样，
    // 由 `QueryTask` 按自己上次推送的时刻判断。
    const contentChanged = cached ? hasVisibleChange(cached, entityData) : false;
    const entity = this.rx.entityManager.createEntityRef(entityType, entityData, { modified: false, local: true });
    if (contentChanged) getEntityStatus(entity).markContentChanged();
    // `createEntityRef` 现在如实返回 `EntityInstanceType<T>`，而查询管线（`QueryTask.serialize`
    // 及其下游 merge_*）整条还写着 `InstanceType<T>` —— 后者因 `EntityType` 的构造签名是
    // `new (...args: never[])` 而恒等于 `any`（见 `EntityInstanceType` 的 TSDoc）。
    // 这一句是两种写法的接缝：管线整体换成 `EntityInstanceType<T>` 是另一件事，不在本次范围内。
    return entity as InstanceType<T>;
  };

  /**
   * 创建结果流
   *
   * 该方法为每个订阅者创建一个 Observable，并管理订阅的生命周期：
   * 1. 新订阅时，如果有缓存结果，立即返回
   * 2. 首次订阅时，触发查询执行
   * 3. 取消订阅时，自动清理资源
   *
   * @remarks
   * 流绑定的是 **cacheKey**，不是某一个 `QueryTask` 实例：调用方（Angular async 管道随
   * `@if` 反复挂载、`switchMap` 重入、两次 `firstValueFrom`）随时可能在退订后再订阅同一个
   * `result$`，而退订会 `clean()` 掉任务。每次订阅重新取活任务，才不会复活一个已终结的管道。
   *
   * @param cacheKey 缓存键
   * @param taskOptions 查询任务选项，任务被清理后据此重建
   */
  #create_result_stream<RT>(cacheKey: string, taskOptions: CreateTaskOptions<T, RT>): Observable<RT> {
    return new Observable<RT>(observer => {
      const task = this.#resolve_task(cacheKey, taskOptions);
      // 增加观察者计数
      task.observerCount++;

      // 如果已有缓存结果，立即发送给新订阅者（热启动）
      if (task.result !== undefined) {
        observer.next(task.result);
      }

      // 将观察者添加到集合中
      task.observers.add(observer);
      task.run();

      // 返回清理函数（当订阅者取消订阅时调用）
      return (): void => {
        // 减少观察者计数
        task.observerCount--;
        // 从观察者集合中移除
        task.observers.delete(observer);

        // 当没有观察者时，清理整个任务以释放资源
        if (task.observerCount <= 0) {
          task.clean();
        }
      };
    });
  }

  /**
   * 把一次实体变更事件按类型合并进单个查询任务的缓存。
   *
   * @param task - 目标查询任务
   * @param event - 本次实体变更事件
   * @param entities - 已过滤到与该事件相关的实体负载
   *
   * @remarks
   * **错误在这里收口**，每个任务独立兜底：合并策略（含插件注册的自定义策略）抛错时，
   * 该任务退回一次整查 `refresh()`，其余任务不受影响。
   *
   * 用 `refresh()` 而不是就地吞掉：增量合并失败意味着这个任务的缓存**已经和库不一致**，
   * 静默返回会把脏数据一直留在订阅者手里；重跑一次查询是唯一能保证正确的收尾。
   */
  #merge_event_into_task(
    task: QueryTask<T>,
    event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent,
    entities: AiaoRxEntityLocalEventData[]
  ): void {
    try {
      // 「只有 updatedAt」的 patch 是否无意义，取决于查询本身读不读 updatedAt：
      // where 引用了 updatedAt（按时间窗过滤的 count/find）、或 orderBy 按 updatedAt 排序
      // （「最近更新」列表）都要保留，否则过滤掉，省下不会改变匹配状态的无效刷新。
      // 关系上的也算：`author.updatedAt`、EXISTS 子查询里的 `updatedAt` 读的是关联实体的时间戳。
      // 必须在每个任务里判，不能在事件批次层一刀切 —— 一刀切会让依赖 updatedAt 的查询
      // 永远收不到单字段时间戳变更。
      let target_entities = entities;
      if (event.type === ENTITY_LOCAL_UPDATE_EVENT) {
        const options = task.options as { where?: unknown; orderBy?: unknown };
        if (!whereReadsUpdatedAt(options.where) && !orderByReadsUpdatedAt(options.orderBy)) {
          target_entities = entities.filter(entity => !isUpdatedAtOnlyPatch(entity));
          if (target_entities.length === 0) {
            return;
          }
        }
      }
      switch (event.type) {
        case ENTITY_LOCAL_CREATE_EVENT: {
          if (
            target_entities.some(
              entity => this.#is_superseded_create(entity) || this.#lacks_query_columns(task, entity)
            )
          ) {
            task.refresh();
            return;
          }
          const merge_create_fn = this.#query_task_merge_create_map.get(task.type) || merge_create;
          merge_create_fn(task, target_entities as AiaoRxEntityLocalCreatedEventData<T>[]);
          return;
        }
        case ENTITY_LOCAL_UPDATE_EVENT: {
          const merge_update_fn = this.#query_task_merge_update_map.get(task.type) || merge_update;
          merge_update_fn(task, target_entities as AiaoRxEntityLocalUpdatedEventData<T>[]);
          return;
        }
        case ENTITY_LOCAL_REMOVE_EVENT: {
          const merge_remove_fn = this.#query_task_merge_remove_map.get(task.type) || merge_remove;
          merge_remove_fn(task, target_entities as AiaoRxEntityLocalRemovedEventData<T>[]);
          return;
        }
      }
    } catch (error) {
      console.error('[QueryManager] 查询缓存合并失败，退回整查', error);
      task.refresh();
    }
  }

  /** 这条负载是不是本管理器的实体类型。 */
  #is_own_entity(data: AiaoRxEntityLocalEventData): boolean {
    return this.rx.schemaManager.getEntityType(data.entity, data.namespace) === this.EntityType;
  }

  /**
   * 记下 UPDATE 的新态、DELETE 前最后一版的 `updatedAt`（见 {@link QueryManager.#seen_versions}）。
   *
   * @param event - 本次实体变更事件
   *
   * @remarks
   * 没有活任务时也要记：之后才建的任务首查已在删除之后，迟到的 CREATE 一样会把行加回去。
   */
  #remember_versions(event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent): void {
    if (event.type === ENTITY_LOCAL_CREATE_EVENT) return;
    for (const data of event.entities) {
      // 先判实体类型：每个 QueryManager 都会收到全库的事件，别人的实体不必先解析时间
      if (!this.#is_own_entity(data)) continue;
      const at = readUpdatedAtTime(event.type === ENTITY_LOCAL_REMOVE_EVENT ? data.inversePatch : data.patch);
      if (at === undefined) continue;
      const id = data.id as AiaoRxEntityId;
      if ((this.#seen_versions.get(id) ?? -Infinity) >= at) continue;
      this.#seen_versions.delete(id);
      this.#seen_versions.set(id, at);
      if (this.#seen_versions.size > QueryManager.#MAX_SEEN_VERSIONS) {
        this.#seen_versions.delete(this.#seen_versions.keys().next().value!);
      }
    }
  }

  /**
   * CREATE 负载是否已被同一行更晚（或同一版）的 UPDATE / DELETE 取代。
   *
   * @param data - CREATE 事件里的一条负载
   * @returns 取代时为 `true`；没见过这一行的更新或删除时为 `false`
   *
   * @remarks
   * 与被删那一版同时间戳也算过期：删除发生在那一版之后。撤销 / 重做写出的是单调递增的新时间戳，
   * 删除之后的重建因此不会被误判。CREATE 负载缺 `updatedAt` 时证明不了它更新，同样按过期处理。
   */
  #is_superseded_create(data: AiaoRxEntityLocalEventData): boolean {
    if (!this.#is_own_entity(data)) return false;
    const seen = this.#seen_versions.get(data.id as AiaoRxEntityId);
    if (seen === undefined) return false;
    return (readUpdatedAtTime(data.patch) ?? -Infinity) <= seen;
  }

  /**
   * CREATE 负载是否缺查询要读的列（`where` 的条件列或 `orderBy` 的排序列）。
   *
   * @param task - 要合并进去的查询任务
   * @param data - CREATE 事件里的一条负载
   * @returns 缺任何一个主实体上被 `where` 或 `orderBy` 读的列时为 `true`
   *
   * @remarks
   * JS 增量合并按「CREATE 负载是完整的行」判断成员资格与位置。负载缺 `where` 要读的列时（只带 `id`、
   * 适配器只发了部分字段），缺的列按空值判：把属于结果的行丢掉，订阅者停在旧结果上，而库里这一行已经存在。
   * 缺 `orderBy` 要读的列时，行按 `undefined` 参与排序：顺序错，`limit` 窗口里也会留下不该留的行、
   * 漏掉该进窗口的行。两种情况都证明不了成员资格或位置，只能回库里查。
   *
   * 主键 `id` 由事件自带，不算缺；关系名与跨关系路径（`author.name`）不是主实体的列，不看。
   */
  #lacks_query_columns(task: QueryTask<T>, data: AiaoRxEntityLocalEventData): boolean {
    const metadata = tryGetEntityMetadata(this.EntityType);
    if (!metadata) return false;
    const { where, orderBy } = task.options as { where?: unknown; orderBy?: unknown };
    const patch = (data.patch ?? {}) as Record<string, unknown>;
    for (const column of whereColumns(where, orderByColumns(orderBy))) {
      if (column !== 'id' && metadata.propertyMap.has(column) && !(column in patch)) return true;
    }
    return false;
  }

  /**
   * 过滤出与当前查询任务相关、且本实例挂着的那套表读得到的实体负载（US-314 B2.3）。
   *
   * @param event - 本次实体变更事件
   * @param tableSet - 按哪一套表判定
   * @returns 相关的实体负载
   *
   * @remarks
   * 别的可写检出位写的行不在这套表里，合进来会把缓存里同 id 的实体改成另一套表上的值。
   */
  #relevant_entities(
    event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent,
    tableSet: WorktreeTableSet
  ): AiaoRxEntityLocalEventData[] {
    return event.entities.filter(d => {
      const entityType = this.rx.schemaManager.getEntityType<T>(d.entity, d.namespace);
      return (
        entityType &&
        this.#dep_entity_type_map.has(entityType) &&
        tableSet.accepts(this.rx.schemaManager.getEntityMetadata(d.entity, d.namespace), d.tableSetSuffix)
      );
    });
  }

  /**
   * 分片的消费函数：在**执行时**而不是接收时核对任务与表集。
   *
   * @param event - 本次实体变更事件
   * @param received - 接收事件时的表集与按它筛好的负载
   * @returns 交给 `performChunk` 的消费函数
   *
   * @remarks
   * 分片排在 `requestIdleCallback` 之后，接收与执行之间什么都可能发生：
   * - 任务被 `clean()` 摘掉（最后一个订阅者退订、`destroy()`）。合进去不会有人看，却会经
   *   `#serialize` 往身份缓存里写一个没人持有的实体，跳过；
   * - 实例换挂了另一套表（`mountWorktreeTableSet()`）。接收时筛好的负载属于旧那一套：
   *   合进来，主表的行就进了影子表的查询结果，还被 `createEntityRef` 打上新表集的身份。
   *   按执行时挂着的那套重新筛：成员实体在旧表上的行被筛掉，两套表共用的主表实体照常合入。
   *   换挂本身会让全部查询重跑，筛掉的不会丢。
   */
  #queued_merge(
    event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent,
    received: { readonly tableSet: WorktreeTableSet; readonly entities: AiaoRxEntityLocalEventData[] }
  ): (task: QueryTask<T>) => void {
    let { tableSet, entities } = received;
    return task => {
      if (this.#query_task_map.get(task.cacheKey) !== task) return;
      const current = this.rx.worktreeTableSet;
      if (current !== tableSet) {
        tableSet = current;
        entities = this.#relevant_entities(event, current);
      }
      if (entities.length > 0) this.#merge_event_into_task(task, event, entities);
    };
  }

  /**
   * 初始化数据库变更监听
   *
   * 该方法监听实体的增删改事件，并使用增量更新策略优化查询缓存：
   * - 只处理与当前查询相关的实体类型变更
   * - 使用分块处理避免阻塞主线程
   * - 针对不同的事件类型调用相应的缓存合并策略
   */
  #init_db_changes() {
    /**
     * 处理实体变更事件
     *
     * @param event 实体变更事件（创建、更新、修补或删除）
     */
    const _need_change = (event: EntityLocalCreatedEvent | EntityLocalUpdatedEvent | EntityLocalRemovedEvent) => {
      this.#remember_versions(event);
      // 如果没有活跃的查询任务，直接返回（性能优化）。
      // 代价：身份缓存只在合并时经 `#serialize` 收到 UPDATE，没有任务时实例停在旧值。之后的查询
      // 命中这个实例，UPDATE 门控只验得出列齐不齐、验不出值已落后（登记在 roadmap 零散收尾项）。
      if (this.#query_task_map.size === 0) {
        return;
      }

      const tableSet = this.rx.worktreeTableSet;
      const entities = this.#relevant_entities(event, tableSet);

      // 如果有相关的实体变更，执行增量缓存更新
      if (entities.length) {
        // 使用分块处理，避免一次性处理大量任务导致性能问题。
        //
        // 每个 task 各自 try/catch（见 #merge_event_into_task）：consumer 一旦把错误抛给
        // performChunk，它会 reject `done` 并**停止排后续分片** —— 同一批里排在后面的
        // 查询任务一条都不会再合并，缓存停在事件之前的样子，且没有任何人去纠正它。
        // 一个查询的合并策略出问题不该让另一个查询显示脏数据。
        void performChunk(
          Array.from(this.#query_task_map.values()),
          this.#queued_merge(event, { tableSet, entities })
        ).done.catch((error: unknown) => {
          // 走到这里说明是分片调度自身出错（consumer 已不会抛）。不向上抛：
          // 这是事件监听器，抛出去只会变成另一条无人接管的错误。
          console.error('[QueryManager] 查询缓存分片调度失败', error);
        });
      }
    };

    this.#need_change_handler = _need_change;

    // 注册各种实体变更事件的监听器
    this.rx.addEventListener(ENTITY_LOCAL_CREATE_EVENT, _need_change);
    this.rx.addEventListener(ENTITY_LOCAL_UPDATE_EVENT, _need_change);
    this.rx.addEventListener(ENTITY_LOCAL_REMOVE_EVENT, _need_change);
  }
}
