import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setBasePath } from './base-path.js';
import {
  canLeaveSpace,
  focusOpenForm,
  markUnsavedInput,
  registerSpaceLeaveGuard,
  reportSpaceUnsaved,
  spaceUnsavedPath
} from './space-leave.js';

describe('离开空间的拦截（ADMIN-US-237 AC#8）', () => {
  it('没有登记时放行；登记后按判定函数，判定函数只收到路径；撤销后放行，旧的撤销不影响新登记的', () => {
    expect(canLeaveSpace('/dashboard')).toBe(true);
    const guard = vi.fn(() => false);
    const undo = registerSpaceLeaveGuard(guard);
    expect(canLeaveSpace('/s/a~b/history?x=1#y')).toBe(false);
    expect(guard).toHaveBeenCalledWith('/s/a~b/history');
    const next = registerSpaceLeaveGuard(() => true);
    undo();
    expect(canLeaveSpace('/dashboard')).toBe(true);
    next();
    expect(canLeaveSpace('/dashboard')).toBe(true);
  });
});

describe('记下未保存输入所在的页面', () => {
  afterEach(() => {
    setBasePath('/');
    vi.unstubAllGlobals();
  });
  it('应用在子路径下时记的是路由路径，与导航守卫拿到的同一口径', () => {
    setBasePath('/admin/');
    vi.stubGlobal('location', { pathname: '/admin/entities/assets/Asset' });
    reportSpaceUnsaved(true);
    expect(spaceUnsavedPath()).toBe('/entities/assets/Asset');
    reportSpaceUnsaved(false);
    expect(spaceUnsavedPath()).toBeNull();
  });
});

describe('被未保存的输入拦下时回到表单（契约 C07，ADMIN-US-287 AC#11）', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** 一页：页面里的普通输入框、标出有未保存输入的内联输入框，可选一个打开着的对话框。 */
  function page(dialog: boolean) {
    const window = new Window();
    vi.stubGlobal('document', window.document);
    const plain = window.document.createElement('input');
    const inline = window.document.createElement('textarea');
    window.document.body.append(plain, inline);
    const modal = window.document.createElement('dialog');
    const field = window.document.createElement('input');
    modal.append(field);
    if (dialog) {
      modal.setAttribute('open', '');
      window.document.body.append(modal);
    }
    return { plain, inline, field, window };
  }

  it('对话框开着时焦点回到对话框里的输入框', () => {
    const { inline, field, window } = page(true);
    markUnsavedInput(inline as unknown as HTMLElement, true);
    focusOpenForm();
    expect(window.document.activeElement).toBe(field);
  });

  it('不在对话框里的输入框（订单页的处理备注）标出有未保存的输入时，焦点回到它；撤掉标记之后不再找它', () => {
    const { plain, inline, window } = page(false);
    markUnsavedInput(inline as unknown as HTMLElement, true);
    focusOpenForm();
    expect(window.document.activeElement).toBe(inline);
    inline.blur();
    markUnsavedInput(inline as unknown as HTMLElement, false);
    focusOpenForm();
    expect(window.document.activeElement).not.toBe(inline);
    expect(window.document.activeElement).not.toBe(plain);
  });
});
