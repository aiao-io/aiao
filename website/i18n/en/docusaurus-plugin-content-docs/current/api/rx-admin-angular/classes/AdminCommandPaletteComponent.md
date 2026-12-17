# AdminCommandPaletteComponent

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L41)

命令面板：聚合菜单、命令与应用注册的来源（如全文搜索），键盘上下选择、回车执行。

ui-sdk 模态对话框承载 Command：输入框是 combobox、结果是 listbox，高亮、`aria-activedescendant`、方向键循环与输入法组合保护由
Command 负责。查询、过滤、分组、最近使用与异步来源仍由面板模型（`shell.palette`）负责，所以 Command 关闭自己的过滤
（`[filter]="false"`），查询文字经 `[query]` / `(queryChange)` 与模型同步，执行时按条目取值找回它在模型里的序号。

## Constructors

### Constructor

```ts
new AdminCommandPaletteComponent(): AdminCommandPaletteComponent;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L56)

#### Returns

`AdminCommandPaletteComponent`

## Properties

### Search \{#search\}

```ts
protected readonly Search: typeof LucideSearch = LucideSearch;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L54)

---

### shell \{#shell\}

```ts
protected readonly shell: AdminShell<LucideIconInput>;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L51)

---

### state \{#state\}

```ts
protected readonly state: Signal<PaletteState>;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L53)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L52)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

## Methods

### entryValue() \{#entryvalue\}

```ts
protected entryValue(groupId, itemId): string;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L72)

条目在面板里的取值：分组标识加条目标识，同一条目出现在两个分组时也不重复。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `groupId` | `string` |
| `itemId`  | `string` |

#### Returns

`string`

---

### groupLabel() \{#grouplabel\}

```ts
protected groupLabel(group): string | undefined;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L89)

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `group`   | [`PaletteGroup`](/api/rx-admin/interfaces/PaletteGroup.md) |

#### Returns

`string` \| `undefined`

---

### iconOf() \{#iconof\}

```ts
protected iconOf(entry): LucideIconInput | undefined;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L93)

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `entry`   | [`PaletteEntry`](/api/rx-admin/interfaces/PaletteEntry.md) |

#### Returns

`LucideIconInput` \| `undefined`

---

### onAction() \{#onaction\}

```ts
protected onAction(value): void;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L84)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

#### Returns

`void`

---

### onOpenChange() \{#onopenchange\}

```ts
protected onOpenChange(event): void;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L76)

#### Parameters

| Parameter     | Type                      |
| ------------- | ------------------------- |
| `event`       | \{ `value`: `boolean`; \} |
| `event.value` | `boolean`                 |

#### Returns

`void`

---

### onQuery() \{#onquery\}

```ts
protected onQuery(query): void;
```

Defined in: [rx-admin-angular/src/palette/command-palette.component.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/palette/command-palette.component.ts#L80)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

`void`
