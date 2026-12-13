import '@ui-sdk/web/number-input';
import type { EditContext, IEditor, RectProps } from '@visactor/vtable-editors';
import { ModelEditorI18n } from '../../i18n.js';
import { isNumberStepSnap } from '../../number-input.utils.js';
import { readCellOrigin } from './cell-origin.js';
import { DAISY_COLORS, refocusTable, scheduleEditorSetup } from './global-overlay-editor.js';
import { TextNumberEditor } from './text-number-editor.js';
import { ensureUiEditorStyles } from './ui-editor-styles.js';

/** 数字编辑器的可选行为配置 */
export interface NumberEditorOptions {
  /** true 为 64 位大整数模式（值类型 bigint） */
  bigint?: boolean;
  /** 最小值（含） */
  min?: number;
  /** 最大值（含） */
  max?: number;
  /** 取值步长（相对 min 对齐） */
  step?: number;
}

/** 数字单元格编辑器的两种实现共有的形状。 */
interface CellEditor {
  readonly editorType: string;
  onStart(ctx: EditContext<unknown>): void;
  getValue(): number | bigint | null;
  onEnd(): void;
  isEditorElement(el: HTMLElement | EventTarget): boolean;
  adjustPosition(rect: RectProps): void;
}

/**
 * 数字输入编辑器
 *
 * 小数与整数用 `@ui-sdk/web` 的数字输入覆盖在单元格上：键盘上下键、步进按钮按步长加减，按页面语言格式化显示；
 * 提交时超出上下限的值拉回边界，整数与有显式步长的列对齐到步长，没有显式步长的小数保留输入的精度。
 * bigint 模式（值是 64 位整数，放不进 JS number）仍是带校验提示的文本输入。
 * Enter / Tab 提交；Escape 恢复原值；点击外部提交。
 */
export class NumberEditor implements IEditor<unknown> {
  readonly #impl: CellEditor;

  /** VTable 编辑器类型标识（注册到 VTable 的编辑器名） */
  readonly editorType: string;

  /**
   * 创建数字编辑器
   *
   * @param isInteger - true 为整数模式，false（默认）为小数模式
   * @param options - 可选行为配置（bigint 模式与值域约束）
   */
  constructor(isInteger = false, options: NumberEditorOptions = {}) {
    this.#impl =
      options.bigint === true ? new TextNumberEditor(isInteger, options) : new UiNumberEditor(isInteger, options);
    this.editorType =
      options.bigint === true ? 'bigint-editor'
      : isInteger ? 'integer-editor'
      : 'number-editor';
  }

  /** 打开编辑器 */
  onStart(ctx: EditContext<unknown>): void {
    this.#impl.onStart(ctx);
  }

  /** 返回当前数值（bigint 模式下为 bigint），空值为 null */
  getValue(): number | bigint | null {
    return this.#impl.getValue();
  }

  /** 结束编辑：移除浮层并解绑全局点击事件 */
  onEnd(): void {
    this.#impl.onEnd();
  }

  /** 判断目标元素是否属于本编辑器 */
  isEditorElement(el: HTMLElement | EventTarget): boolean {
    return this.#impl.isEditorElement(el);
  }

  /** 按新的单元格矩形重新定位编辑器 */
  adjustPosition(rect: RectProps): void {
    this.#impl.adjustPosition(rect);
  }
}

type NumberChangeEvent = CustomEvent<{ value: number | null; reason: string }>;

let panelSequence = 0;

/** `@ui-sdk/web` 数字输入实现的单元格编辑器（小数与整数）。 */
class UiNumberEditor implements CellEditor {
  readonly #messages = new ModelEditorI18n();
  readonly #isInteger: boolean;
  readonly #min: number | undefined;
  readonly #max: number | undefined;
  /** 显式步长；整数列缺省 1，小数列没有（提交时撤销吸附，保留精度） */
  readonly #step: number | undefined;
  #value: number | null = null;
  #originalValue: number | null = null;
  #current: number | null = null;
  #panel: HTMLDivElement | null = null;
  #container: HTMLElement | null = null;
  #endEdit: (() => void) | null = null;
  #outsideHandler: ((e: MouseEvent) => void) | null = null;

  readonly editorType: string;

  constructor(isInteger: boolean, options: NumberEditorOptions) {
    this.#isInteger = isInteger;
    this.#min = options.min;
    this.#max = options.max;
    this.#step = options.step ?? (isInteger ? 1 : undefined);
    this.editorType = isInteger ? 'integer-editor' : 'number-editor';
  }

  onStart(ctx: EditContext<unknown>): void {
    this.#messages.start(ctx.table);
    ensureUiEditorStyles();
    const container = ctx.container as HTMLElement;
    this.#container = container;
    this.#endEdit = () => {
      refocusTable(container);
      ctx.endEdit();
    };
    this.#originalValue = this.#parseOrigin(readCellOrigin(ctx));
    this.#value = this.#originalValue;
    this.#current = this.#originalValue;

    const panel = document.createElement('div');
    panel.id = `rxdb-number-editor-${++panelSequence}`;
    panel.dataset['rxdbUiEditor'] = 'number';
    panel.style.cssText = [
      'position:fixed',
      'z-index:9999',
      'box-sizing:border-box',
      'display:flex',
      'align-items:center',
      'padding:0 2px',
      `background:${DAISY_COLORS.bg}`,
      `color:${DAISY_COLORS.text}`,
      `border:2px solid ${DAISY_COLORS.primary}`
    ].join(';');
    panel.appendChild(this.#createNumberInput());
    panel.addEventListener('keydown', e => this.#onKeydown(e));
    document.body.appendChild(panel);
    this.#panel = panel;
    this.adjustPosition(ctx.referencePosition.rect);

    this.#outsideHandler = (e: MouseEvent) => {
      if (panel.contains(e.target as Node)) return;
      this.#commit();
    };
    scheduleEditorSetup(() => {
      if (!this.#outsideHandler) return;
      document.addEventListener('mousedown', this.#outsideHandler, { capture: true });
      const input = panel.querySelector<HTMLInputElement>('[data-slot=number-input-control]');
      input?.focus();
      input?.select();
    });
  }

  getValue(): number | null {
    return this.#value;
  }

  onEnd(): void {
    this.#messages.clear();
    this.#cleanup();
  }

  isEditorElement(el: HTMLElement | EventTarget): boolean {
    return !!this.#panel?.contains(el as Node);
  }

  adjustPosition(rect: RectProps): void {
    const panel = this.#panel;
    const container = this.#container;
    if (!panel || !container) return;
    const cRect = container.getBoundingClientRect();
    panel.style.left = `${cRect.left + rect.left}px`;
    panel.style.top = `${cRect.top + rect.top}px`;
    panel.style.width = `${Math.max(100, rect.width ?? 0)}px`;
    panel.style.height = `${Math.max(24, rect.height ?? 0)}px`;
  }

  #parseOrigin(origin: unknown): number | null {
    if (origin === null || origin === undefined || origin === '') return null;
    const text = String(origin);
    const n = this.#isInteger ? parseInt(text, 10) : parseFloat(text);
    return Number.isNaN(n) ? null : n;
  }

  #createNumberInput(): HTMLElement {
    const numberInput = document.createElement('ui-number-input');
    if (this.#min !== undefined) numberInput.setAttribute('min', String(this.#min));
    if (this.#max !== undefined) numberInput.setAttribute('max', String(this.#max));
    if (this.#step !== undefined) numberInput.setAttribute('step', String(this.#step));
    if (this.#originalValue !== null) numberInput.setAttribute('default-value', String(this.#originalValue));

    const decrement = document.createElement('ui-number-input-decrement');
    decrement.appendChild(this.#stepButton('−', 'form.number.decrease'));
    const controlHost = document.createElement('ui-number-input-control');
    const input = document.createElement('input');
    input.inputMode = this.#isInteger ? 'numeric' : 'decimal';
    input.setAttribute('aria-label', this.#messages.t(this.#isInteger ? 'text.3f07cdd588' : 'text.4bfe1bca2b'));
    controlHost.appendChild(input);
    const increment = document.createElement('ui-number-input-increment');
    increment.appendChild(this.#stepButton('+', 'form.number.increase'));
    numberInput.append(decrement, controlHost, increment);

    numberInput.addEventListener('valuechange', e => {
      const { value, reason } = (e as NumberChangeEvent).detail;
      // 没有显式步长时撤销提交那一次吸附，保留输入的精度
      if (this.#step === undefined && reason === 'input-commit' && isNumberStepSnap(value, this.#current)) {
        e.preventDefault();
        return;
      }
      this.#current = value;
    });
    return numberInput;
  }

  #stepButton(text: string, labelKey: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', this.#messages.t(labelKey));
    return button;
  }

  #onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this.#commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.#value = this.#originalValue;
      this.#finish();
    }
  }

  /** 确认：先让焦点离开输入框（ui-sdk 按键入的文字解析、钳制、对齐），再取当前值 */
  #commit(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.#panel?.contains(active)) active.blur();
    this.#value = this.#current;
    this.#finish();
  }

  #finish(): void {
    const endEdit = this.#endEdit;
    this.#cleanup();
    endEdit?.();
  }

  #cleanup(): void {
    this.#messages.clear();
    if (this.#outsideHandler) {
      document.removeEventListener('mousedown', this.#outsideHandler, { capture: true });
      this.#outsideHandler = null;
    }
    this.#panel?.remove();
    this.#panel = null;
    this.#container = null;
  }
}
