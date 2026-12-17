---
sidebar_label: 'AdminShell⟨TIcon⟩'
---

# AdminShell`<TIcon>`

Defined in: [rx-admin/src/shell/types.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L115)

后台外壳运行时：聚合偏好、主题、布局、页签、快捷键、命令面板与锁屏。三端绑定都是它的薄封装。

## Type Parameters

| Type Parameter                            | Default type |
| ----------------------------------------- | ------------ |
| <a id="type-parameter-ticon"></a> `TIcon` | `unknown`    |

## Properties

### brandTitle \{#brandtitle\}

```ts
readonly brandTitle: string;
```

Defined in: [rx-admin/src/shell/types.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L148)

应用品牌名。

---

### breadcrumb \{#breadcrumb\}

```ts
readonly breadcrumb: ReadableStore<BreadcrumbItem<TIcon>[]>;
```

Defined in: [rx-admin/src/shell/types.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L134)

面包屑。

---

### compactHeader \{#compactheader\}

```ts
readonly compactHeader: ReadableStore<boolean>;
```

Defined in: [rx-admin/src/shell/types.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L132)

顶栏是否需要收紧部件：移动端宽度，或顶栏被侧栏、停靠的偏好面板挤窄（疏密档不是 `full`）。
自定义顶栏部件据此只显示图标；内置部件由样式按顶栏的 `data-density` 属性收起，不必读它。

---

### currentUrl \{#currenturl\}

```ts
readonly currentUrl: ReadableStore<string>;
```

Defined in: [rx-admin/src/shell/types.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L123)

当前地址。

---

### drawer \{#drawer\}

```ts
readonly drawer: ReadableStore<readonly DrawerTab[]>;
```

Defined in: [rx-admin/src/shell/types.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L140)

偏好抽屉的视图模型。

---

### fullscreen \{#fullscreen\}

```ts
readonly fullscreen: FullscreenController;
```

Defined in: [rx-admin/src/shell/types.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L164)

全屏。

---

### homeUrl \{#homeurl\}

```ts
readonly homeUrl: string;
```

Defined in: [rx-admin/src/shell/types.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L150)

首页地址。

---

### i18n \{#i18n\}

```ts
readonly i18n: I18n;
```

Defined in: [rx-admin/src/shell/types.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L152)

国际化运行时。

---

### isMobile \{#ismobile\}

```ts
readonly isMobile: ReadableStore<boolean>;
```

Defined in: [rx-admin/src/shell/types.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L127)

移动端宽度。

---

### layout \{#layout\}

```ts
readonly layout: ReadableStore<LayoutState>;
```

Defined in: [rx-admin/src/shell/types.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L125)

由偏好 / 视口 / 菜单推导的布局。

---

### lock \{#lock\}

```ts
readonly lock: LockController;
```

Defined in: [rx-admin/src/shell/types.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L162)

锁屏。

---

### menu \{#menu\}

```ts
readonly menu: Store<readonly MenuNode<TIcon>[]>;
```

Defined in: [rx-admin/src/shell/types.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L121)

导航菜单。

---

### palette \{#palette\}

```ts
readonly palette: PaletteController;
```

Defined in: [rx-admin/src/shell/types.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L160)

命令面板。

---

### preferences \{#preferences\}

```ts
readonly preferences: PreferencesStore;
```

Defined in: [rx-admin/src/shell/types.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L117)

偏好状态树。

---

### shortcuts \{#shortcuts\}

```ts
readonly shortcuts: ShortcutRegistry;
```

Defined in: [rx-admin/src/shell/types.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L156)

快捷键注册中心。

---

### tabs \{#tabs\}

```ts
readonly tabs: TabsStore;
```

Defined in: [rx-admin/src/shell/types.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L158)

页签。

---

### text \{#text\}

```ts
readonly text: ReadableStore<number>;
```

Defined in: [rx-admin/src/shell/types.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L146)

文案修订号，语言或目录变化时递增；绑定据此重新渲染。

---

### theme \{#theme\}

```ts
readonly theme: ShellTheme;
```

Defined in: [rx-admin/src/shell/types.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L154)

主题。

---

### timezone \{#timezone\}

```ts
readonly timezone: ReadableStore<string>;
```

Defined in: [rx-admin/src/shell/types.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L144)

生效的时区（IANA）。

---

### ui \{#ui\}

```ts
readonly ui: ShellUi;
```

Defined in: [rx-admin/src/shell/types.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L119)

瞬时界面状态与动作。

---

### watermark \{#watermark\}

```ts
readonly watermark: ReadableStore<string>;
```

Defined in: [rx-admin/src/shell/types.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L142)

水印的 CSS `background-image` 值，未启用为空串。

---

### widgetCatalog \{#widgetcatalog\}

```ts
readonly widgetCatalog: WidgetCatalog;
```

Defined in: [rx-admin/src/shell/types.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L138)

内置与自定义顶栏部件的汇总：默认顺序、不可隐藏集合与登记信息。

---

### widgets \{#widgets\}

```ts
readonly widgets: ReadableStore<WidgetKey[]>;
```

Defined in: [rx-admin/src/shell/types.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L136)

顶栏上可见的部件，按顺序。

## Methods

### activateTab() \{#activatetab\}

```ts
activateTab(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:202](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L202)

激活页签（跳转到它的地址）。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

`void`

---

### attach() \{#attach\}

```ts
attach(): () => void;
```

Defined in: [rx-admin/src/shell/types.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L242)

绑定浏览器：全局快捷键、根节点主题 / 布局变量、动态标题、语言偏好。幂等。

#### Returns

解除绑定函数。

() => `void`

---

### closeAllTabs() \{#closealltabs\}

```ts
closeAllTabs(): void;
```

Defined in: [rx-admin/src/shell/types.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L224)

关闭全部非固定页签。

#### Returns

`void`

---

### closeLeftTabs() \{#closelefttabs\}

```ts
closeLeftTabs(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L217)

关闭左侧页签。

#### Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `key`     | `string` | 基准页签键。 |

#### Returns

`void`

---

### closeOtherTabs() \{#closeothertabs\}

```ts
closeOtherTabs(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L212)

关闭其他页签。

#### Parameters

| Parameter | Type     | Description    |
| --------- | -------- | -------------- |
| `key`     | `string` | 保留的页签键。 |

#### Returns

`void`

---

### closeRightTabs() \{#closerighttabs\}

```ts
closeRightTabs(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L222)

关闭右侧页签。

#### Parameters

| Parameter | Type     | Description  |
| --------- | -------- | ------------ |
| `key`     | `string` | 基准页签键。 |

#### Returns

`void`

---

### closeTab() \{#closetab\}

```ts
closeTab(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L207)

关闭页签；关闭当前页签会跳转到下一个。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

`void`

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-admin/src/shell/types.ts:244](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L244)

解除绑定并释放监听、落盘待定写入；关闭命令面板，取消其防抖与进行中的搜索。

#### Returns

`void`

---

### formatDate() \{#formatdate\}

```ts
formatDate(date, options?): string;
```

Defined in: [rx-admin/src/shell/types.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L237)

按所选时区与语言格式化日期。

#### Parameters

| Parameter  | Type                    | Description                  |
| ---------- | ----------------------- | ---------------------------- |
| `date`     | `Date`                  | 时刻。                       |
| `options?` | `DateTimeFormatOptions` | `Intl.DateTimeFormat` 选项。 |

#### Returns

`string`

---

### navigate() \{#navigate\}

```ts
navigate(url): void;
```

Defined in: [rx-admin/src/shell/types.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L186)

跳转到地址（经 `options.navigate`）。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `url`     | `string` | 目标地址。  |

#### Returns

`void`

---

### openTabInNewWindow() \{#opentabinnewwindow\}

```ts
openTabInNewWindow(key): void;
```

Defined in: [rx-admin/src/shell/types.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L229)

在新窗口打开页签。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 页签键。    |

#### Returns

`void`

---

### registerCommand() \{#registercommand\}

```ts
registerCommand(command): () => void;
```

Defined in: [rx-admin/src/shell/types.ts:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L197)

注册命令面板命令。

#### Parameters

| Parameter | Type                                                       | Description |
| --------- | ---------------------------------------------------------- | ----------- |
| `command` | [`ShellCommand`](/api/rx-admin/interfaces/ShellCommand.md) | 命令。      |

#### Returns

注销函数。

() => `void`

---

### setMenu() \{#setmenu\}

```ts
setMenu(nodes): void;
```

Defined in: [rx-admin/src/shell/types.ts:191](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L191)

更新导航菜单（语言切换、实体注册变化后）。

#### Parameters

| Parameter | Type                                                                         | Description |
| --------- | ---------------------------------------------------------------------------- | ----------- |
| `nodes`   | readonly [`MenuNode`](/api/rx-admin/interfaces/MenuNode.md)&lt;`TIcon`&gt;[] | 菜单树。    |

#### Returns

`void`

---

### syncRoute() \{#syncroute\}

```ts
syncRoute(url): void;
```

Defined in: [rx-admin/src/shell/types.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L181)

路由变化后调用：同步当前地址、打开页签、收起移动端抽屉。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `url`     | `string` | 当前地址。  |

#### Returns

`void`

---

### t() \{#t\}

```ts
t(key, params?): string;
```

Defined in: [rx-admin/src/shell/types.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L170)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### toggleSidebar() \{#togglesidebar\}

```ts
toggleSidebar(): void;
```

Defined in: [rx-admin/src/shell/types.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L231)

折叠 / 展开侧栏（移动端为打开 / 关闭抽屉）。

#### Returns

`void`

---

### widgetInfo() \{#widgetinfo\}

```ts
widgetInfo(key): WidgetInfo;
```

Defined in: [rx-admin/src/shell/types.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shell/types.ts#L176)

顶栏部件在偏好里的显示信息。

#### Parameters

| Parameter | Type                                                   | Description                      |
| --------- | ------------------------------------------------------ | -------------------------------- |
| `key`     | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md) | 部件键，内置或登记过的自定义键。 |

#### Returns

[`WidgetInfo`](/api/rx-admin/interfaces/WidgetInfo.md)

已翻译的名称与是否不可隐藏；未登记的键用部件键当名称。
