/**
 * 外壳里 ui-sdk 菜单（Menu）的外观：ui-sdk 的部件不带样式，这里用 daisyUI 主题变量与 Tailwind 的 `data-[…]` 变体着色。
 * 语言、时区、页签右键菜单共用，三端（React / Angular / Vue）取同一套类名。
 */

/** 菜单弹层。 */
export const MENU_CONTENT_CLASS =
  'bg-base-100 rounded-box border-base-300 z-50 min-w-40 border p-1 shadow-lg outline-none';

/** 菜单项（含单选项）：键盘焦点或指针悬停时高亮，停用项保持可聚焦但变淡。 */
export const MENU_ITEM_CLASS =
  'rounded-field flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start text-sm outline-none select-none data-[highlighted]:bg-base-200 data-[disabled]:cursor-default data-[disabled]:opacity-40';

/** 菜单分组标题。 */
export const MENU_GROUP_LABEL_CLASS = 'px-3 pt-2 pb-1 text-xs font-semibold opacity-70';

/** 开关的轨道（ui-sdk Switch）：勾选时主色，键盘焦点有描边，停用变淡。 */
export const SWITCH_CLASS =
  'bg-base-300 aria-checked:bg-primary focus-visible:outline-primary flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';

/** 开关的滑块：勾选时滑向另一端。 */
export const SWITCH_THUMB_CLASS =
  'bg-base-100 size-4 rounded-full shadow-sm data-[checked]:translate-x-4 motion-safe:transition-transform';
