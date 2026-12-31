import { AiaoRx, getEntityMetadata, RelationKind, type EntityType, type FindByCursorOptions } from '@aiao/rx';
import { InfiniteScrollingList } from '@aiao/rx-angular';
import {
  actionsColumn,
  applyEntityRowChanges,
  applyListViewColumns,
  buildEditableColumns,
  buildFormFields,
  buildListViewOrderBy,
  buildListViewRecords,
  buildListViewTableOptions,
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
  type EntityRowDecorator,
  type EntityTableRecord,
  type FieldMetadata,
  type FilterQuery,
  type FormFieldConfig,
  type ListViewState,
  type ModelInfo,
  type RelatedEntityProvider,
  type RelationFieldActionContext,
  type RepositoryListController,
  type RowMoveEvent,
  type ValidationResult
} from '@aiao/rx-model';
import type { VersionManager } from '@aiao/rx-plugin-history';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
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
import { toSignal } from '@angular/core/rxjs-interop';
import {
  LucideFunnel as Funnel,
  LucideDynamicIcon,
  LucideRedo2 as Redo2,
  LucideRefreshCw as Refresh,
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
  /** 实际使用的数据源：外部只读时去掉新增、写入与删除（US-542）；与固定条件冲突时在这里抛错（US-551）。 */
  readonly #source = computed(() =>
    resolveEntityListSource(this.dataSource(), { readOnly: this.readOnly(), fixedQuery: this.fixedQuery() })
  );
  /** 列只随列用到的部分变：取下一页时宿主会发布新快照，列定义沿用原来的（US-551）。 */
  readonly #columnSource = computed(() => this.#source(), { equal: sameSourceColumns });
  /** 独立数据源的取数命令：记住最近一次发出的是从头取还是续取，重试时重发同一种（US-551）。 */
  readonly #sourceFetcher = createEntityListSourceFetcher();
  readonly #injector = inject(Injector);
  readonly #dialog = inject(Dialog);
  readonly #errorHandler = inject(ErrorHandler);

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
                return (untracked(() => this.#candidateRecords(relKey, list)) as Record<string, unknown>[]).map(
                  inst => ({
                    id: String(inst['id'] ?? ''),
                    displayName: strVal(inst['displayName']) ?? strVal(inst['name']) ?? String(inst['id'] ?? '')
                  })
                );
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
  readonly #entityKey = computed(() => `${this.namespace()}:${this.name()}`);
  readonly #entityCls = computed(() => (this.#source() ? undefined : this.#entityClsMap.get(this.#entityKey())));

  /** 当前实体列表控制器的身份：实体类与固定条件（结构相同即同一身份） */
  readonly #listIdentity = computed<ListIdentity>(() => ({ cls: this.#entityCls(), fixedQuery: this.fixedQuery() }), {
    equal: sameListIdentity
  });
  /**
   * 当前实体的列表控制器（US-403 AC#14）：查询、排序、记录与加载、选择、能力、撤销 / 重做、重排与合并写入都在这里，
   * 以活查询取数、数据随库实时更新。身份一换就换一个，旧的在订阅它的 effect 清理时释放。
   */
  readonly #list = computed(() => {
    const identity = this.#listIdentity();
    return untracked(() => this.#createList(identity));
  });
  /** 控制器每发布一次递增，带动快照重读 */
  readonly #listVersion = signal(0);
  readonly #listSnapshot = computed(() => {
    this.#listVersion();
    return this.#list().snapshot;
  });

  readonly #instances = computed(() => this.#listSnapshot().records as EntityInstance[]);

  /**
   * 列表的展示形态是否允许拖放排序：分组展示、选择模式、有级联草稿时不开；其余条件（看到的行恰好是一条完整排序域、
   * 没有只读行、没有未落定的写入与重排）由列表控制器的 `reorder.canReorder` 判定（US-028 阶段 B）
   */
  readonly #reorderLayout = computed(
    () =>
      !this.#source() &&
      this.viewState().groupBy === null &&
      !this.isSelectMode() &&
      this.#localDraftItems().length === 0
  );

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

  /** 查询构造器最近一次的校验结果。 */
  readonly #pendingValidation = signal<ValidationResult>({ valid: true });

  readonly #querySorts = computed(() => this.viewState().sorts);
  readonly #groupBy = computed(() => this.viewState().groupBy);
  /** 当前条件能不能交给服务端：单独派生，取数状态每来一份新快照都是新对象，直接依赖它会重取（US-551）。 */
  readonly #canLoad = computed(() => this.sourceState().canLoad);

  /** 内部查询表格：拖放被拒或落库失败时恢复行序 */
  private readonly queryTable = viewChild(QueryTableComponent);
  /** 「加载更多」与「重试」按钮：前者从页面移除时要交出焦点（US-551）。 */
  private readonly loadMoreButton = viewChild<ElementRef<HTMLElement>>('loadMoreButton');
  private readonly retryButton = viewChild<ElementRef<HTMLElement>>('retryButton');

  // ── Protected view bindings ───────────────────────────────────────────
  protected readonly Undo2 = Undo2;
  protected readonly Redo2 = Redo2;
  protected readonly Funnel = Funnel;
  protected readonly X = X;
  protected readonly Refresh = Refresh;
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
    const source = this.#columnSource();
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
    if (this.isRemote()) return () => this.fetchSource('loadMore');
    const list = this.#list();
    return this.#entityCls() ? () => list.loadMore() : undefined;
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

  /**
   * 固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤，如 ownerId = currentId）
   *
   * @remarks `dataSource` 带 `remote` 时不能给非空的固定条件，否则抛错：数据的固定范围由宿主写进自己的 `load`。
   */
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
   * 输入即算，不等失焦；没通过解析的输入（如 JSON 框里没写完的内容）也算。
   * 只在状态真正变化时输出：保存成功、取消与关闭对话框都回到 `false`；组件销毁时仍是 `true` 就补发一次 `false`
   * （在 `ngOnDestroy` 里发出，模板上的监听那时还在），宿主不会停在 `true`。
   * 宿主据此在离开页面前提示、在同步或切换前拦下，React / Vue 端对应 `onDirtyChange` 属性与 `dirty-change` 事件。
   */
  readonly dirtyChange = output<boolean>();

  /** 渲染新建表单中可编辑关联字段的扩展操作。 */
  readonly relationFieldAction = input<TemplateRef<RelationFieldActionContext>>();

  // ── Remote source (US-551) ────────────────────────────────────────────
  /** 由服务端查询和分页的数据源 */
  readonly remote = computed(() => this.#source()?.remote);
  readonly isRemote = computed(() => this.remote() !== undefined);
  /** 独立数据源的取数状态：错误说明、计数、「加载更多」与空态都从它取。 */
  readonly sourceState = computed(() =>
    deriveEntityListSourceState(this.#source(), this.filterQuery(), this.filteredCount(), this.modelI18n)
  );

  // ── Reactive state ────────────────────────────────────────────────────
  readonly filterQuery = this.#linkFilterToInputs();

  readonly $isFilterQuery = computed(() => this.filterQuery().rules.length > 0);

  readonly showFilterPopover = signal(false);

  readonly pendingQuery = this.#linkFilterToInputs();

  readonly pendingQueryValid = computed(() => this.#pendingValidation().valid);
  /** 「确定」不可用时按钮栏的说明：由校验结果现算，切换语言立即更新。 */
  readonly pendingHint = computed(() => describeInvalidRules(this.#pendingValidation(), this.modelI18n));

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
    if (this.#source()) return this.sourceState().loading;
    return this.#listSnapshot().loading && this.#instances().length === 0;
  });

  readonly isLoadingMore = computed(() =>
    this.#source() ? !!this.remote()?.loadingMore : this.#listSnapshot().loading && this.#instances().length > 0
  );

  readonly undoCount = computed(() =>
    this.#source() ? (this.#source()?.history?.undoCount ?? 0) : (this.#listSnapshot().history?.undoCount ?? 0)
  );
  readonly canUndo = computed(() => this.undoCount() > 0);
  readonly redoCount = computed(() =>
    this.#source() ? (this.#source()?.history?.redoCount ?? 0) : (this.#listSnapshot().history?.redoCount ?? 0)
  );
  readonly canRedo = computed(() => this.redoCount() > 0);
  /** 撤销按钮停用时的说明：栈停在子分支分叉点（US-315）；能撤销或不是这个原因时为 `null` */
  readonly undoHint = computed(() =>
    this.#source() || this.canUndo() ?
      null
    : describeHistoryBarrier('undo', this.#listSnapshot().history?.undoBarrier ?? null, this.modelI18n)
  );
  /** 重做按钮停用时的说明，同 {@link undoHint} */
  readonly redoHint = computed(() =>
    this.#source() || this.canRedo() ?
      null
    : describeHistoryBarrier('redo', this.#listSnapshot().history?.redoBarrier ?? null, this.modelI18n)
  );

  readonly queryBuilderFields = computed<FieldMetadata[]>(() => {
    const source = this.#source();
    if (source) return [...(source.filterFields ?? source.fields)];
    const cls = this.#entityCls();
    if (!cls) return [];
    return organizeFields(
      extractFieldsFromMetadata(localizeEntityMetadata(getEntityMetadata(cls), this.modelI18n), this.#modelInfoMap())
    );
  });

  /** 数据源明确给出了空的筛选字段：没有能查的，不出筛选入口（US-552） */
  readonly canFilter = computed(() => this.#source()?.filterFields?.length !== 0);
  readonly isFilterFlat = computed(() => !!this.#source()?.flatFilter);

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
  readonly rowDragEnabled = computed(() => this.#reorderLayout() && this.#listSnapshot().reorder?.canReorder === true);

  /** 选择模式下勾选的记录 id（列表控制器的选择，换查询或换实体时清空） */
  readonly selectedIds = computed(() => new Set(this.#listSnapshot().selectedIds));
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
    // 订阅当前的列表控制器：有订阅者它才订阅活查询；换了控制器或组件销毁时退订并释放旧的
    effect(onCleanup => {
      const list = this.#list();
      const unsubscribe = list.subscribe(() => this.#listVersion.update(version => version + 1));
      onCleanup(() => {
        unsubscribe();
        list.dispose();
      });
    });
    // 输入同步给控制器：查询、排序与分组变化时它按新条件重新订阅；能力上下文（授权快照、外部只读）变了就重读按行能力
    effect(() => this.#list().setQuery(this.filterQuery()));
    effect(() => this.#list().setSorts(this.#querySorts()));
    effect(() => this.#list().setGroupBy(this.#groupBy()));
    effect(() => this.#list().setCapabilityContext(this.#capabilityContext(), this.#capabilities()));

    // 条件交给服务端：只随条件与它能不能交出去重取，宿主发布新快照不触发（US-551）
    effect(() => {
      this.filterQuery();
      if (this.#canLoad()) untracked(() => this.fetchSource('load'));
    });

    // 「加载更多」从页面移除时焦点还在它上面，就交给「重试」或表格（US-551）；
    // 组件的 effect 先于模板更新执行，这时按钮还在页面上；服务端渲染也执行 effect，那里没有焦点可交
    effect(() => {
      const { loadMore, loadMoreFallback } = this.sourceState();
      const button = untracked(this.loadMoreButton)?.nativeElement;
      if (loadMore !== 'hidden' || !this.isBrowser || !button || document.activeElement !== button) return;
      const handOver = (): void => {
        if (loadMoreFallback === 'retry') this.retryButton()?.nativeElement.focus();
        else this.queryTable()?.restoreRowFocus({ current: true });
      };
      afterNextRender(handOver, { injector: this.#injector });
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
      this.#localDraftItems.set([]);
      this.#pendingValidation.set({ valid: true });
      this.showFilterPopover.set(false);
      this.reorderError.set(null);
      this.deleteError.set(null);
      this.#deleteConfirmRecord.set(null);
      this.#m2mDialogRef?.close();
      this.#m2mDialogRef = null;
    });

    // 弹层开着时筛选入口没了：一起收回打开状态，字段再出现时不自己弹开（US-552）
    effect(() => {
      if (!this.canFilter()) this.showFilterPopover.set(false);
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
    this.#pendingValidation.set(result);
  }

  onCellChanged(event: CellChangeEvent): void {
    if (!event.field || event.field === 'actions') return;
    if (event.field === '__selected') {
      const id = event.record['id'] as string;
      const list = this.#list();
      const current = list.snapshot.selectedIds.filter(item => item !== id);
      list.select(event.value ? [...current, id] : current);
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
    void this.#list().undo();
  }

  redo(): void {
    if (this.#source()) return this.#source()?.history?.redo();
    void this.#list().redo();
  }

  async onIconClicked(event: { name: string; record: EntityTableRecord }): Promise<void> {
    if (event.name === 'view-action') {
      this.viewEntity.emit(event.record);
      const source = this.#source();
      if (!source) return this.#openViewDialog(event.record);
      if (await viewSourceRow(source, String(event.record['id']))) this.queryTable()?.restoreRowFocus();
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
      this.#unlinkDraft(draftInst);
      this.#localDraftItems.update(items => items.filter(i => i.id !== id));
      this.#afterRowRemoved();
      return;
    }
    const source = this.#source();
    try {
      if (source) {
        if (!source.remove || !source.canDelete?.(id)) return;
        await source.remove(id);
      } else {
        if (!this.#instances().some(i => i.id === id)) return;
        await this.#list().remove([id]);
      }
      this.#afterRowRemoved();
    } catch (e) {
      // 确认弹层已关：存储层拒绝的原因（如仍被引用时外键 RESTRICT）留在列表上
      this.deleteError.set(errorMessage(deleteFailure(e)));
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
        this.#refreshList();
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
          .then(() => this.#refreshList())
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
   * 单行拖放：允许时按界面上的邻居经列表控制器落库重排，不允许或失败时把表格恢复原顺序（US-028）。
   * 是否允许读控制器此刻的快照：同一同步段里刚排入的编辑、刚开始的重排都已反映在里面。
   */
  onRowMoved(move: RowMoveEvent): void {
    const list = this.#list();
    void commitRowMove(move, {
      enabled: this.#reorderLayout() && list.snapshot.reorder?.canReorder === true,
      reorder: next => list.reorder(next),
      restore: () => this.queryTable()?.restoreRecords(),
      // 重排进行中由控制器记着（快照的 reorder.pending），这里无需另存
      setPending: () => undefined,
      setError: error => this.reorderError.set(error === null ? null : errorMessage(error))
    });
  }

  /** 独立数据源的刷新、续取与重试：按最新的数据源快照和已应用的条件发出。 */
  fetchSource(command: 'load' | 'loadMore' | 'retry'): void {
    const source = this.#source();
    if (source) this.#sourceFetcher[command](source, this.filterQuery());
  }

  /** 应用列表视图配置；排序与分组随之同步给列表控制器。 */
  onViewSettingsChange(value: ListViewState): void {
    this.viewState.set(value);
  }

  /** 列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。 */
  onSortClicked(event: { field: unknown; order: unknown }): void {
    const field = normalizeSortField(event.field);
    if (!field) return;
    const order = normalizeSortOrder(event.order);
    this.viewState.update(current => ({ ...current, sorts: order === 'normal' ? [] : [{ field, sort: order }] }));
  }

  // ── Private helpers ───────────────────────────────────────────────────

  /**
   * 随实体与初始条件更新的筛选条件：换实体时重新载入当前的初始条件，没有就清空（US-551）；
   * 实体没变而初始条件没有或格式非法时，保留现有条件。
   * @remarks 由输入派生而不是在 effect 里写：换实体时新列表第一次查询用的就是新条件。
   */
  #linkFilterToInputs(): WritableSignal<FilterQuery> {
    return linkedSignal<{ key: string; raw: string | undefined }, FilterQuery>({
      source: () => ({ key: this.#entityKey(), raw: this.initialFilter() }),
      computation: ({ key, raw }, previous) =>
        parseInitialFilter(raw) ?? (previous?.source.key === key ? previous.value : { ...EMPTY_FILTER })
    });
  }

  /** 按实体仓库装配列表控制器；初始输入取当下的值，之后由 effect 同步 */
  #createList({ cls, fixedQuery }: ListIdentity): RepositoryListController {
    return createRepositoryListController({
      rx: this.#rx,
      entity: cls,
      fixedQuery,
      history: this.#vHistory,
      query: this.filterQuery(),
      sorts: this.#querySorts(),
      groupBy: this.#groupBy(),
      capabilityContext: this.#capabilityContext(),
      capabilities: this.#capabilities(),
      onUpdateError: error => this.#errorHandler.handleError(error)
    });
  }

  /** 写入后重新订阅当前列表的活查询；失败原因已进快照的 `error`，这里不再上抛 */
  #refreshList(): void {
    this.#list()
      .refresh()
      .catch(() => undefined);
  }

  /** 关联候选：当前实体（自关联）读列表控制器的记录，其余读各自的活查询 */
  #candidateRecords(key: string, list: InfiniteScrollingList<EntityType>): readonly unknown[] {
    return key === this.#entityKey() && !this.#source() ? this.#instances() : list.value();
  }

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
        this.#refreshList();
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
      const relKey = `${relMeta.namespace}:${relMeta.name}`;
      const candidates = this.#candidateRecords(relKey, this.#getOrCreateList(relKey, relCls));
      const items = (candidates as Record<string, unknown>[]).map(inst => ({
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
      await this.#list().create(data);
      this.#refreshList();
    } catch (e) {
      this.#errorHandler.handleError(e);
    }
  }

  #getOrCreateList(key: string, cls: EntityType): InfiniteScrollingList<EntityType> {
    const cached = this.#scrollListMap.get(key);
    if (cached) return cached;
    // 关联候选不使用主表的筛选与排序（当前实体的记录在列表控制器里）
    const options = computed<FindByCursorOptions<EntityType>>(() => ({
      where: EMPTY_FILTER as never,
      orderBy: buildListViewOrderBy(
        createListViewState(),
        getEntityMetadata(cls)
      ) as FindByCursorOptions<EntityType>['orderBy']
    }));
    const list = untracked(() =>
      runInInjectionContext(this.#injector, () => new InfiniteScrollingList(this.#rx, cls, options))
    );
    this.#scrollListMap.set(key, list);
    return list;
  }

  /** 入队变更：已落库的行同一微任务里按行合并成一批落库（同一行多字段合入同一 UPDATE），排队期间不许拖放排序 */
  #enqueue(recordId: string, changes: Record<string, unknown>): void {
    const source = this.#source();
    if (source) {
      void updateSourceRows(source, [{ recordId, changes }]).catch(error => {
        this.deleteError.set(errorMessage(error));
        this.queryTable()?.restoreRecords();
      });
      return;
    }
    if (!this.#entityCls()) return;
    if (this.#instances().some(item => item.id === recordId)) {
      this.#list()
        .queueUpdate(recordId, changes)
        .catch(error => this.#errorHandler.handleError(error));
      return;
    }
    const draft = this.#localDraftItems().find(item => item.id === recordId);
    if (draft) this.#updateDraft(draft, changes);
  }

  /** 级联草稿还没落库：真正变化的字段直接写进草稿实体，再触发重渲染 */
  #updateDraft(draft: EntityInstance, changes: Record<string, unknown>): void {
    void applyEntityRowChanges([{ record: draft, changes }], async () => {
      this.#localDraftItems.update(items => (items.includes(draft) ? [...items] : items));
    });
  }

  /**
   * 移除草稿行时一并解除它与父实体的关系：加进来时已经登记到关系上，只从列表里去掉的话，保存父实体仍会把它写进库。
   * 只断开关系，不删记录——多对多选进来的是已有的记录。
   */
  #unlinkDraft(draft: EntityInstance): void {
    const relation = this.draftParentEntity()?.[this.parentRelationName() + '$'] as
      { remove(child: EntityInstance): void } | undefined;
    if (relation && typeof relation.remove === 'function') relation.remove(draft);
  }
}
