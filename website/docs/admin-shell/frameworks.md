# 三端用法

三个绑定包只做渲染：外壳由应用用 `@aiao/rx-admin` 的 `createAdminShell` 创建，三端的 DOM 结构、CSS 类名、`aria-*` 与 `data-testid` 一致，样式共用同一份 `admin.css`，所以同一套端到端用例可以对三端复用。差异只在框架惯用法上。

## 样式接入

外壳样式由应用的 Tailwind + daisyUI 管线生成，包不发布编译样式。在样式入口引入绑定包的 `tailwind.css`（让 Tailwind 扫描组件里用到的类）和核心包的 `admin.css`：

```css
@import 'tailwindcss';
@import '@aiao/rx-admin-react/tailwind.css'; /* 或 -vue / -angular */
@import '@aiao/rx-admin/admin.css';

@plugin 'daisyui' {
  themes:
    light --default,
    dark --prefersdark,
    dracula;
}
```

`createAdminShell({ themes })` 里的主题必须与这里启用的 daisyUI 主题一致。

## React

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
      renderMenuExtra={node => <span className="badge badge-ghost badge-xs">{counts[node.id]}</span>}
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

菜单是 `MenuNode<ReactNode>[]`，图标由应用决定尺寸。读取外壳状态用 `useAdminStore(store)`，翻译外壳文案用 `useAdminText()`。

## Vue

```ts
// shell.ts
export const shell = createAdminShell<Component>({
  brand: { title: '工作台' },
  navigate: url => void router.push(url)
});

// main.ts：先 shell.attach() 再 createApp(App).mount()
```

```vue
<template>
  <AdminShellProvider :shell="shell">
    <AdminLayout :menu="menu" :navigating="navigating" :url="route.fullPath">
      <template #brand-icon><Database :size="16" /></template>
      <template #menu-extra="{ node }">
        <span class="badge badge-ghost badge-xs">{{ counts[node.id] }}</span>
      </template>
      <RouterView />
    </AdminLayout>
  </AdminShellProvider>
</template>
```

菜单是 `MenuNode<Component>[]`，图标用 `@lucide/vue` 组件，外壳按 16px 渲染。React 的 `brandIcon` / `renderMenuExtra` / `headerStart` / `headerEnd` / `statusBarStart` / `statusBarEnd` 在 Vue 里是插槽 `brand-icon` / `menu-extra`（作用域参数 `{ node }`）/ `header-start` / `header-end` / `status-bar-start` / `status-bar-end`。读取外壳状态用 `useAdminStore(store)`（返回只读 `ref`），翻译用 `useAdminText()`。

**外壳不要放进 `ref()` / `reactive()`**：它是带 `#private` 字段的类实例，Vue 的深层代理读不到私有字段；`AdminShellProvider` 的 `shell` 在组件生命周期内不可替换，需要替换时给 Provider 加 `key`。

## Angular

```ts
export const shell = createAdminShell<AdminIcon>({
  brand: { title: '工作台' },
  navigate: url => void router.navigateByUrl(url)
});

bootstrapApplication(App, { providers: [provideZonelessChangeDetection(), provideAdminShell(shell)] });
```

```html
<rx-admin-layout [menu]="menu" [menuExtra]="extra" [navigating]="navigating()" [url]="url()">
  <svg [lucideIcon]="Database" [size]="16" brandIcon></svg>
  <router-outlet *rxAdminPage />
</rx-admin-layout>
<ng-template #extra let-node><span class="badge badge-ghost badge-xs">0</span></ng-template>
```

`provideAdminShell(shell)` 在环境初始化时（早于任何组件渲染）绑定浏览器。菜单是 `MenuNode<AdminIcon>[]`（`AdminIcon` 即 `@lucide/angular` 的图标输入），**须是稳定引用**，外壳按 16px 渲染图标。读取外壳状态用 `injectAdminStore(store)`（返回 `Signal`），翻译用 `injectAdminText()`，都要在注入上下文里调用。

## API 对照

| 能力           | React                             | Vue                                        | Angular                                         |
| -------------- | --------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| 提供外壳       | `<AdminShellProvider shell>`      | `<AdminShellProvider :shell>`              | `provideAdminShell(shell)`                      |
| 读取外壳       | `useAdminShell()`                 | `useAdminShell()`                          | `injectAdminShell()`                            |
| 订阅存储       | `useAdminStore(store)` → 值       | `useAdminStore(store)` → 只读 `ref`        | `injectAdminStore(store)` → `Signal`            |
| 外壳文案       | `useAdminText()`                  | `useAdminText()`                           | `injectAdminText()`                             |
| 布局           | `<AdminLayout>`                   | `<AdminLayout>`                            | `<rx-admin-layout>`                             |
| 菜单图标类型   | `ReactNode`                       | `Component`                                | `AdminIcon`                                     |
| 路由出口       | `children`                        | 默认插槽                                   | 默认投影；刷新重建需 `*rxAdminPage`             |
| 品牌图标       | `brandIcon`                       | 插槽 `brand-icon`                          | 投影 `[brandIcon]`                              |
| 菜单项附加内容 | `renderMenuExtra(node)`           | 插槽 `menu-extra`（`{ node }`）            | 输入 `menuExtra`（`TemplateRef`，`let-node`）   |
| 顶栏扩展       | `headerStart` / `headerEnd`       | 插槽 `header-start` / `header-end`         | 投影 `[headerStart]` / `[headerEnd]`            |
| 自定义顶栏部件 | `renderHeaderWidget(key)`         | 作用域插槽 `header-widget`（`{ widget }`） | 输入 `headerWidget`（`TemplateRef`，`let-key`） |
| 状态栏扩展     | `statusBarStart` / `statusBarEnd` | 插槽 `status-bar-start` / `status-bar-end` | 投影 `[statusBarStart]` / `[statusBarEnd]`      |

### 底部状态栏

`AdminLayout` 在页脚之下提供一条底部状态栏，左右各一个扩展位，装「当前分支、未推送项数、在线状态」这类必须常驻可见的位置与状态信息，不必挤进顶栏。入参名三端一致：

```tsx
// React
<AdminLayout menu={menu} url={url} statusBarStart={<BranchChip />} statusBarEnd={<SyncStatus />}>
  <Outlet />
</AdminLayout>
```

```vue
<!-- Vue -->
<AdminLayout :menu="menu" :url="route.fullPath">
  <template #status-bar-start><BranchChip /></template>
  <template #status-bar-end><SyncStatus /></template>
  <RouterView />
</AdminLayout>
```

```html
<!-- Angular -->
<rx-admin-layout [menu]="menu" [url]="url()">
  <app-branch-chip statusBarStart />
  <app-sync-status statusBarEnd />
  <router-outlet *rxAdminPage />
</rx-admin-layout>
```

- **渲染**：两侧都没有内容时不渲染状态栏，不占高度；任一侧有内容就渲染，另一侧容器留空；内容后到或撤走时状态栏随之出现或卸载。React 里 `null`、`undefined`、布尔值、空字符串与空数组不算内容；Vue 里没写、`v-if` 为假或值为 `undefined` 的插槽不算；Angular 里投影位上至少有一个元素才算（`<ng-content>` 的投影内容无法在模板里直接探测，布局在每轮渲染之后检查扩展位里有没有元素），想按条件显示就在投影处用 `@if` 包住元素，纯文本请包进元素。三端语义一致：传入了就算有内容，不看它渲染出来是不是空的，要按条件显示就在传入处判断。
- **位置**：内容列的最后一个子元素，页脚之下、贴住窗口底边；内容区高度自动扣除状态栏，滚到底最后一行不会被遮住。
- **宽度**：与顶栏同宽。顶栏横跨整个窗口的布局（顶栏 + 侧栏、顶部导航、窄屏）里状态栏也横跨整个窗口；侧栏导航布局里它在内容列，侧栏仍占满整个高度。
- **显示范围**：三种布局模式、内容最大化与窄屏（不大于 768px）下都显示；不随页脚、最大化或布局切换隐藏，也没有偏好项可以关掉它。页脚开启时页脚在内容区之后、状态栏在页脚之下。
- **窄屏与放不下时的收起规则**：状态栏始终单行，不换行、不出现横向滚动条。左右两侧各是最小宽度为 0 的弹性容器，空间不足时先收缩右侧（右侧内容从右往左被裁掉，直到整侧收起），左侧保持自身宽度、至多占满整行；左右留白与间距在窄屏收紧。要显示省略号的文字，在自己的元素上加 `truncate`；必须保住的信息放左侧，次要信息放右侧。
- **无障碍**：状态栏是 `role="region"` 地标，名称取自外壳文案 `layout.statusBar`（「状态栏」/ "Status bar"，随语言切换）。DOM 顺序即焦点与读屏顺序：内容区、页脚、状态栏左侧、状态栏右侧。
- **契约**：根元素类名 `admin-status-bar`、`data-testid="admin-status-bar"`，左右容器 `admin-status-bar-start` / `admin-status-bar-end`；高度是 CSS 变量 `--admin-status-bar-height`（缺省 `1.75rem`）。`shell.layout.showStatusBar` 给出是否显示，`shell.ui.setHasStatusBar` 由绑定的状态栏组件按扩展位是否有内容同步；也可以单独使用 `StatusBar`（React / Vue）、`AdminStatusBarComponent`（Angular）搭建自定义外壳。

### 刷新 = 重挂载

顶栏与页签右键的「刷新」要重新创建页面内容。React 与 Vue 在页面容器上用 `key`，路由出口随之重建。Angular 的 `<ng-content>` 投影内容归父视图所有，布局无法重建，所以要把页面内容放进 `*rxAdminPage`，由布局以模板方式实例化；不用该指令、直接投影内容时，刷新只重建 `.admin-page` 容器，投影内容本身不会被重建。

## 测试

`@aiao/rx-admin/testing` 提供不依赖浏览器的假窗口、假文档与 `createTestShell`，三端的组件单测都基于它。Vue 里用 `@vue/test-utils` 挂载时不要把外壳经 `props` 传入（VTU 会深层代理 props，私有字段读不到），改用渲染函数闭包提供。
