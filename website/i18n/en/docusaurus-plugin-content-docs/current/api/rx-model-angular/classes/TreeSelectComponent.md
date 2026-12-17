# TreeSelectComponent

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L163)

可搜索的关系字段选择器。

## Constructors

### Constructor

```ts
new TreeSelectComponent(): TreeSelectComponent;
```

#### Returns

`TreeSelectComponent`

## Properties

### defaultTypeColor \{#defaulttypecolor\}

```ts
protected readonly defaultTypeColor: "text-base-content/40" = 'text-base-content/40';
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L200)

---

### defaultTypeIcon \{#defaulttypeicon\}

```ts
protected readonly defaultTypeIcon: typeof LucideType = TypeIcon;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L199)

---

### displayValue \{#displayvalue\}

```ts
readonly displayValue: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L215)

---

### expanded \{#expanded\}

```ts
protected readonly expanded: WritableSignal<string[]>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L168)

---

### minWidth \{#minwidth\}

```ts
readonly minWidth: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L212)

---

### nodes \{#nodes\}

```ts
readonly nodes: InputSignal<FieldTreeNode[]>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L209)

---

### placeholder \{#placeholder\}

```ts
readonly placeholder: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:211](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L211)

---

### popup \{#popup\}

```ts
protected readonly popup: PopupController<unknown, PopoverOpenChangeReason, {
}, string, PopoverPayloadChangeReason>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L165)

---

### query \{#query\}

```ts
protected readonly query: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L167)

---

### selectChange \{#selectchange\}

```ts
readonly selectChange: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L213)

---

### selected \{#selected\}

```ts
readonly selected: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L210)

---

### selectedKey \{#selectedkey\}

```ts
protected readonly selectedKey: Signal<string | null>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L171)

---

### selectedNode \{#selectednode\}

```ts
readonly selectedNode: Signal<FieldTreeNode | null | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L220)

---

### tree \{#tree\}

```ts
protected readonly tree: object;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L166)

#### checkedState

```ts
checkedState: value => TreeCheckedState;
```

Whether an item's checkbox is checked, unchecked or `"indeterminate"`.

##### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

##### Returns

`TreeCheckedState`

#### collapse

```ts
collapse: (value, options?) => boolean;
```

Collapses a branch. Focus inside it moves to the branch.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `value`    | `string`                                              |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

#### collapseAll

```ts
collapseAll: (options?) => boolean;
```

Collapses every branch.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

#### expand

```ts
expand: (value, options?) => boolean;
```

Expands a branch, loading its children first with `loadChildren` when it has none.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `value`    | `string`                                              |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

#### expandAll

```ts
expandAll: (options?) => boolean;
```

Expands every branch, and every branch that renders inside one later.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

#### focus

```ts
focus: (value?) => void;
```

Focuses an item, or the item with the tab stop.

##### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value?`  | `string` |

##### Returns

`void`

#### getChecked

```ts
getChecked: () => string[];
```

The checked value, as `checkStrategy` reports it.

##### Returns

`string`[]

#### getExpanded

```ts
getExpanded: () => string[];
```

The values of the expanded branches.

##### Returns

`string`[]

#### getValue

```ts
getValue: () => string | string[] | null;
```

The selected value: a value or `null`, or a list with `mode: "multiple"`.

##### Returns

`string` \| `string`[] \| `null`

#### isExpanded

```ts
isExpanded: value => boolean;
```

Whether a branch is expanded.

##### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

##### Returns

`boolean`

#### reveal

```ts
reveal: (value) => void;
```

Expands an item's ancestors, scrolls it into view and focuses it.

##### Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

##### Returns

`void`

#### setChecked

```ts
setChecked: (checked, options?) => boolean;
```

Sets the checked value.

##### Parameters

| Parameter  | Type                                                 |
| ---------- | ---------------------------------------------------- |
| `checked`  | `string`[]                                           |
| `options?` | `TreeChangeOptions`&lt;`TreeCheckedChangeReason`&gt; |

##### Returns

`boolean`

#### setExpanded

```ts
setExpanded: (expanded, options?) => boolean;
```

Expands exactly these branches. Returns false when canceled.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `expanded` | `string`[]                                            |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

#### setValue

```ts
setValue: (value, options?) => boolean;
```

Selects these items.

##### Parameters

| Parameter  | Type                                               |
| ---------- | -------------------------------------------------- |
| `value`    | `string` \| `string`[] \| `null`                   |
| `options?` | `TreeChangeOptions`&lt;`TreeValueChangeReason`&gt; |

##### Returns

`boolean`

#### toggle

```ts
toggle: (value, options?) => boolean;
```

Expands a collapsed branch, or collapses an expanded one.

##### Parameters

| Parameter  | Type                                                  |
| ---------- | ----------------------------------------------------- |
| `value`    | `string`                                              |
| `options?` | `TreeChangeOptions`&lt;`TreeExpandedChangeReason`&gt; |

##### Returns

`boolean`

---

### triggerColor \{#triggercolor\}

```ts
protected readonly triggerColor: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L205)

---

### triggerIcon \{#triggericon\}

```ts
protected readonly triggerIcon: Signal<LucideIconInput | typeof LucideType>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:202](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L202)

---

### typeColorMap \{#typecolormap\}

```ts
protected readonly typeColorMap: Partial<Record<string, string>>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L188)

---

### typeIconMap \{#typeiconmap\}

```ts
protected readonly typeIconMap: Partial<Record<string, LucideIconInput>>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L177)

---

### view \{#view\}

```ts
protected readonly view: Signal<{
  byId: Map<string, FieldTreeViewItem>;
  expanded: string[];
  items: FieldTreeViewItem[];
}>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L169)

---

### visibleExpansion \{#visibleexpansion\}

```ts
protected readonly visibleExpansion: Signal<string[]>;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L170)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:228](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L228)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L225)

##### Returns

(`key`, `params?`) => `string`

## Methods

### choose() \{#choose\}

```ts
protected choose(action): void;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L237)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `action`  | `TreeAction` |

#### Returns

`void`

---

### focusTree() \{#focustree\}

```ts
protected focusTree(event): void;
```

Defined in: [rx-model-angular/src/query-builder/tree-select/tree-select.component.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/tree-select/tree-select.component.ts#L232)

#### Parameters

| Parameter | Type    |
| --------- | ------- |
| `event`   | `Event` |

#### Returns

`void`
