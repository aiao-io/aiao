<script lang="ts" setup>
const { t, runtime: modelI18n } = useModelI18n();

import { useModelI18n } from '../i18n';

/**
 * 实体列表组件（对齐 Angular 侧 `EntityListComponent`）。
 *
 * 封装了实体列表的完整 UI：工具栏（显示名称、筛选、撤销/重做、新增）+ 数据表格。
 * 通过 `namespace` 和 `name` props 定位 AiaoRx 实体，实现无限滚动加载和 CRUD 操作；
 * 行内编辑批量合并落库、撤销/重做（依赖 `@aiao/rx-plugin-history` 的 versionManager）、
 * 筛选弹层（内嵌查询构建器）、级联新增与多对多选择模式。
 *
 * 当前实体的列表状态（查询、排序、记录与加载、选择、能力、撤销 / 重做、重排与合并写入）全部在
 * `@aiao/rx-model` 的列表控制器里（US-403 AC#14）：控制器以活查询取数，数据随库实时更新；
 * 这里只把用户操作转成控制器动作、把快照渲染成表格。关联字段的候选另由各实体的 `useInfiniteScroll` 活查询提供。
 */
import {
  getEntityMetadata,
  RelationKind,
  type EntityMetadata,
  type EntityType,
  type FindByCursorOptions,
  type HistoryScopeAPI
} from '@aiao/rx';
import {
  actionsColumn,
  applyEntityRowChanges,
  buildEditableColumns,
  buildFormFields,
  commitRowMove,
  applyListViewColumns,
  buildListViewOrderBy,
  buildListViewRecords,
  buildListViewTableOptions,
  createEntityDirtyTracker,
  createEntityListSourceFetcher,
  createListViewState,
  createRepositoryListController,
  decorateEntityRows,
  getListViewFields,
  localizeEntityMetadata,
  type ListViewState,
  deriveEntityCapabilities,
  deriveEntityListSourceState,
  deriveRowCapabilities,
  deriveWriteBlockedReason,
  describeHistoryBarrier,
  describeInvalidRules,
  extractFieldsFromMetadata,
  organizeFields,
  parsePropertyColumnValue,
  type BatchChangeItem,
  type CellChangeEvent,
  type EntityFormData,
  type EntityInstance,
  type EntityTableRecord,
  type EntityListDataSource,
  projectEntityList,
  resolveEntityListSource,
  sameSourceColumns,
  sourceListColumns,
  structuralEqual,
  updateSourceRows,
  viewSourceRow,
  withRowDecorationColumn,
  type EntityRowDecorator,
  type FieldMetadata,
  type FilterQuery,
  type FormFieldConfig,
  type ModelInfo,
  type RelatedEntityProvider,
  type RepositoryListController,
  type RelationFieldActionContext,
  type RowMoveEvent,
  type ValidationResult
} from '@aiao/rx-model';
import type { VersionManager } from '@aiao/rx-plugin-history';
import { useInfiniteScroll, useAiaoRx, type InfiniteScrollResource } from '@aiao/rx-vue';
import {
  Funnel as FunnelIcon,
  Redo2 as Redo2Icon,
  RefreshCw as RefreshIcon,
  Undo2 as Undo2Icon,
  X as XIcon
} from '@lucide/vue';
import type { ColumnsDefine, ListTableConstructorOptions } from '@visactor/vtable';
import { of, type Observable } from 'rxjs';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRaw, watch, watchEffect } from 'vue';
import DialogPortal from '../entity-dialog/DialogPortal.vue';
import EntityDialog from '../entity-dialog/EntityDialog.vue';
import EntityCreateDialog from '../entity-detail/EntityCreateDialog.vue';
import EntityDetail from '../entity-detail/EntityDetail.vue';
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@ui-sdk/vue/alert-dialog';
import { Button } from '@ui-sdk/vue/button';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/vue/popover';
import type { EntityDetailDialogData } from '../entity-detail/entity-detail-types';
import ListViewSettings from './ListViewSettings.vue';
import QueryTable from '../entity-table/QueryTable.vue';
import QueryBuilder from '../query-builder/query-builder/QueryBuilder.vue';
import type { AiaoRxQueryOutput } from '../query-builder/query-builder/query-builder-types';

// 历史 / 撤销重做子系统在开源核心中被拆为 rx-plugin-history 插件（US-025）：
// 其装配期在 AiaoRx 实例上挂载 `versionManager` 槽位，此处声明合并恢复该类型的可见性。
declare module '@aiao/rx' {
  interface AiaoRx {
    versionManager: VersionManager;
  }
}

const EMPTY_FILTER: FilterQuery = { combinator: 'and', rules: [] };

/** 写入口全关的原因 → 顶部说明的词条。 */
const WRITE_BLOCKED_KEYS = {
  'read-only-instance': 'list.writeBlocked.readOnly',
  'read-only-host': 'list.writeBlocked.host',
  'grants-unknown': 'list.writeBlocked.grantsUnknown'
} as const;

/** 列头排序方向（normal = 默认排序：手动排序实体按手动顺序，其余 id desc） */
type ListSortOrder = 'asc' | 'desc' | 'normal';

/** 列表控制器的身份：实体类与固定条件任一变化都换一个控制器，旧状态不带进新列表 */
interface ListIdentity {
  readonly cls: EntityType | undefined;
  readonly fixedQuery: FilterQuery | undefined;
}

const sameListIdentity = (left: ListIdentity, right: ListIdentity): boolean =>
  left.cls === right.cls && structuralEqual(left.fixedQuery, right.fixedQuery);

/** 删除失败的可读原因：控制器把各行失败收进 AggregateError，单行删除取第一条 */
const deleteFailure = (error: unknown): unknown => (error instanceof AggregateError ? error.errors[0] : error);

/**
 * 实体列表的表格选项：建表时打开行序号列的拖拽
 *
 * @remarks
 * VTable 只在建表时读 `dragOrder`，所以统一打开，手柄是否出现由 `rowDragEnabled` 按
 * 列表控制器的 `reorder.canReorder`（即 `canReorderEntityList`）运行时开关（US-028 阶段 B）。`buildTableOptions()` 对 `rowSeriesNumber`
 * 整体覆盖，`title` / `width` 要照默认值一并带上。
 */
const LIST_TABLE_OPTIONS: Partial<ListTableConstructorOptions> = {
  rowSeriesNumber: { title: '', width: 40, dragOrder: true }
};

/** 把落库错误转成提示文案 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 历史 API 的最小面（versionManager 缺省时退回 no-op） */
interface HistoryLike {
  undoCount$: Observable<number>;
  redoCount$: Observable<number>;
  undoBarrier$: HistoryScopeAPI['undoBarrier$'];
  redoBarrier$: HistoryScopeAPI['redoBarrier$'];
  undo(): Promise<unknown>;
  redo(): Promise<unknown>;
}

/** 规范化 VTable sort_click 的 field，拒绝 actions / 空字段 */
function normalizeSortField(field: unknown): string | undefined {
  if (typeof field !== 'string') return undefined;
  const trimmed = field.trim();
  if (!trimmed || trimmed === 'actions') return undefined;
  return trimmed;
}

/** 将 VTable order 规范为 asc | desc | normal */
function normalizeSortOrder(order: unknown): ListSortOrder {
  if (typeof order !== 'string') return 'normal';
  const lower = order.toLowerCase();
  if (lower === 'asc' || lower === 'desc' || lower === 'normal') return lower;
  return 'normal';
}

/** 解析外部导航传入的筛选条件 JSON 字符串，格式非法时静默忽略 */
function parseInitialFilter(raw: string | undefined): FilterQuery | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as FilterQuery).rules)) {
      return parsed as FilterQuery;
    }
  } catch {
    // 忽略非法 JSON，保持空筛选
  }
  return undefined;
}

const props = withDefaults(
  defineProps<{
    /** 实体命名空间 */
    namespace: string;
    /** 独立投影的读写与历史来源。 */
    dataSource?: EntityListDataSource;
    /** 实体名 */
    name: string;
    /** 操作列最大宽度；初始宽度随按钮内容自动计算。 */
    actionsMaxWidth?: number | string;
    /**
     * 固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤，如 ownerId = currentId）
     *
     * `dataSource` 带 `remote` 时不能给非空的固定条件，否则抛错：数据的固定范围由宿主写进自己的 `load`
     */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    fixedQuery?: FilterQuery | undefined;
    /** 外部导航传入的初始筛选条件（JSON 字符串） */
    initialFilter?: string | undefined;
    /** 预填充的外键数据（级联新增时传递给子实体对话框） */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    fixedFormData?: EntityFormData | undefined;
    /** 草稿父实体（用于级联新增场景，子实体通过关系 API 注册到父实体） */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    draftParentEntity?: EntityInstance | null;
    /** 父实体上关系属性名（如 'children'），用于调用 parent.children$.add(child) */
    parentRelationName?: string | undefined;
    /** 创建链路中的实体类型（namespace:name），用于阻断循环创建 */
    creationChain?: string[];
    /** 已打开详情对话框的记录 id 栈（含祖先记录），「查看」前检查以防无限套娃 */
    editChain?: string[];
    /** 关系类型（MANY_TO_MANY 时启用选择模式） */
    relationKind?: RelationKind | undefined;
    /** 父实体实例（用于 M2M 关系操作，包含 draft 和已保存实体） */
    // eslint-disable-next-line vue/require-default-prop -- 对象类型 props 的 undefined 默认与 withDefaults 类型推断不兼容（语义与 Angular 的 input<T | undefined>() 一致）
    parentEntity?: EntityInstance | null;
    /** 列表模式：default=普通列表, select=选择模式（带 checkbox 列） */
    mode?: 'default' | 'select';
    /** 已关联的实体 ID 集合（选择模式下过滤掉，不再展示） */
    alreadyLinkedIds?: Set<string>;
    /**
     * 外部只读（US-542）：为真时关掉新建、编辑、删除、拖拽排序与批量写，详情以查看模式打开。
     *
     * 宿主页面在拉取进行中、空间归档或降权期间临时打开；改回假时入口按实例与授权恢复。
     * 只关界面入口，不拦 `repository.save()`。React / Angular 端同名入参。
     */
    readOnly?: boolean;
    /** 外部只读的原因，显示在列表顶部（读屏可读）；不传时显示内置说明。 */
    readOnlyReason?: string | undefined;
    /** 撤销开关（US-542）：为假时撤销与重做按钮不显示、Ctrl+Z / Ctrl+Shift+Z 不响应；默认 `true`。 */
    undoEnabled?: boolean;
    /** 行装饰位（US-542）：按行给出徽标与色调，渲染在行首的标记列，可读名进当前行的读屏描述；不改变行的可编辑性与 `_readonly`。 */
    rowDecoration?: EntityRowDecorator | undefined;
  }>(),
  {
    dataSource: undefined,
    actionsMaxWidth: undefined,
    initialFilter: undefined,
    parentRelationName: undefined,
    creationChain: () => [],
    editChain: () => [],
    relationKind: undefined,
    mode: 'default',
    alreadyLinkedIds: () => new Set<string>(),
    readOnly: false,
    readOnlyReason: undefined,
    undoEnabled: true,
    rowDecoration: undefined
  }
);

/** 实际使用的数据源：外部只读时去掉新增、写入与删除（US-542）；与固定条件冲突时在这里抛错（US-551）。 */
const listSource = computed(() =>
  resolveEntityListSource(props.dataSource, { readOnly: props.readOnly, fixedQuery: props.fixedQuery })
);
/** 列只随列用到的部分变：取下一页时宿主会发布新快照，列定义沿用原来的（US-551）。 */
const columnSource = computed<EntityListDataSource | undefined>(previous =>
  sameSourceColumns(previous, listSource.value) ? previous : listSource.value
);
/** 由服务端查询和分页的数据源（US-551）。 */
const remote = computed(() => listSource.value?.remote);
const isRemote = computed(() => remote.value !== undefined);

const emit = defineEmits<{
  /** 点击「查看」按钮时触发，携带对应行记录；组件同时打开内置编辑对话框 */
  viewEntity: [record: EntityTableRecord];
  /** 选择模式：确认选择时触发，携带选中的实体实例 */
  selectionConfirmed: [entities: EntityInstance[]];
  /** 选择模式：取消选择时触发 */
  selectionCancelled: [];
  /**
   * 列表打开的新增 / 编辑表单是否有未保存输入，状态变化时触发（模板里写作 `@dirty-change`）。
   *
   * 未保存输入指对话框里还没点保存的表单取值（改回原值就不算），以及关系页签里嵌套列表的同类输入、
   * 随父实体一起保存的本地草稿；判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`，三端同一套规则。
   * 只在状态真正变化时触发：保存成功、取消与关闭对话框都回到 `false`；卸载时仍是 `true` 就补发一次 `false`
   * （在 `onBeforeUnmount` 里发出，宿主的监听那时还在），宿主不会停在 `true`。
   * 宿主据此在离开页面前提示、在同步或切换前拦下，React / Angular 端对应 `onDirtyChange` 属性与 `dirtyChange` 输出。
   */
  dirtyChange: [dirty: boolean];
}>();

// ── 未保存输入（dirty-change）：判定在共享的 EntityDirtyTracker，对话框里的详情与本地草稿各报一个子来源，这里只接线 ──
const dirtyTracker = createEntityDirtyTracker();
const releaseDirty = dirtyTracker.subscribe(dirty => emit('dirtyChange', dirty));
onBeforeUnmount(releaseDirty);

const rx = useAiaoRx();

/** 统一错误处理（Angular ErrorHandler 的最小等价） */
const handleError = (error: unknown): void => {
  console.error('[EntityList]', error);
};

/** 最近一次重排落库失败的提示；成功或重新拖放时清除 */
const reorderError = ref<string | null>(null);
/** 最近一次删除被存储层拒绝的原因（如仍被其他记录引用）；重新删除或切换实体时清除 */
const deleteError = ref<string | null>(null);
/** 表格链路（列表 → QueryTable → EntityTable），用于把被拒或失败的拖放恢复原顺序 */
const queryTableRef = ref<InstanceType<typeof QueryTable> | null>(null);

// ── Entity registry ───────────────────────────────────────────────────
const entityClsMap = new Map<string, EntityType>(
  rx.config.entities.map(cls => {
    const meta = getEntityMetadata(cls);
    return [`${meta.namespace}:${meta.name}`, cls] as const;
  })
);

const modelInfoMap = computed(
  () =>
    new Map<string, ModelInfo>(
      rx.config.entities.map(cls => {
        const meta = localizeEntityMetadata(getEntityMetadata(cls), modelI18n);
        return [
          meta.name,
          {
            name: meta.name,
            displayName: meta.displayName ?? meta.name,
            entityClass: cls as new (...args: unknown[]) => unknown,
            metadata: meta
          }
        ] as const;
      })
    )
);

/** 每实体一个关联候选的无限滚动资源（Angular 侧按需建 InfiniteScrollingList；Vue 组合式须在 setup 建齐） */
const scrollListMap = new Map<string, InfiniteScrollResource<InstanceType<EntityType>>>();

const entityKey = computed(() => `${props.namespace}:${props.name}`);

// ── Reactive state ────────────────────────────────────────────────────
// shallowRef：条件总是整份替换，而且要原样交给宿主的 load，嵌套的 rules 也不能是响应式代理（US-551）
const filterQuery = shallowRef<FilterQuery>({ ...EMPTY_FILTER });
const pendingQuery = shallowRef<FilterQuery>({ ...EMPTY_FILTER });
/** 查询构造器最近一次的校验结果。 */
const pendingValidation = shallowRef<ValidationResult>({ valid: true });
const pendingQueryValid = computed(() => pendingValidation.value.valid);
/** 「确定」不可用时按钮栏的说明。 */
const pendingHint = computed(() => describeInvalidRules(pendingValidation.value, modelI18n));
const showFilterPopover = ref(false);
const viewState = ref(createListViewState());

// ── 关联候选的无限滚动资源（等价 Angular #getOrCreateList） ──

/** 关联候选独立查询：不用主表的筛选与排序（当前实体的记录在列表控制器里） */
const candidateListOptions = (metadata: EntityMetadata) => ({
  where: EMPTY_FILTER as never,
  orderBy: buildListViewOrderBy(createListViewState(), metadata) as FindByCursorOptions<EntityType>['orderBy']
});

for (const cls of listSource.value ? [] : rx.config.entities) {
  const meta = getEntityMetadata(cls);
  const key = `${meta.namespace}:${meta.name}`;
  scrollListMap.set(key, useInfiniteScroll(cls, candidateListOptions(meta)));
}

/** 级联新增模式下本地草稿子实体（未保存到 DB，由父实体级联保存） */
const localDraftItems = ref<EntityInstance[]>([]);
// 级联新增与多对多选择进本地草稿的记录随父实体一起保存，父实体保存之前同样是未保存内容
watch(
  () => localDraftItems.value.length > 0,
  hasDrafts => dirtyTracker.setSource('drafts', hasDrafts)
);

const entityCls = computed(() => (listSource.value ? undefined : entityClsMap.get(entityKey.value)));

/** 授权快照（US-029）：规则形式的新增、编辑、删除按它逐行派生，变化时不刷新页面即生效 */
const grants = shallowRef(rx.grants.snapshot);
watchEffect(onCleanup => {
  const subscription = rx.grants.snapshot$.subscribe(snapshot => (grants.value = snapshot));
  onCleanup(() => subscription.unsubscribe());
});
/** 能力派生的实例侧上下文：只读实例、外部只读（US-542）、授权快照与本库的作用域键（US-039） */
const capabilityContext = computed(() => ({
  readOnly: rx.readOnly,
  hostReadOnly: props.readOnly,
  grants: grants.value,
  databaseScope: rx.grants.databaseScope
}));

/** 当前实体的界面能力，由 `permissions` 与授权快照派生（US-027 / US-029）；未注册实体无元数据可派生，为 `undefined` */
const capabilities = computed(() => {
  const cls = entityCls.value;
  return cls ? deriveEntityCapabilities(getEntityMetadata(cls), capabilityContext.value) : undefined;
});

/** 已落库的行里不可编辑的那些（按行派生，US-029）：行挂 `_readonly`，详情走 view 模式 */
const readonlyRowIds = computed(() => {
  const cls = entityCls.value;
  if (!cls) return new Set<unknown>();
  const metadata = getEntityMetadata(cls);
  const context = capabilityContext.value;
  return new Set(
    instances.value
      .filter(inst => !deriveRowCapabilities(metadata, inst as Record<string, unknown>, context).canEdit)
      .map(inst => inst.id)
  );
});

/** 整个实体的写入口为什么都关着（US-029 AC#20）：列表顶部据此给出可读的原因，`undefined` 时不出提示 */
const writeBlockedMessage = computed(() => {
  const cls = entityCls.value;
  const reason =
    cls ? deriveWriteBlockedReason(getEntityMetadata(cls), capabilityContext.value)
    : props.readOnly ? 'read-only-host'
    : undefined;
  if (reason === undefined) return undefined;
  // 外部只读（US-542）显示宿主传入的原因
  if (reason === 'read-only-host') return props.readOnlyReason ?? t(WRITE_BLOCKED_KEYS[reason]);
  return t(WRITE_BLOCKED_KEYS[reason]);
});

// ── History (undo/redo) ───────────────────────────────────────────────
const vHistory =
  (rx as unknown as { versionManager?: VersionManager }).versionManager?.history() ??
  ({
    undoCount$: of(0),
    redoCount$: of(0),
    undoBarrier$: of(null),
    redoBarrier$: of(null),
    undo: async () => undefined,
    redo: async () => undefined
  } satisfies HistoryLike);

// ── 换实体与初始条件 ──────────────────────────────────────────────────

/** 换实体时重置只属于旧实体的交互状态。 */
const resetEntityState = (): void => {
  filterQuery.value = { ...EMPTY_FILTER };
  pendingQuery.value = { ...EMPTY_FILTER };
  pendingValidation.value = { valid: true };
  viewState.value = createListViewState();
  localDraftItems.value = [];
  showFilterPopover.value = false;
  deleteConfirmRecord.value = null;
  m2mDialogOpen.value = false;
  deleteError.value = null;
  reorderError.value = null;
};

/** 载入外部导航传入的初始条件；没有或格式非法时不动现有条件。 */
const loadInitialFilter = (raw: string | undefined): void => {
  const parsed = parseInitialFilter(raw);
  if (!parsed) return;
  pendingQuery.value = parsed;
  filterQuery.value = parsed;
};
loadInitialFilter(props.initialFilter);

// ── 当前实体的列表控制器（US-403 AC#14）：实体类或固定条件一换就换一个，旧的在 watchEffect 清理时释放 ──
const listIdentity = computed<ListIdentity>(previous => {
  const next = { cls: entityCls.value, fixedQuery: props.fixedQuery };
  return previous && sameListIdentity(previous, next) ? previous : next;
});
/** 按实体仓库装配列表控制器；初始输入取当下的值，之后由 watchEffect 同步 */
const createList = ({ cls, fixedQuery }: ListIdentity): RepositoryListController =>
  createRepositoryListController({
    rx,
    entity: cls,
    fixedQuery: toRaw(fixedQuery),
    history: vHistory,
    query: filterQuery.value,
    sorts: toRaw(viewState.value.sorts),
    groupBy: viewState.value.groupBy,
    capabilityContext: capabilityContext.value,
    capabilities: capabilities.value,
    onUpdateError: handleError
  });
const list = shallowRef(createList(listIdentity.value));
// 实体、初始条件与控制器在一处处理，结果与模板里入参的先后无关（US-551）：先重置，再载入初始条件（换实体时它没变也要重新载入），
// 最后才建控制器，新列表直接按新条件查，不会先拿旧条件查一次
watch(
  [entityKey, () => props.initialFilter, listIdentity] as const,
  ([key, raw, identity], [previousKey, previousRaw, previousIdentity]) => {
    const switched = key !== previousKey;
    if (switched) resetEntityState();
    if (switched || raw !== previousRaw) loadInitialFilter(raw);
    if (identity !== previousIdentity) list.value = createList(identity);
  }
);
const listSnapshot = shallowRef(list.value.snapshot);
// 订阅当前的列表控制器：有订阅者它才订阅活查询；换了控制器或卸载时退订并释放旧的
watchEffect(onCleanup => {
  const current = list.value;
  listSnapshot.value = current.snapshot;
  const unsubscribe = current.subscribe(() => (listSnapshot.value = current.snapshot));
  onCleanup(() => {
    unsubscribe();
    current.dispose();
  });
});
// 输入同步给控制器：查询、排序与分组变化时它按新条件重新订阅；能力上下文（授权快照、外部只读）变了就重读按行能力
watchEffect(() => list.value.setQuery(filterQuery.value));
watchEffect(() => list.value.setSorts(toRaw(viewState.value.sorts)));
watchEffect(() => list.value.setGroupBy(viewState.value.groupBy));
watchEffect(() => list.value.setCapabilityContext(capabilityContext.value, capabilities.value));

const instances = computed(() => listSnapshot.value.records as EntityInstance[]);
const listHistory = computed(() => listSnapshot.value.history);
const undoCount = computed(() =>
  listSource.value ? (listSource.value.history?.undoCount ?? 0) : (listHistory.value?.undoCount ?? 0)
);
const redoCount = computed(() =>
  listSource.value ? (listSource.value.history?.redoCount ?? 0) : (listHistory.value?.redoCount ?? 0)
);

const canUndo = computed(() => undoCount.value > 0);
const canRedo = computed(() => redoCount.value > 0);
const undoHint = computed(() =>
  listSource.value || canUndo.value ?
    null
  : describeHistoryBarrier('undo', listHistory.value?.undoBarrier ?? null, modelI18n)
);
const redoHint = computed(() =>
  listSource.value || canRedo.value ?
    null
  : describeHistoryBarrier('redo', listHistory.value?.redoBarrier ?? null, modelI18n)
);

/** 关联候选：当前实体（自关联）读列表控制器的记录，其余读各自的活查询 */
const candidateRecords = (key: string): readonly unknown[] =>
  key === entityKey.value && !listSource.value ? instances.value : (scrollListMap.get(key)?.value.value ?? []);

// ── Columns cache（每实体一次） ───────────────────────────────────────
const columnsCache = computed(() => {
  t('common.actions');
  return new Map<string, ColumnsDefine>(
    rx.config.entities.map(cls => {
      const meta = getEntityMetadata(cls);
      return [
        `${meta.namespace}:${meta.name}`,
        buildEditableColumns(meta, {
          i18n: modelI18n,
          ...capabilityContext.value,
          actionsMaxWidth: props.actionsMaxWidth,
          relatedItemsProviderFactory: (_fkField, relatedEntityName) => {
            const relCls = [...entityClsMap.values()].find(c => {
              const m = getEntityMetadata(c);
              return m.name === relatedEntityName;
            });
            if (!relCls) return undefined;
            const relMeta = getEntityMetadata(relCls);
            const relKey = `${relMeta.namespace}:${relMeta.name}`;
            if (!scrollListMap.has(relKey)) return undefined;
            const strVal = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
            return () => {
              return (candidateRecords(relKey) as Record<string, unknown>[]).map(inst => ({
                id: String(inst['id'] ?? ''),
                displayName: strVal(inst['displayName']) ?? strVal(inst['name']) ?? String(inst['id'] ?? '')
              }));
            };
          }
        })
      ] as const;
    })
  );
});

// ── View bindings ─────────────────────────────────────────────────────
const sourceFetcher = createEntityListSourceFetcher();
/** 取数、刷新、续取与重试：按最新的数据源快照和已应用的条件发出（US-551）。 */
const fetchSource = (command: 'load' | 'loadMore' | 'retry'): void => {
  if (listSource.value) sourceFetcher[command](listSource.value, filterQuery.value);
};
const loadMore = computed(() => {
  if (isRemote.value) return () => fetchSource('loadMore');
  const current = list.value;
  return entityCls.value ? () => current.loadMore() : undefined;
});

const $isFilterQuery = computed(() => filterQuery.value.rules.length > 0);
const isQueryActive = computed(() => filterQuery.value.rules.length > 0);
const filteredCount = computed(() =>
  listSource.value ? sourceTableRecords.value.length : instances.value.length + localDraftItems.value.length
);

/** 独立数据源的取数状态（US-551）：错误说明、计数、「加载更多」与空态都从它取。 */
const sourceState = computed(() =>
  deriveEntityListSourceState(listSource.value, filterQuery.value, filteredCount.value, modelI18n)
);
/** 当前条件能不能交给服务端：单独派生，取数状态每来一份新快照都是新对象，直接依赖它会重取（US-551）。 */
const canLoad = computed(() => sourceState.value.canLoad);

const isInitialLoading = computed(() =>
  listSource.value ? sourceState.value.loading : listSnapshot.value.loading && instances.value.length === 0
);

const isLoadingMore = computed(() =>
  listSource.value ? !!remote.value?.loadingMore : listSnapshot.value.loading && instances.value.length > 0
);

const displayName = computed(() => {
  if (listSource.value) return listSource.value.displayName;
  const cls = entityCls.value;
  if (!cls) return props.name;
  const meta = localizeEntityMetadata(getEntityMetadata(cls), modelI18n);
  return meta.displayName ?? meta.name;
});

/** 当前实体不接受从列表新增：`create` 只许系统写，或已在祖先创建链路中（循环创建检测） */
const isCreateBlocked = computed(() =>
  listSource.value ?
    !listSource.value.create
  : props.readOnly || capabilities.value?.canCreate === false || props.creationChain.includes(entityKey.value)
);

const queryBuilderFields = computed<FieldMetadata[]>(() => {
  if (listSource.value) return [...(listSource.value.filterFields ?? listSource.value.fields)];
  const cls = entityCls.value;
  if (!cls) return [];
  return organizeFields(
    extractFieldsFromMetadata(localizeEntityMetadata(getEntityMetadata(cls), modelI18n), modelInfoMap.value)
  );
});

// ── Select mode ───────────────────────────────────────────────────────
const isSelectMode = computed(() => props.mode === 'select');
const isM2m = computed(() => props.relationKind === RelationKind.MANY_TO_MANY);

/** 选择模式下勾选的记录 id（列表控制器的选择，换查询或换实体时清空） */
const selectedIds = computed(() => new Set(listSnapshot.value.selectedIds));
const selectedCount = computed(() => selectedIds.value.size);

const m2mAlreadyLinkedIds = computed<Set<string>>(() => {
  const dbIds = instances.value.map(e => e.id);
  const draftIds = localDraftItems.value.map(e => e.id);
  return new Set([...dbIds, ...draftIds]);
});

/**
 * 列表的展示形态是否允许拖拽排序：分组展示、选择模式、有级联草稿时不开；其余条件（看到的行恰好是一条完整排序域、
 * 没有只读行、没有未落定的写入与重排）由列表控制器的 `reorder.canReorder` 判定（US-028）
 */
const reorderLayout = computed(
  () =>
    !listSource.value && viewState.value.groupBy === null && !isSelectMode.value && localDraftItems.value.length === 0
);
/** 当前列表是否允许拖拽排序（行拖动手柄是否显示） */
const rowDragEnabled = computed(() => reorderLayout.value && listSnapshot.value.reorder?.canReorder === true);

const sourceTableRecords = computed<EntityTableRecord[]>(() => {
  if (listSource.value)
    return projectEntityList(listSource.value, viewState.value, filterQuery.value, props.fixedQuery);
  // 不可编辑的行（`update` 只许系统写，或规则形式而这一行的作用域上没有所需权限）交给现成的 `_readonly`
  // 行守卫挡住编辑与粘贴，详情走 view 模式；删除另由操作列按行判定。草稿尚未落库，仍可编辑
  const readonlyIds = readonlyRowIds.value;
  const dbRecords = instances.value.map(inst => ({
    ...(inst as Record<string, unknown>),
    ...(readonlyIds.has(inst.id) ? { _readonly: true } : {})
  }));
  // 外部只读时草稿行同样只读（US-542）
  const draftReadonly = props.readOnly ? { _readonly: true } : {};
  const draftRecords = localDraftItems.value.map(inst => ({ ...(inst as Record<string, unknown>), ...draftReadonly }));
  let records: EntityTableRecord[] = [...draftRecords, ...dbRecords];
  if (isSelectMode.value) {
    const linkedIds = props.alreadyLinkedIds;
    const selIds = selectedIds.value;
    records = records
      .filter(r => !linkedIds.has(r['id'] as string))
      .map(r => ({ ...r, __selected: selIds.has(r['id'] as string) }));
  }
  return records;
});

const baseTableColumns = computed<ColumnsDefine>(() => {
  if (columnSource.value) return sourceListColumns(columnSource.value, modelI18n);
  // 未注册实体无元数据可派生，不给删除
  const base = columnsCache.value.get(entityKey.value) ?? [
    actionsColumn(t('common.actions'), t('common.delete'), () => false, t('common.view'))
  ];
  if (isSelectMode.value) {
    const withoutActions = base.filter(c => (c as Record<string, unknown>)['field'] !== 'actions');
    return [{ field: '__selected', title: '', cellType: 'checkbox', width: 50 }, ...withoutActions];
  }
  return base;
});

const tableColumns = computed(() =>
  withRowDecorationColumn(
    applyListViewColumns(baseTableColumns.value, viewState.value),
    !!props.rowDecoration,
    modelI18n
  )
);
const viewFields = computed(() =>
  getListViewFields(applyListViewColumns(baseTableColumns.value, { ...viewState.value, hiddenFields: [] }))
);
const tableRecords = computed(() =>
  buildListViewRecords(decorateEntityRows(sourceTableRecords.value, props.rowDecoration), viewState.value)
);
const listTableOptions = computed(() => ({
  ...LIST_TABLE_OPTIONS,
  ...buildListViewTableOptions(viewState.value, baseTableColumns.value, modelI18n)
}));
const onViewSettingsChange = (value: ListViewState): void => {
  viewState.value = value;
};

const createFormFieldConfigs = computed<FormFieldConfig[]>(() => {
  const cls = entityCls.value;
  if (!cls) return [];
  const meta = getEntityMetadata(cls);
  return buildFormFields(meta, 'create', modelI18n);
});

// ── 对话框状态（CDK Dialog 的包内替代：DialogPortal 渲染 + v-if 开关） ──

// shallowRef：对话框数据含 EntityMetadata（不可配置 Map 属性），深响应式会破坏核心契约
defineSlots<{
  toolbarStart?(): unknown;
  toolbarEnd?(): unknown;
  relationFieldAction?(context: RelationFieldActionContext): unknown;
}>();

const createDialogData = shallowRef<EntityDetailDialogData | null>(null);
const viewDialogData = shallowRef<EntityDetailDialogData | null>(null);
const m2mDialogOpen = ref(false);

/** 待确认删除的行；非空即弹层打开。 */
const deleteConfirmRecord = ref<EntityTableRecord | null>(null);

// ── 服务端数据源的取数与焦点（US-551）────────────────────────────────

// 弹层开着时筛选入口没了：一起收回打开状态，字段再出现时不自己弹开（US-552）
const canFilter = computed(() => listSource.value?.filterFields?.length !== 0);
watch(canFilter, available => {
  if (!available) showFilterPopover.value = false;
});

// 条件交给服务端：只随条件与它能不能交出去重取，宿主发布新快照不触发（US-551）；挂载时在初始条件载入之后取一次，
// 更新时等这一轮入参都处理完再取（post），同时换数据源与条件也只取一次
watch(
  [canLoad, filterQuery],
  () => {
    if (canLoad.value) fetchSource('load');
  },
  { immediate: true, flush: 'post' }
);

/** 「加载更多」与「重试」按钮：前者从页面移除时要交出焦点（US-551）。 */
const loadMoreButton = ref<InstanceType<typeof Button> | null>(null);
const retryButton = ref<InstanceType<typeof Button> | null>(null);
// 默认的 pre 时机里按钮还在页面上，更新之后就看不出焦点在不在它上面了
watch(sourceState, async ({ loadMore: state, loadMoreFallback }) => {
  const button = loadMoreButton.value?.$el;
  if (state !== 'hidden' || !button || document.activeElement !== button) return;
  await nextTick();
  if (loadMoreFallback === 'retry') retryButton.value?.$el.focus();
  else queryTableRef.value?.restoreRowFocus({ current: true });
});

// ── Event handlers ────────────────────────────────────────────────────

const toggleFilterPopover = (): void => {
  showFilterPopover.value = !showFilterPopover.value;
};

const closeFilterPopover = (): void => {
  showFilterPopover.value = false;
};

const applyFilter = (): void => {
  filterQuery.value = { ...pendingQuery.value };
  showFilterPopover.value = false;
};

const resetFilter = (): void => {
  pendingQuery.value = { ...EMPTY_FILTER };
  filterQuery.value = { ...EMPTY_FILTER };
};

/** 筛选弹层快捷键：Ctrl / ⌘ + Enter 在任意位置应用筛选（条件都填完整时）。 */
const onFilterKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && pendingQueryValid.value) {
    event.preventDefault();
    applyFilter();
  }
};

/** 键盘快捷键：Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做（输入控件内不拦截） */
const onKeydown = (e: KeyboardEvent): void => {
  // 撤销开关关闭时快捷键不响应（US-542）
  if (!props.undoEnabled) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
    if (e.shiftKey) {
      if (canRedo.value) {
        e.preventDefault();
        void redo();
      }
    } else {
      if (canUndo.value) {
        e.preventDefault();
        void undo();
      }
    }
  }
};

const onQueryChange = (query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined): void => {
  pendingQuery.value = query ?? { ...EMPTY_FILTER };
};

const onValidationChange = (result: ValidationResult): void => {
  pendingValidation.value = result;
};

const onCellChanged = (event: CellChangeEvent): void => {
  if (!event.field || event.field === 'actions') return;
  if (event.field === '__selected') {
    const id = event.record['id'] as string;
    const current = list.value.snapshot.selectedIds.filter(item => item !== id);
    list.value.select(event.value ? [...current, id] : current);
    return;
  }
  // 外部只读：画布事件不进写入（US-542）
  if (props.readOnly) return;
  const id = event.record['id'] as string;
  const cls = entityCls.value;
  let value = event.value;
  if (cls) {
    const prop = getEntityMetadata(cls).propertyMap.get(event.field);
    if (prop) value = parsePropertyColumnValue(prop.type, event.value);
  }
  enqueue(id, { [event.field]: value });
};

const undo = (): void => {
  if (listSource.value) return listSource.value.history?.undo();
  void list.value.undo();
};

const redo = (): void => {
  if (listSource.value) return listSource.value.history?.redo();
  void list.value.redo();
};

const onIconClicked = async (event: { name: string; record: EntityTableRecord }): Promise<void> => {
  if (event.name === 'view-action') {
    emit('viewEntity', event.record);
    if (!listSource.value) return openViewDialog(event.record);
    if (await viewSourceRow(listSource.value, String(event.record['id']))) queryTableRef.value?.restoreRowFocus();
    return;
  }
  if (event.name !== 'delete-action') return;
  deleteConfirmRecord.value = event.record;
};

/** 给读屏的行级播报（删除成功，US-546）。 */
const rowAnnouncement = ref('');

/**
 * 移除草稿行时一并解除它与父实体的关系：加进来时已经登记到关系上，只从列表里去掉的话，保存父实体仍会把它写进库。
 * 只断开关系，不删记录——多对多选进来的是已有的记录。
 */
const unlinkDraft = (draft: EntityInstance): void => {
  const relation = props.draftParentEntity?.[props.parentRelationName + '$'] as
    { remove(child: EntityInstance): void } | undefined;
  if (relation && typeof relation.remove === 'function') relation.remove(draft);
};

/** 确认弹层里的删除执行（与删除图标同一条路径）。 */
const confirmDelete = async (): Promise<void> => {
  const record = deleteConfirmRecord.value;
  deleteConfirmRecord.value = null;
  if (!record) return;
  deleteError.value = null;
  rowAnnouncement.value = '';
  const id = record['id'] as string;

  const draftInst = localDraftItems.value.find(i => i.id === id);
  if (draftInst) {
    // 列表是深响应式的，取出来的是代理；关系按实例比对，要还原成加进去的那个
    unlinkDraft(toRaw(draftInst));
    localDraftItems.value = localDraftItems.value.filter(i => i.id !== id);
    afterRowRemoved();
    return;
  }

  const source = listSource.value;
  try {
    if (source) {
      if (!source.remove || !source.canDelete?.(id)) return;
      await source.remove(id);
    } else {
      if (!instances.value.some(i => i.id === id)) return;
      await list.value.remove([id]);
    }
    afterRowRemoved();
  } catch (e) {
    // 确认弹层已关：存储层拒绝的原因（如仍被引用时外键 RESTRICT）留在列表上
    deleteError.value = errorMessage(deleteFailure(e));
    queryTableRef.value?.restoreRowFocus();
    handleError(e);
  }
};

/** 删除成功：读屏播报，键盘触发的删除把焦点落到相邻行（US-546）。 */
const afterRowRemoved = (): void => {
  rowAnnouncement.value = t('list.row.deleted');
  queryTableRef.value?.restoreRowFocus({ removed: true });
};

/** 取消删除确认：键盘触发时焦点回到原行（确认后弹层关闭不再走这里）。 */
const cancelDelete = (): void => {
  if (deleteConfirmRecord.value === null) return;
  deleteConfirmRecord.value = null;
  queryTableRef.value?.restoreRowFocus();
};

const onRowDeleted = async (event: EntityTableRecord): Promise<void> => {
  await onIconClicked({ name: 'delete-action', record: event });
};

const onBatchUpdated = (mutations: BatchChangeItem[]): void => {
  if (props.readOnly) return;
  for (const { recordId, changes } of mutations) {
    const filtered = Object.fromEntries(Object.entries(changes).filter(([k]) => k && k !== 'actions'));
    if (Object.keys(filtered).length) enqueue(recordId, filtered);
  }
};

const openCreateDialog = (): void => {
  if (isCreateBlocked.value) return;
  if (listSource.value) return listSource.value.create?.();

  const fields = createFormFieldConfigs.value;
  const cls = entityCls.value;
  if (!cls || fields.length === 0) return;

  const meta = getEntityMetadata(cls);
  const relatedEntityProvider = makeRelatedEntityProvider(props.draftParentEntity ?? null);

  createDialogData.value = {
    metadata: meta,
    formFields: fields,
    formData: {},
    formMode: 'create' as const,
    relatedEntityProvider,
    fixedFormData: props.fixedFormData,
    delegateSave: !!props.draftParentEntity,
    creationChain: props.creationChain
  } satisfies EntityDetailDialogData;
};

const onCreateFormSubmitted = (result: EntityFormData): void => {
  void handleCreateSubmit(result);
  createDialogData.value = null;
  dirtyTracker.setSource('create', false);
};

const saveToast = ref(false);
let saveToastTimer: ReturnType<typeof setTimeout> | null = null;
const showSaveToast = (): void => {
  if (saveToastTimer !== null) clearTimeout(saveToastTimer);
  saveToast.value = true;
  saveToastTimer = setTimeout(() => {
    saveToast.value = false;
  }, 2000);
};

/** 关闭（保存、取消、Escape、遮罩）即结束这次输入；详情卸载时也会补报 false。 */
const onCreateDialogClosed = (result?: unknown): void => {
  dirtyTracker.setSource('create', false);
  if (result === 'saved') {
    refreshList();
    showSaveToast();
  }
  createDialogData.value = null;
};

// ── M2M / Select mode methods ─────────────────────────────────────────

const openM2mSelectDialog = (): void => {
  if (m2mDialogOpen.value) return;
  m2mDialogOpen.value = true;
};

const onM2mSelectionConfirmed = (entities: EntityInstance[]): void => {
  const parent = props.parentEntity;
  const relName = props.parentRelationName;

  if (parent && relName) {
    const relation = (parent as Record<string, unknown>)[relName + '$'];
    if (relation && typeof (relation as Record<string, unknown>)['add'] === 'function') {
      (relation as { add(...args: unknown[]): void }).add(...entities);
    }

    if (!props.draftParentEntity) {
      parent
        .save()
        .then(() => refreshList())
        .catch(handleError);
    } else {
      localDraftItems.value = [...localDraftItems.value, ...entities];
    }
  }

  m2mDialogOpen.value = false;
};

const m2mCancelSelection = (): void => {
  m2mDialogOpen.value = false;
};

const confirmSelection = (): void => {
  const ids = selectedIds.value;
  if (ids.size === 0) {
    emit('selectionCancelled');
    return;
  }
  const entities = instances.value.filter(e => ids.has(e.id));
  emit('selectionConfirmed', entities);
};

const cancelSelection = (): void => {
  emit('selectionCancelled');
};

/**
 * 单行拖放：允许时按界面上的邻居经列表控制器落库重排，不允许或失败时把表格恢复原顺序（US-028）。
 * 是否允许读控制器此刻的快照：同一同步段里刚排入的编辑、刚开始的重排都已反映在里面。
 */
const onRowMoved = (move: RowMoveEvent): void => {
  const current = list.value;
  void commitRowMove(move, {
    enabled: reorderLayout.value && current.snapshot.reorder?.canReorder === true,
    reorder: next => current.reorder(next),
    restore: () => queryTableRef.value?.restoreRecords(),
    // 重排进行中由控制器记着（快照的 reorder.pending），这里无需另存
    setPending: () => undefined,
    setError: error => (reorderError.value = error === null ? null : errorMessage(error))
  });
};

/**
 * 列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。
 */
const onSortClicked = (event: { field: unknown; order: unknown }): void => {
  const field = normalizeSortField(event.field);
  if (!field) return;
  const order = normalizeSortOrder(event.order);
  viewState.value = { ...viewState.value, sorts: order === 'normal' ? [] : [{ field, sort: order }] };
};

// ── Private helpers ───────────────────────────────────────────────────

/**
 * 「查看」行 → 打开详情对话框：可写行走 edit 模式（内置弹窗修改），`_readonly` 行走 view 模式（无保存入口）。
 * 关系 Tab 内嵌的列表同样走这里，套娃下钻；`editChain` 命中或未落库草稿时只 emit 不打开。
 */
const openViewDialog = (record: EntityTableRecord): void => {
  const id = record['id'];
  if (typeof id !== 'string' || !id) return;
  if (props.editChain.includes(id)) return;
  if (localDraftItems.value.some(i => i.id === id)) return;
  const cls = entityCls.value;
  if (!cls) return;

  const meta = getEntityMetadata(cls);
  const formMode = record['_readonly'] === true ? 'view' : 'edit';
  const fields = buildFormFields(meta, formMode, modelI18n);

  viewDialogData.value = {
    metadata: meta,
    formFields: fields,
    formData: {},
    formMode,
    entityId: id,
    editChain: [...props.editChain, id],
    relatedEntityProvider: makeRelatedEntityProvider(null)
  } satisfies EntityDetailDialogData;
};

const onViewDialogClosed = (result?: unknown): void => {
  dirtyTracker.setSource('view', false);
  queryTableRef.value?.restoreRowFocus();
  if (result === 'saved') {
    refreshList();
    showSaveToast();
  }
  viewDialogData.value = null;
};

/**
 * 关系字段下拉的数据源：按关联实体名（+可选 namespace）解析实体类并读出当前列表。
 * `draftParent` 存在时把草稿父实体并入候选（级联新增自引用场景）。
 */
const makeRelatedEntityProvider = (draftParent: EntityInstance | null): RelatedEntityProvider => {
  const strVal = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
  return (entityName, namespace) => {
    const relCls = [...entityClsMap.values()].find(c => {
      const m = getEntityMetadata(c);
      return m.name === entityName && (!namespace || m.namespace === namespace);
    });
    if (!relCls) return [];
    const relMeta = getEntityMetadata(relCls);
    const candidates = candidateRecords(`${relMeta.namespace}:${relMeta.name}`) as Record<string, unknown>[];
    const items = candidates.map(inst => ({
      id: String(inst['id'] ?? ''),
      displayName: strVal(inst['displayName']) ?? strVal(inst['name']) ?? String(inst['id'] ?? '')
    }));
    if (draftParent) {
      const parentMeta = getEntityMetadata(draftParent['constructor'] as EntityType);
      if (parentMeta.name === entityName && (!namespace || parentMeta.namespace === namespace)) {
        const parentId = String(draftParent.id);
        if (!items.some(i => i.id === parentId)) {
          items.push({
            id: parentId,
            displayName: strVal(draftParent['displayName']) ?? strVal(draftParent['name']) ?? parentId
          });
        }
      }
    }
    return items;
  };
};

const handleCreateSubmit = async (data: EntityFormData): Promise<void> => {
  const cls = entityCls.value;
  if (!cls) return;

  const parent = props.draftParentEntity;
  const relName = props.parentRelationName;

  if (parent && relName) {
    const child = new (cls as new (...args: unknown[]) => unknown)(data) as EntityInstance;
    const relation = parent[relName + '$'] as { add(child: EntityInstance): void } | undefined;
    if (relation && typeof relation.add === 'function') {
      relation.add(child);
    }
    localDraftItems.value = [...localDraftItems.value, child];
    return;
  }

  try {
    await list.value.create(data);
    refreshList();
  } catch (e) {
    handleError(e);
  }
};

/** 写入后重新订阅当前列表的活查询；失败原因已进快照的 `error`，这里不再上抛 */
const refreshList = (): void => {
  list.value.refresh().catch(() => undefined);
};

/** 入队变更：已落库的行同一微任务里按行合并成一批落库（同一行多字段合入同一 UPDATE），排队期间不许拖拽排序 */
const enqueue = (recordId: string, changes: Record<string, unknown>): void => {
  if (listSource.value) {
    void updateSourceRows(listSource.value, [{ recordId, changes }]).catch(error => {
      deleteError.value = errorMessage(error);
      queryTableRef.value?.restoreRecords();
    });
    return;
  }
  if (!entityCls.value) return;
  if (instances.value.some(item => item.id === recordId)) {
    list.value.queueUpdate(recordId, changes).catch(handleError);
    return;
  }
  const draft = localDraftItems.value.find(item => item.id === recordId);
  if (draft) updateDraft(draft, changes);
};

/** 级联草稿还没落库：真正变化的字段直接写进草稿实体，再触发重渲染 */
const updateDraft = (draft: EntityInstance, changes: Record<string, unknown>): void => {
  void applyEntityRowChanges([{ record: draft, changes }], async () => {
    localDraftItems.value = [...localDraftItems.value];
  });
};

defineExpose({
  rx,
  entityKey,
  displayName,
  isCreateBlocked,
  filteredCount,
  isQueryActive,
  $isFilterQuery,
  isSelectMode,
  isM2m,
  isInitialLoading,
  isLoadingMore,
  loadMore,
  undoCount,
  redoCount,
  canUndo,
  canRedo,
  undoHint,
  redoHint,
  queryBuilderFields,
  tableRecords,
  tableColumns,
  createFormFieldConfigs,
  filterQuery,
  pendingQuery,
  pendingQueryValid,
  pendingHint,
  showFilterPopover,
  selectedIds,
  selectedCount,
  m2mAlreadyLinkedIds,
  localDraftItems,
  instances,
  rowDragEnabled,
  reorderError,
  deleteError,
  toggleFilterPopover,
  closeFilterPopover,
  applyFilter,
  resetFilter,
  onKeydown,
  onQueryChange,
  onValidationChange,
  onCellChanged,
  undo,
  redo,
  onIconClicked,
  onRowDeleted,
  onBatchUpdated,
  openCreateDialog,
  openViewDialog,
  openM2mSelectDialog,
  onM2mSelectionConfirmed,
  m2mCancelSelection,
  confirmSelection,
  cancelSelection,
  onRowMoved,
  onSortClicked
});
</script>

<template>
  <div
    class="rx-entity-list"
    style="display: flex; flex-direction: column; height: 100%; overflow: hidden"
    @keydown="onKeydown"
  >
    <div
      v-if="saveToast"
      class="toast toast-end z-[1100]"
      data-testid="save-toast"
      role="status"
    >
      <div class="alert alert-success py-2 text-sm">{{ t('text.1bd91a7d0c') }}</div>
    </div>

    <!-- 行级播报（删除成功），读屏收到、不占视觉 -->
    <div
      class="sr-only"
      data-testid="entity-row-announcement"
      role="status"
    >
      {{ rowAnnouncement }}
    </div>

    <!-- 顶栏：实体名称 + 计数 + 筛选按钮 + 新增按钮 -->
    <div
      data-entity-list-toolbar
      class="border-base-300 flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-2 text-sm">
        <span class="font-medium">{{ displayName }}</span>
        <span
          v-if="isRemote"
          class="text-base-content/70 text-xs"
          data-testid="entity-list-count"
          role="status"
          >{{ sourceState.countText }}</span
        >
        <Button
          v-if="sourceState.loadMore !== 'hidden'"
          ref="loadMoreButton"
          class="btn btn-ghost btn-xs"
          :class="{ 'btn-disabled': sourceState.loadMore === 'busy' }"
          data-testid="entity-list-load-more"
          :disabled="sourceState.loadMore === 'busy'"
          focusable-when-disabled
          type="button"
          @click="fetchSource('loadMore')"
        >
          {{ t('list.remote.loadMore') }}
        </Button>
        <span
          v-if="!isRemote && $isFilterQuery"
          class="badge badge-ghost badge-sm"
          >{{ t('text.3a517ca2dd', { p0: filteredCount }) }}</span
        >
        <slot name="toolbarStart" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <template v-if="!isSelectMode && undoEnabled">
          <!-- Undo / Redo（撤销开关关闭时不显示，US-542） -->
          <Button
            class="btn btn-xs btn-ghost"
            :disabled="!canUndo"
            :title="undoHint ?? undefined"
            :aria-label="t('text.63def656c9', { p0: undoCount })"
            type="button"
            @click="undo"
          >
            <Undo2Icon
              class="h-3.5 w-3.5"
              :size="14"
            />
            <span
              v-if="undoCount"
              class="badge badge-xs"
              aria-hidden="true"
              >{{ undoCount }}</span
            >
          </Button>
          <Button
            class="btn btn-xs btn-ghost"
            :disabled="!canRedo"
            :title="redoHint ?? undefined"
            :aria-label="t('text.a8e3b35a63', { p0: redoCount })"
            type="button"
            @click="redo"
          >
            <Redo2Icon
              class="h-3.5 w-3.5"
              :size="14"
            />
            <span
              v-if="redoCount"
              class="badge badge-xs"
              aria-hidden="true"
              >{{ redoCount }}</span
            >
          </Button>
          <div class="divider divider-horizontal mx-0.5 h-5 self-center" />
        </template>
        <Button
          v-if="sourceState.canRefresh"
          class="btn btn-ghost btn-sm btn-square"
          :aria-label="t('list.remote.refresh')"
          :title="t('list.remote.refresh')"
          type="button"
          @click="fetchSource('load')"
        >
          <RefreshIcon
            class="h-3.5 w-3.5"
            :size="14"
          />
        </Button>
        <ListViewSettings
          :fields="viewFields"
          :value="viewState"
          @change="onViewSettingsChange"
        />
        <!-- 数据源明确给出空的筛选字段时没有能查的，不出筛选入口（US-552） -->
        <Popover
          v-if="canFilter"
          v-model:open="showFilterPopover"
          :modal="true"
        >
          <PopoverTrigger
            class="btn btn-ghost btn-sm gap-1"
            :class="{ 'btn-active': isQueryActive }"
          >
            <FunnelIcon
              class="h-4 w-4"
              :size="16"
            />
            {{ t('text.b5f15473fd') }}
            <span
              v-if="isQueryActive"
              class="badge badge-primary badge-xs"
              >{{ filterQuery.rules.length }}</span
            >
          </PopoverTrigger>
          <PopoverContent
            class="border-base-300 bg-base-100 flex max-h-[min(70dvh,var(--available-height))] w-[min(48rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border p-3 shadow-xl"
            :aria-label="t('text.b5f15473fd')"
            align="end"
            :side-offset="4"
            @keydown="onFilterKeydown"
          >
            <!-- QueryBuilder 自己分标题栏与滚动的条件区；「重置 / 确定」按钮栏固定在底部 -->
            <div
              class="flex min-h-0 flex-1 flex-col"
              data-rx-filter-body
            >
              <QueryBuilder
                v-if="queryBuilderFields.length > 0"
                :fields="queryBuilderFields"
                :flat="!!listSource?.flatFilter"
                :initial-query="filterQuery as AiaoRxQueryOutput<Record<string, unknown>>"
                @query-change="onQueryChange"
                @validation-change="onValidationChange"
              />
            </div>
            <div
              class="border-base-300 mt-3 flex shrink-0 items-center justify-end gap-2 border-t pt-3"
              data-rx-filter-footer
            >
              <span
                v-if="!pendingQueryValid"
                class="text-error mr-auto text-xs"
                role="status"
                data-rx-filter-hint
              >
                {{ pendingHint }}
              </span>
              <Button
                class="btn btn-primary btn-sm"
                aria-keyshortcuts="Control+Enter Meta+Enter"
                :disabled="!pendingQueryValid"
                title="Ctrl / ⌘ + Enter"
                type="button"
                @click="applyFilter"
              >
                {{ t('text.fac2a67ad8') }}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        <!-- 快捷清除筛选：有筛选时工具栏一键还原 -->
        <Button
          v-if="isQueryActive && !isSelectMode"
          class="btn btn-ghost btn-sm gap-1"
          data-testid="clear-filter"
          type="button"
          @click="resetFilter"
        >
          <XIcon
            class="h-3.5 w-3.5"
            :size="14"
          />
          {{ t('text.657d9cbf45') }}
        </Button>
        <slot name="toolbarEnd" />
        <Button
          v-if="!isCreateBlocked && isSelectMode"
          class="btn btn-sm btn-outline"
          type="button"
          @click="openCreateDialog"
        >
          {{ t('text.e514cb19f5') }}
        </Button>
        <Button
          v-else-if="!isCreateBlocked && isM2m"
          class="btn btn-primary btn-sm"
          type="button"
          @click="openM2mSelectDialog"
        >
          {{ t('text.42bb5c118d') }}
        </Button>
        <Button
          v-else-if="!isCreateBlocked"
          class="btn btn-primary btn-sm"
          type="button"
          @click="openCreateDialog"
        >
          {{ t('text.a91e87b292') }}
        </Button>
      </div>
    </div>

    <!-- 写入口全关的原因（US-029 AC#20）：只读实例、外部只读（US-542，显示宿主传入的原因），或授权快照还没取到 -->
    <div
      v-if="writeBlockedMessage"
      class="alert alert-info rounded-none px-4 py-2 text-sm"
      data-testid="entity-write-blocked"
      role="status"
    >
      {{ writeBlockedMessage }}
    </div>

    <div
      v-if="reorderError"
      class="alert alert-error alert-soft mx-4 mt-2 py-2 text-sm"
      role="alert"
    >
      {{ t('text.10bbe3c44d', { p0: reorderError }) }}
    </div>

    <!-- 删除被存储层拒绝 -->
    <div
      v-if="deleteError"
      class="alert alert-error alert-soft mx-4 mt-2 py-2 text-sm"
      role="alert"
      data-testid="delete-error"
    >
      {{ t('text.9619d77cba', { p0: deleteError }) }}
    </div>

    <!-- 数据源取数失败，或条件交不出去（US-551） -->
    <div
      v-if="sourceState.error"
      class="alert alert-error alert-soft mx-4 mt-2 py-2 text-sm"
      data-testid="entity-list-error"
      role="alert"
    >
      <span>{{ sourceState.error }}</span>
      <Button
        v-if="sourceState.canRefresh"
        ref="retryButton"
        class="btn btn-sm"
        type="button"
        @click="fetchSource('retry')"
      >
        {{ t('list.remote.retry') }}
      </Button>
    </div>

    <!-- 表格主体 -->
    <div class="min-h-0 flex-1">
      <QueryTable
        :key="namespace + ':' + name + ':' + viewState.groupBy"
        ref="queryTableRef"
        :columns="tableColumns"
        :filtered-count="filteredCount"
        :load-more="loadMore"
        :loading="isInitialLoading"
        :loading-more="isLoadingMore"
        :query-active="isQueryActive"
        :records="tableRecords"
        :row-drag-enabled="rowDragEnabled"
        :table-options="listTableOptions"
        @batch-updated="onBatchUpdated"
        @cell-changed="onCellChanged"
        @icon-clicked="onIconClicked"
        @row-deleted="onRowDeleted"
        @row-moved="onRowMoved"
        @sort-clicked="onSortClicked"
      >
        <template #emptyState>
          <div
            class="flex flex-col items-center gap-1 py-10"
            data-testid="entity-empty-state"
          >
            <!-- 取数失败或还有下一页时不知道有没有数据，说明与「加载更多」在上方 -->
            <span
              v-if="sourceState.knownEmpty"
              class="text-base-content/40 text-sm"
              >{{ t('common.noData') }}</span
            >
            <span
              v-if="sourceState.knownEmpty && !isSelectMode && !isCreateBlocked"
              class="text-base-content/40 text-sm"
            >
              {{ t('text.0d4d0cde26', { p0: displayName }) }}
            </span>
          </div>
        </template>
      </QueryTable>
    </div>

    <!-- Select mode footer -->
    <div
      v-if="isSelectMode"
      class="border-base-300 flex shrink-0 items-center justify-between border-t px-4 py-3"
    >
      <span
        v-if="selectedCount > 0"
        class="text-base-content/70 text-sm"
        >{{ t('text.dfd3db5fee', { p0: selectedCount }) }}</span
      >
      <span
        v-else
        class="text-base-content/40 text-sm"
        >{{ t('text.f2baa39ff0', { p0: displayName }) }}</span
      >
      <div class="flex gap-2">
        <Button
          class="btn btn-sm"
          type="button"
          @click="cancelSelection"
        >
          {{ t('common.cancel') }}
        </Button>
        <Button
          class="btn btn-primary btn-sm"
          :disabled="selectedCount === 0"
          type="button"
          @click="confirmSelection"
        >
          {{ t('text.72dde8dfef') }}
        </Button>
      </div>
    </div>

    <!-- 新增（create）详情对话框 -->
    <EntityCreateDialog
      v-if="createDialogData"
      :data="createDialogData"
      @closed="onCreateDialogClosed"
      @dirty-change="(dirty: boolean) => dirtyTracker.setSource('create', dirty)"
      @form-submitted="onCreateFormSubmitted"
    >
      <template
        v-if="$slots.relationFieldAction"
        #relationFieldAction="context"
      >
        <slot
          name="relationFieldAction"
          v-bind="context"
        />
      </template>
    </EntityCreateDialog>

    <!-- 查看（edit）详情对话框 -->
    <DialogPortal
      v-if="viewDialogData"
      max-height="calc(100dvh - 1rem)"
      min-width="min(400px, calc(100vw - 1rem))"
      panel-class="entity-detail-dialog"
      width="min(720px, calc(100vw - 1rem))"
      @closed="onViewDialogClosed"
    >
      <EntityDetail
        v-bind="viewDialogData"
        @dirty-change="(dirty: boolean) => dirtyTracker.setSource('view', dirty)"
      />
    </DialogPortal>

    <AlertDialog
      :open="deleteConfirmRecord !== null"
      @open-change="
        open => {
          if (!open) cancelDelete();
        }
      "
    >
      <AlertDialogBackdrop class="fixed inset-0 bg-black/40" />
      <AlertDialogContent
        initial-focus="[data-delete-cancel]"
        class="entity-delete-confirm-dialog border-base-300 bg-base-100 rounded-box fixed top-1/2 left-1/2 w-[min(420px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 border p-4 shadow-xl"
      >
        <AlertDialogTitle class="mb-2 font-semibold">{{ t('text.fe43bc43c2') }}</AlertDialogTitle>
        <AlertDialogDescription class="text-sm">{{ t('text.2ec52fff03', { p0: displayName }) }}</AlertDialogDescription>
        <div class="flex justify-end gap-2 pt-3">
          <Button
            class="btn btn-sm"
            type="button"
            data-delete-cancel
            @click="cancelDelete"
            >{{ t('common.cancel') }}</Button
          >
          <Button
            class="btn btn-error btn-sm"
            type="button"
            data-testid="delete-confirm-submit"
            @click="confirmDelete"
            >{{ t('common.delete') }}</Button
          >
        </div>
      </AlertDialogContent>
    </AlertDialog>

    <!-- M2M Selection Dialog -->
    <DialogPortal
      v-if="m2mDialogOpen"
      height="70vh"
      min-height="300px"
      min-width="min(400px, calc(100vw - 1rem))"
      panel-class="entity-m2m-select-dialog"
      width="min(720px, calc(100vw - 1rem))"
      @closed="m2mDialogOpen = false"
    >
      <EntityDialog
        :title="t('text.bdb86a1198', { p0: displayName })"
        @close-requested="m2mCancelSelection"
      >
        <EntityList
          :already-linked-ids="m2mAlreadyLinkedIds"
          :name="name"
          :namespace="namespace"
          mode="select"
          @selection-cancelled="m2mCancelSelection"
          @selection-confirmed="onM2mSelectionConfirmed"
        />
      </EntityDialog>
    </DialogPortal>
  </div>
</template>
