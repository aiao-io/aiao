---
sidebar_label: 'QueryBuilderComponent⟨T⟩'
---

# QueryBuilderComponent`<T>`

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L150)

Angular Query Builder 主组件

## Description

提供可视化的查询条件构建界面，支持：

- 传入 SchemaInfo 或 FieldMetadata[] 定义可用字段
- 拖拽重排规则和分组
- 嵌套分组（最大 5 层）
- 实时验证
- 标题栏（标题、条件数、清空）固定在顶部，只滚条件区；新增条件 / 分组后滚到它并聚焦

## Example

```html
<rx-query-builder (queryChange)="onQueryChange($event)" [schema]="schema" />
```

## Type Parameters

| Type Parameter                                       |
| ---------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object` |

## Implements

- `OnDestroy`

## Constructors

### Constructor

```ts
new QueryBuilderComponent<T>(): QueryBuilderComponent<T>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L254)

#### Returns

`QueryBuilderComponent`&lt;`T`&gt;

## Properties

### dragDropHandler \{#dragdrophandler\}

```ts
readonly dragDropHandler: QueryDragDropHandler;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L200)

---

### enableCollapse \{#enablecollapse\}

```ts
readonly enableCollapse: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L198)

是否开启分组展开/收起功能（默认开启）

---

### enableDrag \{#enabledrag\}

```ts
readonly enableDrag: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L193)

是否开启拖拽排序功能（默认开启）

---

### fields \{#fields\}

```ts
readonly fields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L173)

字段列表（直接传入，优先于 schema）

---

### fieldsComputed \{#fieldscomputed\}

```ts
readonly fieldsComputed: Signal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L213)

计算后的字段列表

---

### hasRules \{#hasrules\}

```ts
readonly hasRules: Signal<boolean | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L236)

是否有规则

---

### height \{#height\}

```ts
readonly height: InputSignal<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L188)

内容区域最大高度（超出后滚动），支持任意 CSS 长度值，如 `'400px'`、`'50vh'`

---

### initialQuery \{#initialquery\}

```ts
readonly initialQuery: InputSignal<
  | AiaoRxQueryOutput<T>
  | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L178)

初始查询条件（可选）

---

### maxDepth \{#maxdepth\}

```ts
readonly maxDepth: InputSignal<number>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L183)

最大嵌套层级（默认 5）

---

### queryChange \{#querychange\}

```ts
readonly queryChange: OutputEmitterRef<AiaoRxQueryOutput<T>>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L205)

查询条件变更事件

---

### rootGroup \{#rootgroup\}

```ts
readonly rootGroup: Signal<UIRuleGroup | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L225)

根规则组

---

### ruleCount \{#rulecount\}

```ts
readonly ruleCount: Signal<number>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:242](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L242)

条件数（含子分组里的条件），显示在标题栏。

---

### schema \{#schema\}

```ts
readonly schema: InputSignal<SchemaInfo | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L168)

Schema 信息，包含字段定义

---

### validationChange \{#validationchange\}

```ts
readonly validationChange: OutputEmitterRef<ValidationResult>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L210)

验证状态变更事件

---

### validationErrors \{#validationerrors\}

```ts
readonly validationErrors: Signal<ValidationError[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:230](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L230)

验证错误列表

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L250)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L247)

##### Returns

(`key`, `params?`) => `string`

## Methods

### addFirstRule() \{#addfirstrule\}

```ts
addFirstRule(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:310](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L310)

添加第一个规则

#### Returns

`void`

---

### clearAll() \{#clearall\}

```ts
clearAll(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L327)

清空所有规则

#### Returns

`void`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:305](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L305)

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

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:337](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L337)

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

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L332)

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

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:342](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L342)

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

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L352)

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

Defined in: [rx-model-angular/src/query-builder/query-builder/query-builder.component.ts:347](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-builder/query-builder.component.ts#L347)

更新规则

#### Parameters

| Parameter       | Type                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `event`         | \{ `id`: `string`; `updates`: `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;; \} |
| `event.id`      | `string`                                                                                                  |
| `event.updates` | `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;                                   |

#### Returns

`void`
