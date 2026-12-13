/**
 * @fileoverview 单元格编辑器共用的 `@ui-sdk/web` 日期与时间控件。
 *
 * 日期编辑器与键值编辑器的日期项都用这里的工厂：日期是带日历的 `ui-date-picker`，时刻是 24 小时制的
 * `ui-time-input`。日历弹层经 `container` 渲染进编辑器自己的浮层，浮层的「点外部」判定把日历算作内部。
 *
 * @module entity-table/editors/ui-date-controls
 */
import '@ui-sdk/web/date-picker';
import '@ui-sdk/web/time-input';
import {
  readDateFieldParts,
  writeDateFieldParts,
  type DateFieldDisplay,
  type DateFieldParts
} from '../../entity-date.utils.js';
import { lucideToSvgElement, type IconData } from './lucide-svg.js';
import { CALENDAR_ICON, CHEVRON_LEFT_ICON, CHEVRON_RIGHT_ICON } from './ui-editor-styles.js';

/** 带 `value` 属性的 ui-sdk 元素。 */
export type UiValueElement = HTMLElement & { value: string | null };

/** 日期控件的读屏文案。 */
export interface UiDatePickerLabels {
  /** 日期输入框 */
  readonly input: string;
  /** 打开日历按钮 */
  readonly open: string;
  /** 上个月按钮 */
  readonly previousMonth: string;
  /** 下个月按钮 */
  readonly nextMonth: string;
}

type ValueChangeEvent = CustomEvent<{ value: string | null }>;

/**
 * 创建带日历的日期选择器。
 *
 * @param options.container 日历弹层渲染进的元素的选择器（编辑器浮层）
 * @param options.labels 读屏文案
 * @param options.value 初始日历日 `YYYY-MM-DD`
 * @param options.onChange 日期变化（`YYYY-MM-DD` 或 null）
 * @returns `ui-date-picker` 元素
 */
export function createUiDatePicker(options: {
  container: string;
  labels: UiDatePickerLabels;
  value: string | null;
  onChange: (value: string | null) => void;
}): UiValueElement {
  const picker = document.createElement('ui-date-picker') as UiValueElement;
  picker.setAttribute('container', options.container);
  if (options.value !== null) picker.setAttribute('default-value', options.value);

  const inputHost = document.createElement('ui-date-picker-input');
  const input = document.createElement('input');
  input.setAttribute('aria-label', options.labels.input);
  inputHost.appendChild(input);

  const triggerHost = document.createElement('ui-date-picker-trigger');
  triggerHost.appendChild(iconButton(CALENDAR_ICON, options.labels.open));

  const content = document.createElement('ui-date-picker-content');
  content.hidden = true;
  const head = document.createElement('div');
  head.dataset['rxdbCalendarHead'] = '';
  const previous = document.createElement('ui-calendar-previous');
  previous.appendChild(iconButton(CHEVRON_LEFT_ICON, options.labels.previousMonth));
  const next = document.createElement('ui-calendar-next');
  next.appendChild(iconButton(CHEVRON_RIGHT_ICON, options.labels.nextMonth));
  head.append(previous, document.createElement('ui-calendar-heading'), next);
  const grid = document.createElement('ui-calendar-grid');
  grid.append(
    templateHost('ui-calendar-weekdays', 'ui-calendar-weekday'),
    templateHost('ui-calendar-weeks', 'ui-calendar-day')
  );
  content.append(head, grid);

  picker.append(inputHost, triggerHost, content);
  picker.addEventListener('valuechange', e => options.onChange((e as ValueChangeEvent).detail.value));
  return picker;
}

/**
 * 创建 24 小时制的分段时间输入。
 *
 * @param options.label 读屏名称
 * @param options.value 初始时刻 `HH:mm`
 * @param options.onChange 时刻变化（`HH:mm` 或 null）
 * @returns `ui-time-input` 元素
 */
export function createUiTimeInput(options: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}): UiValueElement {
  const timeInput = document.createElement('ui-time-input') as UiValueElement;
  timeInput.setAttribute('hour-cycle', '24');
  timeInput.setAttribute('aria-label', options.label);
  if (options.value !== null) timeInput.setAttribute('default-value', options.value);
  timeInput.addEventListener('valuechange', e => options.onChange((e as ValueChangeEvent).detail.value));
  return timeInput;
}

/**
 * 这次 Escape 是否该交给 ui-sdk 关弹层：事件发生在日历 / 取色弹层里，或编辑器里还有打开的弹层。
 * 不看 `defaultPrevented`：ui-sdk 在输入框上按 Escape 撤销键入时也会阻止默认行为，那时应取消编辑。
 *
 * @param root 编辑器浮层
 * @param event 键盘事件
 */
export function isPopupEscape(root: ParentNode | null | undefined, event: Event): boolean {
  const target = event.target as Element | null;
  if (target?.closest?.('[data-slot=date-picker-content], [data-slot=popover-content]')) return true;
  return !!root?.querySelector('ui-date-picker[data-open], ui-popover[data-open]');
}

/**
 * 创建日期加时刻的组合控件：对外是带 `value`（按日期值约定写出的 ISO 时刻，空为 `''`）的元素，
 * 任一段变化时派发冒泡的 `input` 事件。用于键值编辑器的日期项。
 *
 * @param options.container 日历弹层渲染进的元素的选择器
 * @param options.labels 读屏文案（含时间输入）
 * @param options.value 初始值（ISO 时刻或空串）
 * @param options.display 显示方式，缺省日期加时刻
 * @returns 组合控件
 */
export function createUiDateTimeField(options: {
  container: string;
  labels: UiDatePickerLabels & { readonly time: string };
  value: string;
  display?: DateFieldDisplay;
}): HTMLElement & { readonly value: string } {
  const display = options.display ?? 'datetime';
  const original = options.value === '' ? null : options.value;
  let parts: DateFieldParts = readDateFieldParts(original, display);
  const field = document.createElement('span') as HTMLSpanElement & { readonly value: string };
  field.dataset['rxdbDateTimeField'] = '';
  const update = (next: DateFieldParts): void => {
    parts = next;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (display !== 'time') {
    field.appendChild(
      createUiDatePicker({
        container: options.container,
        labels: options.labels,
        value: parts.date,
        onChange: date => update({ ...parts, date })
      })
    );
  }
  if (display !== 'date') {
    field.appendChild(
      createUiTimeInput({ label: options.labels.time, value: parts.time, onChange: time => update({ ...parts, time }) })
    );
  }
  Object.defineProperty(field, 'value', {
    configurable: true,
    get: (): string => writeDateFieldParts(parts, display, original) ?? ''
  });
  return field;
}

function iconButton(icon: IconData, label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.appendChild(lucideToSvgElement(icon, 'currentColor', 14));
  return button;
}

/** 日历的行模板宿主：`<host><template><cell></cell></template></host>` */
function templateHost(hostTag: string, cellTag: string): HTMLElement {
  const host = document.createElement(hostTag);
  const template = document.createElement('template');
  template.content.appendChild(document.createElement(cellTag));
  host.appendChild(template);
  return host;
}
