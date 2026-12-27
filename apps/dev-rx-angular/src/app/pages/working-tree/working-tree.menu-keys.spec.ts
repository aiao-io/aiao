import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMenuKey, moveMenuFocus } from './working-tree.menu-keys';

describe('行菜单的键盘操作', () => {
  afterEach(() => document.body.replaceChildren());

  it('菜单键与 Shift+F10 打开菜单，单按 F10 与别的键不算', () => {
    expect(isMenuKey({ key: 'ContextMenu', shiftKey: false })).toBe(true);
    expect(isMenuKey({ key: 'F10', shiftKey: true })).toBe(true);
    expect(isMenuKey({ key: 'F10', shiftKey: false })).toBe(false);
    expect(isMenuKey({ key: 'Enter', shiftKey: true })).toBe(false);
  });

  it('↑ ↓ 在菜单项之间循环并跳过分隔线，Home / End 去首尾，其余按键不拦', () => {
    const menu = document.createElement('div');
    menu.innerHTML =
      '<button role="menuitem">a</button><div role="separator"></div><button role="menuitem">b</button><button role="menuitem">c</button>';
    document.body.append(menu);
    const press = (key: string) => {
      const preventDefault = vi.fn();
      moveMenuFocus(menu, { key, shiftKey: false, preventDefault });
      return { focused: document.activeElement?.textContent, prevented: preventDefault.mock.calls.length === 1 };
    };
    menu.querySelector('button')!.focus();
    expect(press('ArrowDown')).toEqual({ focused: 'b', prevented: true });
    expect(press('End')).toEqual({ focused: 'c', prevented: true });
    expect(press('ArrowDown')).toEqual({ focused: 'a', prevented: true });
    expect(press('ArrowUp')).toEqual({ focused: 'c', prevented: true });
    expect(press('Home')).toEqual({ focused: 'a', prevented: true });
    expect(press('Tab')).toEqual({ focused: 'a', prevented: false });
  });
});
