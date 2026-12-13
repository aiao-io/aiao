# @aiao/rxdb-admin-angular

`@aiao/rxdb-admin` 的 Angular 绑定：`rxdb-admin-layout`（侧栏 / 顶栏 / 页签栏 / 内容区 / 页脚 / 状态栏）、偏好抽屉、命令面板、锁屏与水印。全部是独立组件，`OnPush` + signals，零 zone 依赖；DOM 结构、类名与 `data-testid` 与 React / Vue 绑定一致。

## 样式

需要应用自己启用 Tailwind 与 daisyUI。在样式入口引入本包的 Tailwind 源注册和外壳样式契约（后者来自核心包）：

```css
@import 'tailwindcss';
@import '@aiao/rxdb-admin-angular/tailwind.css';
@import '@aiao/rxdb-admin/admin.css';

@plugin 'daisyui' {
  themes:
    light --default,
    dark --prefersdark,
    dracula;
}
```

`createAdminShell({ themes })` 里的主题必须与这里启用的 daisyUI 主题一致。

## 接入

创建外壳时图标类型用 `AdminIcon`（`@lucide/angular` 的图标输入），并把 `provideAdminShell(shell)` 放进应用的 providers。它在环境初始化时（早于任何组件渲染）绑定浏览器，主题、布局变量第一帧就位，注入器销毁时解除：

```ts
import { createAdminShell } from '@aiao/rxdb-admin';
import { provideAdminShell, type AdminIcon } from '@aiao/rxdb-admin-angular';

export const shell = createAdminShell<AdminIcon>({
  brand: { title: '工作台' },
  navigate: url => void router.navigateByUrl(url)
});

bootstrapApplication(App, { providers: [provideZonelessChangeDetection(), provideAdminShell(shell)] });
```

```ts
@Component({
  selector: 'app-root',
  imports: [AdminLayoutComponent, AdminPageDirective, LucideDynamicIcon, RouterOutlet],
  template: `
    <rxdb-admin-layout [menu]="menu" [menuExtra]="extra" [navigating]="navigating()" [url]="url()">
      <svg [lucideIcon]="Database" [size]="16" brandIcon></svg>
      <router-outlet *rxdbAdminPage />
    </rxdb-admin-layout>
    <ng-template #extra let-node><span class="badge badge-ghost badge-xs">0</span></ng-template>
  `
})
export class App {
  readonly menu = MENU; // 稳定引用：每次变更检测都新建数组会反复触发外壳更新
  readonly Database = LucideDatabase;
  readonly url = signal('/');
  readonly navigating = signal(false);
}
```

## `rxdb-admin-layout`

| 输入 / 投影                         | 说明                                                      |
| ----------------------------------- | --------------------------------------------------------- |
| `menu`                              | `MenuNode<AdminIcon>[]` 导航菜单，须是稳定引用            |
| `url`                               | 当前地址（路径 + 查询串），变化时同步页签 / 标题          |
| `navigating`                        | 导航进行中，驱动顶部进度条与加载遮罩                      |
| `menuExtra`                         | 菜单项右侧附加内容的 `TemplateRef`，`let-node` 是菜单节点 |
| `headerWidget`                      | 自定义顶栏部件的 `TemplateRef`，`let-key` 是部件键        |
| 默认投影                            | 页面内容；见下文「刷新」                                  |
| `[brandIcon]`                       | 没有 Logo 图片时的品牌图标                                |
| `[headerStart]`/`[headerEnd]`       | 顶栏部件区之前 / 之后的扩展内容                           |
| `[statusBarStart]`/`[statusBarEnd]` | 底部状态栏左 / 右的扩展内容；两侧都没有内容时不渲染状态栏 |

**刷新 = 重挂载。** 顶栏与页签右键的「刷新」要重新创建页面内容，但 Angular 的 `<ng-content>` 投影内容归父视图所有，布局无法重建它。把页面内容放进 `*rxdbAdminPage`（如上例的 `<router-outlet *rxdbAdminPage />`）后，布局以模板方式实例化它，刷新时旧实例销毁、新实例创建。直接投影内容（不用该指令）时，刷新只重建 `.admin-page` 容器，投影内容本身不会被重建。

## 状态栏

`[statusBarStart]` / `[statusBarEnd]` 是页脚之下的底部状态栏的左右扩展位，装「当前分支、未推送项数、在线状态」这类必须常驻可见的位置与状态信息，不必挤进顶栏：

```html
<rxdb-admin-layout [menu]="menu" [url]="url()">
  <app-branch-chip statusBarStart />
  <app-sync-status statusBarEnd />
  <router-outlet *rxdbAdminPage />
</rxdb-admin-layout>
```

- **渲染**：两侧都没有内容时不渲染状态栏，不占高度；任一侧有内容就渲染，另一侧容器留空。`<ng-content>` 的投影内容无法在模板里直接探测，所以布局在每轮渲染之后检查扩展位里有没有元素：投影位上至少有一个元素就算有内容，想按条件显示就在投影处用 `@if` 包住元素（`@if` 里只有一个根元素时按它的属性投影），内容后到或撤走时状态栏随之出现或卸载。纯文本不会被投影，请包进元素。
- **位置**：内容列的最后一个子元素，页脚之下、贴住窗口底边；内容区高度自动扣除状态栏，滚到底最后一行不会被遮住。与顶栏同宽：顶栏横跨整个窗口的布局（顶栏 + 侧栏、顶部导航、窄屏）里它也横跨，侧栏导航布局里它在内容列，侧栏仍占满整个高度。
- **显示范围**：三种布局模式、内容最大化与窄屏下都显示；不随页脚、最大化或布局切换隐藏，也没有偏好项可以关掉它。
- **窄屏与放不下时**：始终单行，不换行、不出现横向滚动条。左右两侧各是最小宽度为 0 的弹性容器，空间不足时先收缩右侧（从右往左被裁掉，直到整侧收起），左侧保持自身宽度、至多占满整行。要显示省略号的文字，在自己的元素上加 `truncate`；必须保住的信息放左侧，次要信息放右侧。
- **无障碍**：状态栏是 `role="region"` 地标，名称取自外壳文案 `layout.statusBar`（「状态栏」/ "Status bar"，随语言切换）。DOM 顺序即焦点与读屏顺序：内容区、页脚、状态栏左侧、状态栏右侧。
- **测试钩子**：根元素 `data-testid="admin-status-bar"`、类名 `admin-status-bar`；左右容器 `admin-status-bar-start` / `admin-status-bar-end`。
- **单独使用**：`AdminStatusBarComponent`（`rxdb-admin-status-bar`）的输入 `start` / `end` 是 `TemplateRef`，在 `rxdb-admin-layout` 里它们来自上面的内容投影。

「跳到主要内容」链接会聚焦内容区而不是跟随 `href="#layout-content"`：Angular 应用的 `<base href>` 会把纯锚点解析成「根路径 + 锚点」，造成整页跳转。

## 注入函数

须在注入上下文（构造函数或字段初始化器）中调用：

- `injectAdminShell()`：读取最近的外壳，缺少 `provideAdminShell` 时抛错。
- `injectAdminStore(store)`：把外壳暴露的任一可读存储桥接为 `Signal`（`shell.preferences`、`shell.layout`、`shell.tabs`……），随注入上下文销毁而退订。
- `injectAdminText()`：翻译外壳文案的函数；在模板、`computed` 或 `effect` 里调用时建立对文案修订号的 signal 依赖，语言切换后 `OnPush` 组件也会重新渲染。

```ts
readonly prefs = injectAdminStore(shell.preferences);
readonly pageSize = computed(() => this.prefs().extension['searchPageSize'] as number);
```

`shell.attach()` 幂等但不计数：同一个外壳在多个注入器里 `provideAdminShell`，任一注入器销毁都会解除全部绑定。

## 其他导出

`AdminSidebarComponent` / `AdminBrandComponent`、`AdminHeaderComponent` / `AdminHeaderMenuComponent` / `AdminBreadcrumbComponent`、`AdminTabbarComponent`、`AdminHeaderWidgetsComponent`、`AdminPreferencesDrawerComponent`、`AdminCommandPaletteComponent`、`AdminLockScreenComponent`、`AdminWatermarkComponent`、`AdminFooterComponent`、`AdminStatusBarComponent`、`AdminMenuTreeComponent` 都可单独使用，用来搭建自定义外壳；`AdminLayoutComponent` 是它们的默认组合。命令面板与锁屏使用原生 `<dialog>`，焦点陷阱、Esc 与背景惰性由浏览器负责。偏好面板在桌面端宽度下是停靠在右侧的非模态 `<aside>`：占据一列、界面随之变窄（在面板里调整顶栏部件时能实时看到顶栏的变化），焦点与 Esc 由组件管理；移动端宽度下才是覆盖页面的原生模态 `<dialog>`。顶栏按自己的宽度（不是视口宽度）收紧部件，见 `data-density` 与 `shell.compactHeader`。
