import '@ui-sdk/web/color-picker';
import '@ui-sdk/web/popover';
import type { EditContext, IEditor, RectProps } from '@visactor/vtable-editors';
import { ModelEditorI18n } from '../../i18n.js';
import { readCellOrigin } from './cell-origin.js';
import { DAISY_COLORS, refocusTable, scheduleEditorSetup } from './global-overlay-editor.js';
import { isPopupEscape } from './ui-date-controls.js';
import { ensureUiEditorStyles } from './ui-editor-styles.js';

/** 十六进制颜色（允许省略 `#`） */
const HEX_COLOR_RE = /^#?[0-9a-fA-F]{6}$/;

/** 把原值规范化为 `#rrggbb`；不是十六进制颜色时为 null。 */
const normalizeHexColor = (text: string): string | null => {
  const trimmed = text.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.startsWith('#') ? trimmed.toLowerCase() : `#${trimmed.toLowerCase()}`;
};

type ValueChangeEvent = CustomEvent<{ value: string }>;

let panelSequence = 0;

/**
 * 颜色编辑器
 *
 * 覆盖在单元格上：左侧色块按钮打开 `@ui-sdk/web` 取色弹层（饱和度 / 亮度面板与色相条，渲染在编辑器里），
 * 右侧文本框可输入任意 CSS 颜色，值统一写成 `#rrggbb`。
 * - Enter / Tab：确认（键入的颜色先提交；不是颜色的文字退回当前颜色）
 * - Escape：取色弹层打开时只关弹层；否则取消（恢复原始值）
 * - 点击外部：确认并关闭
 * - 「清除」按钮：将值设为 null
 */
export class ColorEditor implements IEditor<unknown> {
  readonly #messages = new ModelEditorI18n();
  #value: string | null = null;
  #originalValue: string | null = null;
  #current: string | null = null;
  #panel: HTMLDivElement | null = null;
  #container: HTMLElement | null = null;
  #endEdit: (() => void) | null = null;
  #outsideHandler: ((e: MouseEvent) => void) | null = null;

  /** VTable 编辑器类型标识（注册到 VTable 的编辑器名） */
  readonly editorType = 'color-editor';

  /** 创建并显示覆盖在单元格上的取色控件 */
  onStart(ctx: EditContext<unknown>): void {
    this.#messages.start(ctx.table);
    ensureUiEditorStyles();
    const container = ctx.container as HTMLElement;
    this.#container = container;
    this.#endEdit = () => {
      refocusTable(container);
      ctx.endEdit();
    };
    const origin = readCellOrigin(ctx);
    const normalized = origin != null && origin !== '' ? normalizeHexColor(String(origin)) : null;
    this.#value = normalized;
    this.#originalValue = normalized;
    this.#current = normalized;

    const panel = document.createElement('div');
    panel.id = `rxdb-color-editor-${++panelSequence}`;
    panel.dataset['rxdbUiEditor'] = 'color';
    panel.style.cssText = [
      'position:fixed',
      'z-index:9999',
      'box-sizing:border-box',
      'display:flex',
      'align-items:center',
      'gap:4px',
      'padding:0 4px',
      `background:${DAISY_COLORS.bg}`,
      `color:${DAISY_COLORS.text}`,
      `border:2px solid ${DAISY_COLORS.primary}`
    ].join(';');
    panel.append(this.#createPicker(panel.id, normalized), this.#createClearButton());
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
      const input = panel.querySelector<HTMLInputElement>('[data-slot=color-picker-input]');
      input?.focus();
      input?.select();
    });
  }

  /** 返回当前颜色值，空值为 null */
  getValue(): string | null {
    return this.#value;
  }

  /** 移除编辑器，解绑全局点击事件 */
  onEnd(): void {
    this.#messages.clear();
    this.#cleanup();
  }

  /** 判断目标元素是否属于本编辑器（取色弹层渲染在编辑器里） */
  isEditorElement(el: HTMLElement | EventTarget): boolean {
    return !!this.#panel?.contains(el as Node);
  }

  /** 按新的单元格矩形重新定位编辑器 */
  adjustPosition(rect: RectProps): void {
    const panel = this.#panel;
    const container = this.#container;
    if (!panel || !container) return;
    const cRect = container.getBoundingClientRect();
    panel.style.left = `${cRect.left + rect.left}px`;
    panel.style.top = `${cRect.top + rect.top}px`;
    panel.style.width = `${Math.max(180, rect.width ?? 0)}px`;
    panel.style.height = `${Math.max(24, rect.height ?? 0)}px`;
  }

  #createPicker(panelId: string, value: string | null): HTMLElement {
    const picker = document.createElement('ui-color-picker');
    picker.setAttribute('format', 'hex');
    picker.setAttribute('aria-label', this.#messages.t('text.369b82fa07'));
    picker.setAttribute('default-value', value ?? '#000000');

    const popover = document.createElement('ui-popover');
    // 取色弹层渲染进编辑器：点外部判定与 isEditorElement 都把它算作内部
    popover.setAttribute('container', `#${panelId}`);
    const triggerHost = document.createElement('ui-popover-trigger');
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.setAttribute('aria-label', this.#messages.t('form.color.open'));
    trigger.appendChild(document.createElement('ui-color-picker-swatch'));
    triggerHost.appendChild(trigger);
    const content = document.createElement('ui-popover-content');
    content.hidden = true;
    const area = document.createElement('ui-color-picker-area');
    area.appendChild(document.createElement('ui-color-picker-area-thumb'));
    const slider = document.createElement('ui-color-picker-slider');
    slider.setAttribute('channel', 'hue');
    slider.appendChild(document.createElement('ui-color-picker-slider-thumb'));
    content.append(area, slider);
    popover.append(triggerHost, content);

    const inputHost = document.createElement('ui-color-picker-input');
    const input = document.createElement('input');
    input.setAttribute('aria-label', this.#messages.t('text.369b82fa07'));
    input.placeholder = '#rrggbb';
    inputHost.appendChild(input);

    picker.append(popover, inputHost);
    picker.addEventListener('valuechange', e => {
      this.#current = normalizeHexColor((e as ValueChangeEvent).detail.value) ?? this.#current;
    });
    return picker;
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
      // 取色弹层打开时 Escape 交给 ui-sdk 关弹层，不取消编辑
      if (isPopupEscape(this.#panel, e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.#value = this.#originalValue;
      this.#finish();
    }
  }

  /** 确认：先让焦点离开编辑器里的控件（ui-sdk 按键入的文字提交），再取当前颜色 */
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
