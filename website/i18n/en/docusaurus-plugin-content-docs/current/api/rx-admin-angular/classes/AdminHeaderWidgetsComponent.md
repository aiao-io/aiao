# AdminHeaderWidgetsComponent

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L45)

顶栏部件区：按偏好的顺序与显隐渲染内置部件（搜索、主题、语言、时区、全屏、刷新、锁屏与设置入口）
与应用登记的自定义部件。

## Remarks

每个部件都包在 `span.admin-widget[data-widget]` 里；自定义部件的内容来自 `widgetSlot` 模板，
没有提供模板时只保留空的包裹元素。

## Constructors

### Constructor

```ts
new AdminHeaderWidgetsComponent(): AdminHeaderWidgetsComponent;
```

#### Returns

`AdminHeaderWidgetsComponent`

## Properties

### fullscreen \{#fullscreen\}

```ts
protected readonly fullscreen: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L52)

---

### fullscreenUnsupported \{#fullscreenunsupported\}

```ts
protected readonly fullscreenUnsupported: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L53)

---

### hidden \{#hidden\}

```ts
readonly hidden: InputSignal<
  | readonly WidgetKey[]
  | undefined>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L88)

已移到其他区域的部件（布局经顶栏传入）；在偏好的顺序与显隐之上再过滤掉。

---

### isBuiltin \{#isbuiltin\}

```ts
protected readonly isBuiltin: (key) => key is BuiltinWidgetKey = isBuiltinWidget;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L82)

内置部件走各自的按钮，其余键交给 [widgetSlot](#widgetslot)。模板借它把键收窄为内置键，再以 `@default never;`
做穷尽检查：核心新增内置部件而这里漏写分支时，严格模板类型检查直接报错。

判断是否为内置顶栏部件。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `key`     | `string` | 部件键。    |

#### Returns

`key is BuiltinWidgetKey`

是内置部件。

---

### isDark \{#isdark\}

```ts
protected readonly isDark: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L51)

---

### keys \{#keys\}

```ts
protected readonly keys: Signal<WidgetKey[]>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L48)

---

### LockKeyhole \{#lockkeyhole\}

```ts
protected readonly LockKeyhole: typeof LucideLockKeyhole = LucideLockKeyhole;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L76)

---

### Maximize2 \{#maximize2\}

```ts
protected readonly Maximize2: typeof LucideMaximize2 = LucideMaximize2;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L73)

---

### Minimize2 \{#minimize2\}

```ts
protected readonly Minimize2: typeof LucideMinimize2 = LucideMinimize2;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L74)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L50)

---

### RotateCw \{#rotatecw\}

```ts
protected readonly RotateCw: typeof LucideRotateCw = LucideRotateCw;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L75)

---

### Search \{#search\}

```ts
protected readonly Search: typeof LucideSearch = LucideSearch;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L72)

---

### searchKeys \{#searchkeys\}

```ts
protected readonly searchKeys: Signal<string[]>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L56)

搜索按钮上显示的键帽；快捷键被关闭时为空。

---

### searchLabel \{#searchlabel\}

```ts
protected readonly searchLabel: Signal<string>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L61)

可访问名称必须包含按钮上可见的全部文字（含键帽），否则语音控制用户喊不出按钮名（WCAG 2.5.3）。

---

### Settings2 \{#settings2\}

```ts
protected readonly Settings2: typeof LucideSettings2 = LucideSettings2;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L77)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L46)

---

### shortcuts \{#shortcuts\}

```ts
protected readonly shortcuts: Signal<readonly ShortcutInfo[]>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L49)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L47)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### themeIcon \{#themeicon\}

```ts
protected readonly themeIcon: Signal<
  | typeof LucideMonitor
  | typeof LucideSun
  | typeof LucideMoon
  | typeof LucidePalette>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L65)

---

### themeLabel \{#themelabel\}

```ts
protected readonly themeLabel: Signal<string>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L62)

---

### ui \{#ui\}

```ts
protected readonly ui: Signal<ShellUiState>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L54)

---

### visibleKeys \{#visiblekeys\}

```ts
protected readonly visibleKeys: Signal<WidgetKey[]>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L85)

按偏好顺序渲染的可见部件键。

---

### widgetSlot \{#widgetslot\}

```ts
readonly widgetSlot: InputSignal<
  | HeaderWidgetTemplate
  | undefined>;
```

Defined in: [rx-admin-angular/src/widgets/header-widgets.component.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/widgets/header-widgets.component.ts#L91)

渲染应用登记的自定义部件（`AdminShellOptions.widgets`）的模板，上下文是部件键；不提供时自定义部件不显示内容。
