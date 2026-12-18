import { AiaoRx, getEntityMetadata, RelationKind, type EntityType, type FindByCursorOptions } from '@aiao/rx';
import { InfiniteScrollingList } from '@aiao/rx-angular';
import {
  actionsColumn,
  applyListViewColumns,
  buildEditableColumns,
  buildFormFields,
  buildListViewOrderBy,
  buildListViewRecords,
  buildListViewTableOptions,
  canReorderEntityList,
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
  type RelatedEntityProvider,
  type RelationFieldActionContext,
  type RowMoveEvent,
  type ValidationResult
} from '@aiao/rx-model';
import type { VersionManager } from '@aiao/rx-plugin-history';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ErrorHandler,
  forwardRef,
  HostListener,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  PLATFORM_ID,
  runInInjectionContext,
  signal,
  TemplateRef,
  untracked,
  viewChild,
  type OnDestroy,
  type WritableSignal
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  LucideFunnel as Funnel,
  LucideDynamicIcon,
  LucideRedo2 as Redo2,
  LucideUndo2 as Undo2,
  LucideX as X
} from '@lucide/angular';
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@ui-sdk/angular/alert-dialog';
import { Button } from '@ui-sdk/angular/button';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/angular/popover';
import type { ColumnsDefine, ListTableConstructorOptions } from '@visactor/vtable';
import { of } from 'rxjs';
import {
  EntityDetailComponent,
  openEntityCreateDialog,
  type EntityDetailDialogData
} from '../entity-detail/entity-detail';
import { entityDialogContainer } from '../entity-dialog/entity-dialog-container';
import { EntityDialogComponent } from '../entity-dialog/entity-dialog.component';
import { QueryTableComponent } from '../entity-table/query-table/query-table.component';
import { useModelI18n } from '../i18n';
import { QueryBuilderComponent, type AiaoRxQueryOutput } from '../query-builder/query-builder/query-builder.component';
import { ListViewSettingsComponent } from './list-view-settings.component';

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

/** 列表列头排序状态（normal = 默认 id desc） */
type ListSortState = { field: string; order: 'asc' | 'desc' | 'normal' };

interface PendingEntityChange {
  entityKey: string;
  recordId: string;
  entityClass: EntityType;
  target: EntityInstance;
  draft: boolean;
  changes: Record<string, unknown>;
}

const DEFAULT_SORT_STATE: ListSortState = { field: 'id', order: 'normal' };

/**
 * 实体列表的表格选项：建表时打开行序号列的拖拽
 *
 * @remarks
 * VTable 只在建表时读 `dragOrder`，所以统一打开，手柄是否出现由 `rowDragEnabled` 按
 * {@link canReorderEntityList} 运行时开关（US-028 阶段 B）。`buildTableOptions()` 对 `rowSeriesNumber`
 * 整体覆盖，`title` / `width` 要照默认值一并带上。
 */
const LIST_TABLE_OPTIONS: Partial<ListTableConstructorOptions> = {
  rowSeriesNumber: { title: '', width: 40, dragOrder: true }
};

/** 规范化 VTable sort_click 的 field，拒绝 actions / 空字段 */
function normalizeSortField(field: unknown): string | undefined {
  if (typeof field !== 'string') return undefined;
  const trimmed = field.trim();
  if (!trimmed || trimmed === 'actions') return undefined;
  return trimmed;
}

/** 将 VTable order 规范为 asc | desc | normal */
function normalizeSortOrder(order: unknown): ListSortState['order'] {
  if (typeof order !== 'string') return 'normal';
  const lower = order.toLowerCase();
  if (lower === 'asc' || lower === 'desc' || lower === 'normal') return lower;
  return 'normal';
}

/** 落库错误转为提示文案 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

/**
 * 实体列表组件
 *
 * 封装了实体列表的完整 UI：工具栏（显示名称、筛选、撤销/重做、新增）+ 数据表格。
 * 通过 `namespace` 和 `name` 输入定位 AiaoRx 实体，实现懒加载分页和 CRUD 操作。
 *
 * @example
 * ```html
 * <rx-entity-list [namespace]="namespace()" [name]="name()" />
 * ```
 */
@Component({
  selector: 'rx-entity-list',
  templateUrl: './entity-list.component.html',
  host: {
    style: 'display:flex;flex-direction:column;height:100%;overflow:hidden'
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AlertDialog,
    AlertDialogBackdrop,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle,
    Button,
    QueryTableComponent,
    ListViewSettingsComponent,
    QueryBuilderComponent,
    LucideDynamicIcon,
    Popover,
    PopoverContent,
    PopoverTrigger,
    forwardRef(() => EntityListComponent),
    forwardRef(() => EntityDialogComponent)
  ]
})
/**
 * 实体列表组件：以 namespace + name 定位实体元数据，提供无限滚动表格、行内编辑、
 * 撤销/重做（依赖 @aiao/rx-plugin-history）、筛选弹层（内嵌查询构建器）、
 * 级联新增与多对多选择模式。
 */
export class EntityListComponent implements OnDestroy {
  readonly #modelBinding = useModelI18n();

  #m2mDialogRef: DialogRef<unknown, void> | null = null;
  /** 待确认删除的行；非空即弹层打开。 */
  readonly #deleteConfirmRecord = signal<EntityTableRecord | null>(null);
  #saveToastTimer: ReturnType<typeof setTimeout> | null = null;
  /** 未保存输入（`dirtyChange`）的判定：对话框里的详情与本地草稿各报一个子来源，这里只接线。 */
  readonly #dirty = createEntityDirtyTracker();
  readonly #releaseDirty = this.#dirty.subscribe(dirty => this.dirtyChange.emit(dirty));
  // ── Service injections ────────────────────────────────────────────────
  readonly #rx = inject(AiaoRx);
  /** 授权快照（US-029）：规则形式的新增、编辑、删除按它逐行派生，变化时不刷新页面即生效 */
  readonly #grants = toSignal(this.#rx.grants.snapshot$, { initialValue: this.#rx.grants.snapshot });
  /** 能力派生的实例侧上下文：只读实例、外部只读（US-542）、授权快照与本库的作用域键（US-039） */
  readonly #capabilityContext = computed(() => ({
    readOnly: this.#rx.readOnly,
    hostReadOnly: this.readOnly(),
    grants: this.#grants(),
    databaseScope: this.#rx.grants.databaseScope
  }));
  /** 实际使用的数据源：外部只读时去掉新增、写入与删除（US-542）。 */
  readonly #source = computed(() => {
    const source = this.dataSource();
    return source && this.readOnly() ? readOnlyEntityListSource(source) : source;
  });
  readonly #injector = inject(Injector);
  readonly #dialog = inject(Dialog);
  readonly #errorHandler = inject(ErrorHandler);

  // ── Save coalescing ───────────────────────────────────────────────────
  readonly #pendingChanges = new Map<string, PendingEntityChange>();
  #flushHandle = false;
  /** 已排队或正在落库的行内编辑批次数；不为 0 时拒绝拖放排序 */
  readonly #pendingEditBatches = signal(0);
  /** 上一次拖放的重排还没落定 */
  readonly #reorderPending = signal(false);

  // ── Entity registry ───────────────────────────────────────────────────
  readonly #entityClsMap = new Map<string, EntityType>(
    this.#rx.config.entities.map(cls => {
      const meta = getEntityMetadata(cls);
      return [`${meta.namespace}:${meta.name}`, cls] as const;
    })
  );

  readonly #modelInfoMap = computed(
    () =>
      new Map<string, ModelInfo>(
        this.#rx.config.entities.map(cls => {
          const meta = localizeEntityMetadata(getEntityMetadata(cls), this.modelI18n);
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

  readonly #scrollListMap = new Map<string, InfiniteScrollingList<EntityType>>();

  readonly #columnsCache = computed(() => {
    this.t('common.actions');
    // 快照变了重建列：操作列的删除按行与快照派生（US-029）
    const { readOnly, hostReadOnly, grants, databaseScope } = this.#capabilityContext();
    return new Map<string, ColumnsDefine>(
      this.#rx.config.entities.map(cls => {
        const meta = getEntityMetadata(cls);
        return [
          `${meta.namespace}:${meta.name}`,
          buildEditableColumns(meta, {
            i18n: this.modelI18n,
            readOnly,
            hostReadOnly,
            grants,
            databaseScope,
            actionsMaxWidth: this.actionsMaxWidth(),
            relatedItemsProviderFactory: (fkField, relatedEntityName) => {
              const relCls = [...this.#entityClsMap.values()].find(c => {
                const m = getEntityMetadata(c);
                return m.name === relatedEntityName;
              });
              if (!relCls) return undefined;
              const relKey = (() => {
                const m = getEntityMetadata(relCls);
                return `${m.namespace}:${m.name}`;
              })();
              const list = this.#getOrCreateList(relKey, relCls);
              const strVal = (v: unknown): string | undefined =>
                typeof v === 'string' && v.length > 0 ? v : undefined;
              return () => {
                return (list.value() as Record<string, unknown>[]).map(inst => ({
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

  readonly #vHistory = (this.#rx as unknown as { versionManager?: VersionManager }).versionManager?.history() ?? {
    undoCount$: of(0),
    redoCount$: of(0),
    undoBarrier$: of(null),
    redoBarrier$: of(null),
    undo: async () => undefined,
    redo: async () => undefined
  };
  readonly #databaseUndo = toSignal(this.#vHistory.undoCount$, { initialValue: 0 });
  readonly #databaseRedo = toSignal(this.#vHistory.redoCount$, { initialValue: 0 });
  readonly #undoBarrier = toSignal(this.#vHistory.undoBarrier$, { initialValue: null });
  readonly #redoBarrier = toSignal(this.#vHistory.redoBarrier$, { initialValue: null });
  readonly #entityKey = computed(() => `${this.namespace()}:${this.name()}`);
  readonly #repositoryList = signal<InfiniteScrollingList<EntityType> | undefined>(undefined);
  readonly #currentList = computed(() => (this.#source() ? undefined : this.#repositoryList()));

  readonly #instances = computed<EntityInstance[]>(() => {
    const list = this.#currentList();
    return list ? (list.value() as EntityInstance[]) : [];
  });

  readonly #entityCls = computed(() => (this.#source() ? undefined : this.#entityClsMap.get(this.#entityKey())));

  /**
   * 当前实体的界面能力，由 `permissions` 与授权快照派生（US-027 / US-029）；未注册实体无元数据可派生，为 `undefined`
   */
  readonly #capabilities = computed(() => {
    const cls = this.#entityCls();
    return cls ? deriveEntityCapabilities(getEntityMetadata(cls), this.#capabilityContext()) : undefined;
  });

  /** 已落库的行里不可编辑的那些（按行派生，US-029）：行挂 `_readonly`，详情走 view 模式 */
  readonly #readonlyRowIds = computed(() => {
    const cls = this.#entityCls();
    if (!cls) return new Set<unknown>();
    const metadata = getEntityMetadata(cls);
    const context = this.#capabilityContext();
    return new Set(
      this.#instances()
        .filter(inst => !deriveRowCapabilities(metadata, inst as Record<string, unknown>, context).canEdit)
        .map(inst => inst.id)
    );
  });

  /** 级联新增模式下本地草稿子实体（未保存到DB，由父实体级联保存） */
  readonly #localDraftItems = signal<EntityInstance[]>([]);

  /** 列头排序；切实体时重置为默认 id desc */
  readonly #sortState: WritableSignal<ListSortState> = linkedSignal(() => {
    this.namespace();
    this.name();
    return { ...DEFAULT_SORT_STATE };
  });

  readonly #querySorts = computed(() => this.viewState().sorts);
  readonly #groupBy = computed(() => this.viewState().groupBy);

  /** 内部查询表格：拖放被拒或落库失败时恢复行序 */
  private readonly queryTable = viewChild(QueryTableComponent);

  // ── Protected view bindings ───────────────────────────────────────────
  protected readonly Undo2 = Undo2;
  protected readonly Redo2 = Redo2;
  protected readonly Funnel = Funnel;
  protected readonly X = X;
  protected readonly viewState = linkedSignal(() => {
    this.#entityKey();
    return createListViewState();
  });
  protected readonly sourceTableRecords = computed<EntityTableRecord[]>(() => {
    const source = this.#source();
    if (source) return projectEntityList(source, this.viewState(), this.filterQuery(), this.fixedQuery());
    // 不可编辑的行（`update` 只许系统写，或规则形式而这一行的作用域上没有所需权限）交给现成的 `_readonly`
    // 行守卫挡住编辑与粘贴，详情走 view 模式；删除另由操作列按行判定。草稿尚未落库，仍可编辑
    const readonlyIds = this.#readonlyRowIds();
    const dbRecords = this.#instances().map(inst => ({
      ...(inst as Record<string, unknown>),
      ...(readonlyIds.has(inst.id) ? { _readonly: true } : {})
    }));
    // 外部只读时草稿行同样只读（US-542）
    const draftReadonly = this.readOnly() ? { _readonly: true } : {};
    const draftRecords = this.#localDraftItems().map(inst => ({
      ...(inst as Record<string, unknown>),
      ...draftReadonly
    }));
    let records: EntityTableRecord[] = [...draftRecords, ...dbRecords];
    if (this.isSelectMode()) {
      const linkedIds = this.alreadyLinkedIds();
      const selIds = this.selectedIds();
      records = records
        .filter(r => !linkedIds.has(r['id'] as string))
        .map(r => ({ ...r, __selected: selIds.has(r['id'] as string) }));
    }
    return records;
  });
  protected readonly baseTableColumns = computed<ColumnsDefine>(() => {
    const source = this.#source();
    if (source) return sourceListColumns(source, this.modelI18n);
    // 未注册实体无元数据可派生，不给删除
    const base = this.#columnsCache().get(this.#entityKey()) ?? [
      actionsColumn(this.t('common.actions'), this.t('common.delete'), () => false, this.t('common.view'))
    ];
    if (this.isSelectMode()) {
      const withoutActions = base.filter(c => (c as Record<string, unknown>)['field'] !== 'actions');
      return [{ field: '__selected', title: '', cellType: 'checkbox', width: 50 }, ...withoutActions];
    }
    return base;
  });
  protected readonly listTableOptions = computed<Partial<ListTableConstructorOptions>>(() => ({
    ...LIST_TABLE_OPTIONS,
    ...buildListViewTableOptions(this.viewState(), this.baseTableColumns(), this.modelI18n)
  }));

  protected readonly queryBuilderInitialQuery = computed(
    () => this.filterQuery() as AiaoRxQueryOutput<Record<string, unknown>>
  );

  protected readonly loadMore = computed(() => {
    const list = this.#currentList();
    return list ? () => list.loadMore() : undefined;
  });

  // ── Route inputs ──────────────────────────────────────────────────────
  protected readonly deleting = computed(() => this.#deleteConfirmRecord() !== null);

  readonly namespace = input.required<string>();
  /** 独立投影的读写与历史来源。 */
  readonly dataSource = input<EntityListDataSource>();
  /**
   * 外部只读（US-542）：为真时关掉新建、编辑、删除、拖拽排序与批量写，详情以查看模式打开。
   *
   * @remarks
   * 宿主页面在拉取进行中、空间归档或降权期间临时打开；改回假时入口按实例与授权恢复。
   * 只关界面入口，不拦 `repository.save()`。React / Vue 端同名属性。
   */
  readonly readOnly = input(false);
  /** 外部只读的原因，显示在列表顶部（读屏可读）；不传时显示内置说明。 */
  readonly readOnlyReason = input<string>();
  /** 撤销开关（US-542）：为假时撤销与重做按钮不显示、Ctrl+Z / Ctrl+Shift+Z 不响应；默认 `true`。 */
  readonly undoEnabled = input(true);
  /**
   * 行装饰位（US-542）：按行给出徽标与色调，渲染在行首的标记列，可读名进当前行的读屏描述。
   *
   * @remarks
   * 只改展示，不改变行的可编辑性与 `_readonly`。
   */
  readonly rowDecoration = input<EntityRowDecorator>();
  readonly name = input.required<string>();
  /** 操作列最大宽度；初始宽度随按钮内容自动计算。 */
  readonly actionsMaxWidth = input<number | string>();

  /** 固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤，如 ownerId = currentId） */
  readonly fixedQuery = input<FilterQuery | undefined>(undefined);

  /** 外部导航传入的初始筛选条件（JSON 字符串），如 Query Builder「应用到实体浏览」 */
  readonly initialFilter = input<string | undefined>(undefined);

  /** 预填充的外键数据（级联新增时传递给子实体对话框） */
  readonly fixedFormData = input<EntityFormData | undefined>(undefined);

  /** 草稿父实体（用于级联新增场景，子实体通过关系API注册到父实体） */
  readonly draftParentEntity = input<EntityInstance | null>(null);

  /** 父实体上关系属性名（如 'children'），用于调用 parent.children$.add(child) */
  readonly parentRelationName = input<string | undefined>(undefined);

  /** 创建链路中的实体类型（namespace:name），用于阻断循环创建 */
  readonly creationChain = input<string[]>([]);

  /** 已打开详情对话框的记录 id 栈（含祖先记录），「查看」前检查以防无限套娃 */
  readonly editChain = input<string[]>([]);

  /** 关系类型（MANY_TO_MANY 时启用选择模式） */
  readonly relationKind = input<RelationKind | undefined>(undefined);

  /** 父实体实例（用于 M2M 关系操作，包含 draft 和已保存实体） */
  readonly parentEntity = input<EntityInstance | null>(null);

  /** 列表模式：default=普通列表, select=选择模式（带 checkbox 列） */
  readonly mode = input<'default' | 'select'>('default');

  /** 已关联的实体 ID 集合（选择模式下过滤掉，不再展示） */
  readonly alreadyLinkedIds = input<Set<string>>(new Set());

  /** 点击「查看」按钮时触发，携带对应行记录；组件同时打开内置编辑对话框（记录已在 editChain 中或为未保存草稿时仅 emit） */
  readonly viewEntity = output<EntityTableRecord>();

  /** 选择模式：确认选择时触发，携带选中的实体实例 */
  readonly selectionConfirmed = output<EntityInstance[]>();

  /** 选择模式：取消选择时触发 */
  readonly selectionCancelled = output<void>();

  /**
   * 列表打开的新增 / 编辑表单是否有未保存输入，状态变化时输出。
   *
   * @remarks
   * 未保存输入指对话框里还没点保存的表单取值（改回原值就不算），以及关系页签里嵌套列表的同类输入、
   * 随父实体一起保存的本地草稿；判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`，三端同一套规则。
   * 表单在 `change`（失焦或回车）时才提交取值，失焦之前的按键还不算输入。
   * 只在状态真正变化时输出：保存成功、取消与关闭对话框都回到 `false`；组件销毁时仍是 `true` 就补发一次 `false`
   * （在 `ngOnDestroy` 里发出，模板上的监听那时还在），宿主不会停在 `true`。
   * 宿主据此在离开页面前提示、在同步或切换前拦下，React / Vue 端对应 `onDirtyChange` 属性与 `dirty-change` 事件。
   */
  readonly dirtyChange = output<boolean>();

  /** 渲染新建表单中可编辑关联字段的扩展操作。 */
  readonly relationFieldAction = input<TemplateRef<RelationFieldActionContext>>();

  // ── Reactive state ────────────────────────────────────────────────────
  readonly filterQuery: WritableSignal<FilterQuery> = linkedSignal(() => {
    this.namespace();
    this.name();
    return { ...EMPTY_FILTER };
  });

  readonly $isFilterQuery = computed(() => this.filterQuery().rules.length > 0);

  readonly showFilterPopover = signal(false);

  readonly pendingQuery: WritableSignal<FilterQuery> = linkedSignal(() => {
    this.namespace();
    this.name();
    return { ...EMPTY_FILTER };
  });

  readonly pendingQueryValid = signal(true);
  /** 未填完整的条件处数（「确定」不可用时在按钮栏说明原因）。 */
  readonly pendingErrorCount = signal(0);

  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly displayName = computed(() => {
    const source = this.#source();
    if (source) return source.displayName;
    const cls = this.#entityCls();
    if (!cls) return this.name();
    const meta = localizeEntityMetadata(getEntityMetadata(cls), this.modelI18n);
    return meta.displayName ?? meta.name;
  });

  /**
   * 整个实体的写入口为什么都关着（US-029 AC#20）：只读实例，或有规则形式的操作而授权快照还没取到；
   * 列表顶部据此给出可读的原因，`undefined` 时不出提示
   */
  readonly writeBlockedMessage = computed(() => {
    const cls = this.#entityCls();
    const reason =
      cls ? deriveWriteBlockedReason(getEntityMetadata(cls), this.#capabilityContext())
      : this.readOnly() ? 'read-only-host'
      : undefined;
    if (reason === undefined) return undefined;
    // 外部只读（US-542）显示宿主传入的原因
    if (reason === 'read-only-host') return this.readOnlyReason() ?? this.t(WRITE_BLOCKED_KEYS[reason]);
    return this.t(WRITE_BLOCKED_KEYS[reason]);
  });

  /** 当前实体不接受从列表新增：`create` 只许系统写，或已在祖先创建链路中（循环创建检测） */
  readonly isCreateBlocked = computed(() =>
    this.#source() ?
      !this.#source()?.create
    : this.readOnly() || this.#capabilities()?.canCreate === false || this.creationChain().includes(this.#entityKey())
  );

  readonly isQueryActive = computed(() => this.filterQuery().rules.length > 0);
  readonly filteredCount = computed(() =>
    this.#source() ? this.sourceTableRecords().length : this.#instances().length + this.#localDraftItems().length
  );

  readonly isInitialLoading = computed(() => {
    const list = this.#currentList();
    return list ? list.isLoading() && list.value().length === 0 : !!this.#source()?.loading;
  });

  readonly isLoadingMore = computed(() => {
    const list = this.#currentList();
    return list ? list.isLoading() && list.value().length > 0 : false;
  });

  readonly undoCount = computed(() =>
    this.#source() ? (this.#source()?.history?.undoCount ?? 0) : this.#databaseUndo()
  );
  readonly canUndo = computed(() => this.undoCount() > 0);
  readonly redoCount = computed(() =>
    this.#source() ? (this.#source()?.history?.redoCount ?? 0) : this.#databaseRedo()
  );
  readonly canRedo = computed(() => this.redoCount() > 0);
  /** 撤销按钮停用时的说明：栈停在子分支分叉点（US-315）；能撤销或不是这个原因时为 `null` */
  readonly undoHint = computed(() =>
    this.#source() || this.canUndo() ? null : describeHistoryBarrier('undo', this.#undoBarrier(), this.modelI18n)
  );
  /** 重做按钮停用时的说明，同 {@link undoHint} */
  readonly redoHint = computed(() =>
    this.#source() || this.canRedo() ? null : describeHistoryBarrier('redo', this.#redoBarrier(), this.modelI18n)
  );

  readonly queryBuilderFields = computed<FieldMetadata[]>(() => {
    const source = this.#source();
    if (source) return [...source.fields];
    const cls = this.#entityCls();
    if (!cls) return [];
    return organizeFields(
      extractFieldsFromMetadata(localizeEntityMetadata(getEntityMetadata(cls), this.modelI18n), this.#modelInfoMap())
    );
  });

  readonly createFormFieldConfigs = computed<FormFieldConfig[]>(() => {
    const cls = this.#entityCls();
    if (!cls) return [];
    const meta = getEntityMetadata(cls);
    return buildFormFields(meta, 'create', this.modelI18n);
  });

  readonly tableColumns = computed(() =>
    withRowDecorationColumn(
      applyListViewColumns(this.baseTableColumns(), this.viewState()),
      !!this.rowDecoration(),
      this.modelI18n
    )
  );
  readonly viewFields = computed(() =>
    getListViewFields(applyListViewColumns(this.baseTableColumns(), { ...this.viewState(), hiddenFields: [] }))
  );
  readonly tableRecords = computed(() =>
    buildListViewRecords(decorateEntityRows(this.sourceTableRecords(), this.rowDecoration()), this.viewState())
  );

  // ── Select mode ───────────────────────────────────────────────────────
  readonly isSelectMode = computed(() => this.mode() === 'select');
  readonly isM2m = computed(() => this.relationKind() === RelationKind.MANY_TO_MANY);

  readonly m2mSelectTpl = viewChild<TemplateRef<void>>('m2mSelectTpl');
  /** 最近一次删除被存储层拒绝的原因（如仍被其他记录引用）；重新删除或切换实体时清除，`null` 为无错误 */
  readonly deleteError = signal<string | null>(null);
  /** 给读屏的行级播报（删除成功，US-546）。 */
  readonly rowAnnouncement = signal('');
  /** 保存成功 toast（2 秒自动消失）。 */
  readonly saveToast = signal(false);

  // ── Manual order (US-028) ─────────────────────────────────────────────
  /** 最近一次拖放排序落库失败的提示；`null` 为无错误 */
  readonly reorderError = signal<string | null>(null);

  /** 当前列表是否允许拖放排序（行拖动手柄是否显示） */
  readonly rowDragEnabled = computed(() => {
    const cls = this.#entityCls();
    const list = this.#currentList();
    return (
      !this.readOnly() &&
      this.viewState().groupBy === null &&
      canReorderEntityList({
        metadata: cls ? getEntityMetadata(cls) : undefined,
        sortOrder: this.#sortState().order,
        hasUserFilter: this.filterQuery().rules.length > 0,
        selectMode: this.isSelectMode(),
        fixedQuery: this.fixedQuery(),
        fullyLoaded: !!list && !list.hasMore() && !list.isLoading(),
        hasReadonlyRows: this.#readonlyRowIds().size > 0,
        hasDrafts: this.#localDraftItems().length > 0,
        hasPendingEdits: this.#pendingEditBatches() > 0,
        reorderPending: this.#reorderPending()
      })
    );
  });

  readonly selectedIds = signal<Set<string>>(new Set());
  readonly selectedCount = computed(() => this.selectedIds().size);

  readonly m2mAlreadyLinkedIds = computed<Set<string>>(() => {
    const dbIds = this.#instances().map(e => e.id);
    const draftIds = this.#localDraftItems().map(e => e.id);
    return new Set([...dbIds, ...draftIds]);
  });

  // ── Constructor ───────────────────────────────────────────────────────

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    toObservable(computed(() => (this.#source() ? null : this.#entityKey())))
      .pipe(takeUntilDestroyed())
      .subscribe(key => {
        const cls = key ? this.#entityClsMap.get(key) : undefined;
        if (!key || !cls) {
          this.#repositoryList.set(undefined);
          return;
        }
        this.#repositoryList.set(this.#getOrCreateList(key, cls));
      });

    effect(() => {
      const parsed = parseInitialFilter(this.initialFilter());
      if (!parsed) return;
      this.pendingQuery.set(parsed);
      this.filterQuery.set(parsed);
    });

    let previousEntityKey: string | undefined;
    effect(() => {
      const key = this.#entityKey();
      if (previousEntityKey === undefined) {
        previousEntityKey = key;
        return;
      }
      if (key === previousEntityKey) return;
      previousEntityKey = key;
      this.selectedIds.set(new Set());
      this.#localDraftItems.set([]);
      this.pendingQueryValid.set(true);
      this.pendingErrorCount.set(0);
      this.showFilterPopover.set(false);
      this.reorderError.set(null);
      this.deleteError.set(null);
      this.#deleteConfirmRecord.set(null);
      this.#m2mDialogRef?.close();
      this.#m2mDialogRef = null;
    });

    // 级联新增与多对多选择进本地草稿的记录随父实体一起保存，父实体保存之前同样是未保存内容
    effect(() => this.#dirty.setSource('drafts', this.#localDraftItems().length > 0));
  }

  /**
   * 取消未保存输入的订阅：仍是 `true` 就补发 `false`。
   * @remarks 放在 `ngOnDestroy` 而不是 `DestroyRef` 回调：Angular 先调 `ngOnDestroy`，再清理模板监听与输出，
   * 这时发出的 `false` 宿主还收得到。
   */
  ngOnDestroy(): void {
    this.#releaseDirty();
  }

  // ── Event handlers ────────────────────────────────────────────────────

  toggleFilterPopover(): void {
    this.showFilterPopover.update(v => !v);
  }

  applyFilter(): void {
    this.filterQuery.set({ ...this.pendingQuery() });
    this.showFilterPopover.set(false);
  }

  resetFilter(): void {
    this.pendingQuery.set({ ...EMPTY_FILTER });
    this.filterQuery.set({ ...EMPTY_FILTER });
  }

  /** 筛选弹层快捷键：Ctrl / ⌘ + Enter 在任意位置应用筛选（条件都填完整时）。 */
  onFilterKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && this.pendingQueryValid()) {
      event.preventDefault();
      this.applyFilter();
    }
  }

  @HostListener('keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    // 撤销开关关闭时快捷键不响应（US-542）
    if (!this.undoEnabled()) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
      if (e.shiftKey) {
        if (this.canRedo()) {
          e.preventDefault();
          void this.redo();
        }
      } else {
        if (this.canUndo()) {
          e.preventDefault();
          void this.undo();
        }
      }
    }
  }

  onQueryChange(query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined): void {
    this.pendingQuery.set(query ?? { ...EMPTY_FILTER });
  }

  onValidationChange(result: ValidationResult): void {
    this.pendingQueryValid.set(result.valid);
    this.pendingErrorCount.set(result.valid ? 0 : Math.max(1, result.errors?.length ?? 0));
  }

  onCellChanged(event: CellChangeEvent): void {
    if (!event.field || event.field === 'actions') return;
    if (event.field === '__selected') {
      const id = event.record['id'] as string;
      this.selectedIds.update(set => {
        const next = new Set(set);
        if (event.value) next.add(id);
        else next.delete(id);
        return next;
      });
      return;
    }
    // 外部只读：画布事件不进写入（US-542）
    if (this.readOnly()) return;
    const id = event.record['id'] as string;
    const entityCls = this.#entityCls();
    let value = event.value;
    if (entityCls) {
      const prop = getEntityMetadata(entityCls).propertyMap.get(event.field);
      if (prop) value = parsePropertyColumnValue(prop.type, event.value);
    }
    this.#enqueue(id, { [event.field]: value });
  }

  undo(): void {
    if (this.#source()) return this.#source()?.history?.undo();
    this.#vHistory.undo();
  }

  redo(): void {
    if (this.#source()) return this.#source()?.history?.redo();
    this.#vHistory.redo();
  }

  async onIconClicked(event: { name: string; record: EntityTableRecord }): Promise<void> {
    if (event.name === 'view-action') {
      this.viewEntity.emit(event.record);
      const source = this.#source();
      if (source) return source.view(String(event.record['id']));
      this.#openViewDialog(event.record);
      return;
    }
    if (event.name !== 'delete-action') return;
    this.#openDeleteConfirm(event.record);
  }

  /** 确认弹层里的删除执行（与删除图标同一条路径）。 */
  async confirmDelete(): Promise<void> {
    const record = this.#deleteConfirmRecord();
    if (!record) return;
    // 弹层与确认状态在 await 前清空：二次点击被早退挡掉，恢复后也不会误关之后打开的新弹层
    this.#deleteConfirmRecord.set(null);
    this.deleteError.set(null);
    this.rowAnnouncement.set('');
    const id = record['id'] as string;

    const draftInst = this.#localDraftItems().find(i => i.id === id);
    if (draftInst) {
      this.#localDraftItems.update(items => items.filter(i => i.id !== id));
      this.#afterRowRemoved();
      return;
    }
    const inst = this.#instances().find(i => i.id === id);
    const source = this.#source();
    try {
      if (source) {
        if (!source.remove || !source.canDelete?.(id)) return;
        await source.remove(id);
      } else {
        if (!inst) return;
        await inst.remove();
      }
      this.#afterRowRemoved();
    } catch (e) {
      // 确认弹层已关：存储层拒绝的原因（如仍被引用时外键 RESTRICT）留在列表上
      this.deleteError.set(errorMessage(e));
      this.queryTable()?.restoreRowFocus();
      this.#errorHandler.handleError(e);
    }
  }

  /** 取消删除确认：键盘触发时焦点回到原行（确认后弹层关闭不再走这里）。 */
  cancelDelete(): void {
    if (this.#deleteConfirmRecord() === null) return;
    this.#deleteConfirmRecord.set(null);
    this.queryTable()?.restoreRowFocus();
  }

  async onRowDeleted(event: EntityTableRecord): Promise<void> {
    await this.onIconClicked({ name: 'delete-action', record: event });
  }

  onBatchUpdated(mutations: BatchChangeItem[]): void {
    if (this.readOnly()) return;
    for (const { recordId, changes } of mutations) {
      const filtered = Object.fromEntries(Object.entries(changes).filter(([k]) => k && k !== 'actions'));
      if (Object.keys(filtered).length) this.#enqueue(recordId, filtered);
    }
  }

  /**
   * 打开新建对话框：调用当下同步打开，表单数据在打开时快照（React / Vue 端 openCreateDialog 同语义）。
   *
   * @remarks 新增被阻断（无创建权限或 `creationChain` 已含当前实体）或没有可填字段时为 no-op。
   */
  openCreateDialog(): void {
    if (this.isCreateBlocked()) return;
    const source = this.#source();
    if (source) return source.create?.();

    const fields = this.createFormFieldConfigs();
    const cls = this.#entityCls();
    if (!cls || fields.length === 0) return;

    const meta = getEntityMetadata(cls);
    const relatedEntityProvider = this.#makeRelatedEntityProvider(this.draftParentEntity());

    const dialogRef = openEntityCreateDialog(this.#dialog, {
      metadata: meta,
      formFields: fields,
      formData: {},
      relatedEntityProvider,
      relationFieldAction: this.relationFieldAction(),
      fixedFormData: this.fixedFormData(),
      delegateSave: !!this.draftParentEntity(),
      creationChain: this.creationChain()
    });

    dialogRef.componentInstance!.formSubmitted.subscribe((result: EntityFormData) => {
      this.#handleCreateSubmit(result);
      dialogRef.close();
    });
    dialogRef.componentInstance!.dirtyChange.subscribe(dirty => this.#dirty.setSource('create', dirty));

    // 关闭（保存、取消、Escape、遮罩）即结束这次输入；详情销毁时也会补报 false
    dialogRef.closed.subscribe(result => {
      this.#dirty.setSource('create', false);
      if (result === 'saved') {
        this.#currentList()?.refresh();
        this.#showSaveToast();
      }
    });
  }

  // ── M2M / Select mode methods ─────────────────────────────────────────

  openM2mSelectDialog(): void {
    if (this.#m2mDialogRef) return;
    const tpl = this.m2mSelectTpl();
    if (!tpl) return;

    const ref = this.#dialog.open(tpl, {
      ...entityDialogContainer,
      width: 'min(720px, calc(100vw - 1rem))',
      minWidth: 'min(400px, calc(100vw - 1rem))',
      height: '70vh',
      minHeight: '300px',
      panelClass: 'entity-m2m-select-dialog'
    });
    this.#m2mDialogRef = ref;

    ref.closed.subscribe(() => {
      this.#m2mDialogRef = null;
    });
  }

  onM2mSelectionConfirmed(entities: EntityInstance[]): void {
    const parent = this.parentEntity();
    const relName = this.parentRelationName();

    if (parent && relName) {
      const relation = (parent as Record<string, unknown>)[relName + '$'];
      if (relation && typeof (relation as Record<string, unknown>)['add'] === 'function') {
        (relation as { add(...args: unknown[]): void }).add(...entities);
      }

      if (!this.draftParentEntity()) {
        parent
          .save()
          .then(() => this.#currentList()?.refresh())
          .catch(e => this.#errorHandler.handleError(e));
      } else {
        this.#localDraftItems.update(items => [...items, ...entities]);
      }
    }

    this.#m2mDialogRef?.close();
  }

  m2mCancelSelection(): void {
    this.#m2mDialogRef?.close();
  }

  confirmSelection(): void {
    const ids = this.selectedIds();
    if (ids.size === 0) {
      this.selectionCancelled.emit();
      return;
    }
    const entities = this.#instances().filter(e => ids.has(e.id));
    this.selectionConfirmed.emit(entities);
  }

  cancelSelection(): void {
    this.selectionCancelled.emit();
  }

  /**
   * 单行拖放：允许时按界面上的邻居落库重排，不允许或失败时把表格恢复原顺序（US-028）。
   */
  onRowMoved(move: RowMoveEvent): void {
    const cls = this.#entityCls();
    void commitRowMove(move, {
      enabled: this.rowDragEnabled() && !!cls,
      reorder: ({ id, prevId, nextId }) =>
        this.#rx.entityManager.getRepository(cls as EntityType).reorder(id as never, { prevId, nextId } as never),
      restore: () => this.queryTable()?.restoreRecords(),
      setPending: pending => this.#reorderPending.set(pending),
      setError: error => this.reorderError.set(error === null ? null : errorMessage(error))
    });
  }

  /** 应用列表视图配置并同步手动排序约束。 */
  onViewSettingsChange(value: ListViewState): void {
    this.viewState.set(value);
    const first = value.sorts[0];
    this.#sortState.set(first ? { field: first.field, order: first.sort } : { ...DEFAULT_SORT_STATE });
  }

  /** 列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。 */
  onSortClicked(event: { field: unknown; order: unknown }): void {
    const field = normalizeSortField(event.field);
    if (!field) return;
    const order = normalizeSortOrder(event.order);
    this.#sortState.set({ field, order });
    this.viewState.update(current => ({ ...current, sorts: order === 'normal' ? [] : [{ field, sort: order }] }));
  }

  // ── Private helpers ───────────────────────────────────────────────────

  #showSaveToast(): void {
    if (this.#saveToastTimer !== null) clearTimeout(this.#saveToastTimer);
    this.saveToast.set(true);
    this.#saveToastTimer = setTimeout(() => this.saveToast.set(false), 2000);
  }

  /** 删除成功：读屏播报，键盘触发的删除把焦点落到相邻行（US-546）。 */
  #afterRowRemoved(): void {
    this.rowAnnouncement.set(this.t('list.row.deleted'));
    this.queryTable()?.restoreRowFocus({ removed: true });
  }

  /** 打开删除确认弹层。 */
  #openDeleteConfirm(record: EntityTableRecord): void {
    if (this.#deleteConfirmRecord() === null) this.#deleteConfirmRecord.set(record);
  }

  /**
   * 「查看」行 → 打开详情对话框：可写行走 edit 模式（内置弹窗修改），`_readonly` 行走 view 模式（无保存入口）。
   * 关系 Tab 内嵌的列表同样走这里，套娃下钻；`editChain` 命中或未落库草稿时只 emit 不打开。
   */
  #openViewDialog(record: EntityTableRecord): void {
    const id = record['id'];
    if (typeof id !== 'string' || !id) return;
    if (this.editChain().includes(id)) return;
    if (this.#localDraftItems().some(i => i.id === id)) return;
    const cls = this.#entityCls();
    if (!cls) return;

    const meta = getEntityMetadata(cls);
    const formMode = record['_readonly'] === true ? 'view' : 'edit';
    const fields = buildFormFields(meta, formMode, this.modelI18n);

    const dialogRef = this.#dialog.open(EntityDetailComponent, {
      ...entityDialogContainer,
      width: 'min(720px, calc(100vw - 1rem))',
      minWidth: 'min(400px, calc(100vw - 1rem))',
      maxHeight: 'calc(100dvh - 1rem)',
      panelClass: 'entity-detail-dialog',
      data: {
        metadata: meta,
        formFields: fields,
        formData: {},
        formMode,
        entityId: id,
        editChain: [...this.editChain(), id],
        relatedEntityProvider: this.#makeRelatedEntityProvider(null)
      } satisfies EntityDetailDialogData
    });
    dialogRef.componentInstance!.dirtyChange.subscribe(dirty => this.#dirty.setSource('view', dirty));

    dialogRef.closed.subscribe(result => {
      this.#dirty.setSource('view', false);
      this.queryTable()?.restoreRowFocus();
      if (result === 'saved') {
        this.#currentList()?.refresh();
        this.#showSaveToast();
      }
    });
  }

  /**
   * 关系字段下拉的数据源：按关联实体名（+可选 namespace）解析实体类并读出当前列表。
   * `draftParent` 存在时把草稿父实体并入候选（级联新增自引用场景）。
   */
  #makeRelatedEntityProvider(draftParent: EntityInstance | null): RelatedEntityProvider {
    const strVal = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
    return (entityName, namespace) => {
      const relCls = [...this.#entityClsMap.values()].find(c => {
        const m = getEntityMetadata(c);
        return m.name === entityName && (!namespace || m.namespace === namespace);
      });
      if (!relCls) return [];
      const relMeta = getEntityMetadata(relCls);
      const list = this.#getOrCreateList(`${relMeta.namespace}:${relMeta.name}`, relCls);
      const items = (list.value() as Record<string, unknown>[]).map(inst => ({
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
  }

  async #handleCreateSubmit(data: EntityFormData): Promise<void> {
    const cls = this.#entityCls();
    if (!cls) return;

    const parent = this.draftParentEntity();
    const relName = this.parentRelationName();

    if (parent && relName) {
      const child = new (cls as new (...args: unknown[]) => unknown)(data) as EntityInstance;
      const relation = parent[relName + '$'] as { add(child: EntityInstance): void } | undefined;
      if (relation && typeof relation.add === 'function') {
        relation.add(child);
      }
      this.#localDraftItems.update(items => [...items, child]);
      return;
    }

    try {
      const inst = new (cls as new (...args: unknown[]) => unknown)(data) as EntityInstance;
      await inst.save();
      this.#currentList()?.refresh();
    } catch (e) {
      this.#errorHandler.handleError(e);
    }
  }

  #getOrCreateList(key: string, cls: EntityType): InfiniteScrollingList<EntityType> {
    const cached = this.#scrollListMap.get(key);
    if (cached) return cached;
    const options = computed<FindByCursorOptions<EntityType>>(() => {
      const userFilter = this.filterQuery();
      const fixed = this.fixedQuery();
      let where: FilterQuery;
      if (!fixed || fixed.rules.length === 0) {
        where = userFilter;
      } else if (userFilter.rules.length === 0) {
        where = fixed;
      } else {
        where = { combinator: 'and', rules: [...fixed.rules, ...userFilter.rules] };
      }
      // 关联候选不使用主表的筛选与排序
      const isCurrent = key === this.#entityKey();
      const view =
        isCurrent ?
          { ...createListViewState(), sorts: this.#querySorts(), groupBy: this.#groupBy() }
        : createListViewState();
      return {
        where: (isCurrent ? where : EMPTY_FILTER) as never,
        orderBy: buildListViewOrderBy(view, getEntityMetadata(cls)) as FindByCursorOptions<EntityType>['orderBy']
      };
    });
    const list = untracked(() =>
      runInInjectionContext(this.#injector, () => new InfiniteScrollingList(this.#rx, cls, options))
    );
    this.#scrollListMap.set(key, list);
    return list;
  }

  #enqueue(recordId: string, changes: Record<string, unknown>): void {
    const source = this.#source();
    if (source) {
      void updateSourceRows(source, [{ recordId, changes }]).catch(error => {
        this.deleteError.set(errorMessage(error));
        this.queryTable()?.restoreRecords();
      });
      return;
    }
    const entityKey = this.#entityKey();
    const entityClass = this.#entityCls();
    if (!entityClass) return;
    const records = this.#instances();
    const target =
      records.find(item => item.id === recordId) ?? this.#localDraftItems().find(item => item.id === recordId);
    if (!target) return;
    const key = `${entityKey}:${recordId}`;
    const current = this.#pendingChanges.get(key);
    this.#pendingChanges.set(key, {
      entityKey,
      recordId,
      entityClass,
      target: current?.target ?? target,
      draft: current?.draft ?? !records.some(item => item.id === recordId),
      changes: { ...current?.changes, ...changes }
    });
    if (this.#flushHandle) return;
    this.#flushHandle = true;
    this.#pendingEditBatches.update(count => count + 1);
    queueMicrotask(() => {
      this.#flushHandle = false;
      const snapshot = [...this.#pendingChanges.values()];
      this.#pendingChanges.clear();
      void this.#flushPending(snapshot).finally(() => this.#pendingEditBatches.update(count => count - 1));
    });
  }

  async #flushPending(pending: PendingEntityChange[]): Promise<void> {
    if (!pending.length) return;
    const updateGroups = new Map<EntityType, Set<EntityInstance>>();
    const prevMap = new Map<EntityInstance, Record<string, unknown>>();
    const draftUpdated = new Set<EntityInstance>();
    for (const entry of pending) {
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

    // 草稿实体直接更新 signal 触发重渲染（不写DB）
    if (draftUpdated.size) {
      this.#localDraftItems.update(items => (items.some(item => draftUpdated.has(item)) ? [...items] : items));
    }

    if (!updateGroups.size) return;

    const updateMap = new Map(
      [...updateGroups.entries()].map(([entityClass, items]) => [entityClass, items as Set<unknown>] as const)
    );
    try {
      await this.#rx.entityManager.mutations({ create: new Map(), update: updateMap, remove: new Map() });
    } catch (e) {
      this.#errorHandler.handleError(e);
      for (const [inst, prev] of prevMap) Object.assign(inst as Record<string, unknown>, prev);
    }
  }
}
