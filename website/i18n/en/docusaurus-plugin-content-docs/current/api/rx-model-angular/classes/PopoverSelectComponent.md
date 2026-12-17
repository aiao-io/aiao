# PopoverSelectComponent

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L87)

可搜索的单选弹层。

## Constructors

### Constructor

```ts
new PopoverSelectComponent(): PopoverSelectComponent;
```

#### Returns

`PopoverSelectComponent`

## Properties

### currentLabel \{#currentlabel\}

```ts
readonly currentLabel: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L99)

---

### items \{#items\}

```ts
protected readonly items: Signal<object[]>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L90)

---

### minWidth \{#minwidth\}

```ts
readonly minWidth: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L95)

---

### options \{#options\}

```ts
readonly options: InputSignal<readonly object[]>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L92)

---

### placeholder \{#placeholder\}

```ts
readonly placeholder: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L94)

---

### query \{#query\}

```ts
protected readonly query: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L89)

---

### selectChange \{#selectchange\}

```ts
readonly selectChange: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L97)

---

### selected \{#selected\}

```ts
readonly selected: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L93)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L106)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L103)

##### Returns

(`key`, `params?`) => `string`

## Methods

### onOpenChange() \{#onopenchange\}

```ts
protected onOpenChange(change, trigger): void;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L110)

#### Parameters

| Parameter | Type                 |
| --------- | -------------------- |
| `change`  | `ComboboxOpenChange` |
| `trigger` | `HTMLButtonElement`  |

#### Returns

`void`

---

### onValueChange() \{#onvaluechange\}

```ts
protected onValueChange(change): void;
```

Defined in: [rx-model-angular/src/query-builder/popover-select/popover-select.component.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/popover-select/popover-select.component.ts#L115)

#### Parameters

| Parameter | Type                                            |
| --------- | ----------------------------------------------- |
| `change`  | `ComboboxValueChange`&lt;`string` \| `null`&gt; |

#### Returns

`void`
