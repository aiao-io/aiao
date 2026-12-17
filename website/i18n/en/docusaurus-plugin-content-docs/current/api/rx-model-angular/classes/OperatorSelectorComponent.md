# OperatorSelectorComponent

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L33)

操作符选择器组件

## Description

基于 [PopoverSelectComponent](/api/rx-model-angular/classes/PopoverSelectComponent.md) 提供操作符选择功能，
自动根据字段类型或元数据筛选可用操作符。
支持搜索过滤和键盘导航。

支持两种使用方式：

1. 直接模板使用：监听 `(operatorChange)` output 事件
2. 通过 NgComponentOutlet 注入：传入 `operatorChangeFn` 回调 input

## Constructors

### Constructor

```ts
new OperatorSelectorComponent(): OperatorSelectorComponent;
```

#### Returns

`OperatorSelectorComponent`

## Properties

### fieldMetadata \{#fieldmetadata\}

```ts
readonly fieldMetadata: InputSignal<FieldMetadata | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L45)

---

### fieldType \{#fieldtype\}

```ts
readonly fieldType: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L46)

---

### operatorChange \{#operatorchange\}

```ts
readonly operatorChange: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L53)

直接模板使用时的 output 事件

---

### operatorChangeFn \{#operatorchangefn\}

```ts
readonly operatorChangeFn: InputSignal<((op) => void) | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L50)

通过 NgComponentOutlet 注入时使用的回调 input

---

### operatorOptions \{#operatoroptions\}

```ts
readonly operatorOptions: Signal<object[]>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L38)

---

### selectedOperator \{#selectedoperator\}

```ts
readonly selectedOperator: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L47)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L58)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L55)

##### Returns

(`key`, `params?`) => `string`

## Methods

### onOperatorChange() \{#onoperatorchange\}

```ts
onOperatorChange(op): void;
```

Defined in: [rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/operator-selector/operator-selector.component.ts#L62)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `op`      | `string` |

#### Returns

`void`
