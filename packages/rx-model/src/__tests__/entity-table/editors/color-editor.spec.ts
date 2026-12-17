// @vitest-environment happy-dom

/**
 * ColorEditor —— 表格颜色列的单元格编辑器（US-548 阶段 F）。
 *
 * 用 `@ui-sdk/web` 的取色器：色块按钮打开取色弹层（渲染在编辑器浮层里），文本框可输入任意 CSS 颜色，
 * 值统一为 `#rrggbb`；「清除」按钮提交 null。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ColorEditor } from '../../../entity-table/editors/color-editor.js';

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

const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 30));

async function start(editor: ColorEditor, ctx: EditorContextLike): Promise<void> {
  editor.onStart(ctx as never);
  await settle();
}

function textInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>('[data-slot=color-picker-input]');
}

function keydown(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

async function commitText(text: string): Promise<void> {
  const input = textInput()!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  keydown(input, 'Enter');
  await settle();
}

describe('ColorEditor', () => {
  beforeEach(() => {
    document.documentElement.lang = 'zh-Hans';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('declares the color-editor type', () => {
    expect(new ColorEditor().editorType).toBe('color-editor');
  });

  it('pre-fills the text input from origin and uses no native color input', async () => {
    const editor = new ColorEditor();
    await start(editor, createEditContext({ value: '#22C55E' }));
    expect(textInput()?.value).toBe('#22c55e');
    expect(document.querySelector('input[type=color]')).toBeNull();
    expect(document.querySelector('[data-slot=popover-trigger]')?.getAttribute('aria-label')).toBe('打开取色器');
    editor.onEnd();
  });

  it('the overlay carries the style hook data-rx-ui-editor="color"', async () => {
    // 样式表（ui-editor-styles）按 [data-rx-ui-editor] 限定作用域；属性名与 dataset 键要同步改名，否则样式钩子悄悄失效
    const editor = new ColorEditor();
    await start(editor, createEditContext({ value: '#22C55E' }));
    expect(document.querySelector('[data-rx-ui-editor="color"]')).not.toBeNull();
    editor.onEnd();
  });

  it('normalizes an origin without the # prefix', async () => {
    const editor = new ColorEditor();
    await start(editor, createEditContext({ value: '22c55e' }));
    expect(textInput()?.value).toBe('#22c55e');
    editor.onEnd();
  });

  it('keeps an empty origin as null when nothing changes', async () => {
    for (const value of [null, '', 'not-a-color']) {
      const ctx = createEditContext({ value });
      const editor = new ColorEditor();
      await start(editor, ctx);
      keydown(textInput()!, 'Enter');
      await settle();
      expect(ctx.endEdit).toHaveBeenCalledTimes(1);
      expect(editor.getValue()).toBeNull();
      editor.onEnd();
      document.body.innerHTML = '';
    }
  });

  it('commits any typed CSS color as #rrggbb on Enter', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    await commitText('red');
    expect(ctx.endEdit).toHaveBeenCalledTimes(1);
    expect(editor.getValue()).toBe('#ff0000');
    editor.onEnd();
  });

  it('invalid text falls back to the current color', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    await commitText('nope');
    expect(editor.getValue()).toBe('#22c55e');
    editor.onEnd();
  });

  it('the clear button commits null', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    const clear = [...document.querySelectorAll('button')].find(button => button.textContent?.includes('清除'))!;
    clear.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(ctx.endEdit).toHaveBeenCalledTimes(1);
    expect(editor.getValue()).toBeNull();
    editor.onEnd();
  });

  it('Escape restores the original value', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    const input = textInput()!;
    input.value = 'blue';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    keydown(input, 'Escape');
    await settle();
    expect(ctx.endEdit).toHaveBeenCalledTimes(1);
    expect(editor.getValue()).toBe('#22c55e');
    editor.onEnd();
  });

  it('outside mousedown commits the typed color', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    const input = textInput()!;
    input.focus();
    input.value = '#3b82f6';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(ctx.endEdit).toHaveBeenCalledTimes(1);
    expect(editor.getValue()).toBe('#3b82f6');
    expect(textInput()).toBeNull();
    editor.onEnd();
  });

  it('the picker popup renders inside the editor and keeps editing when clicked', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    document.querySelector<HTMLElement>('[data-slot=popover-trigger]')!.click();
    await settle();
    const thumb = document.querySelector<HTMLElement>('[data-slot=color-picker-slider-thumb]')!;
    expect(editor.isEditorElement(thumb)).toBe(true);
    thumb.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    keydown(thumb, 'ArrowRight');
    await settle();
    expect(ctx.endEdit).not.toHaveBeenCalled();
    keydown(thumb, 'Escape');
    await settle();
    expect(ctx.endEdit).not.toHaveBeenCalled();
    keydown(textInput()!, 'Enter');
    await settle();
    expect(editor.getValue()).not.toBe('#22c55e');
    expect(editor.getValue()).toMatch(/^#[0-9a-f]{6}$/);
    editor.onEnd();
  });

  it('isEditorElement reflects editor membership', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    expect(editor.isEditorElement(textInput()!)).toBe(true);
    expect(editor.isEditorElement(ctx.container)).toBe(false);
    editor.onEnd();
  });

  it('onEnd removes the editor and unbinds the outside listener', async () => {
    const ctx = createEditContext({ value: '#22c55e' });
    const editor = new ColorEditor();
    await start(editor, ctx);
    editor.onEnd();
    expect(textInput()).toBeNull();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(ctx.endEdit).not.toHaveBeenCalled();
  });
});
