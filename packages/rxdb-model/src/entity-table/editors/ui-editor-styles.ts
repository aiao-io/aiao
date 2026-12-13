/**
 * @fileoverview 表格单元格编辑器里 `@ui-sdk/web` 元素的样式与图标。
 *
 * ui-sdk 的元素不带样式，核心包的编辑器也不经过 Tailwind：这里注入一份只对编辑器浮层（`[data-rxdb-ui-editor]`）
 * 生效的样式表，颜色取 daisyUI 的 CSS 变量，与表单里的 daisyUI 控件同色。整页只注入一次。
 *
 * @module entity-table/editors/ui-editor-styles
 */
import type { IconData } from './lucide-svg.js';

const STYLE_ID = 'rxdb-model-ui-editor-styles';

const SCOPE = '[data-rxdb-ui-editor]';

const CSS = `
${SCOPE} input {
  background: transparent; color: var(--color-base-content); border: none; outline: none;
  font: inherit; font-size: 13px; min-width: 0;
}
${SCOPE} button {
  display: inline-flex; align-items: center; justify-content: center; gap: 2px;
  background: none; border: none; border-radius: 4px; padding: 2px 4px;
  color: var(--color-base-content); cursor: pointer; font-size: 12px;
}
${SCOPE} button:hover { background: var(--color-base-200); }
${SCOPE} button:disabled, ${SCOPE} button[data-disabled] { opacity: .35; cursor: default; }
${SCOPE} [data-rxdb-date-time-field] { display: flex; align-items: center; gap: 4px; }
${SCOPE} [data-slot=date-picker] { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; }
${SCOPE} [data-slot=date-picker-input] { flex: 1; width: 7.5em; }
${SCOPE} [data-slot=date-picker-content] {
  background: var(--color-base-100); color: var(--color-base-content);
  border: 1px solid var(--color-base-300); border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .15); padding: 8px;
}
${SCOPE} [data-rxdb-calendar-head] {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-bottom: 4px; font-size: 13px; font-weight: 600;
}
${SCOPE} [data-slot=calendar-grid] [role=row] { display: grid; grid-template-columns: repeat(7, 2rem); }
${SCOPE} [data-slot=calendar-weekday], ${SCOPE} [data-slot=calendar-day] {
  display: flex; align-items: center; justify-content: center; height: 2rem; font-size: 12px; border-radius: 6px;
}
${SCOPE} [data-slot=calendar-weekday] { color: color-mix(in srgb, var(--color-base-content) 60%, transparent); font-weight: normal; }
${SCOPE} [data-slot=calendar-day] { cursor: pointer; }
${SCOPE} [data-slot=calendar-day]:hover { background: var(--color-base-200); }
${SCOPE} [data-slot=calendar-day][data-today] { font-weight: 700; }
/* 本月外的日期仍可点：用 60% 前景色而不是降不透明度，保证 4.5:1 对比度 */
${SCOPE} [data-slot=calendar-day][data-outside] { color: color-mix(in srgb, var(--color-base-content) 60%, transparent); }
${SCOPE} [data-slot=calendar-day][data-selected] { background: var(--color-primary); color: var(--color-primary-content); }
${SCOPE} [data-slot=calendar-day][data-disabled] { opacity: .3; cursor: default; }
${SCOPE} [data-slot=time-input] { display: inline-flex; align-items: center; flex-shrink: 0; }
${SCOPE} [data-slot=time-input-segment] { width: 2ch; text-align: center; border-radius: 3px; }
${SCOPE} [data-slot=time-input-segment]:focus { background: var(--color-base-200); }
${SCOPE} [data-slot=number-input] { display: flex; align-items: center; flex: 1; min-width: 0; }
${SCOPE} [data-slot=number-input-control] { flex: 1; text-align: right; }
${SCOPE} [data-slot=color-picker] { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; }
${SCOPE} [data-slot=color-picker-input] { flex: 1; font-family: ui-monospace, monospace; }
${SCOPE} [data-slot=color-picker-swatch] {
  width: 18px; height: 18px; border-radius: 4px; border: 1px solid var(--color-base-300);
  background: var(--color-picker-color);
}
${SCOPE} [data-slot=popover-content] {
  display: flex; flex-direction: column; gap: 8px; width: 13rem; padding: 8px;
  background: var(--color-base-100); border: 1px solid var(--color-base-300); border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, .15);
}
${SCOPE} [data-slot=color-picker-area] {
  position: relative; height: 8rem; border-radius: 6px; background: var(--color-area-background);
}
${SCOPE} [data-slot=color-picker-slider] {
  position: relative; height: 10px; border-radius: 999px;
  background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
}
${SCOPE} [data-slot=color-picker-area-thumb], ${SCOPE} [data-slot=color-picker-slider-thumb] {
  position: absolute; width: 14px; height: 14px; border-radius: 999px; border: 2px solid #fff;
  box-shadow: 0 0 2px rgba(0, 0, 0, .5); background: var(--color-picker-color); translate: -50% -50%;
}
${SCOPE} [data-slot=color-picker-slider-thumb] { top: 50%; }
`;

/** 注入编辑器样式表（整页一次）。 */
export function ensureUiEditorStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

/** Lucide `calendar` 图标数据（ISC）。 */
export const CALENDAR_ICON: IconData = [
  ['rect', { width: '18', height: '18', x: '3', y: '4', rx: '2' }],
  ['path', { d: 'M16 2v4' }],
  ['path', { d: 'M8 2v4' }],
  ['path', { d: 'M3 10h18' }]
];

/** Lucide `chevron-left` 图标数据（ISC）。 */
export const CHEVRON_LEFT_ICON: IconData = [['path', { d: 'm15 18-6-6 6-6' }]];

/** Lucide `chevron-right` 图标数据（ISC）。 */
export const CHEVRON_RIGHT_ICON: IconData = [['path', { d: 'm9 18 6-6-6-6' }]];
