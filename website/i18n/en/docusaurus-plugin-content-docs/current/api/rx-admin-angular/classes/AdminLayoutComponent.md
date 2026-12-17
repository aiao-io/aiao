# AdminLayoutComponent

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L81)

后台外壳布局：侧栏 / 顶栏 / 页签栏 / 内容区 / 页脚 / 状态栏，外加偏好抽屉、命令面板、锁屏与水印。
布局模式、尺寸、显隐全部由外壳偏好驱动；路由库无关，应用只需传入当前地址并在 `navigate` 回调里跳转。

## Remarks

内容投影：默认 `<ng-content>` 是页面内容（路由出口）；具名插槽 `[brandIcon]`（没有 Logo 图片时的品牌图标）、
`[headerStart]` / `[headerEnd]`（顶栏部件区前 / 后的扩展内容）、`[statusBarStart]` / `[statusBarEnd]`
（底部状态栏左 / 右的扩展内容，两侧都没有内容时不渲染状态栏）。菜单项右侧附加内容用 `menuExtra` 模板输入，
模板上下文是菜单节点（`let-node`）。侧栏的扩展内容用 `sidebarStart` / `sidebarEnd` 模板输入：`sidebarStart`
替代品牌区，`sidebarEnd` 放在折叠开关的位置（传入后折叠开关移到顶栏，顶栏保留菜单开关）。
应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）用 `headerWidget` 模板输入渲染，模板上下文是部件键
（`let-key`），部件的位置与显隐由偏好里的顶栏部件顺序决定。

**刷新 = 重挂载**：React 以 `key={refreshKey}` 重建内容区；Angular 无法重建 `<ng-content>` 投影的内容，
所以把页面内容放进 `*rxAdminPage`（[AdminPageDirective](/api/rx-admin-angular/classes/AdminPageDirective.md)）后，`shell.ui.refresh()` 会销毁并重建该模板实例。
直接投影内容（不用该指令）时，刷新只重建 `.admin-page` 容器，**投影内容本身不会被重建**。

## Example

```html
<rx-admin-layout [menu]="menu" [navigating]="navigating()" [url]="url()">
  <svg [lucideIcon]="Database" brandIcon></svg>
  <router-outlet *rxAdminPage />
</rx-admin-layout>
```

## Constructors

### Constructor

```ts
new AdminLayoutComponent(): AdminLayoutComponent;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L135)

#### Returns

`AdminLayoutComponent`

## Properties

### alwaysToggleSidebar \{#alwaystogglesidebar\}

```ts
protected readonly alwaysToggleSidebar: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L102)

侧栏底部被扩展位替换后，折叠开关移到顶栏。

---

### headerWidget \{#headerwidget\}

```ts
readonly headerWidget: InputSignal<
  | HeaderWidgetTemplate
  | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L115)

渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的模板，上下文是部件键；位置与显隐由偏好里的顺序决定。

---

### hiddenHeaderWidgets \{#hiddenheaderwidgets\}

```ts
readonly hiddenHeaderWidgets: InputSignal<
  | readonly WidgetKey[]
  | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L112)

已移到其他区域的顶栏部件。

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L89)

---

### menu \{#menu\}

```ts
readonly menu: InputSignal<readonly MenuNode<LucideIconInput>[]>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L106)

导航菜单。须是稳定引用（`computed` / 字段），每次变更检测都新建数组会反复触发外壳更新。

---

### menuExtra \{#menuextra\}

```ts
readonly menuExtra: InputSignal<MenuExtraTemplate | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L133)

菜单项右侧附加内容的模板，上下文是菜单节点。

---

### menuToggle \{#menutoggle\}

```ts
readonly menuToggle: InputSignal<boolean | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L124)

显式控制顶栏菜单开关的显示，缺省按「提供了 sidebarEnd」推导；移动端始终显示。

---

### mobile \{#mobile\}

```ts
protected readonly mobile: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L92)

---

### navigating \{#navigating\}

```ts
readonly navigating: InputSignal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L130)

导航进行中（懒加载路由、loader），驱动顶部进度条与加载遮罩。

---

### navigationMenu \{#navigationmenu\}

```ts
readonly navigationMenu: InputSignal<
  | readonly MenuNode<LucideIconInput>[]
  | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L109)

可见导航树，缺省使用完整菜单。完整菜单仍用于页签标题与命令面板。

---

### pageTemplate \{#pagetemplate\}

```ts
protected readonly pageTemplate: Signal<AdminPageDirective | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L103)

---

### pageTitle \{#pagetitle\}

```ts
protected readonly pageTitle: Signal<string>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L95)

品牌名可能按宿主目录翻译（`brand.titleKey`），读文案修订号使语言切换后重新计算。

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L91)

---

### refreshKey \{#refreshkey\}

```ts
protected readonly refreshKey: Signal<number>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L100)

刷新计数：变化时重建页面容器与 `*rxAdminPage` 模板实例。

---

### sidebarEnd \{#sidebarend\}

```ts
readonly sidebarEnd: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L121)

侧栏底部的内容模板；传入后，折叠开关移到顶栏。

---

### sidebarStart \{#sidebarstart\}

```ts
readonly sidebarStart: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L118)

侧栏菜单上方的内容模板，替代品牌区。

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L88)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### textRevision \{#textrevision\}

```ts
protected readonly textRevision: Signal<number>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L93)

---

### ui \{#ui\}

```ts
protected readonly ui: Signal<ShellUiState>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L90)

---

### url \{#url\}

```ts
readonly url: InputSignal<string>;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L127)

当前路由地址（路径 + 查询串），路由变化时外壳据此同步页签、标题与面包屑。

## Methods

### skipToContent() \{#skiptocontent\}

```ts
protected skipToContent(event): void;
```

Defined in: [rx-admin-angular/src/layout/admin-layout.component.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/admin-layout.component.ts#L153)

跳到主要内容：聚焦内容区而不是跟随 `href="#layout-content"` 导航——
Angular 应用的 `<base href>` 会把纯锚点链接解析成「根路径 + 锚点」，造成整页跳转。

#### Parameters

| Parameter | Type    | Description |
| --------- | ------- | ----------- |
| `event`   | `Event` | 点击事件。  |

#### Returns

`void`
