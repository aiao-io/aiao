import type { AdminShell, MenuNode, WidgetKey } from '@aiao/rxdb-admin';
import type { Component } from 'vue';

/** {@link AdminShellProvider} 的属性。 */
export interface AdminShellProviderProps {
  /**
   * 由 `createAdminShell` 创建的外壳，图标类型为 Vue 组件。
   * 挂载期间不可替换（需要替换时给 Provider 加 `key` 重建）；外壳内部是带 `#private` 字段的类实例，
   * 不要放进 `ref()` / `reactive()`（深层代理读不到私有字段），需要响应式持有时用 `shallowRef` 或 `markRaw`。
   */
  readonly shell: AdminShell<Component>;
}

/** {@link AdminLayout} 的属性；路由出口是默认插槽，其余扩展点见插槽签名。 */
export interface AdminLayoutProps {
  /** 导航菜单。 */
  readonly menu: readonly MenuNode<Component>[];
  /** 可见导航树，缺省使用完整菜单。完整菜单仍用于页签标题与命令面板。 */
  readonly navigationMenu?: readonly MenuNode<Component>[];
  /** 当前路由地址（路径 + 查询串），路由变化时外壳据此同步页签、标题与面包屑。 */
  readonly url: string;
  /** 导航进行中（懒加载路由、loader），驱动顶部进度条与加载遮罩。 */
  readonly navigating?: boolean;
  /** 显式控制顶栏菜单开关的显示，缺省按「提供了 sidebar-end 插槽」推导；移动端始终显示。 */
  readonly menuToggle?: boolean;
  /** 已移到其他区域的顶栏部件。 */
  readonly hiddenHeaderWidgets?: readonly WidgetKey[];
}

/**
 * 菜单项右侧附加内容（徽标、计数）的作用域插槽签名，对应 React 的 `renderMenuExtra`。
 * 在 {@link AdminLayout} / {@link Sidebar} 上插槽名是 `menu-extra`，在 {@link MenuTree} 上是 `extra`。
 */
export type RenderMenuExtra = (props: { readonly node: MenuNode<Component> }) => unknown;

/**
 * 应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的作用域插槽签名，对应 React 的 `renderHeaderWidget`。
 * 在 {@link AdminLayout} / {@link Header} / {@link HeaderWidgets} 上插槽名都是 `header-widget`，参数 `widget` 是部件键；
 * 内容包在 `span.admin-widget[data-widget]` 里，位置与显隐由偏好里的顺序决定，没有提供插槽时该部件不显示内容。
 */
export type RenderHeaderWidget = (props: { readonly widget: WidgetKey }) => unknown;

/** {@link Sidebar} 的属性；品牌图标与菜单项附加内容走 `brand-icon` / `menu-extra` 插槽。 */
export interface SidebarProps {
  /** 菜单树。 */
  readonly menu: readonly MenuNode<Component>[];
}

/** {@link Brand} 的属性：Vue 版没有属性，没有 Logo 图片时显示的图标走 `icon` 插槽。 */
export type BrandProps = Record<string, never>;

/** {@link MenuTree} 的属性；菜单项右侧附加内容走 `extra` 插槽。 */
export interface MenuTreeProps {
  /** 菜单树。 */
  readonly nodes: readonly MenuNode<Component>[];
  /** 折叠为图标轨（只渲染叶子的图标）。 */
  readonly rail: boolean;
}

/**
 * {@link Header} 的属性；品牌图标、扩展内容与自定义部件走 `brand-icon` / `start` / `end` / `header-widget` 插槽。
 */
export interface HeaderProps {
  /** 菜单树（顶部导航模式渲染为水平菜单）。 */
  readonly menu: readonly MenuNode<Component>[];
  /** 只要显示侧栏，就在顶栏保留开关。 */
  readonly alwaysToggleSidebar?: boolean;
  /** 显式控制菜单开关的显示（覆盖 {@link alwaysToggleSidebar} 的推导）；移动端始终显示。 */
  readonly menuToggle?: boolean;
  /** 已移到其他区域的部件。 */
  readonly hiddenWidgets?: readonly WidgetKey[];
}

/** {@link HeaderWidgets} 的属性；应用登记的自定义部件（`AdminShellOptions.widgets`）的内容走 `header-widget` 插槽。 */
export interface HeaderWidgetsProps {
  /** 已移到其他区域的部件。 */
  readonly hidden?: readonly WidgetKey[];
}
