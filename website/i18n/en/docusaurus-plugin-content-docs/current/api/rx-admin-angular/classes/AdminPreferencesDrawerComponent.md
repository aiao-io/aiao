# AdminPreferencesDrawerComponent

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L46)

偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。

## Remarks

桌面端宽度下停靠在右侧，占据一列、界面随之变窄，这样调整顶栏部件等设置时能实时看到页面上的变化
（非模态 `<aside>`，焦点与 Esc 由 `AdminDockedPanelDirective` 管理）；
移动端宽度下仍是覆盖在页面上的模态抽屉（ui-sdk 抽屉：页面其余部分惰化、焦点陷在抽屉里，Esc、点击背景与关闭按钮都回写关闭状态）。
页签是 ui-sdk 页签：方向键在页签间移动并选中。
所在页签、导入状态在关闭再打开、以及跨过断点切换呈现方式时保留。

## Constructors

### Constructor

```ts
new AdminPreferencesDrawerComponent(): AdminPreferencesDrawerComponent;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L61)

#### Returns

`AdminPreferencesDrawerComponent`

## Properties

### active \{#active\}

```ts
protected readonly active: WritableSignal<PreferenceTab>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L55)

---

### copyState \{#copystate\}

```ts
protected readonly copyState: WritableSignal<"copy" | "copied" | "copyFailed">;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L57)

---

### current \{#current\}

```ts
protected readonly current: Signal<DrawerTab>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L58)

---

### hasDiff \{#hasdiff\}

```ts
protected readonly hasDiff: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L54)

---

### importing \{#importing\}

```ts
protected readonly importing: WritableSignal<boolean>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L56)

---

### mobile \{#mobile\}

```ts
protected readonly mobile: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L52)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L49)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L50)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### tabs \{#tabs\}

```ts
protected readonly tabs: Signal<readonly DrawerTab[]>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L53)

---

### ui \{#ui\}

```ts
protected readonly ui: Signal<ShellUiState>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L51)

---

### X \{#x\}

```ts
protected readonly X: typeof LucideX = LucideX;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L59)

## Methods

### close() \{#close\}

```ts
protected close(): void;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L65)

#### Returns

`void`

---

### copy() \{#copy\}

```ts
protected copy(): Promise<void>;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L87)

#### Returns

`Promise`&lt;`void`&gt;

---

### isLabelled() \{#islabelled\}

```ts
protected isLabelled(row): boolean;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L83)

部件与快捷键列表自带每一项的标签，设置行本身不渲染标题。

#### Parameters

| Parameter | Type                                                 |
| --------- | ---------------------------------------------------- |
| `row`     | [`DrawerRow`](/api/rx-admin/interfaces/DrawerRow.md) |

#### Returns

`boolean`

---

### isStacked() \{#isstacked\}

```ts
protected isStacked(row): boolean;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L78)

标题与控件独占一行（控件在标题下方）的设置行。

#### Parameters

| Parameter | Type                                                 |
| --------- | ---------------------------------------------------- |
| `row`     | [`DrawerRow`](/api/rx-admin/interfaces/DrawerRow.md) |

#### Returns

`boolean`

---

### onOpenChange() \{#onopenchange\}

```ts
protected onOpenChange(event): void;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L69)

#### Parameters

| Parameter     | Type                      |
| ------------- | ------------------------- |
| `event`       | \{ `value`: `boolean`; \} |
| `event.value` | `boolean`                 |

#### Returns

`void`

---

### onTab() \{#ontab\}

```ts
protected onTab(id): void;
```

Defined in: [rx-admin-angular/src/preferences/preferences-drawer.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/preferences/preferences-drawer.component.ts#L73)

#### Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `id`      | `string` \| `null` |

#### Returns

`void`
