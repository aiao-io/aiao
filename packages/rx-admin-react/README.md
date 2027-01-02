# @aiao/rx-admin-react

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
