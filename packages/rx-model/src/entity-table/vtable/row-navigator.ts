/**
 * @fileoverview 行级键盘入口（US-546）：在画布之外叠一层与表格行同步的无障碍 DOM。
 *
 * 画布里的行与「查看」「删除」图标只有指针点得到、读屏读不到。这一层只渲染当前行：
 * 一个 `role="row"` 的可聚焦元素（漫游 tabindex，Tab 只停一次，能离开列表），叠在画布对应行上显示焦点指示，
 * 行内操作是真实的按钮。行内操作与画布图标同一判定（{@link getRowActions}），触发时交出同一个图标名，
 * 绑定层走与 `icon_click` 同一条分发路径。焦点回位按记录标识，不按行号。
 */
import type * as VTable from '@visactor/vtable';
import { getRowDecoration } from '../../entity-list/row-decoration.js';
import { modelText, type ModelI18n } from '../../i18n.js';
import { formatDateValue, getRowActions, type EntityRowAction } from '../columns/column-utils.js';
import type { EntityTableRecord } from '../interfaces.js';

/** 行内操作触发时交出的画布图标名（与指针点图标同名）。 */
export type EntityRowActionIcon = 'view-action' | 'delete-action';

/** {@link EntityRowNavigator.restoreFocus} 的选项。 */
export interface RestoreRowFocusOptions {
  /**
   * 这条记录已确认删除：等它从列表消失后把焦点落到相邻行（最后一行被删时落到上一行，列表变空时落到列表本身）；
   * 缺省时回到同一条记录所在的行，记录已不在列表里时回到列表本身。
   */
  readonly removed?: boolean;
  /**
   * 不管焦点从哪里来，都交给当前行（Tab 会停的那一行），一行都没有时交给列表本身；不滚动表格。
   * 列表外拿着焦点的按钮要从页面移除时用，缺省的回位只管从行上打开的对话框。
   */
  readonly current?: boolean;
}

/** {@link createEntityRowNavigator} 的选项。 */
export interface EntityRowNavigatorOptions {
  /** 承载这一层的宿主元素（放在表格挂载容器之外，键盘事件不进画布的 keydown 处理）。 */
  readonly host: HTMLElement;
  /** 表格实例：滚到当前行、取行的位置、监听画布滚动与图标点击。 */
  readonly table: VTable.ListTable;
  /** 主键字段名。 */
  readonly idField: string;
  /** 翻译运行时；缺省用内置中文目录。 */
  readonly i18n?: ModelI18n;
  /** 行内操作触发（键盘或按钮），交出画布图标名与行记录。 */
  onAction(icon: EntityRowActionIcon, record: EntityTableRecord): void;
  /** 移到已加载区域末尾再向下时请求下一批。 */
  loadMore?(): void;
}

/** 键盘触发行内操作时记下的那一行：关闭对话框后按它回位。 */
interface RowTarget {
  readonly id: unknown;
  readonly index: number;
}

/** 表格列定义（取原样结构读字段名、标题与格式化函数）。 */
type Column = Record<string, unknown>;

/** 不进行摘要的列：主键、时间戳、操作列与界面状态列。 */
const SUMMARY_SKIP_FIELDS = new Set(['id', 'createdAt', 'updatedAt', 'actions', '__selected']);

/** 行摘要读的主要字段数。 */
const SUMMARY_FIELD_COUNT = 3;

/** 行内操作 → 画布图标名。 */
const ACTION_ICONS: Record<EntityRowAction, EntityRowActionIcon> = { view: 'view-action', delete: 'delete-action' };

/** 行内操作按钮的可读名与文字词条。 */
const ACTION_TEXT: Record<EntityRowAction, { label: string; text: string }> = {
  view: { label: 'list.row.view', text: 'common.view' },
  delete: { label: 'list.row.delete', text: 'common.delete' }
};

/** 只给读屏、不占视觉的样式。 */
const VISUALLY_HIDDEN =
  'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0';

/** 当前行获得焦点时行内操作的显示位置（行右侧，盖在画布上）。 */
const ACTIONS_VISIBLE =
  'position:absolute;right:8px;top:50%;transform:translateY(-50%);display:flex;gap:4px;pointer-events:auto';

/** 当前行的焦点指示。 */
const FOCUS_RING = 'inset 0 0 0 2px var(--color-primary, #2563eb)';

let hintSequence = 0;

/** 单元格值的可读文本：优先用列的格式化函数，空值读作「未填写」。 */
function readCellText(record: EntityTableRecord, column: Column, i18n?: ModelI18n): string {
  const field = column['field'] as string;
  const format = column['fieldFormat'];
  const value = typeof format === 'function' ? (format as (r: EntityTableRecord) => unknown)(record) : record[field];
  if (value === undefined || value === null || value === '') return modelText('text.7f05190592', undefined, i18n);
  if (typeof value === 'boolean') return modelText(value ? 'common.yes' : 'common.no', undefined, i18n);
  if (value instanceof Date) return formatDateValue(value, i18n);
  if (Array.isArray(value)) return value.map(String).join(', ');
  return String(value);
}

/** 进入行摘要的列：有字符串字段名、不在跳过名单里、不是内部字段。 */
function isSummaryColumn(column: Column): boolean {
  const field = column['field'];
  return typeof field === 'string' && !SUMMARY_SKIP_FIELDS.has(field) && !field.startsWith('_');
}

/**
 * 一行给读屏的可读名：位置（第几行、共几行）、宿主给的行装饰的可读名（有时）与前三个主要字段的值。
 *
 * @param record 行记录
 * @param columns 表格列定义
 * @param index 行在已加载记录里的下标（从 0 开始）
 * @param total 已加载的行数
 * @param i18n 翻译运行时
 * @returns 本地化的行描述
 */
export function describeEntityRow(
  record: EntityTableRecord,
  columns: readonly Column[],
  index: number,
  total: number,
  i18n?: ModelI18n
): string {
  const fields = columns
    .filter(isSummaryColumn)
    .slice(0, SUMMARY_FIELD_COUNT)
    .map(column =>
      modelText(
        'list.row.field',
        { p0: String(column['title'] ?? column['field']), p1: readCellText(record, column, i18n) },
        i18n
      )
    );
  // 宿主给这一行的装饰（US-542）：可读名排在字段摘要之前
  const decoration = getRowDecoration(record)?.label;
  const parts = decoration ? [decoration, ...fields] : fields;
  const summary = parts.join(modelText('list.row.fieldSeparator', undefined, i18n));
  return modelText('list.row.label', { p0: index + 1, p1: total, p2: summary }, i18n);
}

/**
 * 行级键盘入口：只渲染当前行的无障碍 DOM，与表格记录同步。
 *
 * @remarks
 * 键位：上下方向键逐行移动（到已加载区域末尾再按下请求下一批，新行到达后移过去），Home / End 到首尾，
 * Enter 打开详情（与指针点「查看」图标同一动作），左右方向键在行与行内操作按钮之间移动，按钮上 Esc 回到行。
 * 不绑定画布已占用的键（Delete / Backspace 清除单元格、Enter / Space 切换布尔单元格只在画布焦点上生效），
 * 这一层也不在表格挂载容器里，画布的 keydown 处理收不到它的事件。
 */
export class EntityRowNavigator {
  readonly #options: EntityRowNavigatorOptions;
  readonly #root = document.createElement('div');
  readonly #grid = document.createElement('div');
  readonly #row = document.createElement('div');
  readonly #summary = document.createElement('div');
  readonly #actions = document.createElement('div');
  readonly #hint = document.createElement('span');
  readonly #unsubscribeI18n: () => void;
  #records: readonly EntityTableRecord[] = [];
  #columns: readonly Column[] = [];
  #activeId: unknown = undefined;
  #activeIndex = 0;
  #returnTarget: RowTarget | null = null;
  #pendingRemoval: RowTarget | null = null;
  #advanceFrom: number | null = null;
  /** 焦点进过这一层：之前当前行跟着第一行走，之后按记录标识记住位置。 */
  #visited = false;

  constructor(options: EntityRowNavigatorOptions) {
    this.#options = options;
    this.#buildDom();
    options.host.appendChild(this.#root);
    options.table.on('scroll', () => this.#position());
    // 指针点画布图标打开的对话框：关闭时不动焦点
    options.table.on('icon_click', () => {
      this.#returnTarget = null;
    });
    const subscription = options.i18n?.changes$?.subscribe(() => this.#render());
    this.#unsubscribeI18n = () => subscription?.unsubscribe();
  }

  /**
   * 同步表格记录与列定义（记录或列变化时调用）。
   *
   * @param records 当前交给表格的记录
   * @param columns 当前列定义
   */
  update(records: readonly EntityTableRecord[], columns: readonly Column[]): void {
    const advanceFrom = this.#advanceFrom;
    this.#advanceFrom = null;
    this.#records = records;
    this.#columns = columns;
    if (advanceFrom !== null && records.length > advanceFrom + 1) {
      this.#focusRow(advanceFrom + 1);
      return;
    }
    const pending = this.#pendingRemoval;
    if (pending && this.#indexOf(pending.id) < 0) {
      this.#focusAfterRemoval(pending.index);
      return;
    }
    this.#render();
  }

  /**
   * 关闭由键盘打开的详情或删除确认之后，把焦点放回原来那一行。
   *
   * @param options 回位选项
   *
   * @remarks 只对键盘触发的行内操作生效；指针点画布图标打开的对话框关闭时什么都不做。`current` 不受此限。
   */
  restoreFocus(options: RestoreRowFocusOptions = {}): void {
    if (options.current) {
      (this.#records.length > 0 ? this.#row : this.#root).focus({ preventScroll: true });
      return;
    }
    const target = this.#returnTarget;
    this.#returnTarget = null;
    if (!target) return;
    const index = this.#indexOf(target.id);
    if (options.removed && index >= 0) {
      this.#pendingRemoval = target;
      return;
    }
    if (options.removed) {
      this.#focusAfterRemoval(target.index);
      return;
    }
    if (index < 0) this.#root.focus();
    else this.#focusRow(index);
  }

  /** 移除整层 DOM 并退订语言变化。 */
  destroy(): void {
    this.#unsubscribeI18n();
    this.#root.remove();
  }

  #buildDom(): void {
    const hintId = `rx-row-nav-hint-${++hintSequence}`;
    this.#root.dataset['testid'] = 'entity-row-nav';
    this.#root.setAttribute('role', 'group');
    this.#root.tabIndex = -1;
    this.#root.style.cssText = 'position:absolute;inset:0;z-index:1;pointer-events:none;outline:none';
    this.#grid.setAttribute('role', 'grid');
    this.#row.setAttribute('role', 'row');
    this.#row.tabIndex = 0;
    this.#row.dataset['testid'] = 'entity-row';
    this.#row.setAttribute('aria-describedby', hintId);
    this.#row.style.cssText = 'position:absolute;left:0;right:0;outline:none';
    this.#summary.setAttribute('role', 'gridcell');
    this.#summary.style.cssText = VISUALLY_HIDDEN;
    this.#actions.style.cssText = VISUALLY_HIDDEN;
    this.#hint.id = hintId;
    this.#hint.style.cssText = VISUALLY_HIDDEN;
    this.#row.append(this.#summary, this.#actions);
    this.#grid.append(this.#row);
    this.#root.append(this.#grid, this.#hint);
    this.#root.addEventListener('keydown', this.#onKeydown);
    this.#root.addEventListener('focusin', () => {
      this.#visited = true;
      this.#setFocused(true);
    });
    this.#root.addEventListener('focusout', event => {
      if (!this.#root.contains(event.relatedTarget as Node | null)) this.#setFocused(false);
    });
  }

  #render(): void {
    const { i18n } = this.#options;
    const label = modelText('list.rows.label', undefined, i18n);
    this.#root.setAttribute('aria-label', label);
    this.#grid.setAttribute('aria-label', label);
    this.#hint.textContent = modelText('list.row.hint', undefined, i18n);
    const total = this.#records.length;
    this.#grid.toggleAttribute('hidden', total === 0);
    this.#grid.setAttribute('aria-rowcount', String(total));
    if (total === 0) return;
    const found = this.#visited ? this.#indexOf(this.#activeId) : 0;
    const index = found >= 0 ? found : Math.min(this.#activeIndex, total - 1);
    const record = this.#records[index]!;
    this.#activeIndex = index;
    this.#activeId = record[this.#options.idField];
    const description = describeEntityRow(record, this.#columns, index, total, i18n);
    this.#row.dataset['recordId'] = String(this.#activeId);
    this.#row.setAttribute('aria-rowindex', String(index + 1));
    this.#row.setAttribute('aria-label', description);
    this.#summary.textContent = description;
    this.#renderActions(record, index);
    this.#position();
  }

  #renderActions(record: EntityTableRecord, index: number): void {
    const { i18n } = this.#options;
    const cells = getRowActions(this.#columns, record).map(action => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.className = 'btn btn-xs';
      button.dataset['testid'] = `entity-row-${action}`;
      button.textContent = modelText(ACTION_TEXT[action].text, undefined, i18n);
      button.setAttribute('aria-label', modelText(ACTION_TEXT[action].label, { p0: index + 1 }, i18n));
      button.addEventListener('click', () => this.#trigger(action));
      const cell = document.createElement('div');
      cell.setAttribute('role', 'gridcell');
      cell.append(button);
      return cell;
    });
    // 换掉按钮会让按钮上的焦点掉到 body：焦点原在行内操作上时移到新的同名按钮，该操作已不可用时收回到行
    const focused = this.#actions.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    this.#actions.replaceChildren(...cells);
    if (!focused) return;
    const same = this.#actionButtons().find(button => button.dataset['testid'] === focused.dataset['testid']);
    (same ?? this.#row).focus();
  }

  /** 把当前行的焦点指示叠到画布里对应那一行上。 */
  #position(): void {
    if (this.#records.length === 0) return;
    const rect = this.#options.table.getCellRelativeRect(0, this.#tableRow(this.#activeIndex));
    this.#row.style.top = `${rect.top}px`;
    this.#row.style.height = `${rect.height}px`;
  }

  #setFocused(focused: boolean): void {
    if (focused) this.#row.dataset['focused'] = 'true';
    else delete this.#row.dataset['focused'];
    this.#row.style.boxShadow = focused ? FOCUS_RING : '';
    this.#actions.style.cssText = focused ? ACTIONS_VISIBLE : VISUALLY_HIDDEN;
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    const handled =
      target === this.#row ? this.#onRowKey(event.key)
      : target === this.#root ? this.#onListKey(event.key)
      : this.#onActionKey(event.key, target);
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  };

  #onRowKey(key: string): boolean {
    const last = this.#records.length - 1;
    const moves: Record<string, () => void> = {
      ArrowDown: () => this.#moveDown(),
      ArrowUp: () => this.#focusRow(Math.max(this.#activeIndex - 1, 0)),
      Home: () => this.#focusRow(0),
      End: () => this.#focusRow(last),
      Enter: () => this.#trigger('view'),
      ArrowRight: () => this.#actionButtons()[0]?.focus()
    };
    const move = moves[key];
    if (!move || last < 0) return false;
    move();
    return true;
  }

  #onListKey(key: string): boolean {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) || this.#records.length === 0) return false;
    this.#focusRow(this.#activeIndex);
    return true;
  }

  #onActionKey(key: string, target: HTMLElement): boolean {
    const buttons = this.#actionButtons();
    const index = buttons.indexOf(target as HTMLButtonElement);
    if (index < 0) return false;
    if (key === 'Escape' || (key === 'ArrowLeft' && index === 0)) this.#row.focus();
    else if (key === 'ArrowLeft') buttons[index - 1]!.focus();
    else if (key === 'ArrowRight') buttons[Math.min(index + 1, buttons.length - 1)]!.focus();
    else return false;
    return true;
  }

  #moveDown(): void {
    const next = this.#activeIndex + 1;
    if (next < this.#records.length) {
      this.#focusRow(next);
      return;
    }
    this.#advanceFrom = this.#activeIndex;
    this.#options.loadMore?.();
  }

  #trigger(action: EntityRowAction): void {
    const record = this.#records[this.#activeIndex];
    if (!record || !getRowActions(this.#columns, record).includes(action)) return;
    this.#returnTarget = { id: record[this.#options.idField], index: this.#activeIndex };
    this.#options.onAction(ACTION_ICONS[action], record);
  }

  #focusAfterRemoval(index: number): void {
    this.#pendingRemoval = null;
    const total = this.#records.length;
    if (total === 0) {
      this.#render();
      this.#root.focus();
      return;
    }
    this.#focusRow(Math.min(index, total - 1));
  }

  #focusRow(index: number): void {
    const record = this.#records[index]!;
    this.#visited = true;
    this.#activeIndex = index;
    this.#activeId = record[this.#options.idField];
    this.#options.table.scrollToCell({ row: this.#tableRow(index) });
    this.#render();
    this.#row.focus();
  }

  #actionButtons(): HTMLButtonElement[] {
    return [...this.#actions.querySelectorAll('button')];
  }

  #indexOf(id: unknown): number {
    const { idField } = this.#options;
    return this.#records.findIndex(record => record[idField] === id);
  }

  /** 记录下标 → 表格行号（表头之后）。 */
  #tableRow(index: number): number {
    return this.#options.table.columnHeaderLevelCount + index;
  }
}

/**
 * 创建行级键盘入口。
 *
 * @param options 宿主、表格实例与行内操作回调
 * @returns 行级键盘入口；记录或列变化时调用 {@link EntityRowNavigator.update}，卸载时调用 {@link EntityRowNavigator.destroy}
 */
export function createEntityRowNavigator(options: EntityRowNavigatorOptions): EntityRowNavigator {
  return new EntityRowNavigator(options);
}
