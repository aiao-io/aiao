---
sidebar_label: 'QueryBuilderController⟨T⟩'
---

# QueryBuilderController`<T>`

Defined in: [rx-model/src/query-builder/services/headless.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L45)

对现有 QueryBuilderService 的无 UI 外观包装。

## Remarks

所有规则转换和校验仍由 QueryBuilderService 完成，避免出现第二套查询语义。

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Constructors

### Constructor

```ts
new QueryBuilderController<T>(options?): QueryBuilderController<T>;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L58)

#### Parameters

| Parameter  | Type                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `options?` | [`QueryBuilderControllerOptions`](/api/rx-model/interfaces/QueryBuilderControllerOptions.md)&lt;`T`&gt; |

#### Returns

`QueryBuilderController`&lt;`T`&gt;

## Accessors

### snapshot \{#snapshot\}

#### Get Signature

```ts
get snapshot(): QueryBuilderSnapshot<T>;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L54)

读取与内部状态隔离的查询快照。

##### Returns

[`QueryBuilderSnapshot`](/api/rx-model/interfaces/QueryBuilderSnapshot.md)&lt;`T`&gt;

## Methods

### addGroup() \{#addgroup\}

```ts
addGroup(parentGroupId?, combinator?): string;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L106)

新增 AND 或 OR 规则组，沿用现有嵌套限制。

#### Parameters

| Parameter        | Type               | Default value |
| ---------------- | ------------------ | ------------- |
| `parentGroupId?` | `string` \| `null` | `undefined`   |
| `combinator?`    | `"and"` \| `"or"`  | `'and'`       |

#### Returns

`string`

---

### addRule() \{#addrule\}

```ts
addRule(parentGroupId?, rule?): string;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L100)

在目标组中新增规则，返回规则 ID。

#### Parameters

| Parameter        | Type                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `parentGroupId?` | `string` \| `null`                                                                                                     |
| `rule?`          | `Partial`&lt;`Omit`&lt;[`QueryBuilderRule`](/api/rx-model/type-aliases/QueryBuilderRule.md)&lt;`T`&gt;, `"id"`&gt;&gt; |

#### Returns

`string`

---

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L134)

清空规则并建立新的空根组。

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L153)

解除查询服务订阅并销毁内部服务。

#### Returns

`void`

---

### fromAiaoRxQuery() \{#fromaiaorxquery\}

```ts
fromAiaoRxQuery(query): void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L139)

载入 AiaoRx 查询并由现有转换器分配规则 ID。

#### Parameters

| Parameter | Type                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`   | \| [`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt; \| [`QueryBuilderRuleGroup`](/api/rx-model/interfaces/QueryBuilderRuleGroup.md)&lt;`T`&gt; |

#### Returns

`void`

---

### moveItem() \{#moveitem\}

```ts
moveItem(
   itemId,
   targetGroupId,
   targetIndex
): void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L129)

将规则或分组移动到目标组的指定位置。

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

Defined in: [rx-model/src/query-builder/services/headless.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L124)

删除规则或非根规则组。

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

Defined in: [rx-model/src/query-builder/services/headless.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L91)

替换字段元数据并重新校验现有规则。

#### Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `fields`  | [`FieldMetadata`](/api/rx-model/interfaces/FieldMetadata.md)[] |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L84)

订阅查询状态事件，返回取消订阅函数。

#### Parameters

| Parameter  | Type                       |
| ---------- | -------------------------- |
| `listener` | `QueryListener`&lt;`T`&gt; |

#### Returns

() => `void`

---

### toAiaoRxQuery() \{#toaiaorxquery\}

```ts
toAiaoRxQuery(): RuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L144)

将当前状态转换为 AiaoRx 查询并返回隔离副本。

#### Returns

[`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt;

---

### updateGroupCombinator() \{#updategroupcombinator\}

```ts
updateGroupCombinator(groupId, combinator): void;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L118)

更新规则组的 AND 或 OR 组合方式。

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

Defined in: [rx-model/src/query-builder/services/headless.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L112)

修改指定规则的字段、操作符或值。

#### Parameters

| Parameter | Type                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `ruleId`  | `string`                                                                                                               |
| `updates` | `Partial`&lt;`Omit`&lt;[`QueryBuilderRule`](/api/rx-model/type-aliases/QueryBuilderRule.md)&lt;`T`&gt;, `"id"`&gt;&gt; |

#### Returns

`void`

---

### validate() \{#validate\}

```ts
validate(): ValidationResult;
```

Defined in: [rx-model/src/query-builder/services/headless.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/headless.ts#L148)

校验当前规则树并返回字段定位错误。

#### Returns

[`ValidationResult`](/api/rx-model/interfaces/ValidationResult.md)
