---
sidebar_label: 'QueryBuilderService⟨T⟩'
---

# QueryBuilderService`<T>`

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L101)

QueryBuilder 核心服务
基于 RxJS 的响应式状态管理

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Constructors

### Constructor

```ts
new QueryBuilderService<T>(options?): QueryBuilderService<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L136)

#### Parameters

| Parameter  | Type                                                                                              | Description                                          |
| ---------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `options?` | [`QueryBuilderServiceOptions`](/api/rx-model/interfaces/QueryBuilderServiceOptions.md)&lt;`T`&gt; | 查询构建器配置（schema / initialQuery / 嵌套上限等） |

#### Returns

`QueryBuilderService`&lt;`T`&gt;

## Properties

### query$ \{#query\}

```ts
readonly query$: Observable<RuleGroup<T>>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L133)

AiaoRx Query 格式的 Observable

---

### rootGroup$ \{#rootgroup\}

```ts
readonly rootGroup$: Observable<QueryBuilderRuleGroup<T>>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L123)

根规则组的 Observable

---

### state$ \{#state\}

```ts
readonly state$: Observable<QueryBuilderState<T>>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L118)

状态变更的 Observable 流

---

### validation$ \{#validation\}

```ts
readonly validation$: Observable<ValidationResult>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L128)

校验结果的 Observable（规则或字段元数据变化都会重算，结论不变时不重复发射）

## Methods

### addGroup() \{#addgroup\}

```ts
addGroup(parentGroupId?, combinator?): string;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L269)

添加规则组

#### Parameters

| Parameter        | Type               | Default value        |
| ---------------- | ------------------ | -------------------- |
| `parentGroupId?` | `string` \| `null` | `null`               |
| `combinator?`    | `"and"` \| `"or"`  | `DEFAULT_COMBINATOR` |

#### Returns

`string`

---

### addRule() \{#addrule\}

```ts
addRule(parentGroupId?, rule?): string;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L245)

添加规则

#### Parameters

| Parameter        | Type                                                                                  | Default value |
| ---------------- | ------------------------------------------------------------------------------------- | ------------- |
| `parentGroupId?` | `string` \| `null`                                                                    | `null`        |
| `rule?`          | `Partial`&lt;`Omit`&lt;[`UIRule`](/api/rx-model/interfaces/UIRule.md), `"id"`&gt;&gt; | `undefined`   |

#### Returns

`string`

---

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:374](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L374)

清空所有规则

#### Returns

`void`

---

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L381)

销毁服务

#### Returns

`void`

---

### fromAiaoRxQuery() \{#fromaiaorxquery\}

```ts
fromAiaoRxQuery(query): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L401)

从 AiaoRx Query 加载

同时接受 RuleGroup（无 id）和 QueryBuilderRuleGroup（有 id）。
内部会重新分配 id，原始 id 会被忽略。

#### Parameters

| Parameter | Type                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`   | \| [`QueryBuilderRuleGroup`](/api/rx-model/interfaces/QueryBuilderRuleGroup.md)&lt;`T`&gt; \| [`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt; |

#### Returns

`void`

---

### getConfig() \{#getconfig\}

```ts
getConfig(): QueryBuilderConfig<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L200)

获取当前配置

#### Returns

[`QueryBuilderConfig`](/api/rx-model/interfaces/QueryBuilderConfig.md)&lt;`T`&gt;

---

### getFields() \{#getfields\}

```ts
getFields(): FieldMetadata[];
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L221)

获取字段列表

#### Returns

[`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md)[]

---

### getMaxNestingLevel() \{#getmaxnestinglevel\}

```ts
getMaxNestingLevel(): number;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L207)

获取最大嵌套层级

#### Returns

`number`

---

### getOperatorRegistry() \{#getoperatorregistry\}

```ts
getOperatorRegistry(): OperatorRegistry;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L236)

获取操作符注册表

#### Returns

[`OperatorRegistry`](/api/rx-model/classes/OperatorRegistry.md)

---

### getState() \{#getstate\}

```ts
getState(): QueryBuilderState<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L193)

获取当前状态快照

#### Returns

[`QueryBuilderState`](/api/rx-model/interfaces/QueryBuilderState.md)&lt;`T`&gt;

---

### isValid() \{#isvalid\}

```ts
isValid(): boolean;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:421](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L421)

检查当前状态是否有效

#### Returns

`boolean`

---

### moveItem() \{#moveitem\}

```ts
moveItem(
   itemId,
   targetGroupId,
   targetIndex
): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:334](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L334)

移动规则或组到目标分组的指定位置

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `itemId`        | `string` |
| `targetGroupId` | `string` |
| `targetIndex`   | `number` |

#### Returns

`void`

---

### remove() \{#remove\}

```ts
remove(itemId): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:319](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L319)

删除规则或组

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `itemId`  | `string` |

#### Returns

`void`

---

### setFields() \{#setfields\}

```ts
setFields(fields): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L229)

设置字段列表（空列表同样生效：已有规则引用的字段随即按「不存在」校验）。
已订阅的 validation$ 立即按新字段重算；查询本身不变，rootGroup$ / query$ 不发射。

#### Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `fields`  | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md)[] |

#### Returns

`void`

---

### setMaxNestingLevel() \{#setmaxnestinglevel\}

```ts
setMaxNestingLevel(level): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L214)

动态更新最大嵌套层级

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `level`   | `number` |

#### Returns

`void`

---

### toAiaoRxQuery() \{#toaiaorxquery\}

```ts
toAiaoRxQuery(): RuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:391](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L391)

获取 AiaoRx Query 格式

#### Returns

[`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt;

---

### updateGroupCombinator() \{#updategroupcombinator\}

```ts
updateGroupCombinator(groupId, combinator): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:310](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L310)

更新组的组合器

#### Parameters

| Parameter    | Type              |
| ------------ | ----------------- |
| `groupId`    | `string`          |
| `combinator` | `"and"` \| `"or"` |

#### Returns

`void`

---

### updateRule() \{#updaterule\}

```ts
updateRule(ruleId, updates): void;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L297)

更新规则

#### Parameters

| Parameter | Type                                                                                  |
| --------- | ------------------------------------------------------------------------------------- |
| `ruleId`  | `string`                                                                              |
| `updates` | `Partial`&lt;`Omit`&lt;[`UIRule`](/api/rx-model/interfaces/UIRule.md), `"id"`&gt;&gt; |

#### Returns

`void`

---

### validate() \{#validate\}

```ts
validate(): ValidationResult;
```

Defined in: [rx-model/src/query-builder/services/query-builder.service.ts:411](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-builder.service.ts#L411)

执行校验并返回结果

#### Returns

[`ValidationResult`](/api/rx-model/interfaces/ValidationResult.md)
