# SubqueryBuilderComponent

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L85)

子查询构建器组件

## Description

用于 EXISTS/NOT EXISTS 操作符的嵌套查询条件。
支持：

- 添加子条件
- 嵌套规则组
- 清空子条件

## Implements

- `OnDestroy`

## Constructors

### Constructor

```ts
new SubqueryBuilderComponent(): SubqueryBuilderComponent;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L131)

#### Returns

`SubqueryBuilderComponent`

## Properties

### fields \{#fields\}

```ts
readonly fields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L99)

字段列表

---

### hasRules \{#hasrules\}

```ts
readonly hasRules: Signal<boolean | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L119)

是否有规则

---

### initialQuery \{#initialquery\}

```ts
readonly initialQuery: InputSignal<
  | QueryBuilderRuleGroup<Record<string, unknown>>
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L102)

初始查询

---

### maxDepth \{#maxdepth\}

```ts
readonly maxDepth: InputSignal<number>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L105)

最大嵌套层级

---

### queryChange \{#querychange\}

```ts
readonly queryChange: OutputEmitterRef<
  | {
  combinator: "and" | "or";
  rules: unknown[];
}
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L108)

查询变更事件

---

### rootGroup \{#rootgroup\}

```ts
readonly rootGroup: Signal<UIRuleGroup | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L114)

根规则组

---

### validationChange \{#validationchange\}

```ts
readonly validationChange: OutputEmitterRef<ValidationResult>;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L111)

验证变更事件

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L127)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L124)

##### Returns

(`key`, `params?`) => `string`

## Methods

### handleAddFirstRule() \{#handleaddfirstrule\}

```ts
handleAddFirstRule(): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:194](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L194)

添加第一条规则

#### Returns

`void`

---

### handleClear() \{#handleclear\}

```ts
handleClear(): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L209)

清空所有规则

#### Returns

`void`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L189)

销毁服务

#### Returns

`void`

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### onAddGroup() \{#onaddgroup\}

```ts
onAddGroup(parentId): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L219)

添加子组到指定组

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `parentId` | `string` |

#### Returns

`void`

---

### onAddRule() \{#onaddrule\}

```ts
onAddRule(event): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L214)

添加规则到指定组

#### Parameters

| Parameter        | Type                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `event`          | \{ `parentId`: `string`; `rule`: `Omit`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md), `"id"`&gt;; \} |
| `event.parentId` | `string`                                                                                                          |
| `event.rule`     | `Omit`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md), `"id"`&gt;                                      |

#### Returns

`void`

---

### onRemoveItem() \{#onremoveitem\}

```ts
onRemoveItem(id): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L224)

删除规则或组

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

---

### onUpdateCombinator() \{#onupdatecombinator\}

```ts
onUpdateCombinator(event): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L234)

更新组合器

#### Parameters

| Parameter          | Type                                                   |
| ------------------ | ------------------------------------------------------ |
| `event`            | \{ `combinator`: `"and"` \| `"or"`; `id`: `string`; \} |
| `event.combinator` | `"and"` \| `"or"`                                      |
| `event.id`         | `string`                                               |

#### Returns

`void`

---

### onUpdateRule() \{#onupdaterule\}

```ts
onUpdateRule(event): void;
```

Defined in: [rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/subquery-builder/subquery-builder.component.ts#L229)

更新规则

#### Parameters

| Parameter       | Type                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `event`         | \{ `id`: `string`; `updates`: `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;; \} |
| `event.id`      | `string`                                                                                                  |
| `event.updates` | `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;                                   |

#### Returns

`void`
