# AdminPreferences

Defined in: [rx-admin/src/preferences/types.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L44)

后台外壳的全局偏好树。

## Remarks

持久化只保存相对默认值的差异，因此后续版本调整默认值时未改动过的用户会跟随新默认。

## Properties

### app \{#app\}

```ts
app: object;
```

Defined in: [rx-admin/src/preferences/types.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L46)

应用级行为。

#### colorGrayMode

```ts
colorGrayMode: boolean;
```

灰色模式。

#### colorWeakMode

```ts
colorWeakMode: boolean;
```

色弱模式。

#### compact

```ts
compact: boolean;
```

紧凑密度：收紧控件尺寸。

#### dynamicTitle

```ts
dynamicTitle: boolean;
```

标题随当前页面变化。

#### layout

```ts
layout: LayoutMode;
```

布局模式。

#### locale

```ts
locale: string;
```

界面语言，空串表示跟随运行时当前语言。

#### timezone

```ts
timezone: string;
```

IANA 时区，空串表示浏览器时区。

#### watermark

```ts
watermark: boolean;
```

显示水印。

#### watermarkContent

```ts
watermarkContent: string;
```

水印文案，空串使用宿主提供的默认文案。

---

### breadcrumb \{#breadcrumb\}

```ts
breadcrumb: object;
```

Defined in: [rx-admin/src/preferences/types.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L120)

面包屑。

#### enable

```ts
enable: boolean;
```

是否显示。

#### hideOnlyOne

```ts
hideOnlyOne: boolean;
```

只有一级时隐藏。

#### showHome

```ts
showHome: boolean;
```

首项显示首页。

#### showIcon

```ts
showIcon: boolean;
```

显示图标。

#### styleType

```ts
styleType: BreadcrumbStyle;
```

风格。

---

### content \{#content\}

```ts
content: object;
```

Defined in: [rx-admin/src/preferences/types.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L67)

内容区。

#### compact

```ts
compact: ContentCompact;
```

宽度约束。

#### compactWidth

```ts
compactWidth: number;
```

`wide` 时的最大宽度（px）。

#### padding

```ts
padding: object;
```

四向内边距（px）。

##### padding.bottom

```ts
bottom: number;
```

##### padding.left

```ts
left: number;
```

##### padding.right

```ts
right: number;
```

##### padding.top

```ts
top: number;
```

---

### copyright \{#copyright\}

```ts
copyright: object;
```

Defined in: [rx-admin/src/preferences/types.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L165)

版权信息。

#### companyName

```ts
companyName: string;
```

公司名。

#### companySiteLink

```ts
companySiteLink: string;
```

公司网站。

#### date

```ts
date: string;
```

年份。

#### enable

```ts
enable: boolean;
```

是否显示。

#### icp

```ts
icp: string;
```

备案号。

#### icpLink

```ts
icpLink: string;
```

备案链接。

---

### extension \{#extension\}

```ts
extension: Record<string, unknown>;
```

Defined in: [rx-admin/src/preferences/types.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L219)

应用注册的扩展偏好，键为扩展 key。

---

### footer \{#footer\}

```ts
footer: object;
```

Defined in: [rx-admin/src/preferences/types.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L156)

页脚。

#### enable

```ts
enable: boolean;
```

是否显示。

#### fixed

```ts
fixed: boolean;
```

固定在视口底部。

#### height

```ts
height: number;
```

高度（px）。

---

### header \{#header\}

```ts
header: object;
```

Defined in: [rx-admin/src/preferences/types.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L113)

顶栏。

#### height

```ts
height: number;
```

顶栏高度（px）。

#### menuAlign

```ts
menuAlign: MenuAlign;
```

顶部导航菜单对齐。

---

### logo \{#logo\}

```ts
logo: object;
```

Defined in: [rx-admin/src/preferences/types.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L180)

Logo。

#### enable

```ts
enable: boolean;
```

是否显示。

#### showText

```ts
showText: boolean;
```

同时显示应用名。

#### source

```ts
source: string;
```

图片地址，空串只显示文字。

---

### navigation \{#navigation\}

```ts
navigation: object;
```

Defined in: [rx-admin/src/preferences/types.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L108)

导航菜单。

#### styleType

```ts
styleType: NavigationStyle;
```

菜单风格。

---

### palette \{#palette\}

```ts
palette: object;
```

Defined in: [rx-admin/src/preferences/types.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L198)

命令面板。

#### maxResults

```ts
maxResults: number;
```

每组最多结果数。

#### recents

```ts
recents: number;
```

空查询时显示的最近使用条数，0 关闭。

---

### shortcuts \{#shortcuts\}

```ts
shortcuts: object;
```

Defined in: [rx-admin/src/preferences/types.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L205)

快捷键。

#### disabled

```ts
disabled: string[];
```

被用户关闭的快捷键 id。

#### enable

```ts
enable: boolean;
```

总开关。

---

### sidebar \{#sidebar\}

```ts
sidebar: object;
```

Defined in: [rx-admin/src/preferences/types.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L91)

侧栏。

#### collapsed

```ts
collapsed: boolean;
```

折叠为图标轨。

#### collapsedShowTitle

```ts
collapsedShowTitle: boolean;
```

折叠时仍显示菜单标题。

#### collapseWidth

```ts
collapseWidth: number;
```

折叠宽度（px）。

#### draggable

```ts
draggable: boolean;
```

允许拖拽调整宽度。

#### enable

```ts
enable: boolean;
```

是否渲染侧栏。

#### expandOnHover

```ts
expandOnHover: boolean;
```

折叠时悬停临时展开。

#### width

```ts
width: number;
```

展开宽度（px）。

---

### tabbar \{#tabbar\}

```ts
tabbar: object;
```

Defined in: [rx-admin/src/preferences/types.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L133)

页签栏。

#### draggable

```ts
draggable: boolean;
```

允许拖拽排序。

#### enable

```ts
enable: boolean;
```

是否显示。

#### maxCount

```ts
maxCount: number;
```

最多页签数，0 不限制。

#### middleClickToClose

```ts
middleClickToClose: boolean;
```

中键关闭页签。

#### persist

```ts
persist: TabbarPersist;
```

持久化位置。

#### showIcon

```ts
showIcon: boolean;
```

显示图标。

#### showMaximize

```ts
showMaximize: boolean;
```

右键菜单提供「内容最大化」。

#### styleType

```ts
styleType: TabbarStyle;
```

风格。

#### visitHistory

```ts
visitHistory: boolean;
```

记录访问历史。

#### wheelable

```ts
wheelable: boolean;
```

滚轮横向滚动页签。

---

### theme \{#theme\}

```ts
theme: object;
```

Defined in: [rx-admin/src/preferences/types.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L76)

主题装饰层。

#### colorPrimary

```ts
colorPrimary: string;
```

主色（`#rrggbb`），空串跟随主题自带。

#### fontSize

```ts
fontSize: number | null;
```

基础字号（px），`null` 跟随主题自带。

#### name

```ts
name: string;
```

主题名；`system` 跟随系统明暗。

#### radius

```ts
radius: Radius | null;
```

圆角档位，`null` 跟随主题自带。

#### semiDarkHeader

```ts
semiDarkHeader: boolean;
```

半深色顶栏。

#### semiDarkSidebar

```ts
semiDarkSidebar: boolean;
```

半深色侧栏。

---

### transition \{#transition\}

```ts
transition: object;
```

Defined in: [rx-admin/src/preferences/types.ts:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L189)

页面切换。

#### loading

```ts
loading: boolean;
```

导航中的遮罩加载态。

#### name

```ts
name: TransitionName;
```

动画名；`none` 是「无动画」。

#### progress

```ts
progress: boolean;
```

顶部进度条。

---

### widget \{#widget\}

```ts
widget: object;
```

Defined in: [rx-admin/src/preferences/types.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/types.ts#L212)

顶栏部件。

#### hidden

```ts
hidden: WidgetKey[];
```

被隐藏的部件；`preferences` 与登记时标记为不可隐藏的自定义部件不可隐藏。

#### order

```ts
order: WidgetKey[];
```

部件顺序，始终是内置部件与已登记自定义部件的一个排列。
