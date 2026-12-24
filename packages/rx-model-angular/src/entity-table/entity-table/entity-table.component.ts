import type {
  BatchChangeItem,
  CellChangeEvent,
  EntityTableHandle,
  EntityTableRecord,
  HeaderPositionChange,
  PendingWrite,
  RestoreRowFocusOptions,
  RowMoveEvent
} from '@aiao/rx-model';
import {
  CellTooltipManager,
  EntityRowNavigator,
  ROW_SERIES_COL_OFFSET,
  TableClipboardManager,
  collectDeleteWrites,
  collectReorderedIds,
  completeTableEdit,
  createEntityRowNavigator,
  createListTable,
  createTheme,
  getCSSVariables,
  handleTableKeydown,
  isDocumentDarkMode,
  isReadonly,
  observeDocumentTheme,
  patchDragIconForReadonlyRows,
  readRowMove,
  restoreTableRecords,
  setCellSwitchState,
  setRowDragEnabled,
  syncHeaderSortIcon,
  updateTableRecords,
  changeCellValue as vtChangeCellValue
} from '@aiao/rx-model';
import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  PLATFORM_ID,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { Toast, ToastRegion, ToastTitle, createToaster } from '@ui-sdk/angular/toast';
import type { ListTableConstructorOptions } from '@visactor/vtable';
import * as VTable from '@visactor/vtable';
import { useModelI18n } from '../../i18n';
import { ENTITY_TABLE_CONFIG } from '../config';

/**
 * 通用实体数据表格组件
 *
 * 基于 VTable 提供高性能表格渲染，支持：
 * - 单元格编辑（文本、开关、复选框、下拉）
 * - 剪贴板操作（Ctrl+C/V，TSV 格式）
 * - 拖拽排序
 * - 键盘导航（Enter 切换开关，Delete 清空单元格）
 * - 行级键盘入口（画布之外的无障碍行：逐行定位、Enter 查看、删除按钮，US-546）
 * - 主题系统（daisyUI CSS 变量）
 * - 校验错误 tooltip
 */
@Component({
  selector: 'rx-entity-table',
  imports: [Toast, ToastRegion, ToastTitle],
  templateUrl: './entity-table.component.html',
  styleUrl: './entity-table.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
/**
 * VTable 表格宿主组件：负责表格实例生命周期、事件桥接、暗色主题探测与销毁释放；
 * 全部表格基础设施（列构建、编辑器、剪贴板、键盘、主题）来自 @aiao/rx-model。
 * 组件实例即三端共用的命令面 {@link EntityTableHandle}。
 */
export class EntityTableComponent implements OnDestroy, EntityTableHandle {
  readonly #modelBinding = useModelI18n();

  readonly #platformId = inject(PLATFORM_ID);
  readonly #config = inject(ENTITY_TABLE_CONFIG, { optional: true });
  #tableInstance: VTable.ListTable | null = null;
  #destroyed = false;
  #tableReady = signal(false);
  #prevColumns: ListTableConstructorOptions['columns'] | null = null;
  #prevRecords: EntityTableRecord[] | null = null;
  /** 最近一次交给表格的行顺序副本：VTable 拖放会原地改写传入数组 */
  #committedRecords: EntityTableRecord[] = [];
  #selectedCell: { col: number; row: number } | null = null;
  #containerKeydownHandler: ((e: KeyboardEvent) => void) | null = null;
  #resizeObserver: ResizeObserver | null = null;
  readonly #cellTooltip = signal<{ x: number; y: number; content: string } | null>(null);
  readonly #headerHeight = signal(40);
  readonly #clipboard = new TableClipboardManager();
  readonly #tooltip = new CellTooltipManager();
  readonly #detectedDarkMode = signal(false);
  #stopObservingTheme: (() => void) | null = null;
  #container: HTMLElement | null = null;
  #rowNavigator: EntityRowNavigator | null = null;
  protected readonly readonlyEditToast = createToaster({ duration: 3000 });

  readonly tableContainer = viewChild<ElementRef<HTMLDivElement>>('tableContainer');
  /** 行级键盘入口的宿主：在画布挂载容器之外，键盘事件不进画布的 keydown 处理（US-546）。 */
  readonly rowNavHost = viewChild<ElementRef<HTMLDivElement>>('rowNavHost');

  // ── 输入 ──────────────────────────────────────────────────────────
  readonly records = input.required<EntityTableRecord[]>();
  readonly columns = input.required<ListTableConstructorOptions['columns']>();
  readonly isDarkMode = input<boolean | undefined>(undefined);
  readonly idField = input('id');
  readonly nonClearableFields = input<ReadonlySet<string>>(new Set());
  readonly tableOptions = input<Partial<ListTableConstructorOptions>>();
  readonly cellErrorDetector = input<(record: EntityTableRecord, field: string) => string | null>();
  readonly loading = input(false);
  /** 业务层回调判断单元格是否可清空（返回 false 跳过），替代领域特定的硬编码逻辑 */
  readonly cellClearable = input<(record: Record<string, unknown>, field: string) => boolean>();
  /** 触底时加载更多数据的回调，由表格内部在滚动到底部时调用 */
  readonly loadMore = input<() => void>();
  /** 加载更多中状态（已有数据，底部小 spinner，不拦截滚动） */
  readonly loadingMore = input(false);
  /** 是否显示行拖动手柄，缺省 `true`；运行时切换即时生效（建表需开启 `rowSeriesNumber.dragOrder`） */
  readonly rowDragEnabled = input(true);

  // ── 输出 ──────────────────────────────────────────────────────────
  readonly cellChanged = output<CellChangeEvent>();
  /** 行删除（delete-action 图标，或行级键盘入口的删除按钮）。 */
  readonly rowDeleted = output<EntityTableRecord>();
  /** 非删除类图标点击（行级键盘入口的 Enter 与查看按钮交出 `view-action`）。 */
  readonly iconClicked = output<{ name: string; record: EntityTableRecord }>();
  readonly batchUpdated = output<BatchChangeItem[]>();
  readonly rowReordered = output<string[]>();
  /** 单行拖放：被拖行与落点前后邻居（US-028） */
  readonly rowMoved = output<RowMoveEvent>();
  readonly scrollNearBottom = output<void>();
  /** 列头排序点击；业务层接管查询排序，表格不执行客户端排序 */
  readonly sortClicked = output<{ field: unknown; order: unknown }>();

  readonly cellTooltip = this.#cellTooltip;
  readonly headerHeight = this.#headerHeight;

  get tableInstance(): VTable.ListTable | null {
    return this.#tableInstance;
  }

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    if (isPlatformBrowser(this.#platformId)) {
      this.#syncDetectedDarkMode();
      this.#observeThemeChanges();

      afterNextRender(() => {
        if (this.#destroyed) return;
        const el = this.tableContainer()?.nativeElement;
        if (el && !this.#tableInstance && this.columns()?.length) {
          this.#initTable(el);
          this.#prevColumns = this.columns();
          this.#tableReady.set(true);
          // 无障碍：VTable 焦点控制输入没有语义标签（axe label 违规）
          el.querySelector<HTMLInputElement>('.table-focus-control')?.setAttribute(
            'aria-label',
            this.t('text.b02941cb88')
          );
        }
      });

      effect(() => {
        const records = this.records();
        const columns = this.columns();
        const ready = untracked(() => this.#tableReady());
        if (!this.#tableInstance) {
          if (!ready && columns?.length) {
            const el = this.tableContainer()?.nativeElement;
            if (el) {
              this.#initTable(el);
              this.#prevColumns = columns;
              this.#tableReady.set(true);
            }
          }
          return;
        }
        this.#rowNavigator?.update(records, columns as Record<string, unknown>[]);
        const columnsChanged = columns !== this.#prevColumns;
        if (columnsChanged) {
          const tableOptions = untracked(() => this.tableOptions());
          updateTableRecords(this.#tableInstance, records, this.#prevColumns ?? columns, columns, tableOptions);
          this.#prevColumns = columns;
          this.#prevRecords = records;
          this.#committedRecords = [...records];
        } else if (records !== this.#prevRecords) {
          this.#tableInstance.setRecords(records);
          this.#prevRecords = records;
          this.#committedRecords = [...records];
        }
      });

      // 行拖动手柄开关（VTable 只在建表时读 dragOrder，运行时经补丁过的 getIcons 收起）
      effect(() => {
        const enabled = this.rowDragEnabled();
        if (this.#tableReady() && this.#tableInstance) setRowDragEnabled(this.#tableInstance, enabled);
      });

      effect(() => {
        this.isDarkMode();
        this.#detectedDarkMode();
        this.redrawTheme();
      });
    }
  }
  /**
   * 从业务层回滚单元格值（校验失败时恢复原值）。
   * 避免外部直接访问 tableInstance。
   */
  changeCellValue(col: number, row: number, value: unknown): void {
    if (this.#tableInstance) vtChangeCellValue(this.#tableInstance, col, row, value);
  }

  redrawTheme(): void {
    if (this.#tableInstance) {
      this.#tableInstance.updateTheme(createTheme(this.#resolvedDarkMode(), getCSSVariables()));
    }
  }

  /** 把行恢复成最近一次交给表格的顺序（拖放被拒或落库失败时调用）。 */
  restoreRecords(): void {
    if (this.#tableInstance && this.#prevRecords) {
      restoreTableRecords(this.#tableInstance, this.#prevRecords, this.#committedRecords);
    }
  }

  /**
   * 关闭由行级键盘入口打开的详情或删除确认之后，把焦点放回原来那一行（按记录标识）。
   *
   * @param options 回位选项；`removed: true` 表示这条记录已确认删除，焦点落到相邻行
   */
  restoreRowFocus(options?: RestoreRowFocusOptions): void {
    this.#rowNavigator?.restoreFocus(options);
  }

  ngOnDestroy(): void {
    this.#destroyed = true;
    this.readonlyEditToast.dismiss();
    this.#tooltip.cleanup();
    this.#stopObservingTheme?.();
    this.#stopObservingTheme = null;
    if (this.#containerKeydownHandler) {
      this.#container?.removeEventListener('keydown', this.#containerKeydownHandler);
      this.#containerKeydownHandler = null;
    }
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    this.#rowNavigator?.destroy();
    this.#rowNavigator = null;
    if (this.#tableInstance) {
      completeTableEdit(this.#tableInstance);
      this.#tableInstance.release();
    }
    this.#tableInstance = null;
    this.#container = null;
    this.#tableReady.set(false);
  }

  #initTable(container: HTMLElement): void {
    const records = this.records();
    const table = createListTable(
      container,
      records,
      this.columns(),
      this.#resolvedDarkMode(),
      this.tableOptions(),
      this.modelI18n,
      message => this.readonlyEditToast.info(message, { id: 'readonly-edit' })
    );
    this.#tableInstance = table;
    this.#prevRecords = records;
    this.#committedRecords = [...records];
    this.#container = container;
    const h = table.getRowHeight(0);
    if (h > 0) this.#headerHeight.set(h);

    this.#resizeObserver = new ResizeObserver(() => table.resize());
    this.#resizeObserver.observe(container);
    table.updateTheme(createTheme(this.#resolvedDarkMode(), getCSSVariables()));
    patchDragIconForReadonlyRows(table);
    setRowDragEnabled(
      table,
      untracked(() => this.rowDragEnabled())
    );
    this.#bindTableEvents(table, container);
  }

  #resolvedDarkMode(): boolean {
    return this.isDarkMode() ?? this.#detectedDarkMode();
  }

  #syncDetectedDarkMode(): void {
    this.#detectedDarkMode.set(isDocumentDarkMode());
  }

  /** data-theme / 内联样式 / 系统明暗任一变化都重绘（不只在明暗翻转时） */
  #observeThemeChanges(): void {
    this.#stopObservingTheme = observeDocumentTheme(() => {
      this.#syncDetectedDarkMode();
      this.redrawTheme();
    });
  }

  #bindTableEvents(table: VTable.ListTable, container: HTMLElement): void {
    table.on('change_cell_value', (args: { col: number; row: number; changedValue: string | number }) => {
      this.#handleCellChange(args.col, args.row, args.changedValue);
    });
    table.on('switch_state_change', (args: { col: number; row: number; checked: boolean }) => {
      this.#handleCellChange(args.col, args.row, args.checked);
    });
    table.on('checkbox_state_change', (args: { col: number; row: number; checked: boolean }) => {
      this.#handleCellChange(args.col, args.row, args.checked);
    });
    table.on('icon_click', (args: { name: string; col: number; row: number }) => {
      completeTableEdit(table);
      const record = table.getRecordByCell(args.col, args.row) as EntityTableRecord | undefined;
      if (record) this.#dispatchIcon(args.name, record);
    });
    this.#rowNavigator = createEntityRowNavigator({
      host: this.rowNavHost()!.nativeElement,
      table,
      idField: this.idField(),
      i18n: this.modelI18n,
      onAction: (name, record) => this.#dispatchIcon(name, record),
      loadMore: () => this.#requestMore()
    });
    this.#rowNavigator.update(this.records(), this.columns() as Record<string, unknown>[]);
    table.on('mouseenter_cell', (args: { col: number; row: number }) => this.#showCellError(args.col, args.row));
    table.on('mouseleave_cell', () => this.#tooltip.hide(v => this.#cellTooltip.set(v)));
    table.on('selected_cell', (args: { col: number; row: number }) => {
      this.#selectedCell = { col: args.col, row: args.row };
    });
    table.on('change_header_position', (args: HeaderPositionChange) => {
      const ids = collectReorderedIds(table, this.idField());
      if (ids.length > 0) this.rowReordered.emit(ids);
      const move = readRowMove(table, this.idField(), args);
      if (move) this.rowMoved.emit(move);
    });
    // 返回 false 阻止 VTable executeSort，由业务层 cursor orderBy 重查；排序图标另行同步
    table.on('sort_click', (args: { field: unknown; order: unknown }) => {
      this.sortClicked.emit({ field: args.field, order: args.order });
      syncHeaderSortIcon(table, args);
      return false;
    });
    table.on('scroll', (args: { scrollDirection: string; scrollRatioY?: number; dy?: number }) => {
      if (
        args.scrollDirection === 'vertical' &&
        (args.dy ?? 0) > 0 &&
        (args.scrollRatioY ?? 0) > 0.9 &&
        !this.loadingMore()
      ) {
        this.#requestMore();
      }
    });

    this.#containerKeydownHandler = (e: KeyboardEvent) =>
      handleTableKeydown(
        {
          getTable: () => this.#tableInstance,
          getSelectedCell: () => this.#selectedCell,
          getColDef: col => this.#getColDef(col) as { cellType?: string; field?: string },
          onCopy: () => void this.#clipboard.copy(table, this.columns() as Record<string, unknown>[]),
          onPaste: () => void this.#pasteFromClipboard(),
          onDelete: () => this.#deleteSelectedCells(),
          onCellChange: (col, row, val) => this.#handleCellChange(col, row, val)
        },
        e
      );
    container.addEventListener('keydown', this.#containerKeydownHandler);
  }

  /** 行内操作分发：画布图标点击与行级键盘入口走同一条路径。 */
  #dispatchIcon(name: string, record: EntityTableRecord): void {
    if (name === 'delete-action') this.rowDeleted.emit(record);
    else this.iconClicked.emit({ name, record });
  }

  /** 请求下一批：优先 loadMore，未提供时输出 scrollNearBottom。 */
  #requestMore(): void {
    const fn = this.loadMore();
    if (fn) fn();
    else this.scrollNearBottom.emit();
  }

  #getColDef(col: number): Record<string, unknown> | undefined {
    return (this.columns() as Record<string, unknown>[])?.[col - ROW_SERIES_COL_OFFSET];
  }

  #handleCellChange(col: number, row: number, changedValue: unknown): void {
    const record = this.#tableInstance?.getRecordByCell(col, row) as EntityTableRecord | undefined;
    const fieldName = (this.#getColDef(col) as { field?: string })?.field;
    // 这里只判行级只读：列级只读的鼠标编辑由 VTable 按列的 editor / disable 拦住（与列级只读标记同一判定），
    // 键盘切换在 handleTableKeydown 里已按列判过，不可写列的变更到不了这里
    if (!record || !fieldName || (isReadonly(record) && fieldName !== '__selected')) return;
    this.cellChanged.emit({ col, row, field: fieldName, value: changedValue, record });
  }

  #showCellError(col: number, row: number): void {
    const table = this.#tableInstance;
    if (!table) return;
    const detector = this.cellErrorDetector();
    if (!detector) return;
    const record = table.getRecordByCell(col, row) as EntityTableRecord | undefined;
    if (!record) return;
    const field = (this.#getColDef(col) as { field?: string })?.field;
    if (!field) return;
    const content = detector(record, field);
    if (!content) return;
    this.#tooltip.showError(table, col, row, content, v => this.#cellTooltip.set(v), this.#config?.tooltipDelay);
  }

  /** 将 PendingWrite[] 按 idField 归并为 BatchChangeItem[] */
  #groupWrites(writes: PendingWrite[]): BatchChangeItem[] {
    const map = new Map<string, Record<string, unknown>>();
    for (const w of writes) {
      const id = String((w.record as Record<string, unknown>)[this.idField()]);
      if (!map.has(id)) map.set(id, {});
      map.get(id)![w.field] = w.value;
    }
    return [...map.entries()].map(([recordId, changes]) => ({ recordId, changes }));
  }

  async #pasteFromClipboard(): Promise<void> {
    if (!this.#tableInstance) return;
    const writes = await this.#clipboard.paste(this.#tableInstance, this.columns() as Record<string, unknown>[]);
    if (writes.length > 0) {
      for (const w of writes) {
        if (typeof w.value === 'boolean') {
          setCellSwitchState(this.#tableInstance, w.col, w.row, w.value);
        }
      }
      this.batchUpdated.emit(this.#groupWrites(writes));
    }
  }

  #deleteSelectedCells(): void {
    const table = this.#tableInstance;
    if (!table) return;
    const columns = this.columns() as { field?: string; cellType?: string | ((...a: unknown[]) => string) }[];
    const { writes, boolCells } = collectDeleteWrites(table, columns, this.nonClearableFields(), this.cellClearable());
    for (const bc of boolCells) setCellSwitchState(table, bc.col, bc.row, false);
    if (writes.length > 0) this.batchUpdated.emit(this.#groupWrites(writes));
  }
}
