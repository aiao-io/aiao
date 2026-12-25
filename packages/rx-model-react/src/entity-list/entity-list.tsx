import { Button } from '@ui-sdk/react/button';
import { useModelI18n } from '../i18n.js';
/**
 * @fileoverview 实体列表组件（Angular `EntityListComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：以 namespace + name 定位实体元数据，提供无限滚动表格、行内编辑批量合并落库
 * （`entityManager.mutations`）、撤销/重做（`@aiao/rx-plugin-history`）、
 * 筛选弹层（内嵌 QueryBuilder）、级联新增与多对多选择模式、列头排序驱动 cursor orderBy 重查、
 * 手动排序实体的行拖放落库（US-028）。
 *
 * 当前实体的列表状态（查询、排序、记录与加载、选择、能力、撤销 / 重做、重排与合并写入）全部在
 * `@aiao/rx-model` 的列表控制器里（US-403 AC#14）：控制器以活查询取数，数据随库实时更新；
 * 这里只把用户操作转成控制器动作、把快照渲染成表格。关联字段的候选另由各关联实体的无限滚动活查询提供。
 *
 * AiaoRx 经 `@aiao/rx-react` 的 `useAiaoRx` 获取（Angular DI 的等价物）。
 *
 * @module entity-list
 */
import {
  RelationKind,
  getEntityMetadata,
  type EntityType,
  type FindByCursorOptions,
  type HistoryScopeAPI
} from '@aiao/rx';
import {
  actionsColumn,
  applyEntityRowChanges,
  applyListViewColumns,
  buildEditableColumns,
  buildFormFields,
  buildListViewOrderBy,
  buildListViewRecords,
  buildListViewTableOptions,
  cn,
  commitRowMove,
  createEntityDirtyTracker,
  createEntityListSourceFetcher,
  createListViewState,
  createRepositoryListController,
  decorateEntityRows,
  deriveEntityCapabilities,
  deriveEntityListSourceState,
  deriveRowCapabilities,
  deriveWriteBlockedReason,
  describeHistoryBarrier,
  describeInvalidRules,
  extractFieldsFromMetadata,
  getListViewFields,
  localizeEntityMetadata,
  organizeFields,
  parsePropertyColumnValue,
  projectEntityList,
  resolveEntityListSource,
  sameSourceColumns,
  sourceListColumns,
  structuralEqual,
  updateSourceRows,
  viewSourceRow,
  withRowDecorationColumn,
  type BatchChangeItem,
  type CellChangeEvent,
  type EntityFormData,
  type EntityInstance,
  type EntityListDataSource,
  type EntityListSnapshot,
  type EntityRowDecorator,
  type EntityTableRecord,
  type FieldMetadata,
  type FilterQuery,
  type FormFieldConfig,
  type ListViewState,
  type ModelInfo,
  type QueryTableHandle,
  type RelatedEntityProvider,
  type RepositoryListController,
  type RowMoveEvent,
  type ValidationResult
} from '@aiao/rx-model';
import { useAiaoRx, useInfiniteScroll, type InfiniteScrollResource } from '@aiao/rx-react';
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@ui-sdk/react/alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import type { ListTableConstructorOptions } from '@visactor/vtable';
import type { ColumnDefine } from '@visactor/vtable/es/ts-types/index.js';
import { Funnel, Redo2, RefreshCw, Undo2, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode
} from 'react';
import { of } from 'rxjs';
import { Dialog } from '../dialog/dialog';
import { EntityCreateDialog, EntityDetail, type EntityDetailDialogData } from '../entity-detail/entity-detail';
import { EntityDialog } from '../entity-dialog/entity-dialog';
import { QueryTable } from '../entity-table/query-table';
import { QueryBuilder, type AiaoRxQueryOutput } from '../query-builder/query-builder/query-builder';
import { ListViewSettings } from './list-view-settings';

/**
 * AiaoRx 实体实例与筛选查询结构（共享类型，收敛到 `@aiao/rx-model` 统一透传）。
 */
export type { EntityInstance, FilterQuery } from '@aiao/rx-model';

const EMPTY_FILTER: FilterQuery = { combinator: 'and', rules: [] };

/** 查询构造器还没报过校验结果时的取值。 */
const VALID: ValidationResult = { valid: true };

/**
 * `alreadyLinkedIds` 的缺省值。
 *
 * @remarks
 * 必须是同一个引用：写成参数默认值里的 `new Set()` 每次渲染都换一个，依赖它的表格行随之重算，
 * 重排落库期间的一次状态变化就会把表格重设回旧顺序。
 */
const NO_LINKED_IDS = new Set<string>();

/** 列头排序方向（normal = 默认排序：手动排序实体按手动顺序，其余 id desc）。 */
type ListSortOrder = 'asc' | 'desc' | 'normal';

/**
 * 实体列表的表格选项：建表时打开行序号列的拖拽。
 *
 * @remarks
 * VTable 只在建表时读 `dragOrder`，所以统一打开，手柄是否出现由 `rowDragEnabled` 按
 * 列表控制器的 `reorder.canReorder`（即 `canReorderEntityList`）运行时开关（US-028 阶段 B）。`buildTableOptions()` 对 `rowSeriesNumber`
 * 整体覆盖，`title` / `width` 要照默认值一并带上。
 */
const LIST_TABLE_OPTIONS: Partial<ListTableConstructorOptions> = {
  rowSeriesNumber: { title: '', width: 40, dragOrder: true }
};

/** 规范化 VTable sort_click 的 field，拒绝 actions / 空字段。 */
function normalizeSortField(field: unknown): string | undefined {
  if (typeof field !== 'string') return undefined;
  const trimmed = field.trim();
  if (!trimmed || trimmed === 'actions') return undefined;
  return trimmed;
}

/** 将 VTable order 规范为 asc | desc | normal。 */
function normalizeSortOrder(order: unknown): ListSortOrder {
  if (typeof order !== 'string') return 'normal';
  const lower = order.toLowerCase();
  if (lower === 'asc' || lower === 'desc' || lower === 'normal') return lower;
  return 'normal';
}

/** 解析外部导航传入的筛选条件 JSON 字符串，格式非法时静默忽略。 */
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

/** 落库错误的展示文案。 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 未装配历史插件时的空历史作用域（与 Angular 侧回退一致）。 */
const DEFAULT_HISTORY_FALLBACK: HistoryScopeAPI = {
  type: 'database',
  histories$: of([]),
  undoHistories$: of([]),
  redoHistories$: of([]),
  count$: of(0),
  undoCount$: of(0),
  redoCount$: of(0),
  undoBarrier$: of(null),
  redoBarrier$: of(null),
  undo: async () => undefined,
  redo: async () => undefined
};

/** 打开的对话框状态（对应 Angular 侧 DialogRef 的三种用途；详情数据在打开时快照）。 */
type OpenDialog =
  | { kind: 'create'; data: EntityDetailDialogData }
  | { kind: 'view'; recordId: string; data: EntityDetailDialogData }
  | { kind: 'm2m' };

/** 列表控制器的身份：数据库、实体类与固定条件任一变化都换一个控制器，旧状态不带进新列表。 */
interface ListIdentity {
  readonly rx: ReturnType<typeof useAiaoRx>;
  readonly cls: EntityType | undefined;
  readonly fixedQuery: FilterQuery | undefined;
}

const sameListIdentity = (left: ListIdentity, right: ListIdentity): boolean =>
  left.rx === right.rx && left.cls === right.cls && left.fixedQuery === right.fixedQuery;

/** 订阅列表控制器的快照；换了控制器就换订阅。 */
function useListSnapshot(list: RepositoryListController): EntityListSnapshot<EntityInstance> {
  const subscribe = useCallback((onChange: () => void) => list.subscribe(onChange), [list]);
  const getSnapshot = useCallback(() => list.snapshot, [list]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 结构相同就沿用上一份引用：宿主每次渲染新建的同内容对象不会被当成变化。 */
function useStructuralValue<V>(value: V): V {
  const [stable, setStable] = useState(value);
  if (structuralEqual(stable, value)) return stable;
  setStable(value);
  return value;
}

/** 列用到的部分没变就沿用上一份数据源：取下一页时宿主会发布新快照，列定义不重建（US-551）。 */
function useColumnSource(source: EntityListDataSource | undefined): EntityListDataSource | undefined {
  const [stable, setStable] = useState(source);
  if (sameSourceColumns(stable, source)) return stable;
  setStable(source);
  return source;
}

/** 写入后重新订阅当前列表的活查询；失败原因已进快照的 `error`，这里不再上抛。 */
const refreshList = (list: RepositoryListController): void => {
  list.refresh().catch(() => undefined);
};

/** 删除失败的可读原因：控制器把各行失败收进 AggregateError，单行删除取第一条。 */
const deleteFailure = (error: unknown): unknown => (error instanceof AggregateError ? error.errors[0] : error);

/** 写入口全关的原因 → 顶部说明的词条。 */
const WRITE_BLOCKED_KEYS = {
  'read-only-instance': 'list.writeBlocked.readOnly',
  'read-only-host': 'list.writeBlocked.host',
  'grants-unknown': 'list.writeBlocked.grantsUnknown'
} as const;

/** {@link EntityList} 的 props。 */
export interface EntityListProps {
  /** 列表标题与计数之后的工具。 */
  toolbarStart?: ReactNode;
  /** 标准视图工具之后、新增按钮之前的工具。 */
  toolbarEnd?: ReactNode;
  /** 独立数据源。提供时查询、写入和历史均由该来源负责。 */
  dataSource?: EntityListDataSource;
  /** 实体命名空间（必填）。 */
  namespace: string;
  /** 实体名（必填）。 */
  name: string;
  /** 操作列最大宽度；初始宽度随按钮内容自动计算。 */
  actionsMaxWidth?: number | string;
  /**
   * 固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤）。
   *
   * @remarks `dataSource` 带 `remote` 时不能给非空的固定条件，否则抛错：数据的固定范围由宿主写进自己的 `load`。
   */
  fixedQuery?: FilterQuery;
  /** 外部导航传入的初始筛选条件（JSON 字符串）。 */
  initialFilter?: string;
  /** 预填充的外键数据（级联新增时传递给子实体对话框）。 */
  fixedFormData?: EntityFormData;
  /** 草稿父实体（级联新增场景）。 */
  draftParentEntity?: EntityInstance | null;
  /** 父实体上关系属性名（如 'children'）。 */
  parentRelationName?: string;
  /** 创建链路中的实体类型（namespace:name），用于阻断循环创建。 */
  creationChain?: string[];
  /** 已打开详情对话框的记录 id 栈（含祖先记录），防无限套娃。 */
  editChain?: string[];
  /** 关系类型（MANY_TO_MANY 时启用选择模式入口）。 */
  relationKind?: RelationKind;
  /** 父实体实例（用于 M2M 关系操作）。 */
  parentEntity?: EntityInstance | null;
  /** 列表模式：default=普通列表, select=选择模式（带 checkbox 列）。 */
  mode?: 'default' | 'select';
  /** 已关联的实体 ID 集合（选择模式下过滤掉）。 */
  alreadyLinkedIds?: Set<string>;
  /** 点击「查看」按钮时触发，携带对应行记录。 */
  onViewEntity?: (record: EntityTableRecord) => void;
  /** 选择模式：确认选择时触发，携带选中的实体实例。 */
  onSelectionConfirmed?: (entities: EntityInstance[]) => void;
  /** 选择模式：取消选择时触发。 */
  onSelectionCancelled?: () => void;
  /**
   * 列表打开的新增 / 编辑表单是否有未保存输入，状态变化时触发。
   *
   * @remarks
   * 未保存输入指对话框里还没点保存的表单取值（改回原值就不算），以及关系页签里嵌套列表的同类输入、
   * 随父实体一起保存的本地草稿；判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`，三端同一套规则。
   * 只在状态真正变化时触发：保存成功、取消与关闭对话框都回到 `false`；组件卸载（含 StrictMode 回放、`<Activity>` 隐藏）时
   * 仍是 `true` 就补发一次 `false`，重显时若仍有未保存输入再报 `true`，宿主不会停在 `true`。
   * 宿主据此在离开页面前提示、在同步或切换前拦下，Angular / Vue 端对应 `dirtyChange` 输出与 `dirty-change` 事件。
   */
  onDirtyChange?: (dirty: boolean) => void;
  /** 渲染新建表单中可编辑关联字段的扩展操作。 */
  relationFieldAction?: EntityDetailDialogData['relationFieldAction'];
  /**
   * 外部只读（US-542）：为真时关掉新建、编辑、删除、拖拽排序与批量写，详情以查看模式打开。
   *
   * @remarks
   * 宿主页面在拉取进行中、空间归档或降权期间临时打开；改回假时入口按实例与授权恢复。
   * 只关界面入口，不拦 `repository.save()`。Angular / Vue 端同名入参。
   */
  readOnly?: boolean;
  /** 外部只读的原因，显示在列表顶部（读屏可读）；不传时显示内置说明。 */
  readOnlyReason?: string;
  /** 撤销开关（US-542）：为假时撤销与重做按钮不显示、Ctrl+Z / Ctrl+Shift+Z 不响应；默认 `true`。 */
  undoEnabled?: boolean;
  /**
   * 行装饰位（US-542）：按行给出徽标与色调，渲染在行首的标记列，可读名进当前行的读屏描述。
   *
   * @remarks
   * 只改展示，不改变行的可编辑性与 `_readonly`。
   */
  rowDecoration?: EntityRowDecorator;
}

/**
 * 实体列表组件：无限滚动表格 + 行内编辑 + 撤销/重做 + 筛选弹层 + 级联新增 + M2M 选择模式。
 */
export function EntityList({
  toolbarStart,
  toolbarEnd,
  dataSource: hostDataSource,
  namespace,
  name,
  actionsMaxWidth,
  fixedQuery,
  initialFilter,
  fixedFormData,
  draftParentEntity,
  parentRelationName,
  creationChain = [],
  editChain = [],
  relationKind,
  parentEntity,
  mode = 'default',
  alreadyLinkedIds = NO_LINKED_IDS,
  onViewEntity,
  onSelectionConfirmed,
  onSelectionCancelled,
  onDirtyChange,
  relationFieldAction,
  readOnly = false,
  readOnlyReason,
  undoEnabled = true,
  rowDecoration
}: EntityListProps): JSX.Element {
  const { t, runtime: modelI18n } = useModelI18n();

  const rx = useAiaoRx();
  const listFixedQuery = useStructuralValue(fixedQuery);
  /** 外部只读时去掉新增、写入与删除（US-542）；与固定条件冲突时在这里抛错（US-551）。 */
  const dataSource = useMemo(
    () => resolveEntityListSource(hostDataSource, { readOnly, fixedQuery: listFixedQuery }),
    [hostDataSource, readOnly, listFixedQuery]
  );
  const columnSource = useColumnSource(dataSource);
  /** 由服务端查询和分页的数据源（US-551）。 */
  const remote = dataSource?.remote;
  const isRemote = remote !== undefined;

  const entityKey = `${namespace}:${name}`;

  // ── 实体注册表（Angular 侧构造时初始化）─────────────────────────────
  const entityClsMap = useMemo(() => {
    const map = new Map<string, EntityType>();
    for (const cls of rx.config.entities) {
      const meta = getEntityMetadata(cls);
      map.set(`${meta.namespace}:${meta.name}`, cls);
    }
    return map;
  }, [rx]);

  const modelInfoMap = useMemo(() => {
    void t;
    const map = new Map<string, ModelInfo>();
    for (const cls of rx.config.entities) {
      const meta = localizeEntityMetadata(getEntityMetadata(cls), modelI18n);
      map.set(meta.name, {
        name: meta.name,
        displayName: meta.displayName ?? meta.name,
        entityClass: cls as new (...args: unknown[]) => unknown,
        metadata: meta
      });
    }
    return map;
  }, [rx, modelI18n, t]);

  // ── 关联候选槽位：为配置内全部实体 + 它们的外键关联实体各维护一个活查询列表（当前实体除外，它的记录在列表控制器里）──
  // （Angular 侧 columnsCache 在构造时为每个实体的 FK 关系 eager 创建 InfiniteScrollingList）
  const listKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const cls of rx.config.entities) {
      const meta = getEntityMetadata(cls);
      keys.add(`${meta.namespace}:${meta.name}`);
      for (const relation of meta.foreignKeyRelationMap.values()) {
        const relCls = [...rx.config.entities].find(c => getEntityMetadata(c).name === relation.mappedEntity);
        if (relCls) {
          const relMeta = getEntityMetadata(relCls);
          keys.add(`${relMeta.namespace}:${relMeta.name}`);
        }
      }
    }
    return [...keys];
  }, [rx]);

  // ── 用户状态 ───────────────────────────────────────────────────────────
  const [viewState, setViewState] = useState(createListViewState);
  const [filterQuery, setFilterQuery] = useState<FilterQuery>({ ...EMPTY_FILTER });
  const [pendingQuery, setPendingQuery] = useState<FilterQuery>({ ...EMPTY_FILTER });
  /** 查询构造器最近一次的校验结果。 */
  const [pendingValidation, setPendingValidation] = useState(VALID);
  const [showFilterPopover, setShowFilterPopover] = useState(false);
  const [localDraftItems, setLocalDraftItems] = useState<EntityInstance[]>([]);
  const [openDialog, setOpenDialog] = useState<OpenDialog | null>(null);
  /** 删除确认目标行：删除前经确认弹层（误删成本高，撤销入口不显眼）。 */
  const [deleteConfirm, setDeleteConfirm] = useState<EntityTableRecord | null>(null);
  /** 最近一次删除被存储层拒绝的原因（如仍被其他记录引用）；重新删除或切换实体时清除。 */
  const [deleteError, setDeleteError] = useState<string | null>(null);
  /** 给读屏的行级播报（删除成功）。 */
  const [rowAnnouncement, setRowAnnouncement] = useState('');
  /** 保存成功 toast（2 秒自动消失）。 */
  const [saveToastVisible, setSaveToastVisible] = useState(false);
  const saveToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showSaveToast = useCallback((): void => {
    if (saveToastTimerRef.current !== null) clearTimeout(saveToastTimerRef.current);
    setSaveToastVisible(true);
    saveToastTimerRef.current = setTimeout(() => setSaveToastVisible(false), 2000);
  }, []);
  // 卸载时清掉提示的定时器：它 2 秒后才触发，晚于卸载就是往已卸载的组件里 setState
  useEffect(
    () => () => {
      if (saveToastTimerRef.current !== null) clearTimeout(saveToastTimerRef.current);
    },
    []
  );
  const [reorderError, setReorderError] = useState<string | null>(null);
  const queryTableRef = useRef<QueryTableHandle>(null);

  // ── 未保存输入（onDirtyChange）────────────────────────────────────────
  // 判定全在共享的 EntityDirtyTracker：对话框里的详情与本地草稿各报一个子来源，这里只接线。
  // 宿主的回调经 ref 读最新值；订阅随 effect 建立与清理，卸载、StrictMode 回放与 <Activity> 隐藏时
  // 仍有未保存输入就补发 false，重显时再报 true
  const [dirtyTracker] = useState(createEntityDirtyTracker);
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);
  useEffect(() => dirtyTracker.subscribe(dirty => onDirtyChangeRef.current?.(dirty)), [dirtyTracker]);
  // 级联新增与多对多选择进本地草稿的记录随父实体一起保存，父实体保存之前同样是未保存内容
  useEffect(() => {
    dirtyTracker.setSource('drafts', localDraftItems.length > 0);
  }, [dirtyTracker, localDraftItems]);

  // namespace/name 变化时重置排序与筛选（对应 Angular 侧 linkedSignal；渲染期调整状态）
  const [prevEntityInputs, setPrevEntityInputs] = useState({ namespace, name });
  const entityChanged = prevEntityInputs.namespace !== namespace || prevEntityInputs.name !== name;
  if (entityChanged) {
    setPrevEntityInputs({ namespace, name });
    setViewState(createListViewState());
    setFilterQuery({ ...EMPTY_FILTER });
    setPendingQuery({ ...EMPTY_FILTER });
    setLocalDraftItems([]);
    setPendingValidation(VALID);
    setShowFilterPopover(false);
    setOpenDialog(null);
    setDeleteConfirm(null);
    setDeleteError(null);
    setReorderError(null);
  }
  // 弹层开着时筛选入口没了：一起收回打开状态，字段再出现时不自己弹开（US-552）
  const canFilter = dataSource?.filterFields?.length !== 0;
  if (showFilterPopover && !canFilter) setShowFilterPopover(false);
  const activeViewState = entityChanged ? createListViewState() : viewState;

  // 换实体或 initialFilter 变化 → 载入初始筛选（Angular 侧 linkedSignal 同语义；渲染期调整状态；
  // 哨兵初值保证挂载时也走一次解析）。换实体时上面刚重置过条件，initialFilter 没变也要重新载入
  const [prevInitialFilter, setPrevInitialFilter] = useState<unknown>(undefined);
  if (entityChanged || prevInitialFilter !== initialFilter) {
    setPrevInitialFilter(initialFilter);
    const parsed = parseInitialFilter(initialFilter);
    if (parsed) {
      setPendingQuery(parsed);
      setFilterQuery(parsed);
    }
  }

  // Map.has 先验证再取值：与 Angular 侧 #entityCls 同语义，且满足 CodeQL CWE-915 的白名单取值模式
  const entityCls = !dataSource && entityClsMap.has(entityKey) ? entityClsMap.get(entityKey) : undefined;

  /** 授权快照（US-029）：规则形式的新增、编辑、删除按它逐行派生，变化时不刷新页面即生效。 */
  const [grants, setGrants] = useState(() => rx.grants.snapshot);
  useEffect(() => {
    const subscription = rx.grants.snapshot$.subscribe(setGrants);
    return () => subscription.unsubscribe();
  }, [rx]);
  /** 能力派生的实例侧上下文：只读实例、外部只读（US-542）、授权快照与本库的作用域键（US-039）。 */
  const capabilityContext = useMemo(
    () => ({ readOnly: rx.readOnly, hostReadOnly: readOnly, grants, databaseScope: rx.grants.databaseScope }),
    [rx, readOnly, grants]
  );

  /** 当前实体的界面能力，由 `permissions` 与授权快照派生（US-027 / US-029）；未注册实体无元数据可派生，为 `undefined`。 */
  const capabilities = useMemo(
    () => (entityCls ? deriveEntityCapabilities(getEntityMetadata(entityCls), capabilityContext) : undefined),
    [entityCls, capabilityContext]
  );

  /** 整个实体的写入口为什么都关着（US-029 AC#20）：列表顶部据此给出可读的原因。 */
  const writeBlockedReason = useMemo(() => {
    if (entityCls) return deriveWriteBlockedReason(getEntityMetadata(entityCls), capabilityContext);
    return readOnly ? 'read-only-host' : undefined;
  }, [entityCls, capabilityContext, readOnly]);

  // ── 历史 / 撤销重做（@aiao/rx-plugin-history 装配的 versionManager）──
  const vHistory = useMemo<HistoryScopeAPI>(() => {
    const vm = (rx as unknown as { versionManager?: { history(): HistoryScopeAPI } }).versionManager;
    return vm?.history() ?? DEFAULT_HISTORY_FALLBACK;
  }, [rx]);

  // ── 当前实体的列表控制器（US-403 AC#14）：数据库、实体类或固定条件一换就换一个，渲染期调整状态 ──
  const listIdentity: ListIdentity = { rx, cls: entityCls, fixedQuery: listFixedQuery };
  const createList = (): RepositoryListController =>
    createRepositoryListController({
      rx,
      entity: entityCls,
      fixedQuery: listFixedQuery,
      history: vHistory,
      query: filterQuery,
      sorts: activeViewState.sorts,
      groupBy: activeViewState.groupBy,
      capabilityContext,
      capabilities,
      onUpdateError: error => console.error(error)
    });
  const [listState, setListState] = useState(() => ({ identity: listIdentity, list: createList() }));
  let list = listState.list;
  if (!sameListIdentity(listState.identity, listIdentity)) {
    list = createList();
    setListState({ identity: listIdentity, list });
  }
  const listSnapshot = useListSnapshot(list);
  // 输入在绘制前同步：控制器按变化的查询、排序与分组重新订阅，不先画出旧查询的结果；
  // 能力上下文（授权快照、外部只读）变了就让它重读按行能力
  useLayoutEffect(() => list.setQuery(filterQuery), [list, filterQuery]);
  useLayoutEffect(() => list.setSorts(activeViewState.sorts), [list, activeViewState.sorts]);
  useLayoutEffect(() => list.setGroupBy(activeViewState.groupBy), [list, activeViewState.groupBy]);
  useLayoutEffect(
    () => list.setCapabilityContext(capabilityContext, capabilities),
    [list, capabilityContext, capabilities]
  );

  const history = listSnapshot.history;
  const undoCount = dataSource ? (dataSource.history?.undoCount ?? 0) : (history?.undoCount ?? 0);
  const redoCount = dataSource ? (dataSource.history?.redoCount ?? 0) : (history?.redoCount ?? 0);
  const canUndo = undoCount > 0;
  const canRedo = redoCount > 0;
  // 按钮停用时的说明：栈停在子分支分叉点（US-315）；能撤销 / 重做或不是这个原因时没有
  const undoHint =
    dataSource || canUndo ? null : describeHistoryBarrier('undo', history?.undoBarrier ?? null, modelI18n);
  const redoHint =
    dataSource || canRedo ? null : describeHistoryBarrier('redo', history?.redoBarrier ?? null, modelI18n);

  // ── 关联候选的列表资源注册表（ListSlot 写入；事件/回调路径经 ref 镜像读取）───────
  const [listResources, setListResources] = useState<ReadonlyMap<string, InfiniteScrollResource<EntityType>>>(
    () => new Map()
  );
  const registerListResource = useCallback((key: string, resource: InfiniteScrollResource<EntityType>) => {
    setListResources(previous => {
      const existing = previous.get(key);
      if (
        existing &&
        existing.value === resource.value &&
        existing.isLoading === resource.isLoading &&
        existing.hasMore === resource.hasMore &&
        existing.error === resource.error &&
        existing.isEmpty === resource.isEmpty
      ) {
        return previous;
      }
      const next = new Map(previous);
      next.set(key, resource);
      return next;
    });
  }, []);

  const instances = listSnapshot.records as EntityInstance[];
  const selectedIds = useMemo(() => new Set(listSnapshot.selectedIds), [listSnapshot.selectedIds]);
  /** 关联候选的来源：当前实体（自关联）读列表控制器的记录，其余读各自的活查询。 */
  const candidateRecords = useCallback(
    (key: string): readonly unknown[] => (key === entityKey ? instances : (listResources.get(key)?.value ?? [])),
    [entityKey, instances, listResources]
  );
  const candidateRecordsRef = useRef(candidateRecords);
  useEffect(() => {
    candidateRecordsRef.current = candidateRecords;
  }, [candidateRecords]);

  /** 已落库的行里不可编辑的那些（按行派生，US-029）：行挂 `_readonly`，详情走 view 模式。 */
  const readonlyRowIds = useMemo(() => {
    if (!entityCls) return new Set<unknown>();
    const metadata = getEntityMetadata(entityCls);
    return new Set(
      instances
        .filter(inst => !deriveRowCapabilities(metadata, inst as Record<string, unknown>, capabilityContext).canEdit)
        .map(inst => inst.id)
    );
  }, [entityCls, instances, capabilityContext]);

  // 关联候选独立查询：不用主表的筛选与排序
  const optionsFor = useCallback(
    (key: string): (() => FindByCursorOptions<EntityType>) =>
      () => {
        const cls = entityClsMap.get(key);
        return {
          where: EMPTY_FILTER as never,
          orderBy: buildListViewOrderBy(
            createListViewState(),
            cls ? getEntityMetadata(cls) : undefined
          ) as FindByCursorOptions<EntityType>['orderBy']
        };
      },
    [entityClsMap]
  );

  // ── 视图派生 ───────────────────────────────────────────────────────────
  const isSelectMode = mode === 'select';
  const isM2m = relationKind === RelationKind.MANY_TO_MANY;
  const isFilterQuery = filterQuery.rules.length > 0;
  const isQueryActive = filterQuery.rules.length > 0;
  const projected = useMemo(
    () => dataSource && projectEntityList(dataSource, activeViewState, filterQuery, fixedQuery),
    [dataSource, activeViewState, filterQuery, fixedQuery]
  );
  const filteredCount = projected?.length ?? instances.length + localDraftItems.length;

  /**
   * 列表的展示形态是否允许拖拽排序：分组展示、选择模式、有级联草稿时不开；其余条件（看到的行恰好是一条完整排序域、
   * 没有只读行、没有未落定的写入与重排）由列表控制器的 `reorder.canReorder` 判定（US-028 阶段 B）
   */
  const reorderLayout =
    !dataSource && activeViewState.groupBy === null && !isSelectMode && localDraftItems.length === 0;
  const rowDragEnabled = reorderLayout && listSnapshot.reorder?.canReorder === true;

  /** 独立数据源的取数状态（US-551）：错误说明、计数、「加载更多」与空态都从它取。 */
  const sourceState = deriveEntityListSourceState(dataSource, filterQuery, filteredCount, modelI18n);
  const isInitialLoading = dataSource ? sourceState.loading : listSnapshot.loading && instances.length === 0;
  const isLoadingMore = dataSource ? !!remote?.loadingMore : listSnapshot.loading && instances.length > 0;

  const displayName = useMemo(() => {
    void t;
    if (dataSource) return dataSource.displayName;
    if (!entityCls) return name;
    const meta = localizeEntityMetadata(getEntityMetadata(entityCls), modelI18n);
    return meta.displayName ?? meta.name;
  }, [entityCls, name, modelI18n, t, dataSource]);

  /** 当前实体不接受从列表新增：`create` 只许系统写，或已在祖先创建链路中（循环创建检测）。 */
  const isCreateBlocked =
    dataSource ?
      !dataSource.create
    : readOnly || capabilities?.canCreate === false || creationChain.includes(entityKey);

  const queryBuilderFields = useMemo<FieldMetadata[]>(() => {
    if (dataSource) return [...(dataSource.filterFields ?? dataSource.fields)];
    void t;
    if (!entityCls) return [];
    return organizeFields(
      extractFieldsFromMetadata(localizeEntityMetadata(getEntityMetadata(entityCls), modelI18n), modelInfoMap)
    );
  }, [entityCls, modelInfoMap, modelI18n, t, dataSource]);

  const sourceTableRecords = useMemo<EntityTableRecord[]>(() => {
    // 不可编辑的行（`update` 只许系统写，或规则形式而这一行的作用域上没有所需权限）交给现成的 `_readonly`
    // 行守卫挡住编辑与粘贴，详情走 view 模式；删除另由操作列按行判定。草稿尚未落库，仍可编辑
    const dbRecords = instances.map(inst => ({
      ...(inst as Record<string, unknown>),
      ...(readonlyRowIds.has(inst.id) ? { _readonly: true } : {})
    }));
    // 外部只读时草稿行同样只读（US-542）
    const draftRecords = localDraftItems.map(inst => ({
      ...(inst as Record<string, unknown>),
      ...(readOnly ? { _readonly: true } : {})
    }));
    let records: EntityTableRecord[] = [...draftRecords, ...dbRecords];
    if (isSelectMode) {
      records = records
        .filter(record => !alreadyLinkedIds.has(record['id'] as string))
        .map(record => ({ ...record, __selected: selectedIds.has(record['id'] as string) }));
    }
    return records;
  }, [instances, localDraftItems, isSelectMode, alreadyLinkedIds, selectedIds, readonlyRowIds, readOnly]);

  const columnsCache = useMemo(() => {
    t('common.actions');
    const cache = new Map<string, ColumnDefine[]>();
    for (const cls of rx.config.entities) {
      const meta = getEntityMetadata(cls);
      cache.set(
        `${meta.namespace}:${meta.name}`,
        buildEditableColumns(meta, {
          i18n: modelI18n,
          ...capabilityContext,
          actionsMaxWidth,
          relatedItemsProviderFactory: (fkField, relatedEntityName) => {
            const relCls = [...entityClsMap.values()].find(c => getEntityMetadata(c).name === relatedEntityName);
            if (!relCls) return undefined;
            const relKey = (() => {
              const m = getEntityMetadata(relCls);
              return `${m.namespace}:${m.name}`;
            })();
            const strVal = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
            return () => {
              return (candidateRecordsRef.current(relKey) as Record<string, unknown>[]).map(inst => ({
                id: String(inst['id'] ?? ''),
                displayName: strVal(inst['displayName']) ?? strVal(inst['name']) ?? String(inst['id'] ?? '')
              }));
            };
          }
        })
      );
    }
    return cache;
  }, [rx, entityClsMap, t, modelI18n, capabilityContext, actionsMaxWidth]);

  const baseTableColumns = useMemo<ColumnDefine[]>(() => {
    if (columnSource) return sourceListColumns(columnSource, modelI18n);
    // 未注册实体无元数据可派生，不给删除
    const base = columnsCache.get(entityKey) ?? [
      actionsColumn(t('common.actions'), t('common.delete'), () => false, t('common.view'))
    ];
    if (isSelectMode) {
      const withoutActions = base.filter(column => (column as Record<string, unknown>)['field'] !== 'actions');
      return [{ field: '__selected', title: '', cellType: 'checkbox', width: 50 }, ...withoutActions];
    }
    return base;
  }, [columnsCache, entityKey, isSelectMode, t, columnSource, modelI18n]);

  const tableColumns = useMemo(
    () => withRowDecorationColumn(applyListViewColumns(baseTableColumns, activeViewState), !!rowDecoration, modelI18n),
    [activeViewState, baseTableColumns, rowDecoration, modelI18n]
  );
  const viewFields = useMemo(
    () => getListViewFields(applyListViewColumns(baseTableColumns, { ...activeViewState, hiddenFields: [] })),
    [activeViewState, baseTableColumns]
  );
  const tableRecords = useMemo(
    () => buildListViewRecords(decorateEntityRows(projected ?? sourceTableRecords, rowDecoration), activeViewState),
    [activeViewState, sourceTableRecords, projected, rowDecoration]
  );
  const listTableOptions = useMemo(() => {
    t('common.actions');
    return { ...LIST_TABLE_OPTIONS, ...buildListViewTableOptions(activeViewState, baseTableColumns, modelI18n) };
  }, [activeViewState, baseTableColumns, modelI18n, t]);
  const onViewSettingsChange = (value: ListViewState): void => setViewState(value);

  const createFormFieldConfigs = useMemo<FormFieldConfig[]>(() => {
    t('common.actions');

    if (!entityCls) return [];
    return buildFormFields(getEntityMetadata(entityCls), 'create', modelI18n);
  }, [entityCls, modelI18n, t]);

  const selectedCount = selectedIds.size;

  /** 选择模式：已关联 id 集合（db + 本地草稿，M2M 对话框用）。 */
  const m2mAlreadyLinkedIds = useMemo<Set<string>>(
    () => new Set([...instances.map(e => e.id), ...localDraftItems.map(e => e.id)]),
    [instances, localDraftItems]
  );

  // ── 行内编辑：已落库的行排进列表控制器合并写入，级联草稿只改本地（Angular 侧 #enqueue 同语义）──
  const instancesRef = useRef(instances);
  const localDraftItemsRef = useRef(localDraftItems);
  const entityClsRef = useRef(entityCls);
  const listRef = useRef(list);

  useEffect(() => {
    instancesRef.current = instances;
  }, [instances]);
  useEffect(() => {
    localDraftItemsRef.current = localDraftItems;
  }, [localDraftItems]);
  useEffect(() => {
    entityClsRef.current = entityCls;
  }, [entityCls]);
  useLayoutEffect(() => {
    listRef.current = list;
  }, [list]);

  /** 级联草稿还没落库：真正变化的字段直接写进草稿实体，再触发重渲染。 */
  const updateDraft = useCallback((draft: EntityInstance, changes: Record<string, unknown>): void => {
    void applyEntityRowChanges([{ record: draft, changes }], async () => {
      setLocalDraftItems(items => (items.includes(draft) ? [...items] : items));
    });
  }, []);

  /** 入队变更：已落库的行同一微任务里按行合并成一批落库（同一行多字段合入同一 UPDATE），排队期间不许拖拽排序。 */
  const enqueue = useCallback(
    (recordId: string, changes: Record<string, unknown>): void => {
      if (dataSource) {
        void updateSourceRows(dataSource, [{ recordId, changes }]).catch(error => {
          setDeleteError(errorMessage(error));
          queryTableRef.current?.restoreRecords();
        });
        return;
      }
      if (!entityClsRef.current) return;
      if (instancesRef.current.some(item => item.id === recordId)) {
        listRef.current.queueUpdate(recordId, changes).catch(error => console.error(error));
        return;
      }
      const draft = localDraftItemsRef.current.find(item => item.id === recordId);
      if (draft) updateDraft(draft, changes);
    },
    [dataSource, updateDraft]
  );

  // ── 事件处理 ───────────────────────────────────────────────────────────
  const onCellChanged = useCallback(
    (event: CellChangeEvent): void => {
      if (!event.field || event.field === 'actions') return;
      if (event.field === '__selected') {
        const id = event.record['id'] as string;
        const current = listRef.current.snapshot.selectedIds.filter(item => item !== id);
        listRef.current.select(event.value ? [...current, id] : current);
        return;
      }
      // 外部只读：画布事件不进写入（US-542）
      if (readOnly) return;
      const id = event.record['id'] as string;
      const cls = entityClsRef.current;
      let value = event.value;
      if (cls) {
        const prop = getEntityMetadata(cls).propertyMap.get(event.field);
        if (prop) value = parsePropertyColumnValue(prop.type, event.value);
      }
      enqueue(id, { [event.field]: value });
    },
    [enqueue, readOnly]
  );

  const undo = useCallback((): void => {
    if (dataSource) return dataSource.history?.undo();
    void list.undo();
  }, [list, dataSource]);

  const redo = useCallback((): void => {
    if (dataSource) return dataSource.history?.redo();
    void list.redo();
  }, [list, dataSource]);

  /**
   * 关系字段下拉的数据源（对应 Angular `#makeRelatedEntityProvider`）。
   *
   * 读本轮渲染的列表资源而不是 ref 镜像：关联列表每次发射都换出新的 provider，打开中的表单据此重算候选。
   * Angular / Vue 的 provider 读信号 / ref，表单绑定在 effect / watchEffect 里重读候选即可跟随；React 只能靠 provider 换新驱动。
   */
  const makeRelatedEntityProvider = useCallback(
    (draftParent: EntityInstance | null): RelatedEntityProvider => {
      const strVal = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
      return (entityName, ns) => {
        const relCls = [...entityClsMap.values()].find(c => {
          const m = getEntityMetadata(c);
          return m.name === entityName && (!ns || m.namespace === ns);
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
          if (parentMeta.name === entityName && (!ns || parentMeta.namespace === ns)) {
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
    },
    [entityClsMap, candidateRecords]
  );
  /** 打开中的新建 / 查看对话框的关联候选（不进打开时的快照，随列表资源换新）。 */
  const createDialogRelatedEntityProvider = useMemo(
    () => makeRelatedEntityProvider(draftParentEntity ?? null),
    [makeRelatedEntityProvider, draftParentEntity]
  );
  const viewDialogRelatedEntityProvider = useMemo(() => makeRelatedEntityProvider(null), [makeRelatedEntityProvider]);

  /** 打开详情对话框（「查看」行）：`_readonly` 行走 view 模式、其余走 edit；详情数据在打开时快照（Angular 侧 #openViewDialog 同语义）。 */
  const openViewDialog = useCallback(
    (record: EntityTableRecord): void => {
      const id = record['id'];
      if (typeof id !== 'string' || !id) return;
      if (editChain.includes(id)) return;
      if (localDraftItemsRef.current.some(i => i.id === id)) return;
      const cls = entityClsRef.current;
      if (!cls) return;
      const meta = getEntityMetadata(cls);
      const formMode = record['_readonly'] === true ? 'view' : 'edit';
      const data: EntityDetailDialogData = {
        metadata: meta,
        formFields: buildFormFields(meta, formMode, modelI18n),
        formData: {},
        formMode,
        entityId: id,
        editChain: [...editChain, id]
      };
      setOpenDialog({ kind: 'view', recordId: id, data });
    },
    [editChain, modelI18n]
  );

  const onIconClicked = useCallback(
    async (event: { name: string; record: EntityTableRecord }): Promise<void> => {
      if (event.name === 'view-action') {
        onViewEntity?.(event.record);
        if (!dataSource) return openViewDialog(event.record);
        if (await viewSourceRow(dataSource, String(event.record['id']))) queryTableRef.current?.restoreRowFocus();
        return;
      }
      if (event.name !== 'delete-action') return;
      setDeleteConfirm(event.record);
    },
    [onViewEntity, openViewDialog, dataSource]
  );

  /** 删除成功：读屏播报，键盘触发的删除把焦点落到相邻行（US-546）。 */
  const afterRowRemoved = useCallback((): void => {
    setRowAnnouncement(t('list.row.deleted'));
    queryTableRef.current?.restoreRowFocus({ removed: true });
  }, [t]);

  /** 取消删除确认：键盘触发时焦点回到原行。 */
  const cancelDelete = useCallback((): void => {
    setDeleteConfirm(null);
    queryTableRef.current?.restoreRowFocus();
  }, []);

  /**
   * 移除草稿行时一并解除它与父实体的关系：加进来时已经登记到关系上，只从列表里去掉的话，保存父实体仍会把它写进库。
   * 只断开关系，不删记录——多对多选进来的是已有的记录。
   */
  const unlinkDraft = useCallback(
    (draft: EntityInstance): void => {
      const relation = draftParentEntity?.[parentRelationName + '$'] as
        { remove(child: EntityInstance): void } | undefined;
      if (relation && typeof relation.remove === 'function') relation.remove(draft);
    },
    [draftParentEntity, parentRelationName]
  );

  /** 确认弹层里的删除执行（与删除图标同一条路径）。 */
  const confirmDelete = useCallback(async (): Promise<void> => {
    const record = deleteConfirm;
    setDeleteConfirm(null);
    if (!record) return;
    setDeleteError(null);
    setRowAnnouncement('');
    const id = record['id'] as string;

    const draftInst = localDraftItemsRef.current.find(i => i.id === id);
    if (draftInst) {
      unlinkDraft(draftInst);
      setLocalDraftItems(items => items.filter(i => i.id !== id));
      afterRowRemoved();
      return;
    }

    try {
      if (dataSource) {
        if (!dataSource.remove || !dataSource.canDelete?.(id)) return;
        await dataSource.remove(id);
      } else {
        if (!instancesRef.current.some(i => i.id === id)) return;
        await list.remove([id]);
      }
      afterRowRemoved();
    } catch (error) {
      // 确认弹层已关：存储层拒绝的原因（如仍被引用时外键 RESTRICT）留在列表上
      setDeleteError(errorMessage(deleteFailure(error)));
      queryTableRef.current?.restoreRowFocus();
      console.error(error);
    }
  }, [deleteConfirm, unlinkDraft, afterRowRemoved, dataSource, list]);

  const onRowDeleted = useCallback(
    async (record: EntityTableRecord): Promise<void> => {
      await onIconClicked({ name: 'delete-action', record });
    },
    [onIconClicked]
  );

  const onBatchUpdated = useCallback(
    (mutations: BatchChangeItem[]): void => {
      if (readOnly) return;
      for (const { recordId, changes } of mutations) {
        const filtered = Object.fromEntries(Object.entries(changes).filter(([k]) => k && k !== 'actions'));
        if (Object.keys(filtered).length) enqueue(recordId, filtered);
      }
    },
    [enqueue, readOnly]
  );

  // 放下那一刻的展示形态经 ref 读：VTable 事件回调里拿不到本轮渲染的闭包
  const reorderLayoutRef = useRef(reorderLayout);
  useEffect(() => {
    reorderLayoutRef.current = reorderLayout;
  }, [reorderLayout]);

  /**
   * 行拖放：允许时按界面上的邻居经列表控制器落库，不允许或失败时把表格恢复成活查询给的顺序。
   * 是否允许读控制器此刻的快照：同一同步段里刚排入的编辑、刚开始的重排都已反映在里面。
   */
  const onRowMoved = useCallback((move: RowMoveEvent): void => {
    const current = listRef.current;
    void commitRowMove(move, {
      enabled: reorderLayoutRef.current && current.snapshot.reorder?.canReorder === true,
      reorder: next => current.reorder(next),
      restore: () => queryTableRef.current?.restoreRecords(),
      // 重排进行中由控制器记着（快照的 reorder.pending），这里无需另存
      setPending: () => undefined,
      setError: error => setReorderError(error === null ? null : errorMessage(error))
    });
  }, []);

  /** 列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。 */
  const onSortClicked = useCallback((event: { field: unknown; order: unknown }): void => {
    const field = normalizeSortField(event.field);
    if (!field) return;
    const order = normalizeSortOrder(event.order);
    setViewState(current => ({ ...current, sorts: order === 'normal' ? [] : [{ field, sort: order }] }));
  }, []);

  const onQueryChange = useCallback((query: FilterQuery | undefined): void => {
    setPendingQuery(query ?? { ...EMPTY_FILTER });
  }, []);

  const applyFilter = useCallback((): void => {
    setFilterQuery({ ...pendingQuery });
    setShowFilterPopover(false);
  }, [pendingQuery]);

  const resetFilter = useCallback((): void => {
    setPendingQuery({ ...EMPTY_FILTER });
    setFilterQuery({ ...EMPTY_FILTER });
  }, []);

  /** Ctrl+Z / Ctrl+Shift+Z 键盘快捷键驱动 undo / redo（输入框内不拦截；撤销开关关闭时不响应）。 */
  const onKeydown = useCallback(
    (event: React.KeyboardEvent): void => {
      if (!undoEnabled) return;
      const tag = (event.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'z') {
        if (event.shiftKey) {
          if (canRedo) {
            event.preventDefault();
            redo();
          }
        } else {
          if (canUndo) {
            event.preventDefault();
            undo();
          }
        }
      }
    },
    [canRedo, canUndo, redo, undo, undoEnabled]
  );

  /** 级联新增提交：有父实体时注册到关系并进本地草稿，否则新建落库。 */
  const handleCreateSubmit = useCallback(
    async (data: EntityFormData): Promise<void> => {
      const cls = entityClsRef.current;
      if (!cls || typeof cls !== 'function') return;
      const parent = draftParentEntity;
      const relName = parentRelationName;

      if (parent && relName) {
        const child = new (cls as new (...args: unknown[]) => unknown)(data) as EntityInstance;
        const relation = parent[relName + '$'] as { add(child: EntityInstance): void } | undefined;
        if (relation && typeof relation.add === 'function') {
          relation.add(child);
        }
        setLocalDraftItems(items => [...items, child]);
        return;
      }

      try {
        await list.create(data);
        refreshList(list);
      } catch (error) {
        console.error(error);
      }
    },
    [draftParentEntity, parentRelationName, list]
  );

  /** 打开新建对话框；详情数据在打开时快照（Angular 侧 openCreateDialog 同语义）。 */
  const openCreateDialog = useCallback((): void => {
    if (isCreateBlocked) return;
    if (dataSource) return dataSource.create?.();
    const cls = entityClsRef.current;
    const meta = cls ? getEntityMetadata(cls) : undefined;
    const fields = createFormFieldConfigs;
    if (!meta || fields.length === 0) return;
    const data: EntityDetailDialogData = {
      metadata: meta,
      formFields: fields,
      formData: {},
      formMode: 'create',
      fixedFormData,
      delegateSave: !!draftParentEntity,
      creationChain
    };
    setOpenDialog({ kind: 'create', data });
  }, [isCreateBlocked, dataSource, createFormFieldConfigs, draftParentEntity, fixedFormData, creationChain]);

  /** 打开 M2M 选择对话框（已打开时重入被挡）。 */
  const openM2mSelectDialog = useCallback((): void => {
    setOpenDialog(current => (current ? current : { kind: 'm2m' }));
  }, []);

  /** M2M 确认：父实体关系 add + save；草稿父实体只合并本地草稿。 */
  const onM2mSelectionConfirmed = useCallback(
    (entities: EntityInstance[]): void => {
      const parent = parentEntity;
      const relName = parentRelationName;

      if (parent && relName) {
        const relation = (parent as Record<string, unknown>)[relName + '$'];
        if (relation && typeof (relation as Record<string, unknown>)['add'] === 'function') {
          (relation as { add(...args: unknown[]): void }).add(...entities);
        }

        if (!draftParentEntity) {
          parent
            .save()
            .then(() => refreshList(list))
            .catch(error => console.error(error));
        } else {
          setLocalDraftItems(items => [...items, ...entities]);
        }
      }

      setOpenDialog(null);
    },
    [parentEntity, parentRelationName, draftParentEntity, list]
  );

  const m2mCancelSelection = useCallback((): void => {
    setOpenDialog(null);
  }, []);

  const confirmSelection = useCallback((): void => {
    const ids = selectedIds;
    if (ids.size === 0) {
      onSelectionCancelled?.();
      return;
    }
    const entities = instances.filter(e => ids.has(e.id));
    onSelectionConfirmed?.(entities);
  }, [selectedIds, instances, onSelectionConfirmed, onSelectionCancelled]);

  const cancelSelection = useCallback((): void => {
    onSelectionCancelled?.();
  }, [onSelectionCancelled]);

  /** 刷新当前列表（create / edit 对话框 saved 后）。 */
  const refreshCurrentList = useCallback((): void => refreshList(list), [list]);

  const isBrowser = typeof window !== 'undefined';

  // ── 服务端数据源（US-551）：条件交给服务端，只随条件与它能不能交出去重取，宿主发布新快照不触发 ──
  const dataSourceRef = useRef(dataSource);
  useLayoutEffect(() => {
    dataSourceRef.current = dataSource;
  }, [dataSource]);
  const [sourceFetcher] = useState(createEntityListSourceFetcher);
  const { canLoad } = sourceState;
  useEffect(() => {
    if (canLoad && dataSourceRef.current) sourceFetcher.load(dataSourceRef.current, filterQuery);
  }, [canLoad, filterQuery, sourceFetcher]);
  /** 刷新、续取与重试：按最新的数据源快照和已应用的条件发出。 */
  const fetchSource = (command: 'load' | 'loadMore' | 'retry'): void => {
    if (dataSource) sourceFetcher[command](dataSource, filterQuery);
  };

  const loadMore =
    isRemote ? (): void => fetchSource('loadMore')
    : !dataSource && entityCls ? (): void => list.loadMore()
    : undefined;

  // ── 「加载更多」移除时交出焦点（US-551）：卸下引用时按钮还在页面里，提交之后就看不出焦点在不在它上面了 ──
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const loadMoreFocusedRef = useRef(false);
  const trackLoadMoreFocus = useCallback(
    (button: HTMLButtonElement) => () => {
      loadMoreFocusedRef.current = document.activeElement === button;
    },
    []
  );
  const { loadMore: loadMoreState, loadMoreFallback } = sourceState;
  useEffect(() => {
    const orphaned = loadMoreState === 'hidden' && loadMoreFocusedRef.current;
    loadMoreFocusedRef.current = false;
    if (!orphaned) return;
    if (loadMoreFallback === 'retry') retryButtonRef.current?.focus();
    else queryTableRef.current?.restoreRowFocus({ current: true });
  }, [loadMoreState, loadMoreFallback]);

  return (
    <div
      className='rx-entity-list'
      style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
      onKeyDown={onKeydown}
    >
      {/* 关联候选槽位：活查询 hook 宿主（渲染空节点，资源经 registry 上抛）；当前实体的记录在列表控制器里 */}
      {!dataSource &&
        listKeys.map(key => {
          const cls = entityClsMap.get(key);
          if (!cls || key === entityKey) return null;
          return (
            <ListSlot
              entityKey={key}
              cls={cls}
              key={key}
              options={optionsFor(key)}
              onResourceChange={registerListResource}
            />
          );
        })}

      {/* 顶栏：实体名称 + 计数 + 筛选按钮 + 新增按钮 */}
      <div
        data-entity-list-toolbar=''
        className='border-base-300 flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1'
      >
        <div className='flex min-w-0 flex-wrap items-center gap-2 text-sm'>
          <span className='font-medium'>{displayName}</span>
          {isRemote && (
            <span className='text-base-content/70 text-xs' data-testid='entity-list-count' role='status'>
              {sourceState.countText}
            </span>
          )}
          {sourceState.loadMore !== 'hidden' && (
            <Button
              className={cn('btn btn-ghost btn-xs', sourceState.loadMore === 'busy' && 'btn-disabled')}
              data-testid='entity-list-load-more'
              disabled={sourceState.loadMore === 'busy'}
              focusableWhenDisabled
              onClick={() => fetchSource('loadMore')}
              ref={trackLoadMoreFocus}
              type='button'
            >
              {t('list.remote.loadMore')}
            </Button>
          )}
          {!isRemote && isFilterQuery && (
            <span className='badge badge-ghost badge-sm'>{t('text.3a517ca2dd', { p0: filteredCount })}</span>
          )}
          {toolbarStart}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          {!isSelectMode && undoEnabled && (
            <>
              {/* Undo / Redo（撤销开关关闭时不显示，US-542） */}
              <Button
                className='btn btn-xs btn-ghost'
                disabled={!canUndo}
                title={undoHint ?? undefined}
                onClick={undo}
                aria-label={t('text.63def656c9', { p0: undoCount })}
                type='button'
              >
                <Undo2 className='h-3.5 w-3.5' size={14} />
                <span className='badge badge-xs' aria-hidden='true'>
                  {undoCount}
                </span>
              </Button>
              <Button
                className='btn btn-xs btn-ghost'
                disabled={!canRedo}
                title={redoHint ?? undefined}
                onClick={redo}
                aria-label={t('text.a8e3b35a63', { p0: redoCount })}
                type='button'
              >
                <Redo2 className='h-3.5 w-3.5' size={14} />
                <span className='badge badge-xs' aria-hidden='true'>
                  {redoCount}
                </span>
              </Button>
              <div className='divider divider-horizontal mx-0.5 h-5 self-center' />
            </>
          )}
          {sourceState.canRefresh && (
            <Button
              className='btn btn-ghost btn-sm btn-square'
              aria-label={t('list.remote.refresh')}
              title={t('list.remote.refresh')}
              onClick={() => fetchSource('load')}
              type='button'
            >
              <RefreshCw className='h-3.5 w-3.5' size={14} />
            </Button>
          )}
          <ListViewSettings fields={viewFields} value={activeViewState} onChange={onViewSettingsChange} />
          {/* 筛选 popover 触发器；数据源明确给出空的筛选字段时没有能查的，不出入口（US-552） */}
          {canFilter && (
            <FilterPopover
              open={showFilterPopover}
              onOpenChange={setShowFilterPopover}
              isQueryActive={isQueryActive}
              filterRuleCount={filterQuery.rules.length}
              fields={queryBuilderFields}
              flat={!!dataSource?.flatFilter}
              initialQuery={filterQuery}
              pendingValidation={pendingValidation}
              onQueryChange={onQueryChange}
              onValidationChange={setPendingValidation}
              onApply={applyFilter}
            />
          )}
          {/* 快捷清除筛选：有筛选时工具栏一键还原 */}
          {isQueryActive && !isSelectMode && (
            <Button
              className='btn btn-ghost btn-sm gap-1'
              onClick={resetFilter}
              data-testid='clear-filter'
              type='button'
            >
              <X className='h-3.5 w-3.5' size={14} />
              {t('text.657d9cbf45')}
            </Button>
          )}
          {toolbarEnd}
          {!isCreateBlocked &&
            (isSelectMode ?
              <Button className='btn btn-sm btn-outline' onClick={openCreateDialog} type='button'>
                {t('text.e514cb19f5')}
              </Button>
            : isM2m ?
              <Button className='btn btn-primary btn-sm' onClick={openM2mSelectDialog} type='button'>
                {t('text.42bb5c118d')}
              </Button>
            : <Button className='btn btn-primary btn-sm' onClick={openCreateDialog} type='button'>
                {t('text.a91e87b292')}
              </Button>)}
        </div>
      </div>

      {/* 写入口全关的原因（US-029 AC#20）：只读实例、外部只读（US-542，显示宿主传入的原因），或授权快照还没取到 */}
      {writeBlockedReason !== undefined && (
        <div
          role='status'
          data-testid='entity-write-blocked'
          className='alert alert-info rounded-none px-4 py-2 text-sm'
        >
          {writeBlockedReason === 'read-only-host' ?
            (readOnlyReason ?? t(WRITE_BLOCKED_KEYS[writeBlockedReason]))
          : t(WRITE_BLOCKED_KEYS[writeBlockedReason])}
        </div>
      )}

      {/* 拖拽排序落库失败 */}
      {reorderError !== null && (
        <div role='alert' className='alert alert-error alert-soft mx-4 mt-2 py-2 text-sm'>
          {t('text.3c8fa3dfd1')}
          {reorderError}
        </div>
      )}

      {/* 删除被存储层拒绝 */}
      {deleteError !== null && (
        <div role='alert' className='alert alert-error alert-soft mx-4 mt-2 py-2 text-sm' data-testid='delete-error'>
          {t('text.0580fcee37')}
          {deleteError}
        </div>
      )}

      {/* 数据源取数失败，或条件交不出去（US-551） */}
      {sourceState.error && (
        <div
          role='alert'
          className='alert alert-error alert-soft mx-4 mt-2 py-2 text-sm'
          data-testid='entity-list-error'
        >
          <span>{sourceState.error}</span>
          {sourceState.canRefresh && (
            <Button className='btn btn-sm' onClick={() => fetchSource('retry')} ref={retryButtonRef} type='button'>
              {t('list.remote.retry')}
            </Button>
          )}
        </div>
      )}

      {/* 表格主体 */}
      <div className='min-h-0 flex-1'>
        {isBrowser && (
          <QueryTable
            key={`${entityKey}:${activeViewState.groupBy}`}
            ref={queryTableRef}
            columns={tableColumns}
            filteredCount={filteredCount}
            loading={isInitialLoading}
            loadingMore={isLoadingMore}
            loadMore={loadMore}
            queryActive={isQueryActive}
            records={tableRecords}
            tableOptions={listTableOptions}
            onBatchUpdated={onBatchUpdated}
            onCellChanged={onCellChanged}
            onIconClicked={event => void onIconClicked(event)}
            onRowDeleted={event => void onRowDeleted(event)}
            rowDragEnabled={rowDragEnabled}
            onRowMoved={onRowMoved}
            onSortClicked={onSortClicked}
            emptyState={
              <div className='flex flex-col items-center gap-1 py-10' data-testid='entity-empty-state'>
                {/* 取数失败或还有下一页时不知道有没有数据，说明与「加载更多」在上方 */}
                {sourceState.knownEmpty && <span className='text-base-content/40 text-sm'>{t('common.noData')}</span>}
                {sourceState.knownEmpty && !isSelectMode && !isCreateBlocked && (
                  <span className='text-base-content/40 text-sm'>{t('text.0d4d0cde26', { p0: displayName })}</span>
                )}
              </div>
            }
          />
        )}
      </div>

      {/* Select mode footer */}
      {isSelectMode && (
        <div className='border-base-300 flex shrink-0 items-center justify-between border-t px-4 py-3'>
          {selectedCount > 0 ?
            <span className='text-base-content/70 text-sm'>{t('text.dfd3db5fee', { p0: selectedCount })}</span>
          : <span className='text-base-content/40 text-sm'>{t('text.f2baa39ff0', { p0: displayName })}</span>}
          <div className='flex gap-2'>
            <Button className='btn btn-sm' onClick={cancelSelection} type='button'>
              {t('common.cancel')}
            </Button>
            <Button
              className='btn btn-primary btn-sm'
              disabled={selectedCount === 0}
              onClick={confirmSelection}
              type='button'
            >
              {t('text.72dde8dfef')}
            </Button>
          </div>
        </div>
      )}

      {/* 新建对话框：关闭（保存、取消、Escape、遮罩）即结束这次输入，详情卸载时也会补报 false */}
      {openDialog?.kind === 'create' && (
        <EntityCreateDialog
          {...openDialog.data}
          relatedEntityProvider={createDialogRelatedEntityProvider}
          relationFieldAction={relationFieldAction}
          onClose={result => {
            setOpenDialog(null);
            dirtyTracker.setSource('create', false);
            if (result === 'saved') {
              refreshCurrentList();
              showSaveToast();
            }
          }}
          onDirtyChange={dirty => dirtyTracker.setSource('create', dirty)}
          onFormSubmitted={data => {
            void handleCreateSubmit(data);
            setOpenDialog(null);
            dirtyTracker.setSource('create', false);
          }}
        />
      )}

      {/* 编辑（查看）对话框 */}
      {openDialog?.kind === 'view' && (
        <Dialog
          open
          onClose={result => {
            setOpenDialog(null);
            dirtyTracker.setSource('view', false);
            queryTableRef.current?.restoreRowFocus();
            if (result === 'saved') {
              refreshCurrentList();
              showSaveToast();
            }
          }}
          width='min(720px, calc(100vw - 1rem))'
          minWidth='min(400px, calc(100vw - 1rem))'
          maxHeight='calc(100dvh - 1rem)'
          className='entity-detail-dialog'
        >
          <EntityDetail
            {...openDialog.data}
            relatedEntityProvider={viewDialogRelatedEntityProvider}
            onDirtyChange={dirty => dirtyTracker.setSource('view', dirty)}
          />
        </Dialog>
      )}

      <AlertDialog
        open={deleteConfirm !== null}
        onOpenChange={open => {
          if (!open) cancelDelete();
        }}
      >
        <AlertDialogBackdrop className='rx-dialog-backdrop' />
        <AlertDialogContent
          initialFocus='[data-delete-cancel]'
          className='entity-delete-confirm-dialog border-base-300 bg-base-100 rounded-box fixed top-1/2 left-1/2 w-[min(420px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 border p-4 shadow-xl'
        >
          <AlertDialogTitle className='mb-2 font-semibold'>{t('text.fe43bc43c2')}</AlertDialogTitle>
          <AlertDialogDescription className='text-sm'>
            {t('text.759f1a1020')}
            {displayName}
            {t('text.7de9eb2080')}
          </AlertDialogDescription>
          <div className='flex justify-end gap-2 pt-3'>
            <Button className='btn btn-sm' data-delete-cancel onClick={cancelDelete} type='button'>
              {t('common.cancel')}
            </Button>
            <Button
              className='btn btn-error btn-sm'
              data-testid='delete-confirm-submit'
              onClick={() => void confirmDelete()}
              type='button'
            >
              {t('common.delete')}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* 行级播报（删除成功），读屏收到、不占视觉 */}
      <div className='sr-only' role='status' data-testid='entity-row-announcement'>
        {rowAnnouncement}
      </div>

      {/* 保存成功 toast */}
      {saveToastVisible && (
        <div className='toast toast-end z-[1100]' data-testid='save-toast'>
          <div className='alert alert-success py-2 text-sm' role='status'>
            {t('text.1bd91a7d0c')}
          </div>
        </div>
      )}

      {/* M2M 选择对话框 */}
      {openDialog?.kind === 'm2m' && (
        <Dialog
          open
          onClose={() => setOpenDialog(null)}
          width='min(720px, calc(100vw - 1rem))'
          minWidth='min(400px, calc(100vw - 1rem))'
          height='70vh'
          minHeight='300px'
          className='entity-m2m-select-dialog'
        >
          <EntityDialog title={t('text.bdb86a1198', { p0: displayName })} onCloseRequested={m2mCancelSelection}>
            <EntityList
              alreadyLinkedIds={m2mAlreadyLinkedIds}
              mode='select'
              name={name}
              namespace={namespace}
              onSelectionCancelled={m2mCancelSelection}
              onSelectionConfirmed={entities => onM2mSelectionConfirmed(entities)}
            />
          </EntityDialog>
        </Dialog>
      )}
    </div>
  );
}

interface FilterPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isQueryActive: boolean;
  filterRuleCount: number;
  fields: FieldMetadata[];
  flat: boolean;
  initialQuery: FilterQuery;
  pendingValidation: ValidationResult;
  onQueryChange: (query: FilterQuery | undefined) => void;
  onValidationChange: (result: ValidationResult) => void;
  onApply: () => void;
}

function FilterPopover({
  open,
  onOpenChange,
  isQueryActive,
  filterRuleCount,
  fields,
  flat,
  initialQuery,
  pendingValidation,
  onQueryChange,
  onValidationChange,
  onApply
}: FilterPopoverProps): JSX.Element {
  const { t, runtime: modelI18n } = useModelI18n();
  const pendingQueryValid = pendingValidation.valid;

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <PopoverTrigger className={cn('btn btn-ghost btn-sm gap-1', isQueryActive && 'btn-active')}>
        <Funnel className='h-4 w-4' size={16} />
        {t('text.b5f15473fd')}
        {isQueryActive && <span className='badge badge-primary badge-xs'>{filterRuleCount}</span>}
      </PopoverTrigger>
      {fields.length > 0 && (
        <PopoverContent
          className='border-base-300 bg-base-100 flex max-h-[min(70dvh,var(--available-height))] w-[min(48rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border p-3 shadow-xl'
          aria-label={t('text.b5f15473fd')}
          onKeyDown={event => {
            // Ctrl / ⌘ + Enter 在弹层任意位置应用筛选（条件都填完整时）
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && pendingQueryValid) {
              event.preventDefault();
              onApply();
            }
          }}
          align='end'
          sideOffset={4}
        >
          {/* QueryBuilder 自己分标题栏与滚动的条件区；「重置 / 确定」按钮栏固定在底部 */}
          <div className='flex min-h-0 flex-1 flex-col' data-rx-filter-body>
            <QueryBuilder
              fields={fields}
              flat={flat}
              initialQuery={initialQuery as AiaoRxQueryOutput<Record<string, unknown>>}
              onQueryChange={onQueryChange}
              onValidationChange={onValidationChange}
            />
          </div>
          <div
            className='border-base-300 mt-3 flex shrink-0 items-center justify-end gap-2 border-t pt-3'
            data-rx-filter-footer
          >
            {!pendingQueryValid && (
              <span className='text-error mr-auto text-xs' role='status' data-rx-filter-hint>
                {describeInvalidRules(pendingValidation, modelI18n)}
              </span>
            )}
            <Button
              className='btn btn-primary btn-sm'
              aria-keyshortcuts='Control+Enter Meta+Enter'
              disabled={!pendingQueryValid}
              onClick={onApply}
              title='Ctrl / ⌘ + Enter'
              type='button'
            >
              {t('text.fac2a67ad8')}
            </Button>
          </div>
        </PopoverContent>
      )}
    </Popover>
  );
}

// ─── 列表槽位（无限滚动 hook 宿主）──────────────────────────────────────────

/** 列表槽位 props。 */
interface ListSlotProps {
  entityKey: string;
  cls: EntityType;
  options: () => FindByCursorOptions<EntityType>;
  onResourceChange: (entityKey: string, resource: InfiniteScrollResource<EntityType>) => void;
}

/**
 * 列表槽位：为单个实体维护一个 {@link useInfiniteScroll} 活查询，
 * 资源变化时经 `onResourceChange` 上抛（父组件按版本号重渲染）。
 */
function ListSlot({ entityKey, cls, options, onResourceChange }: ListSlotProps): null {
  const resource = useInfiniteScroll(cls, options);

  useEffect(() => {
    onResourceChange(entityKey, resource);
    // 内容变化才上抛（resource 对象每次渲染都是新身份，按身份依赖会死循环）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    entityKey,
    onResourceChange,
    resource.value,
    resource.isLoading,
    resource.hasMore,
    resource.error,
    resource.isEmpty
  ]);

  return null;
}
