import type { EditContext, IEditor } from '@visactor/vtable-editors';
import {
  readDateFieldParts,
  writeDateFieldParts,
  type DateFieldDisplay,
  type DateFieldParts
} from '../../entity-date.utils.js';
import { ModelEditorI18n } from '../../i18n.js';
import { readCellOrigin } from './cell-origin.js';
import { DAISY_COLORS, positionOverlayPanel, refocusTable, scheduleEditorSetup } from './global-overlay-editor.js';
import { createUiDatePicker, createUiTimeInput, isPopupEscape, type UiValueElement } from './ui-date-controls.js';
import { ensureUiEditorStyles } from './ui-editor-styles.js';

let panelSequence = 0;

/**
 * 日期 / 时间单元格编辑器
 *
 * 在单元格上方弹出浮层：日期用 `@ui-sdk/web` 的日期选择器（可输入、可从日历选），时刻用 24 小时制分段时间输入，
 * 按列的显示方式只给需要的控件。值按 `@aiao/rxdb-model` 的日期值约定读写（纯日期存 UTC 零点）。
 * - Enter / Tab：确认（键入还没提交的日期先按键入的提交）
 * - Escape：日历打开时只关日历；否则取消（恢复原始值）
 * - 点击外部：确认并关闭；日历弹层渲染在浮层里，在弹层里点击不算外部
 * - 「清除」按钮：将值设为 null
 */
export class DateEditor implements IEditor<unknown> {
  readonly #messages = new ModelEditorI18n();
  readonly #display: DateFieldDisplay;
  #value: Date | null = null;
  #originalValue: Date | null = null;
  #originalParts: DateFieldParts = { date: null, time: null };
  #parts: DateFieldParts = { date: null, time: null };
  #panel: HTMLDivElement | null = null;
  #endEdit: (() => void) | null = null;
  #outsideHandler: ((e: MouseEvent) => void) | null = null;

  /** VTable 编辑器类型标识（注册到 VTable 的编辑器名） */
  readonly editorType = 'date-editor';

  /** 列的显示方式：纯日期、纯时间或日期时间 */
  get display(): DateFieldDisplay {
    return this.#display;
  }

  /**
   * 创建日期编辑器
   *
   * @param display - 列的显示方式：纯日期、纯时间或日期时间（缺省）
   */
  constructor(display: DateFieldDisplay = 'datetime') {
    this.#display = display;
  }

  /** 打开编辑器：构建浮层面板并按原值初始化控件 */
  onStart(ctx: EditContext<unknown>): void {
    this.#messages.start(ctx.table);
    ensureUiEditorStyles();
    const container = ctx.container as HTMLElement;
    this.#endEdit = () => {
      refocusTable(container);
      ctx.endEdit();
    };

    this.#originalValue = toValidDate(readCellOrigin(ctx));
    this.#value = this.#originalValue;
    this.#originalParts = readDateFieldParts(this.#originalValue, this.#display);
    this.#parts = { ...this.#originalParts };

    const panel = document.createElement('div');
    panel.id = `rxdb-date-editor-${++panelSequence}`;
    panel.dataset['rxdbUiEditor'] = 'date';
    panel.style.cssText = [
      'position:fixed',
      'z-index:9999',
      'padding:4px 6px',
      `background:${DAISY_COLORS.bg}`,
      `color:${DAISY_COLORS.text}`,
      `border:1px solid ${DAISY_COLORS.border}`,
      'border-radius:6px',
      'box-shadow:0 2px 8px rgba(0,0,0,.15)',
      'display:flex',
      'flex-direction:row',
      'align-items:center',
      'gap:6px'
    ].join(';');

    const picker: UiValueElement | null =
      this.#display === 'time' ?
        null
      : createUiDatePicker({
          container: `#${panel.id}`,
          labels: {
            input: this.#messages.t('form.date.value'),
            open: this.#messages.t('form.date.open'),
            previousMonth: this.#messages.t('form.date.previousMonth'),
            nextMonth: this.#messages.t('form.date.nextMonth')
          },
          value: this.#parts.date,
          onChange: date => {
            this.#parts = { ...this.#parts, date };
          }
        });
    const timeInput: UiValueElement | null =
      this.#display === 'date' ?
        null
      : createUiTimeInput({
          label: this.#messages.t('form.date.time'),
          value: this.#parts.time,
          onChange: time => {
            this.#parts = { ...this.#parts, time };
          }
        });
    if (picker) panel.appendChild(picker);
    if (timeInput) panel.appendChild(timeInput);
    panel.appendChild(this.#createClearButton());
    panel.addEventListener('keydown', e => this.#onKeydown(e));

    document.body.appendChild(panel);
    positionOverlayPanel(panel, ctx.referencePosition.rect, container, 80, { minWidth: 240 });
    this.#panel = panel;

    this.#outsideHandler = (e: MouseEvent) => {
      if (panel.contains(e.target as Node)) return;
      this.#commit();
    };
    scheduleEditorSetup(() => {
      if (!this.#outsideHandler) return;
      document.addEventListener('mousedown', this.#outsideHandler, { capture: true });
      panel.querySelector('input')?.focus();
    });
  }

  /** 返回当前选择的日期值 */
  getValue(): Date | null {
    return this.#value;
  }

  /** 结束编辑：清理浮层面板与事件监听 */
  onEnd(): void {
    this.#messages.clear();
    this.#cleanup();
  }

  /** 判断目标元素是否属于编辑器浮层（日历弹层渲染在浮层里） */
  isEditorElement(el: HTMLElement | EventTarget): boolean {
    return !!this.#panel?.contains(el as Node);
  }

  #createClearButton(): HTMLButtonElement {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    this.#messages.bind(clearBtn, 'textContent', () => this.#messages.t('common.clear'));
    clearBtn.style.cssText = 'opacity:0.6;white-space:nowrap;flex-shrink:0';
    clearBtn.addEventListener('mousedown', e => {
      e.preventDefault();
      this.#value = null;
      this.#finish();
    });
    return clearBtn;
  }

  #onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this.#commit();
    } else if (e.key === 'Escape') {
      // 日历打开时 Escape 交给 ui-sdk 关日历，不取消编辑
      if (isPopupEscape(this.#panel, e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.#value = this.#originalValue;
      this.#finish();
    }
  }

  /** 确认：先让焦点离开浮层里的控件，ui-sdk 按键入的文字提交，再按两段值算出结果 */
  #commit(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.#panel?.contains(active)) active.blur();
    this.#value = this.#resolveValue();
    this.#finish();
  }

  #finish(): void {
    const endEdit = this.#endEdit;
    this.#cleanup();
    endEdit?.();
  }

  /** 两段值没变时返回原值本身（保留秒与毫秒），否则按日期值约定写出 */
  #resolveValue(): Date | null {
    const unchanged = this.#parts.date === this.#originalParts.date && this.#parts.time === this.#originalParts.time;
    if (unchanged) return this.#originalValue;
    const iso = writeDateFieldParts(this.#parts, this.#display, this.#originalValue);
    return iso === null ? null : new Date(iso);
  }

  #cleanup(): void {
    this.#messages.clear();
    if (this.#outsideHandler) {
      document.removeEventListener('mousedown', this.#outsideHandler, { capture: true });
      this.#outsideHandler = null;
    }
    this.#panel?.remove();
    this.#panel = null;
  }
}

/** 单元格原值转为有效的 `Date`；空值与无法解析的值为 null */
function toValidDate(origin: unknown): Date | null {
  if (origin === null || origin === undefined || origin === '') return null;
  // Date 原值原样保留（没有改动时提交它本身）
  const date = origin instanceof Date ? origin : new Date(origin as string | number);
  return Number.isNaN(date.getTime()) ? null : date;
}
