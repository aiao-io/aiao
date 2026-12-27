/**
 * @fileoverview 行菜单的键盘操作：哪些按键打开它、打开后怎么在菜单项之间移动（纯 DOM，三端同名移植）。
 */

/** 按键判定要读的那几样：原生 `KeyboardEvent` 与 React 的合成键盘事件都满足。 */
export type MenuKeyEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>;

/**
 * 这个按键是不是「打开右键菜单」：菜单键，或 Shift+F10。
 *
 * @remarks
 * 不能只靠浏览器把按键变成 `contextmenu`：macOS 的浏览器不做这件事，而桌面宽度下行尾的 ⋯ 按钮是隐藏的，
 * 只监听 `contextmenu` 的行在 macOS 上用键盘打不开菜单。
 */
export const isMenuKey = (event: Pick<MenuKeyEvent, 'key' | 'shiftKey'>): boolean =>
  event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);

/**
 * 菜单里的方向键：↑ ↓ 在菜单项之间循环，Home / End 去首尾；其余按键不管。
 *
 * @param menu - `role="menu"` 的元素
 * @param event - 菜单 DOM 里发出的 keydown
 */
export const moveMenuFocus = (menu: HTMLElement, event: MenuKeyEvent): void => {
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const current = items.findIndex(item => item === document.activeElement);
  const targets: Record<string, number> = {
    ArrowDown: (current + 1) % items.length,
    ArrowUp: current <= 0 ? items.length - 1 : current - 1,
    Home: 0,
    End: items.length - 1
  };
  const next = items[targets[event.key]];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
};
