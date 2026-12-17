// @vitest-environment happy-dom

/**
 * NumberEditor —— 表格数字列的单元格编辑器（US-548 阶段 F）。
 *
 * 小数与整数用 `@ui-sdk/web` 的数字输入：提交时超出上下限拉回边界，整数与有显式步长的列对齐到步长，
 * 没有显式步长的小数保留输入的精度。bigint 模式仍是带校验提示的文本输入（下方原有用例）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NumberEditor } from '../../../entity-table/editors/number-editor.js';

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

/** bigint 模式的文本输入框。 */
function getInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('body > input');
  if (!input) throw new Error('editor input not found');
  return input;
}

/** bigint 模式的错误提示。 */
function getTooltip(): HTMLDivElement {
  const tooltip = Array.from(document.querySelectorAll('div')).find(d => d.style.zIndex === '10000');
  if (!tooltip) throw new Error('tooltip not found');
  return tooltip;
}

function keydown(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 30));

async function start(editor: NumberEditor, ctx: EditorContextLike): Promise<void> {
  editor.onStart(ctx as never);
  await settle();
}

function control(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('[data-slot=number-input-control]');
}

async function commitText(text: string): Promise<void> {
  const input = control()!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  keydown(input, 'Enter');
  await settle();
}

describe('NumberEditor', () => {
  describe('decimal / integer (ui-sdk NumberInput)', () => {
    beforeEach(() => {
      document.documentElement.lang = 'zh-Hans';
    });

    afterEach(() => {
      vi.restoreAllMocks();
      document.body.innerHTML = '';
    });

    it('declares the editor types', () => {
      expect(new NumberEditor().editorType).toBe('number-editor');
      expect(new NumberEditor(true).editorType).toBe('integer-editor');
    });

    it('pre-fills the number input from the origin and uses no native number input', async () => {
      const editor = new NumberEditor();
      await start(editor, createEditContext({ value: 4.5 }));
      expect(control()?.value).toBe('4.5');
      expect(control()?.inputMode).toBe('decimal');
      expect(document.querySelector('input[type=number]')).toBeNull();
      expect(document.querySelector('[data-slot=number-input-increment]')?.getAttribute('aria-label')).toBe('增加');
      editor.onEnd();
    });

    it('the overlay carries the style hook data-rx-ui-editor="number"', async () => {
      // 样式表（ui-editor-styles）按 [data-rx-ui-editor] 限定作用域；属性名与 dataset 键要同步改名，否则样式钩子悄悄失效
      const editor = new NumberEditor();
      await start(editor, createEditContext({ value: 4.5 }));
      expect(document.querySelector('[data-rx-ui-editor="number"]')).not.toBeNull();
      editor.onEnd();
    });

    it('parses string origins; invalid and empty origins are null', async () => {
      for (const [value, shown, parsed] of [
        ['12.25', '12.25', 12.25],
        ['abc', '', null],
        [null, '', null],
        ['', '', null]
      ] as const) {
        const editor = new NumberEditor();
        await start(editor, createEditContext({ value }));
        expect(control()?.value).toBe(shown);
        expect(editor.getValue()).toBe(parsed);
        editor.onEnd();
        document.body.innerHTML = '';
      }
    });

    it('prefers the table cell origin value over ctx.value', async () => {
      const editor = new NumberEditor();
      await start(editor, createEditContext({ value: 1, table: { getCellOriginValue: () => 7 } }));
      expect(control()?.value).toBe('7');
      editor.onEnd();
    });

    it('commits a typed decimal on Enter, keeping its precision', async () => {
      const ctx = createEditContext({ value: 1 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      await commitText('4.567');
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBe(4.567);
      editor.onEnd();
    });

    it('commits on Tab', async () => {
      const ctx = createEditContext({ value: 1 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      const input = control()!;
      input.value = '9';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      keydown(input, 'Tab');
      await settle();
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBe(9);
      editor.onEnd();
    });

    it('commits null when the input is cleared', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      await commitText('');
      expect(editor.getValue()).toBeNull();
      editor.onEnd();
    });

    it('invalid text falls back to the current value', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      await commitText('abc');
      expect(editor.getValue()).toBe(3);
      editor.onEnd();
    });

    it('Escape restores the original value', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      const input = control()!;
      input.value = '8';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      keydown(input, 'Escape');
      await settle();
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBe(3);
      editor.onEnd();
    });

    it('ArrowUp steps the value; the step buttons are inside the editor', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      keydown(control()!, 'ArrowUp');
      await settle();
      const increment = document.querySelector<HTMLElement>('[data-slot=number-input-increment]')!;
      expect(editor.isEditorElement(increment)).toBe(true);
      increment.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).not.toHaveBeenCalled();
      keydown(control()!, 'Enter');
      await settle();
      expect(editor.getValue()).toBe(4);
      editor.onEnd();
    });

    it('outside mousedown commits the typed value', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      const input = control()!;
      input.focus();
      input.value = '6.5';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBe(6.5);
      expect(control()).toBeNull();
      editor.onEnd();
    });

    it('adjustPosition before onStart is a no-op; isEditorElement reflects membership', async () => {
      const editor = new NumberEditor();
      expect(() => editor.adjustPosition({ left: 0, top: 0, width: 10, height: 10 })).not.toThrow();
      const ctx = createEditContext({ value: 3 });
      await start(editor, ctx);
      expect(editor.isEditorElement(control()!)).toBe(true);
      expect(editor.isEditorElement(ctx.container)).toBe(false);
      editor.onEnd();
    });

    it('onEnd removes the editor and unbinds the outside listener', async () => {
      const ctx = createEditContext({ value: 3 });
      const editor = new NumberEditor();
      await start(editor, ctx);
      editor.onEnd();
      expect(control()).toBeNull();
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      expect(ctx.endEdit).not.toHaveBeenCalled();
    });

    it('refocuses the table container when committing', async () => {
      const ctx = createEditContext({ value: 3 });
      const focusSpy = vi.spyOn(ctx.container, 'focus');
      const editor = new NumberEditor();
      await start(editor, ctx);
      keydown(control()!, 'Enter');
      await settle();
      expect(focusSpy).toHaveBeenCalled();
      editor.onEnd();
    });

    describe('integer mode', () => {
      it('uses a numeric inputMode and parses the origin with parseInt', async () => {
        const editor = new NumberEditor(true);
        await start(editor, createEditContext({ value: '3.7' }));
        expect(control()?.inputMode).toBe('numeric');
        expect(editor.getValue()).toBe(3);
        editor.onEnd();
      });

      it('snaps a typed decimal to a whole number', async () => {
        const editor = new NumberEditor(true);
        await start(editor, createEditContext({ value: 1 }));
        await commitText('3.6');
        expect(editor.getValue()).toBe(4);
        editor.onEnd();
      });

      it('accepts a negative integer', async () => {
        const editor = new NumberEditor(true);
        await start(editor, createEditContext({ value: 1 }));
        await commitText('-7');
        expect(editor.getValue()).toBe(-7);
        editor.onEnd();
      });
    });

    describe('value bounds', () => {
      const bounds = { min: 1, max: 5, step: 0.5 };

      it('clamps a value below min or above max to the bound', async () => {
        for (const [text, expected] of [
          ['0', 1],
          ['9', 5]
        ] as const) {
          const editor = new NumberEditor(false, bounds);
          await start(editor, createEditContext({ value: 3 }));
          await commitText(text);
          expect(editor.getValue()).toBe(expected);
          editor.onEnd();
          document.body.innerHTML = '';
        }
      });

      it('snaps an off-step value and keeps an on-step value', async () => {
        for (const [text, expected] of [
          ['3.3', 3.5],
          ['4.5', 4.5]
        ] as const) {
          const editor = new NumberEditor(false, bounds);
          await start(editor, createEditContext({ value: 3 }));
          await commitText(text);
          expect(editor.getValue()).toBe(expected);
          editor.onEnd();
          document.body.innerHTML = '';
        }
      });
    });
  });

  describe('bigint (text input)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
      vi.restoreAllMocks();
      document.body.innerHTML = '';
    });

    describe('bigint mode', () => {
      it('declares the bigint-editor type and numeric inputMode', () => {
        const editor = new NumberEditor(false, { bigint: true });
        expect(editor.editorType).toBe('bigint-editor');
        editor.onStart(createEditContext() as never);
        vi.advanceTimersByTime(10);

        expect(getInput().inputMode).toBe('numeric');

        editor.onEnd();
      });

      it('parses a string origin as bigint', () => {
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(createEditContext({ value: '42' }) as never);
        vi.advanceTimersByTime(10);

        expect(getInput().value).toBe('42');
        expect(editor.getValue()).toBe(42n);

        editor.onEnd();
      });

      it('parses a native bigint origin', () => {
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(createEditContext({ value: -7n }) as never);
        vi.advanceTimersByTime(10);

        expect(getInput().value).toBe('-7');
        expect(editor.getValue()).toBe(-7n);

        editor.onEnd();
      });

      it('treats a decimal origin as null', () => {
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(createEditContext({ value: '42.5' }) as never);
        vi.advanceTimersByTime(10);

        expect(getInput().value).toBe('');
        expect(editor.getValue()).toBeNull();

        editor.onEnd();
      });

      it('rejects a decimal input on commit', () => {
        const ctx = createEditContext();
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(ctx as never);
        vi.advanceTimersByTime(10);

        const input = getInput();
        input.value = '3.5';
        keydown(input, 'Enter');

        expect(ctx.endEdit).not.toHaveBeenCalled();
        expect(getTooltip().textContent).toContain('请输入 64 位整数');

        editor.onEnd();
      });

      it('commits a negative bigint', () => {
        const ctx = createEditContext();
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(ctx as never);
        vi.advanceTimersByTime(10);

        const input = getInput();
        input.value = '-9223372036854775808';
        keydown(input, 'Enter');

        expect(ctx.endEdit).toHaveBeenCalledTimes(1);
        expect(editor.getValue()).toBe(-9223372036854775808n);

        editor.onEnd();
      });

      it('commits null for a blank input', () => {
        const ctx = createEditContext({ value: 42n });
        const editor = new NumberEditor(false, { bigint: true });
        editor.onStart(ctx as never);
        vi.advanceTimersByTime(10);

        const input = getInput();
        input.value = '';
        keydown(input, 'Enter');

        expect(ctx.endEdit).toHaveBeenCalledTimes(1);
        expect(editor.getValue()).toBeNull();

        editor.onEnd();
      });
    });
  });
});
