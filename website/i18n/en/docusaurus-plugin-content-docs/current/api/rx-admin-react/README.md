# rx-admin-react

`@aiao/rx-admin` 的 React 绑定：`AdminLayout`（侧栏 / 顶栏 / 页签栏 / 内容区 / 页脚 / 状态栏）、偏好抽屉、命令面板、锁屏与水印。外壳由应用用 `createAdminShell` 创建，组件只负责渲染。

## 样式

需要应用自己启用 Tailwind 与 daisyUI。在样式入口引入本包的 Tailwind 源注册和外壳样式契约（后者来自核心包）：

```css
@import 'tailwindcss';
@import '@aiao/rx-admin-react/tailwind.css';
@import '@aiao/rx-admin/admin.css';

@plugin 'daisyui' {
  themes:
    light --default,
    dark --prefersdark,
    dracula;
}
```

`createAdminShell({ themes })` 里的主题必须与这里启用的 daisyUI 主题一致。

## 接入

```tsx
import { createAdminShell } from '@aiao/rx-admin';
import { AdminLayout, AdminShellProvider } from '@aiao/rx-admin-react';
import { Database } from 'lucide-react';
import type { ReactNode } from 'react';
import { Outlet, useLocation, useNavigation } from 'react-router-dom';

const shell = createAdminShell<ReactNode>({
  brand: { title: '工作台' },
  // React Router 去当前这个地址也会多记一条历史：再点一次当前的菜单项、页签时改成替换
  navigate: url => void router.navigate(url, { replace: new URL(url, location.href).href === location.href })
});
shell.attach(); // 首次渲染之前绑定浏览器：主题、布局变量第一帧就位

function Layout() {
  const location = useLocation();
  const navigation = useNavigation();
  return (
    <AdminLayout
      menu={menu}
      url={`${location.pathname}${location.search}`}
      navigating={navigation.state !== 'idle'}
      brandIcon={<Database size={16} />}
    >
      <Outlet />
    </AdminLayout>
  );
}

export const App = () => (
  <AdminShellProvider shell={shell}>
    <Layout />
  </AdminShellProvider>
);
```

`AdminShellProvider` 在挂载期间绑定浏览器（快捷键、主题、布局变量、标题），`attach` 幂等。`AdminLayout` 的属性：

| 属性                 | 说明                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `menu`               | `MenuNode<ReactNode>[]` 导航菜单                                                                                        |
| `url`                | 当前地址（路径 + 查询串），变化时同步页签 / 标题                                                                        |
| `children`           | 路由出口；顶栏与页签右键的「刷新」会重新挂载它                                                                          |
| `navigating`         | 导航进行中，驱动顶部进度条与加载遮罩                                                                                    |
| `brandIcon`          | 没有 Logo 图片时的品牌图标                                                                                              |
| `renderMenuExtra`    | 菜单项右侧附加内容（徽标、计数）                                                                                        |
| `renderHeaderWidget` | 渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`），参数是部件键；位置与显隐由偏好「顶栏部件」列表里的顺序决定 |
| `headerStart/End`    | 顶栏部件区之前 / 之后的扩展内容                                                                                         |
| `statusBarStart/End` | 底部状态栏左 / 右的扩展内容；两侧都没有内容时不渲染状态栏                                                               |

## 状态栏

`statusBarStart` / `statusBarEnd` 是页脚之下的底部状态栏的左右扩展位，装「当前分支、未推送项数、在线状态」这类必须常驻可见的位置与状态信息，不必挤进顶栏：

```tsx
<AdminLayout menu={menu} url={url} statusBarStart={<BranchChip />} statusBarEnd={<SyncStatus />}>
  <Outlet />
</AdminLayout>
```

- **渲染**：两侧都没有内容（`null`、`undefined`、布尔值、空字符串、空数组）时不渲染状态栏，不占高度；任一侧有内容就渲染，另一侧容器留空。内容后到或撤走时状态栏随之出现或卸载。传入了就算有内容，不看它渲染出来是不是空的（返回 `null` 的组件也算），要按条件显示就在传入处判断。
- **位置**：内容列的最后一个子元素，页脚之下、贴住窗口底边；内容区高度自动扣除状态栏，滚到底最后一行不会被遮住。与顶栏同宽：顶栏横跨整个窗口的布局（顶栏 + 侧栏、顶部导航、窄屏）里它也横跨，侧栏导航布局里它在内容列，侧栏仍占满整个高度。
- **显示范围**：三种布局模式、内容最大化与窄屏下都显示；不随页脚、最大化或布局切换隐藏，也没有偏好项可以关掉它。
- **窄屏与放不下时**：始终单行，不换行、不出现横向滚动条。左右两侧各是最小宽度为 0 的弹性容器，空间不足时先收缩右侧（从右往左被裁掉，直到整侧收起），左侧保持自身宽度、至多占满整行。要显示省略号的文字，在自己的元素上加 `truncate`；必须保住的信息放左侧，次要信息放右侧。
- **无障碍**：状态栏是 `role="region"` 地标，名称取自外壳文案 `layout.statusBar`（「状态栏」/ "Status bar"，随语言切换）。DOM 顺序即焦点与读屏顺序：内容区、页脚、状态栏左侧、状态栏右侧。
- **测试钩子**：根元素 `data-testid="admin-status-bar"`、类名 `admin-status-bar`；左右容器 `admin-status-bar-start` / `admin-status-bar-end`。

## Hooks

- `useAdminShell()`：读取最近的外壳，缺少 Provider 时抛错。
- `useAdminStore(store)`：订阅外壳暴露的任一可读存储（`shell.preferences`、`shell.layout`、`shell.tabs`……），值变化时重新渲染。
- `useAdminText()`：翻译外壳文案的函数，语言或目录变化时重新渲染。

```tsx
const { extension } = useAdminStore(shell.preferences);
const pageSize = extension['searchPageSize'] as number;
```

## 其他导出

`Sidebar` / `Brand`、`Header` / `HeaderMenu` / `Breadcrumb`、`Tabbar`、`HeaderWidgets`、`PreferencesDrawer`、`CommandPalette`、`LockScreen`、`Watermark`、`Footer`、`StatusBar`（属性 `start` / `end`）、`MenuTree` 都可单独使用，用来搭建自定义外壳；`AdminLayout` 是它们的默认组合。命令面板与锁屏使用原生 `<dialog>`，焦点陷阱、Esc 与背景惰性由浏览器负责。偏好面板在桌面端宽度下是停靠在右侧的非模态 `<aside>`：占据一列、界面随之变窄（在面板里调整顶栏部件时能实时看到顶栏的变化），焦点与 Esc 由组件管理；移动端宽度下才是覆盖页面的原生模态 `<dialog>`。顶栏按自己的宽度（不是视口宽度）收紧部件，见 `data-density` 与 `shell.compactHeader`。

## Interfaces

| Interface                                                                            | Description                                                                        |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| [AdminLayoutProps](/api/rx-admin-react/interfaces/AdminLayoutProps.md)               | [AdminLayout](/api/rx-admin-react/functions/AdminLayout.md) 的属性。               |
| [AdminShellProviderProps](/api/rx-admin-react/interfaces/AdminShellProviderProps.md) | [AdminShellProvider](/api/rx-admin-react/functions/AdminShellProvider.md) 的属性。 |
| [BrandProps](/api/rx-admin-react/interfaces/BrandProps.md)                           | [Brand](/api/rx-admin-react/functions/Brand.md) 的属性。                           |
| [HeaderProps](/api/rx-admin-react/interfaces/HeaderProps.md)                         | [Header](/api/rx-admin-react/functions/Header.md) 的属性。                         |
| [HeaderWidgetsProps](/api/rx-admin-react/interfaces/HeaderWidgetsProps.md)           | [HeaderWidgets](/api/rx-admin-react/functions/HeaderWidgets.md) 的属性。           |
| [MenuTreeProps](/api/rx-admin-react/interfaces/MenuTreeProps.md)                     | [MenuTree](/api/rx-admin-react/functions/MenuTree.md) 的属性。                     |
| [SidebarProps](/api/rx-admin-react/interfaces/SidebarProps.md)                       | [Sidebar](/api/rx-admin-react/functions/Sidebar.md) 的属性。                       |
| [StatusBarProps](/api/rx-admin-react/interfaces/StatusBarProps.md)                   | [StatusBar](/api/rx-admin-react/functions/StatusBar.md) 的属性。                   |

## Type Aliases

| Type Alias                                                             | Description                          |
| ---------------------------------------------------------------------- | ------------------------------------ |
| [RenderMenuExtra](/api/rx-admin-react/type-aliases/RenderMenuExtra.md) | 菜单项右侧的附加内容（徽标、计数）。 |

## Functions

| Function                                                                    | Description                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [AdminLayout](/api/rx-admin-react/functions/AdminLayout.md)                 | 后台外壳布局：侧栏 / 顶栏 / 页签栏 / 内容区 / 页脚 / 状态栏，外加偏好抽屉、命令面板、锁屏与水印。 布局模式、尺寸、显隐全部由外壳偏好驱动；路由库无关，应用只需传入当前地址并在 `navigate` 回调里跳转。 |
| [AdminShellProvider](/api/rx-admin-react/functions/AdminShellProvider.md)   | 为子树提供外壳，并在挂载期间把外壳绑定到浏览器（快捷键、主题、布局变量、标题）。 为避免首屏闪烁，建议在首次渲染之前就调用 `shell.attach()`；`attach` 幂等。                                            |
| [Brand](/api/rx-admin-react/functions/Brand.md)                             | 品牌区：Logo 图片、图标与应用名，点击回首页。                                                                                                                                                          |
| [Breadcrumb](/api/rx-admin-react/functions/Breadcrumb.md)                   | 面包屑：当前页在菜单中的路径。                                                                                                                                                                         |
| [CommandPalette](/api/rx-admin-react/functions/CommandPalette.md)           | 命令面板：聚合菜单、命令与应用注册的来源（如全文搜索），键盘上下选择、回车执行。                                                                                                                       |
| [Footer](/api/rx-admin-react/functions/Footer.md)                           | 页脚：版权信息与备案号。                                                                                                                                                                               |
| [Header](/api/rx-admin-react/functions/Header.md)                           | 顶栏：菜单开关、品牌（顶栏布局时）、水平菜单、面包屑与部件。                                                                                                                                           |
| [HeaderMenu](/api/rx-admin-react/functions/HeaderMenu.md)                   | 顶部导航的水平菜单：分组悬停展开子项。                                                                                                                                                                 |
| [HeaderWidgets](/api/rx-admin-react/functions/HeaderWidgets.md)             | 顶栏部件区：按偏好的顺序与显隐渲染内置部件与应用登记的自定义部件。                                                                                                                                     |
| [interceptNavigation](/api/rx-admin-react/functions/interceptNavigation.md) | 普通左键点击由外壳接管为 SPA 导航；带修饰键、中键仍交给浏览器（新标签打开）。                                                                                                                          |
| [LockScreen](/api/rx-admin-react/functions/LockScreen.md)                   | 锁屏：ui-sdk 模态对话框遮住界面（页面其余部分惰化、焦点陷在对话框里），不可关闭：Esc 与点击背景都无效，只有解锁才收起； 未设置密码时先要求设置，忘记密码可重置（数据不受影响）。                       |
| [MenuTree](/api/rx-admin-react/functions/MenuTree.md)                       | 侧栏菜单树：分组可折叠，当前页高亮，折叠为图标轨时压平。                                                                                                                                               |
| [PreferencesDrawer](/api/rx-admin-react/functions/PreferencesDrawer.md)     | 偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。                                                                                                                                   |
| [Sidebar](/api/rx-admin-react/functions/Sidebar.md)                         | 侧栏：品牌、菜单树、折叠按钮、宽度拖拽；折叠时可悬停展开，移动端是抽屉。                                                                                                                               |
| [StatusBar](/api/rx-admin-react/functions/StatusBar.md)                     | 底部状态栏：位于页脚之下、贴住窗口底边，左右各一个扩展位，装必须常驻可见的位置与状态信息。                                                                                                             |
| [Tabbar](/api/rx-admin-react/functions/Tabbar.md)                           | 页签栏：多页签、固定、拖拽 / 键盘排序、右键菜单、中键关闭、滚轮横向滚动； 切换页面时自动滚到当前页签，放不下的页签收进最后的「更多页签」菜单。                                                         |
| [useAdminShell](/api/rx-admin-react/functions/useAdminShell.md)             | 读取最近的外壳。                                                                                                                                                                                       |
| [useAdminStore](/api/rx-admin-react/functions/useAdminStore.md)             | 订阅一个外壳存储，返回当前快照；值变化时重新渲染。                                                                                                                                                     |
| [useAdminText](/api/rx-admin-react/functions/useAdminText.md)               | 翻译函数，语言或目录变化时重新渲染。                                                                                                                                                                   |
| [Watermark](/api/rx-admin-react/functions/Watermark.md)                     | 水印：平铺的旋转文字覆盖层，不拦截任何交互。                                                                                                                                                           |
