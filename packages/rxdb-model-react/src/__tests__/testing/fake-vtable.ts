/**
 * @fileoverview `@visactor/vtable` 的测试替身模块（vi.mock 工厂目标）。
 *
 * 真实 VTable 依赖 canvas 测量与浏览器渲染，happy-dom 里无法运行；
 * 组件真实 spec 只关心「表格引擎事件 → 组件 output」的桥接与列表渲染本身，
 * 因此打桩整个引擎：`FakeListTable` 只保留组件与 rxdb-model 表格助手调用到的
 * 方法面（on / setRecords / getRecordByCell / updateTheme / release …），
 * 事件由测试经 {@link FakeListTable.emit} 按真实事件名驱动。
 *
 * 组件自身代码（事件绑定、剪贴板编排、列定义解析、output 桥接）全部走真实现。
 *
 * @internal 仅测试使用，不随库发布。
 */
import { vi } from 'vitest';

/** 单行记录。 */
type RecordRow = Record<string, unknown>;

/** 列定义（取组件传入的原始结构）。 */
type Column = Record<string, unknown>;

/** VTable 事件处理器。 */
type Handler = (...args: never[]) => void;

/** 最近一次构造的表格实例（React 测试无法直接拿组件内部实例，经此全局句柄驱动事件）。 */
let lastInstance: FakeListTable | null = null;

/** 取最近构造的 {@link FakeListTable} 实例。 */
export const getLastListTable = (): FakeListTable => {
  if (!lastInstance) throw new Error('No FakeListTable has been created yet');
  return lastInstance;
};

/** 尚未 release 的表格实例（一个页面同时渲染多张表时，按容器定位用）。 */
const liveInstances = new Set<FakeListTable>();

/** 取渲染在 `root` 之内、尚未 release 的 {@link FakeListTable} 实例。 */
export const getListTablesIn = (root: Element): FakeListTable[] =>
  [...liveInstances].filter(table => root.contains(table.container));

/**
 * 打桩版 ListTable。
 *
 * @remarks 行索引与真实 VTable 一致：row 0 是表头，数据行从 1 开始；
 * `rowSeriesNumber` 列占 col 0，数据列从 1 开始（与 `ROW_SERIES_COL_OFFSET` 对应）。
 */
export class FakeListTable {
  readonly #handlers = new Map<string, Handler[]>();
  #records: RecordRow[] = [];
  #columns: Column[] = [];
  #released = false;
  /** 测试可写：`getSelectedCellInfos()` 的返回值（剪贴板/删除路径读它）。 */
  selectedCellInfos: Record<string, unknown>[][] = [];
  /** 最近一次 updateTheme 收到的主题。 */
  lastTheme: unknown = undefined;
  /** setRecords 被调用的次数（断言重渲染用）。 */
  setRecordsCalls = 0;
  /** renderWithRecreateCells 被调用的次数（行拖动手柄开关时重建单元格）。 */
  recreateCellsCalls = 0;
  /** 最近一次 updateSortState 记下的列头排序状态（`undefined` 表示从未调用）。 */
  sortState: { field: string; order: string } | null | undefined = undefined;

  /** 表头行数（数据行从这一行之后开始）。 */
  readonly columnHeaderLevelCount = 1;
  /** scrollToCell 依次滚到过的行（行级键盘入口断言用）。 */
  readonly scrolledRows: number[] = [];

  get colCount(): number {
    return this.#columns.length + 1;
  }

  get rowCount(): number {
    return this.#records.length + 1;
  }

  get isReleased(): boolean {
    return this.#released;
  }

  /** 当前记录（测试按行数据定位 row/col 索引用）。 */
  get records(): RecordRow[] {
    return this.#records;
  }

  /** 当前列定义（测试取单元格回调用：图标、编辑器）。 */
  get columns(): Column[] {
    return this.#columns;
  }

  constructor(
    readonly container: HTMLElement,
    readonly options: Record<string, unknown>
  ) {
    this.#records = (options['records'] as RecordRow[]) ?? [];
    this.#columns = (options['columns'] as Column[]) ?? [];
    // 有意为之：测试句柄的全局单例登记（非 this 别名）
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    lastInstance = this;
    liveInstances.add(this);
  }

  /** 注册事件监听（真实 VTable 同签名）。 */
  on(type: string, handler: Handler): void {
    const list = this.#handlers.get(type) ?? [];
    list.push(handler);
    this.#handlers.set(type, list);
  }

  /** 测试驱动：以真实事件名触发已注册的监听器。 */
  emit(type: string, args: Record<string, unknown>): void {
    for (const handler of this.#handlers.get(type) ?? []) {
      handler(args as never);
    }
  }

  /** 测试驱动：照真实 VTable 行拖放——对交进来的数组原地换位，再派发 change_header_position。 */
  dragRow(sourceRow: number, targetRow: number): void {
    const [moved] = this.#records.splice(sourceRow - 1, 1);
    this.#records.splice(targetRow - 1, 0, moved);
    this.emit('change_header_position', {
      source: { col: 0, row: sourceRow },
      target: { col: 0, row: targetRow },
      movingColumnOrRow: 'row'
    });
  }

  renderWithRecreateCells(): void {
    this.recreateCellsCalls += 1;
  }

  updateSortState(sortState: { field: string; order: string } | null, executeSort?: boolean): void {
    // 组件只同步图标，不允许让 VTable 在客户端重排
    if (executeSort !== false) throw new Error('updateSortState 必须以 executeSort = false 调用');
    this.sortState = sortState;
  }

  getRecordByCell(col: number, row: number): RecordRow | undefined {
    void col;
    return this.#records[row - 1];
  }

  setRecords(records: RecordRow[]): void {
    this.#records = records;
    this.setRecordsCalls += 1;
  }

  updateColumns(columns: Column[]): void {
    this.#columns = columns;
  }

  /** 文字测量替身；真实字体宽度由浏览器回归验证。 */
  measureText(text: string, font: { fontSize: number }): { width: number } {
    return { width: text.length * font.fontSize };
  }

  /** 读取列头字段；第 0 列是行号列，没有业务字段。 */
  getHeaderField(col: number, _row: number): unknown {
    return this.#columns[col - 1]?.['field'];
  }

  getColWidth(col: number): number {
    return (this.#columns[col - 1]?.['width'] as number | undefined) ?? 120;
  }

  setColWidth(col: number, width: number): void {
    const column = this.#columns[col - 1];
    if (column) column['width'] = width;
  }

  scrollToCell(cell: { col?: number; row?: number }): void {
    if (cell.row !== undefined) this.scrolledRows.push(cell.row);
  }

  /** 行在视口里的位置：按固定行高 40 摆放。 */
  getCellRelativeRect(_col: number, row: number): { top: number; height: number } {
    void _col;
    return { top: row * 40, height: 40 };
  }

  getRowHeight(_row: number): number {
    void _row;
    return 40;
  }

  updateTheme(theme: unknown): void {
    this.lastTheme = theme;
  }

  resize(): void {
    // 打桩：无实际布局
  }

  release(): void {
    this.#released = true;
    liveInstances.delete(this);
  }

  /** 当前选中单元格（keydown 删除路径读它；测试经 selectedCellInfos 字段配置）。 */
  getSelectedCellInfos(): Record<string, unknown>[][] {
    return this.selectedCellInfos;
  }

  getCellInfo(col: number, row: number): Record<string, unknown> {
    const column = this.#columns[col - 1];
    const record = this.#records[row - 1];
    const field = typeof column?.['field'] === 'string' ? (column['field'] as string) : '';
    return {
      value: (record?.[field] ?? '') as unknown,
      cellType: column?.['cellType'] ?? 'text',
      field
    };
  }

  getCellRect(_col: number, _row: number): { x: number; y: number; width: number; height: number } {
    void _col;
    void _row;
    return { x: 0, y: 0, width: 100, height: 32 };
  }

  getElement(): HTMLElement {
    return this.container;
  }

  setCellSwitchState(_col: number, _row: number, _checked: boolean): void {
    void _col;
    void _row;
    void _checked;
    // 打桩：视觉状态无需真实更新
  }

  changeCellValue(_col: number, _row: number, _value: unknown): void {
    void _col;
    void _row;
    void _value;
    // 打桩：回写路径由组件 output 断言
  }
}

/**
 * `@visactor/vtable` 的替身模块面。
 *
 * @remarks `register.editor` 与 `themes.DEFAULT.extends` 是 rxdb-model
 * `createListTable` / `createTheme` 运行时用到的两个静态入口。
 */
export const register: { editor: (name: string, editor: unknown) => void } = { editor: vi.fn() };

/** 主题链：`createTheme` 调用 `VTable.themes.DEFAULT.extends`，替身原样透传。 */
export const themes = { DEFAULT: { extends: (theme: unknown): unknown => ({ ...(theme as object) }) } };

export { FakeListTable as ListTable };
