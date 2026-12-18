import { Button } from '@ui-sdk/react/button';
import { useModelI18n } from '../i18n.js';
/**
 * @fileoverview 实体列表组件（Angular `EntityListComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：以 namespace + name 定位实体元数据，提供无限滚动表格
 * （`useInfiniteScroll` 等价 Angular 的 `InfiniteScrollingList`）、行内编辑批量合并落库
 * （`entityManager.mutations`）、撤销/重做（`@aiao/rx-plugin-history`）、
 * 筛选弹层（内嵌 QueryBuilder）、级联新增与多对多选择模式、列头排序驱动 cursor orderBy 重查、
 * 手动排序实体的行拖放落库（US-028）。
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
  applyListViewColumns,
  buildEditableColumns,
  buildFormFields,
  buildListViewOrderBy,
  buildListViewRecords,
  buildListViewTableOptions,
  canReorderEntityList,
  cn,
  commitRowMove,
  createEntityDirtyTracker,
  createListViewState,
  decorateEntityRows,
  deriveEntityCapabilities,
  deriveRowCapabilities,
  deriveWriteBlockedReason,
  describeHistoryBarrier,
  extractFieldsFromMetadata,
  getListViewFields,
  localizeEntityMetadata,
  organizeFields,
  parsePropertyColumnValue,
  projectEntityList,
  readOnlyEntityListSource,
  sourceListColumns,
  updateSourceRows,
  withRowDecorationColumn,
  type BatchChangeItem,
  type CellChangeEvent,
  type EntityFormData,
  type EntityInstance,
  type EntityListDataSource,
  type EntityRowDecorator,
  type EntityTableRecord,
  type FieldMetadata,
  type FilterQuery,
  type FormFieldConfig,
  type ListViewState,
  type ModelInfo,
  type QueryTableHandle,
  type RelatedEntityProvider,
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
import { Funnel, Redo2, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { of, type ObservedValueOf } from 'rxjs';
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

/** 列表列头排序状态（normal = 默认排序：手动排序实体按手动顺序，其余 id desc）。 */
type ListSortState = { field: string; order: 'asc' | 'desc' | 'normal' };

const DEFAULT_SORT_STATE: ListSortState = { field: 'id', order: 'normal' };

/**
 * 实体列表的表格选项：建表时打开行序号列的拖拽。
 *
 * @remarks
 * VTable 只在建表时读 `dragOrder`，所以统一打开，手柄是否出现由 `rowDragEnabled` 按
 * {@link canReorderEntityList} 运行时开关（US-028 阶段 B）。`buildTableOptions()` 对 `rowSeriesNumber`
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
function normalizeSortOrder(order: unknown): ListSortState['order'] {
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

interface PendingEntityChange {
  entityClass: EntityType;
  target: EntityInstance;
  draft: boolean;
  changes: Record<string, unknown>;
}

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
  /** 固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤）。 */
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
  alreadyLinkedIds = new Set(),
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
  /** 外部只读时数据源去掉新增、写入与删除（US-542）。 */
  const dataSource = useMemo(
    () => (hostDataSource && readOnly ? readOnlyEntityListSource(hostDataSource) : hostDataSource),
    [hostDataSource, readOnly]
  );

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

  // ── 列表槽位：为配置内全部实体 + 它们的外键关联实体各维护一个活查询列表 ──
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
  const [sortState, setSortState] = useState<ListSortState>({ ...DEFAULT_SORT_STATE });
  const [filterQuery, setFilterQuery] = useState<FilterQuery>({ ...EMPTY_FILTER });
  const [pendingQuery, setPendingQuery] = useState<FilterQuery>({ ...EMPTY_FILTER });
  const [pendingQueryValid, setPendingQueryValid] = useState(true);
  /** 未填完整的条件处数（「确定」不可用时在按钮栏说明原因）。 */
  const [pendingErrorCount, setPendingErrorCount] = useState(0);
  const [showFilterPopover, setShowFilterPopover] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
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
  /** 已入队但还没落定的行内编辑批次数（排队中或写入中都不许拖拽排序） */
  const [pendingEditBatches, setPendingEditBatches] = useState(0);
  const [reorderPending, setReorderPending] = useState(false);
  // 同一同步段里的连续事件看不到 state 更新：放下时的判定另读这两个即时计数
  const pendingEditBatchesRef = useRef(0);
  const reorderPendingRef = useRef(false);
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
  if (prevEntityInputs.namespace !== namespace || prevEntityInputs.name !== name) {
    setPrevEntityInputs({ namespace, name });
    setSortState({ ...DEFAULT_SORT_STATE });
    setViewState(createListViewState());
    setFilterQuery({ ...EMPTY_FILTER });
    setPendingQuery({ ...EMPTY_FILTER });
    setSelectedIds(new Set());
    setLocalDraftItems([]);
    setPendingQueryValid(true);
    setPendingErrorCount(0);
    setShowFilterPopover(false);
    setOpenDialog(null);
    setDeleteConfirm(null);
    setDeleteError(null);
    setReorderError(null);
  }
  const activeViewState =
    prevEntityInputs.namespace === namespace && prevEntityInputs.name === name ? viewState : createListViewState();

  // initialFilter 变化 → 载入初始筛选（Angular 侧 effect 同语义；渲染期调整状态；
  // 哨兵初值保证挂载时也走一次解析 —— Angular 的 effect 首跑即执行）
  const [prevInitialFilter, setPrevInitialFilter] = useState<unknown>(undefined);
  if (prevInitialFilter !== initialFilter) {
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

  const [databaseUndo, setUndoCount] = useState(0);
  const [databaseRedo, setRedoCount] = useState(0);
  const [undoBarrier, setUndoBarrier] = useState<ObservedValueOf<HistoryScopeAPI['undoBarrier$']>>(null);
  const [redoBarrier, setRedoBarrier] = useState<ObservedValueOf<HistoryScopeAPI['redoBarrier$']>>(null);
  useEffect(() => {
    const subscriptions = [
      vHistory.undoCount$.subscribe(setUndoCount),
      vHistory.redoCount$.subscribe(setRedoCount),
      vHistory.undoBarrier$.subscribe(setUndoBarrier),
      vHistory.redoBarrier$.subscribe(setRedoBarrier)
    ];
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [vHistory]);
  const undoCount = dataSource ? (dataSource.history?.undoCount ?? 0) : databaseUndo;
  const redoCount = dataSource ? (dataSource.history?.redoCount ?? 0) : databaseRedo;
  const canUndo = undoCount > 0;
  const canRedo = redoCount > 0;
  // 按钮停用时的说明：栈停在子分支分叉点（US-315）；能撤销 / 重做或不是这个原因时没有
  const undoHint = dataSource || canUndo ? null : describeHistoryBarrier('undo', undoBarrier, modelI18n);
  const redoHint = dataSource || canRedo ? null : describeHistoryBarrier('redo', redoBarrier, modelI18n);

  // ── 列表资源注册表（ListSlot 写入；事件/回调路径经 ref 镜像读取）───────
  const [listResources, setListResources] = useState<ReadonlyMap<string, InfiniteScrollResource<EntityType>>>(
    () => new Map()
  );
  const listResourcesRef = useRef(listResources);
  useEffect(() => {
    listResourcesRef.current = listResources;
  }, [listResources]);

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

  const currentList = dataSource ? undefined : listResources.get(entityKey);
  const instances = useMemo(() => (currentList?.value ?? []) as unknown as EntityInstance[], [currentList]);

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

  const computedWhere = useMemo<FilterQuery>(() => {
    const fixed = fixedQuery;
    const userFilter = filterQuery;
    if (!fixed || fixed.rules.length === 0) return userFilter;
    if (userFilter.rules.length === 0) return fixed;
    return { combinator: 'and', rules: [...fixed.rules, ...userFilter.rules] };
  }, [fixedQuery, filterQuery]);

  // 主表使用当前筛选与排序，关联候选独立查询
  const optionsFor = useCallback(
    (key: string): (() => FindByCursorOptions<EntityType>) =>
      () => {
        const isCurrent = key === entityKey;
        const listView = isCurrent ? activeViewState : createListViewState();
        const cls = entityClsMap.get(key);
        return {
          where: (isCurrent ? computedWhere : EMPTY_FILTER) as never,
          orderBy: buildListViewOrderBy(
            listView,
            cls ? getEntityMetadata(cls) : undefined
          ) as FindByCursorOptions<EntityType>['orderBy']
        };
      },
    [activeViewState, computedWhere, entityClsMap, entityKey]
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

  /** 当前列表是否允许拖拽排序（US-028 阶段 B）：看到的行必须恰好是一条完整排序域 */
  const rowDragEnabled =
    !readOnly &&
    activeViewState.groupBy === null &&
    canReorderEntityList({
      metadata: entityCls ? getEntityMetadata(entityCls) : undefined,
      sortOrder: sortState.order,
      hasUserFilter: filterQuery.rules.length > 0,
      selectMode: isSelectMode,
      fixedQuery,
      fullyLoaded: !!currentList && !currentList.hasMore && !currentList.isLoading,
      hasReadonlyRows: readonlyRowIds.size > 0,
      hasDrafts: localDraftItems.length > 0,
      hasPendingEdits: pendingEditBatches > 0,
      reorderPending
    });

  const isInitialLoading =
    currentList ? currentList.isLoading && currentList.value.length === 0 : !!dataSource?.loading;
  const isLoadingMore = currentList ? currentList.isLoading && currentList.value.length > 0 : false;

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
    if (dataSource) return [...dataSource.fields];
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
              const list = listResourcesRef.current.get(relKey);
              return ((list?.value ?? []) as unknown as Record<string, unknown>[]).map(inst => ({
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
    if (dataSource) return sourceListColumns(dataSource, modelI18n);
    // 未注册实体无元数据可派生，不给删除
    const base = columnsCache.get(entityKey) ?? [
      actionsColumn(t('common.actions'), t('common.delete'), () => false, t('common.view'))
    ];
    if (isSelectMode) {
      const withoutActions = base.filter(column => (column as Record<string, unknown>)['field'] !== 'actions');
      return [{ field: '__selected', title: '', cellType: 'checkbox', width: 50 }, ...withoutActions];
    }
    return base;
  }, [columnsCache, entityKey, isSelectMode, t, dataSource, modelI18n]);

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
  const onViewSettingsChange = (value: ListViewState): void => {
    setViewState(value);
    const first = value.sorts[0];
    setSortState(first ? { field: first.field, order: first.sort } : { ...DEFAULT_SORT_STATE });
  };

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

  // ── 变更合并（Angular 侧 #enqueue / #flushPending 同语义）──────────────
  const pendingChangesRef = useRef(new Map<string, PendingEntityChange>());
  const flushHandleRef = useRef(false);
  const instancesRef = useRef(instances);
  const localDraftItemsRef = useRef(localDraftItems);
  const entityClsRef = useRef(entityCls);
  const filterQueryRef = useRef(filterQuery);

  useEffect(() => {
    instancesRef.current = instances;
  }, [instances]);
  useEffect(() => {
    localDraftItemsRef.current = localDraftItems;
  }, [localDraftItems]);
  useEffect(() => {
    entityClsRef.current = entityCls;
  }, [entityCls]);
  useEffect(() => {
    filterQueryRef.current = filterQuery;
  }, [filterQuery]);

  const flushPending = useCallback(
    async (pending: [string, PendingEntityChange][]): Promise<void> => {
      if (!pending.length) return;
      const updateGroups = new Map<EntityType, Set<EntityInstance>>();
      const prevMap = new Map<EntityInstance, Record<string, unknown>>();
      const draftUpdated = new Set<EntityInstance>();
      for (const [, entry] of pending) {
        const inst = entry.target;
        const prev: Record<string, unknown> = {};
        const actual: Record<string, unknown> = {};
        let hasChange = false;
        for (const key of Object.keys(entry.changes)) {
          if (inst[key] !== entry.changes[key]) {
            prev[key] = inst[key];
            actual[key] = entry.changes[key];
            hasChange = true;
          }
        }
        if (!hasChange) continue;
        prevMap.set(inst, prev);
        Object.assign(inst as Record<string, unknown>, actual);
        if (entry.draft) {
          draftUpdated.add(inst);
        } else {
          const group = updateGroups.get(entry.entityClass) ?? new Set<EntityInstance>();
          group.add(inst);
          updateGroups.set(entry.entityClass, group);
        }
      }

      // 草稿实体直接更新本地集合触发重渲染（不写DB）
      if (draftUpdated.size) {
        setLocalDraftItems(items => (items.some(item => draftUpdated.has(item)) ? [...items] : items));
      }

      if (!updateGroups.size) return;

      const updateMap = new Map(
        [...updateGroups.entries()].map(([entityClass, items]) => [entityClass, items as Set<unknown>] as const)
      );
      try {
        await rx.entityManager.mutations({ create: new Map(), update: updateMap, remove: new Map() });
      } catch (error) {
        console.error(error);
        for (const [inst, prev] of prevMap) Object.assign(inst as Record<string, unknown>, prev);
      }
    },
    [rx]
  );

  /** 入队变更，微任务合并后落库（同一行多字段合入同一 UPDATE）。 */
  const enqueue = useCallback(
    (recordId: string, changes: Record<string, unknown>): void => {
      if (dataSource) {
        void updateSourceRows(dataSource, [{ recordId, changes }]).catch(error => {
          setDeleteError(errorMessage(error));
          queryTableRef.current?.restoreRecords();
        });
        return;
      }
      const current = pendingChangesRef.current.get(`${entityKey}:${recordId}`);
      const records = instancesRef.current;
      const target =
        records.find(item => item.id === recordId) ?? localDraftItemsRef.current.find(item => item.id === recordId);
      const entityClass = entityClsRef.current;
      if (!target || !entityClass) return;
      pendingChangesRef.current.set(`${entityKey}:${recordId}`, {
        entityClass,
        target: current?.target ?? target,
        draft: current?.draft ?? !records.some(item => item.id === recordId),
        changes: { ...current?.changes, ...changes }
      });
      if (flushHandleRef.current) return;
      flushHandleRef.current = true;
      pendingEditBatchesRef.current += 1;
      setPendingEditBatches(pendingEditBatchesRef.current);
      queueMicrotask(() => {
        flushHandleRef.current = false;
        const snapshot = [...pendingChangesRef.current.entries()];
        pendingChangesRef.current.clear();
        void flushPending(snapshot).finally(() => {
          pendingEditBatchesRef.current -= 1;
          setPendingEditBatches(pendingEditBatchesRef.current);
        });
      });
    },
    [entityKey, flushPending, dataSource]
  );

  // ── 事件处理 ───────────────────────────────────────────────────────────
  const onCellChanged = useCallback(
    (event: CellChangeEvent): void => {
      if (!event.field || event.field === 'actions') return;
      if (event.field === '__selected') {
        const id = event.record['id'] as string;
        setSelectedIds(current => {
          const next = new Set(current);
          if (event.value) next.add(id);
          else next.delete(id);
          return next;
        });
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
    void vHistory.undo();
  }, [vHistory, dataSource]);

  const redo = useCallback((): void => {
    if (dataSource) return dataSource.history?.redo();
    void vHistory.redo();
  }, [vHistory, dataSource]);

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
        const list = listResources.get(`${relMeta.namespace}:${relMeta.name}`);
        const items = ((list?.value ?? []) as unknown as Record<string, unknown>[]).map(inst => ({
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
    [entityClsMap, listResources]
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
        if (dataSource) return dataSource.view(String(event.record['id']));
        openViewDialog(event.record);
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
      setLocalDraftItems(items => items.filter(i => i.id !== id));
      afterRowRemoved();
      return;
    }

    const inst = instancesRef.current.find(i => i.id === id);
    try {
      if (dataSource) {
        if (!dataSource.remove || !dataSource.canDelete?.(id)) return;
        await dataSource.remove(id);
      } else {
        if (!inst) return;
        await inst.remove();
      }
      afterRowRemoved();
    } catch (error) {
      // 确认弹层已关：存储层拒绝的原因（如仍被引用时外键 RESTRICT）留在列表上
      setDeleteError(errorMessage(error));
      queryTableRef.current?.restoreRowFocus();
      console.error(error);
    }
  }, [deleteConfirm, afterRowRemoved, dataSource]);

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

  // 放下那一刻的判定经 ref 读：VTable 事件回调里拿不到本轮渲染的闭包
  const rowDragEnabledRef = useRef(rowDragEnabled);
  useEffect(() => {
    rowDragEnabledRef.current = rowDragEnabled;
  }, [rowDragEnabled]);

  /** 行拖放：允许时按界面上的邻居落库，不允许或失败时把表格恢复成活查询给的顺序。 */
  const onRowMoved = useCallback(
    (move: RowMoveEvent): void => {
      const cls = entityClsRef.current;
      void commitRowMove(move, {
        enabled:
          rowDragEnabledRef.current && pendingEditBatchesRef.current === 0 && !reorderPendingRef.current && !!cls,
        reorder: ({ id, prevId, nextId }) =>
          rx.entityManager.getRepository(cls as EntityType).reorder(id as never, { prevId, nextId } as never),
        restore: () => queryTableRef.current?.restoreRecords(),
        setPending: pending => {
          reorderPendingRef.current = pending;
          setReorderPending(pending);
        },
        setError: error => setReorderError(error === null ? null : errorMessage(error))
      });
    },
    [rx]
  );

  /** 列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。 */
  const onSortClicked = useCallback((event: { field: unknown; order: unknown }): void => {
    const field = normalizeSortField(event.field);
    if (!field) return;
    const order = normalizeSortOrder(event.order);
    setSortState({ field, order });
    setViewState(current => ({ ...current, sorts: order === 'normal' ? [] : [{ field, sort: order }] }));
  }, []);

  const onQueryChange = useCallback((query: FilterQuery | undefined): void => {
    setPendingQuery(query ?? { ...EMPTY_FILTER });
  }, []);

  const onValidationChange = useCallback((result: ValidationResult): void => {
    setPendingQueryValid(result.valid);
    setPendingErrorCount(result.valid ? 0 : Math.max(1, result.errors?.length ?? 0));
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
        const inst = new (cls as new (...args: unknown[]) => unknown)(data) as EntityInstance;
        await inst.save();
        listResourcesRef.current.get(entityKey)?.refresh();
      } catch (error) {
        console.error(error);
      }
    },
    [draftParentEntity, parentRelationName, entityKey]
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
            .then(() => listResourcesRef.current.get(entityKey)?.refresh())
            .catch(error => console.error(error));
        } else {
          setLocalDraftItems(items => [...items, ...entities]);
        }
      }

      setOpenDialog(null);
    },
    [parentEntity, parentRelationName, draftParentEntity, entityKey]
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
  const refreshCurrentList = useCallback((): void => {
    listResourcesRef.current.get(entityKey)?.refresh();
  }, [entityKey]);

  const isBrowser = typeof window !== 'undefined';

  const loadMore = currentList ? (): void => currentList.loadMore() : undefined;

  return (
    <div
      className='rx-entity-list'
      style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
      onKeyDown={onKeydown}
    >
      {/* 每个列表槽位：活查询 hook 宿主（渲染空节点，资源经 registry 上抛） */}
      {!dataSource &&
        listKeys.map(key => {
          const cls = entityClsMap.get(key);
          if (!cls) return null;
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
          {isFilterQuery && (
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
          <ListViewSettings fields={viewFields} value={activeViewState} onChange={onViewSettingsChange} />
          {/* 筛选 popover 触发器 */}
          <FilterPopover
            open={showFilterPopover}
            onOpenChange={setShowFilterPopover}
            isQueryActive={isQueryActive}
            filterRuleCount={filterQuery.rules.length}
            fields={queryBuilderFields}
            initialQuery={filterQuery}
            pendingQueryValid={pendingQueryValid}
            pendingErrorCount={pendingErrorCount}
            onQueryChange={onQueryChange}
            onValidationChange={onValidationChange}
            onApply={applyFilter}
          />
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

      {/* 表格主体 */}
      <div className='min-h-0 flex-1'>
        {isBrowser && (
          <QueryTable
            key={activeViewState.groupBy ?? ''}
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
                <span className='text-base-content/40 text-sm'>{t('common.noData')}</span>
                {!isSelectMode && !isCreateBlocked && (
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
  initialQuery: FilterQuery;
  pendingQueryValid: boolean;
  pendingErrorCount: number;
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
  initialQuery,
  pendingQueryValid,
  pendingErrorCount,
  onQueryChange,
  onValidationChange,
  onApply
}: FilterPopoverProps): JSX.Element {
  const { t } = useModelI18n();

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
                {t('filter.incomplete', { count: pendingErrorCount })}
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
