# AdminHeaderComponent

Defined in: [rx-admin-angular/src/layout/header.component.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L39)

顶栏：菜单开关、品牌（顶栏布局时）、水平菜单、面包屑与部件。内容最大化时不渲染。

## Constructors

### Constructor

```ts
new AdminHeaderComponent(): AdminHeaderComponent;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L81)

#### Returns

`AdminHeaderComponent`

## Properties

### alwaysToggleSidebar \{#alwaystogglesidebar\}

```ts
readonly alwaysToggleSidebar: InputSignal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L70)

只要显示侧栏，就在顶栏保留开关（侧栏底部被扩展位替换时由布局传入）。

---

### brandIcon \{#brandicon\}

```ts
readonly brandIcon: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L61)

品牌图标模板。

---

### end \{#end\}

```ts
readonly end: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L67)

顶栏部件区之后的扩展内容模板。

---

### expanded \{#expanded\}

```ts
protected readonly expanded: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L52)

---

### hiddenWidgets \{#hiddenwidgets\}

```ts
readonly hiddenWidgets: InputSignal<
  | readonly WidgetKey[]
  | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L76)

已移到其他区域的部件。

---

### isDark \{#isdark\}

```ts
protected readonly isDark: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L47)

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L44)

---

### menu \{#menu\}

```ts
readonly menu: InputSignal<readonly MenuNode<LucideIconInput>[]>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L58)

菜单树（顶部导航模式渲染为水平菜单）。

---

### Menu \{#menu-1\}

```ts
protected readonly Menu: typeof LucideMenu = LucideMenu;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L55)

---

### menuToggle \{#menutoggle\}

```ts
readonly menuToggle: InputSignal<boolean | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L73)

显式控制菜单开关的显示（覆盖 [alwaysToggleSidebar](#alwaystogglesidebar) 的推导）；移动端始终显示。

---

### mobile \{#mobile\}

```ts
protected readonly mobile: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L48)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L46)

---

### semiDark \{#semidark\}

```ts
protected readonly semiDark: Signal<string | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L49)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L42)

---

### start \{#start\}

```ts
readonly start: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L64)

顶栏部件区之前的扩展内容模板。

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L43)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### ui \{#ui\}

```ts
protected readonly ui: Signal<ShellUiState>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L45)

---

### widgetSlot \{#widgetslot\}

```ts
readonly widgetSlot: InputSignal<
  | HeaderWidgetTemplate
  | undefined>;
```

Defined in: [rx-admin-angular/src/layout/header.component.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/header.component.ts#L79)

渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）的模板，按偏好里的顺序夹在内置部件之间。
