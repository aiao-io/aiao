// @vitest-environment happy-dom

/**
 * DateEditor —— 表格日期列的单元格编辑器（US-548 阶段 F）。
 *
 * 用 `@ui-sdk/web` 的日期选择器与时间输入；按列的显示方式只给需要的控件，值按 `@aiao/rx-model` 的日期值约定
 * 读写。日历弹层渲染在编辑器浮层里，在弹层里点击不算「点外部」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DateEditor } from '../../../entity-table/editors/date-editor.js';

interface EditorContextLike {
  col: number;
  row: number;
  value: unknown;
  container: HTMLElement;
  table: unknown;
  endEdit: () => void;
  referencePosition: { rect: { left: number; top: number; width: number; height: number } };
}

function createEditContext(overrides: Partial<EditorContextLike> = {}): EditorContextLike {
  const container = document.createElement('div');
  container.tabIndex = 0;
  document.body.appendChild(container);
  return {
    col: 1,
    row: 1,
    value: null,
    container,
    table: null,
    endEdit: vi.fn(),
    referencePosition: { rect: { left: 0, top: 0, width: 120, height: 24 } },
    ...overrides
  };
}

/** 编辑器在 10ms 后挂监听并聚焦；ui-sdk 元素升级与渲染也是异步的。 */
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 30));

async function start(editor: DateEditor, ctx: EditorContextLike): Promise<void> {
  editor.onStart(ctx as never);
  await settle();
}

function dateInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('[data-slot=date-picker-input]');
}

function segment(type: string): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`[data-slot=time-input-segment][data-type=${type}]`);
}

function keydown(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

async function commitDate(text: string): Promise<void> {
  const input = dateInput()!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  keydown(input, 'Enter');
  await settle();
}

describe('DateEditor', () => {
  beforeEach(() => {
    document.documentElement.lang = 'zh-Hans';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('日期时间列（缺省）', () => {
    it('用日期选择器与 24 小时制时间输入回显原值', async () => {
      const editor = new DateEditor();
      await start(editor, createEditContext({ value: new Date(2024, 0, 15, 10, 30, 45) }));
      expect(dateInput()?.value).toBe('2024/01/15');
      expect(segment('hour')?.value).toBe('10');
      expect(segment('minute')?.value).toBe('30');
      expect(segment('dayPeriod')).toBeNull();
      expect(document.querySelector('input[type=datetime-local], input[type=date]')).toBeNull();
      editor.onEnd();
    });

    it('浮层与日历带样式钩子：data-rx-ui-editor、data-rx-calendar-head', async () => {
      // 样式表（ui-editor-styles）按这两个属性限定作用域；属性名与 dataset 键要同步改名，否则样式钩子悄悄失效
      const editor = new DateEditor();
      await start(editor, createEditContext({ value: new Date(2024, 0, 15, 10, 30, 45) }));
      expect(document.querySelector('[data-rx-ui-editor="date"]')).not.toBeNull();
      // 日历头在弹层里，点开日历按钮后才渲染
      document.querySelector<HTMLElement>('[data-slot=date-picker-trigger]')!.click();
      await settle();
      expect(document.querySelector('[data-rx-calendar-head]')).not.toBeNull();
      editor.onEnd();
    });

    it('ISO 字符串原值同样回显；无法解析与空值显示为空', async () => {
      for (const [value, shown] of [
        [new Date(2024, 1, 2, 3, 4).toISOString(), '2024/02/02'],
        ['not-a-date', ''],
        [new Date(Number.NaN), ''],
        [null, ''],
        ['', '']
      ] as const) {
        const editor = new DateEditor();
        await start(editor, createEditContext({ value }));
        expect(dateInput()?.value).toBe(shown);
        editor.onEnd();
        document.body.innerHTML = '';
      }
    });

    it('表格能给出单元格原值时以它为准', async () => {
      const editor = new DateEditor();
      await start(
        editor,
        createEditContext({
          value: new Date(2025, 0, 1),
          table: { getCellOriginValue: () => new Date(2024, 2, 3, 3, 3) }
        })
      );
      expect(dateInput()?.value).toBe('2024/03/03');
      expect(segment('minute')?.value).toBe('03');
      editor.onEnd();
    });

    it('改日期后按 Enter 提交，保留原来的时刻并结束编辑', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30) });
      const editor = new DateEditor();
      await start(editor, ctx);
      await commitDate('2024-02-02');
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toEqual(new Date(2024, 1, 2, 10, 30));
      editor.onEnd();
    });

    it('没有改动时提交原值本身（保留秒与毫秒）', async () => {
      const origin = new Date(2024, 0, 15, 10, 30, 45, 123);
      const ctx = createEditContext({ value: origin });
      const editor = new DateEditor();
      await start(editor, ctx);
      keydown(dateInput()!, 'Enter');
      await settle();
      expect(editor.getValue()).toBe(origin);
      editor.onEnd();
    });

    it('改时刻后秒与毫秒归零', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30, 45, 123) });
      const editor = new DateEditor();
      await start(editor, ctx);
      keydown(segment('minute')!, 'ArrowUp');
      await settle();
      keydown(segment('minute')!, 'Enter');
      await settle();
      expect(editor.getValue()).toEqual(new Date(2024, 0, 15, 10, 31));
      editor.onEnd();
    });

    it('Escape 恢复原值并结束编辑', async () => {
      const origin = new Date(2024, 0, 15, 10, 30);
      const ctx = createEditContext({ value: origin });
      const editor = new DateEditor();
      await start(editor, ctx);
      const input = dateInput()!;
      input.value = '2030-01-01';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      keydown(input, 'Escape');
      await settle();
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBe(origin);
      editor.onEnd();
    });

    it('清除按钮把值设为 null', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30) });
      const editor = new DateEditor();
      await start(editor, ctx);
      const clear = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('清除'))!;
      clear.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBeNull();
      editor.onEnd();
    });

    it('点外部提交当前的值并移除浮层', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30) });
      const editor = new DateEditor();
      await start(editor, ctx);
      // 浏览器里鼠标按下先于输入框失焦：键入还没提交时点外部，也要按键入的日期提交
      const input = dateInput()!;
      input.focus();
      input.value = '2024-07-07';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toEqual(new Date(2024, 6, 7, 10, 30));
      expect(dateInput()).toBeNull();
      editor.onEnd();
    });

    it('在日历弹层里点击不算点外部，点一天更新值', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30) });
      const editor = new DateEditor();
      await start(editor, ctx);
      document.querySelector<HTMLElement>('[data-slot=date-picker-trigger]')!.click();
      await settle();
      const day = document.querySelector<HTMLElement>('[data-slot=calendar-day][data-value="2024-01-20"]')!;
      expect(editor.isEditorElement(day)).toBe(true);
      day.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      day.click();
      await settle();
      expect(ctx.endEdit).not.toHaveBeenCalled();
      keydown(dateInput()!, 'Enter');
      await settle();
      expect(editor.getValue()).toEqual(new Date(2024, 0, 20, 10, 30));
      editor.onEnd();
    });

    it('在输入框上按下鼠标不结束编辑', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 15, 10, 30) });
      const editor = new DateEditor();
      await start(editor, ctx);
      dateInput()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).not.toHaveBeenCalled();
      editor.onEnd();
    });

    it('onEnd 移除浮层并解除外部点击监听', async () => {
      const ctx = createEditContext();
      const editor = new DateEditor();
      await start(editor, ctx);
      editor.onEnd();
      expect(dateInput()).toBeNull();
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).not.toHaveBeenCalled();
    });

    it('isEditorElement 反映浮层归属', async () => {
      const ctx = createEditContext();
      const editor = new DateEditor();
      await start(editor, ctx);
      expect(editor.isEditorElement(dateInput()!)).toBe(true);
      expect(editor.isEditorElement(ctx.container)).toBe(false);
      expect(editor.isEditorElement(document.body)).toBe(false);
      editor.onEnd();
    });

    it('提交时把焦点还给表格容器', async () => {
      const ctx = createEditContext();
      const focusSpy = vi.spyOn(ctx.container, 'focus');
      const editor = new DateEditor();
      await start(editor, ctx);
      keydown(dateInput()!, 'Enter');
      await settle();
      expect(focusSpy).toHaveBeenCalled();
      editor.onEnd();
    });

    it('日历按钮与翻月按钮有中文读屏名称', async () => {
      const editor = new DateEditor();
      await start(editor, createEditContext({ value: new Date(2024, 0, 15) }));
      expect(document.querySelector('[data-slot=date-picker-trigger]')?.getAttribute('aria-label')).toBe('打开日历');
      document.querySelector<HTMLElement>('[data-slot=date-picker-trigger]')!.click();
      await settle();
      expect(document.querySelector('[data-slot=calendar-previous]')?.getAttribute('aria-label')).toBe('上个月');
      expect(document.querySelector('[data-slot=calendar-next]')?.getAttribute('aria-label')).toBe('下个月');
      editor.onEnd();
    });
  });

  describe('纯日期列', () => {
    it('只给日期选择器，提交所选日历日的 UTC 零点', async () => {
      const ctx = createEditContext({ value: '2024-01-15T00:00:00.000Z' });
      const editor = new DateEditor('date');
      await start(editor, ctx);
      expect(segment('hour')).toBeNull();
      expect(dateInput()?.value).toBe('2024/01/15');
      await commitDate('2024-03-09');
      expect(editor.getValue()).toEqual(new Date('2024-03-09T00:00:00.000Z'));
      editor.onEnd();
    });
  });

  describe('纯时间列', () => {
    it('只给时间输入，改时刻保留原值的本地日期', async () => {
      const ctx = createEditContext({ value: new Date(2024, 0, 2, 9, 30) });
      const editor = new DateEditor('time');
      await start(editor, ctx);
      expect(dateInput()).toBeNull();
      expect(segment('hour')?.value).toBe('09');
      keydown(segment('minute')!, 'ArrowUp');
      await settle();
      keydown(segment('minute')!, 'Enter');
      await settle();
      expect(editor.getValue()).toEqual(new Date(2024, 0, 2, 9, 31));
      editor.onEnd();
    });
  });
});
