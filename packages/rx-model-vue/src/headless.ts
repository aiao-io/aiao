/** Vue 的 headless API 聚合入口。 */
import {
  createEntityDetailController,
  createEntityDialogController,
  createEntityListController,
  createQueryBuilderController,
  createQueryTableController,
  type EntityDetailController,
  type EntityDetailControllerOptions,
  type EntityDetailSnapshot,
  type EntityDialogController,
  type EntityDialogControllerOptions,
  type EntityDialogSnapshot,
  type EntityInstance,
  type EntityListController,
  type EntityListControllerOptions,
  type EntityListSnapshot,
  type QueryBuilderController,
  type QueryBuilderControllerOptions,
  type QueryBuilderSnapshot,
  type QueryTableController,
  type QueryTableControllerOptions,
  type QueryTableSnapshot
} from '@aiao/rx-model/headless';
import { onBeforeUnmount, shallowRef, toRaw, watch, watchEffect, type ShallowRef } from 'vue';
export { useEntityForm, useEntityFormHeadless, type UseEntityFormResult } from './entity-form/headless';

type Subscribable<TSnapshot> = { snapshot: TSnapshot; subscribe(listener: () => void): () => void; dispose(): void };
function useController<TController extends Subscribable<TSnapshot>, TSnapshot>(
  factory: () => TController
): { readonly controller: TController; readonly snapshot: ShallowRef<TSnapshot> } {
  const controller = factory();
  const snapshot = shallowRef(controller.snapshot);
  const unsubscribe = controller.subscribe(() => {
    snapshot.value = controller.snapshot;
  });
  onBeforeUnmount(() => {
    unsubscribe();
    controller.dispose();
  });
  return { controller, snapshot };
}

/** UseQueryBuilderResult 的控制器与响应式快照。 */
export interface UseQueryBuilderResult<T = Record<string, unknown>> {
  readonly controller: QueryBuilderController<T>;
  readonly snapshot: ShallowRef<QueryBuilderSnapshot<T>>;
}
/** Vue 查询构建器绑定，深度同步字段元数据。 */
export function useQueryBuilder<T = Record<string, unknown>>(
  options: QueryBuilderControllerOptions<T> = {}
): UseQueryBuilderResult<T> {
  const result = useController<QueryBuilderController<T>, QueryBuilderSnapshot<T>>(() =>
    createQueryBuilderController(options)
  );
  watch(
    () => options.fields,
    fields => {
      if (fields) result.controller.setFields(fields);
    },
    { deep: true, immediate: true }
  );
  return result;
}
/** useQueryBuilderHeadless 的等价命名别名。 */
export const useQueryBuilderHeadless = useQueryBuilder;

/** UseEntityListResult 的控制器与响应式快照。 */
export interface UseEntityListResult<T extends EntityInstance = EntityInstance> {
  readonly controller: EntityListController<T>;
  readonly snapshot: ShallowRef<EntityListSnapshot<T>>;
}
/**
 * 列表与查询表格共用的输入同步：一次深度监听六项输入，变化判定与应用次序交给核心 `syncInput`。
 * 构造时已应用初始输入，因此不做 immediate 回放。
 */
function watchListInput<T extends EntityInstance>(
  controller: EntityListController<T>,
  options: EntityListControllerOptions<T>
): void {
  watch(
    () => ({
      query: options.query,
      sorts: options.sorts,
      page: options.page,
      pageSize: options.pageSize,
      records: options.records,
      capabilities: options.capabilities
    }),
    input => controller.syncInput(input),
    { deep: true }
  );
}

/**
 * 列表控制器只在创建时读取的对象选项按原对象传入。
 * @remarks 选项放进 `reactive()` 时，读出来的历史来源与重排配置是深层代理：实体元数据里冻结的 Map 经代理读取违反
 * Proxy 不变式而抛错，历史插件的流也不该被逐层追踪。它们不随宿主更新，用不到响应性。
 */
function constructorOptions<T extends EntityInstance>(
  options: EntityListControllerOptions<T>
): EntityListControllerOptions<T> {
  return { ...options, history: toRaw(options.history), reorder: toRaw(options.reorder) };
}

/** Vue 实体列表绑定；查询、排序、分页、记录与能力输入只同步真正变化的项。 */
export function useEntityList<T extends EntityInstance = EntityInstance>(
  options: EntityListControllerOptions<T> = {}
): UseEntityListResult<T> {
  const result = useController<EntityListController<T>, EntityListSnapshot<T>>(() =>
    createEntityListController(constructorOptions(options))
  );
  watchListInput(result.controller, options);
  return result;
}
/** useEntityListHeadless 的等价命名别名。 */
export const useEntityListHeadless = useEntityList;

/** UseEntityDetailResult 的控制器与响应式快照。 */
export interface UseEntityDetailResult {
  readonly controller: EntityDetailController;
  readonly snapshot: ShallowRef<EntityDetailSnapshot>;
}
/** Vue 实体详情绑定；配置变更不会丢弃草稿。 */
export function useEntityDetail(options: EntityDetailControllerOptions): UseEntityDetailResult {
  const result = useController<EntityDetailController, EntityDetailSnapshot>(() =>
    createEntityDetailController(options)
  );
  watch(
    () => options.fields,
    fields => result.controller.form.setFields(fields),
    { deep: true, immediate: true }
  );
  // 撤下 mode 等于恢复未传入时的默认 edit，与共享控制器及 Angular / React 绑定一致
  watch(
    () => options.mode,
    mode => result.controller.form.setMode(mode ?? 'edit'),
    { immediate: true }
  );
  // 与 useEntityForm 相同：在 watchEffect 里重读候选，跟随 provider 读取的 ref 刷新
  watchEffect(() => result.controller.form.setRelatedEntityProvider(options.relatedEntityProvider));
  watch(
    [() => options.data, () => options.entity],
    ([data, entity]) => {
      if (data !== undefined) result.controller.form.setData(data);
      else if (entity !== undefined) result.controller.form.setEntity(entity);
    },
    { deep: true, immediate: true }
  );
  return result;
}
/** useEntityDetailHeadless 的等价命名别名。 */
export const useEntityDetailHeadless = useEntityDetail;

/** UseEntityDialogResult 的控制器与响应式快照。 */
export interface UseEntityDialogResult<TResult = unknown, TData = unknown> {
  readonly controller: EntityDialogController<TResult, TData>;
  readonly snapshot: ShallowRef<EntityDialogSnapshot<TResult, TData>>;
}
/** Vue 对话框生命周期绑定。 */
export function useEntityDialog<TResult = unknown, TData = unknown>(
  options: EntityDialogControllerOptions<TData> = {}
): UseEntityDialogResult<TResult, TData> {
  const result = useController<EntityDialogController<TResult, TData>, EntityDialogSnapshot<TResult, TData>>(() =>
    createEntityDialogController<TResult, TData>(options)
  );
  watch(
    () => options.data,
    data => {
      if (data !== undefined) result.controller.setData(data);
    },
    { deep: true, immediate: true }
  );
  watch(
    () => options.open,
    open => {
      if (open === true && !result.controller.snapshot.open) result.controller.open(options.data);
      else if (open === false && result.controller.snapshot.open) result.controller.close();
    },
    { immediate: true }
  );
  return result;
}
/** useEntityDialogHeadless 的等价命名别名。 */
export const useEntityDialogHeadless = useEntityDialog;

/** UseQueryTableResult 的控制器与响应式快照。 */
export interface UseQueryTableResult<T extends EntityInstance = EntityInstance> {
  readonly controller: QueryTableController<T>;
  readonly snapshot: ShallowRef<QueryTableSnapshot<T>>;
}
/** Vue 查询表格状态绑定；输入同步规则与 `useEntityList` 相同。 */
export function useQueryTable<T extends EntityInstance = EntityInstance>(
  options: QueryTableControllerOptions<T> = {}
): UseQueryTableResult<T> {
  const result = useController<QueryTableController<T>, QueryTableSnapshot<T>>(() =>
    createQueryTableController(constructorOptions(options))
  );
  watchListInput(result.controller, options);
  return result;
}
/** useQueryTableHeadless 的等价命名别名。 */
export const useQueryTableHeadless = useQueryTable;
