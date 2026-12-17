# FieldSelectorComponent

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L33)

字段选择器组件

## Description

使用 Popover API 展示树形字段结构，支持过滤和嵌套关系字段的展开/折叠。
基于 CDK `ActiveDescendantKeyManager` 提供完整键盘导航和无障碍支持。
不依赖任何第三方 UI 库。

支持两种使用方式：

1. 直接模板使用：监听 `(fieldChange)` output 事件
2. 通过 NgComponentOutlet 注入：传入 `fieldChangeFn` 回调 input

## Constructors

### Constructor

```ts
new FieldSelectorComponent(): FieldSelectorComponent;
```

#### Returns

`FieldSelectorComponent`

## Properties

### fieldChange \{#fieldchange\}

```ts
readonly fieldChange: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L44)

直接模板使用时的 output 事件

---

### fieldChangeFn \{#fieldchangefn\}

```ts
readonly fieldChangeFn: InputSignal<((field) => void) | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L41)

通过 NgComponentOutlet 注入时使用的回调 input

---

### fields \{#fields\}

```ts
readonly fields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L36)

---

### fieldTree \{#fieldtree\}

```ts
readonly fieldTree: Signal<FieldTreeNode[]>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L46)

---

### placeholder \{#placeholder\}

```ts
readonly placeholder: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L38)

---

### selectedField \{#selectedfield\}

```ts
readonly selectedField: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L37)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L51)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L48)

##### Returns

(`key`, `params?`) => `string`

## Methods

### onSelect() \{#onselect\}

```ts
onSelect(field): void;
```

Defined in: [rx-model-angular/src/query-builder/field-selector/field-selector.component.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/field-selector/field-selector.component.ts#L55)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `field`   | `string` |

#### Returns

`void`
