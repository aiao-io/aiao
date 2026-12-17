---
sidebar_label: 'QueryConverter⟨T⟩'
---

# QueryConverter`<T>`

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L26)

Query 转换服务
负责 QueryBuilder 状态与 AiaoRx Query 之间的双向转换

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Constructors

### Constructor

```ts
new QueryConverter<T>(options?): QueryConverter<T>;
```

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L33)

#### Parameters

| Parameter  | Type                                                                         | Description |
| ---------- | ---------------------------------------------------------------------------- | ----------- |
| `options?` | [`QueryConverterOptions`](/api/rx-model/interfaces/QueryConverterOptions.md) | 转换器配置  |

#### Returns

`QueryConverter`&lt;`T`&gt;

## Methods

### fromAiaoRxQuery() \{#fromaiaorxquery\}

```ts
fromAiaoRxQuery(query): QueryBuilderState<T>;
```

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L66)

将 AiaoRx Query 转换为 QueryBuilder 状态

#### Parameters

| Parameter | Type                                                              | Description               |
| --------- | ----------------------------------------------------------------- | ------------------------- |
| `query`   | [`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt; | AiaoRx RuleGroup 查询对象 |

#### Returns

[`QueryBuilderState`](/api/rx-model/interfaces/QueryBuilderState.md)&lt;`T`&gt;

QueryBuilder 状态

#### Example

```typescript
const converter = new QueryConverter<User>();
const state = converter.fromAiaoRxQuery(rxQuery);
```

---

### toAiaoRxQuery() \{#toaiaorxquery\}

```ts
toAiaoRxQuery(state): RuleGroup<T>;
```

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L50)

将 QueryBuilder 状态转换为 AiaoRx Query

#### Parameters

| Parameter | Type                                                                            | Description       |
| --------- | ------------------------------------------------------------------------------- | ----------------- |
| `state`   | [`QueryBuilderState`](/api/rx-model/interfaces/QueryBuilderState.md)&lt;`T`&gt; | QueryBuilder 状态 |

#### Returns

[`RuleGroup`](/api/rx-model/type-aliases/RuleGroup.md)&lt;`T`&gt;

AiaoRx RuleGroup 查询对象

#### Example

```typescript
const converter = new QueryConverter<User>();
const query = converter.toAiaoRxQuery(queryBuilderState);
// `{ combinator: 'and', rules: [...] }`
```
