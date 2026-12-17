# AdminSidebarComponent

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L28)

侧栏：品牌、菜单树、折叠按钮、宽度拖拽；折叠时可悬停展开，移动端是抽屉。布局不需要侧栏时不渲染。

## Constructors

### Constructor

```ts
new AdminSidebarComponent(): AdminSidebarComponent;
```

#### Returns

`AdminSidebarComponent`

## Properties

### brandIcon \{#brandicon\}

```ts
readonly brandIcon: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L49)

品牌图标模板（没有 Logo 图片时显示）。

---

### collapsed \{#collapsed\}

```ts
protected readonly collapsed: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L36)

---

### end \{#end\}

```ts
readonly end: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L55)

侧栏底部的内容模板；传入后，折叠开关移到顶栏。

---

### hoverExpanded \{#hoverexpanded\}

```ts
protected readonly hoverExpanded: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L37)

---

### isDark \{#isdark\}

```ts
protected readonly isDark: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L34)

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L31)

---

### menu \{#menu\}

```ts
readonly menu: InputSignal<readonly MenuNode<LucideIconInput>[]>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L46)

菜单树。

---

### menuExtra \{#menuextra\}

```ts
readonly menuExtra: InputSignal<MenuExtraTemplate | undefined>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L58)

菜单项右侧附加内容的模板。

---

### mobile \{#mobile\}

```ts
protected readonly mobile: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L35)

---

### PanelLeftClose \{#panelleftclose\}

```ts
protected readonly PanelLeftClose: typeof LucidePanelLeftClose = LucidePanelLeftClose;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L42)

---

### PanelLeftOpen \{#panelleftopen\}

```ts
protected readonly PanelLeftOpen: typeof LucidePanelLeftOpen = LucidePanelLeftOpen;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L43)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L33)

---

### rail \{#rail\}

```ts
protected readonly rail: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L38)

---

### semiDark \{#semidark\}

```ts
protected readonly semiDark: Signal<string | undefined>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L39)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L29)

---

### start \{#start\}

```ts
readonly start: InputSignal<TemplateRef<unknown> | undefined>;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L52)

侧栏菜单上方的内容模板，替代品牌区。

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L30)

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

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L32)

## Methods

### hoverIn() \{#hoverin\}

```ts
protected hoverIn(): void;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L60)

#### Returns

`void`

---

### hoverOut() \{#hoverout\}

```ts
protected hoverOut(): void;
```

Defined in: [rx-admin-angular/src/layout/sidebar.component.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/layout/sidebar.component.ts#L64)

#### Returns

`void`
