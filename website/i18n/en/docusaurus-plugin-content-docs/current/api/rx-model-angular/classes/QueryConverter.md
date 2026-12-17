---
sidebar_label: 'QueryConverter⟨T⟩'
---

# QueryConverter`<T>`

Defined in: packages/rx-model/dist/query-builder/services/query-converter.service.d.ts:17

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

Defined in: packages/rx-model/dist/query-builder/services/query-converter.service.d.ts:22

#### Parameters

| Parameter  | Type                                                                                 | Description |
| ---------- | ------------------------------------------------------------------------------------ | ----------- |
| `options?` | [`QueryConverterOptions`](/api/rx-model-angular/interfaces/QueryConverterOptions.md) | 转换器配置  |

#### Returns

`QueryConverter`&lt;`T`&gt;

## Methods

### fromAiaoRxQuery() \{#fromaiaorxquery\}

```ts
fromAiaoRxQuery(query): QueryBuilderState<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-converter.service.d.ts:49

将 AiaoRx Query 转换为 QueryBuilder 状态

#### Parameters

| Parameter | Type                                                                      | Description               |
| --------- | ------------------------------------------------------------------------- | ------------------------- |
| `query`   | [`RuleGroup`](/api/rx-model-angular/type-aliases/RuleGroup.md)&lt;`T`&gt; | AiaoRx RuleGroup 查询对象 |

#### Returns

[`QueryBuilderState`](/api/rx-model-angular/interfaces/QueryBuilderState.md)&lt;`T`&gt;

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

Defined in: packages/rx-model/dist/query-builder/services/query-converter.service.d.ts:36

将 QueryBuilder 状态转换为 AiaoRx Query

#### Parameters

| Parameter | Type                                                                                    | Description       |
| --------- | --------------------------------------------------------------------------------------- | ----------------- |
| `state`   | [`QueryBuilderState`](/api/rx-model-angular/interfaces/QueryBuilderState.md)&lt;`T`&gt; | QueryBuilder 状态 |

#### Returns

[`RuleGroup`](/api/rx-model-angular/type-aliases/RuleGroup.md)&lt;`T`&gt;

AiaoRx RuleGroup 查询对象

#### Example

```typescript
const converter = new QueryConverter<User>();
const query = converter.toAiaoRxQuery(queryBuilderState);
// `{ combinator: 'and', rules: [...] }`
```
