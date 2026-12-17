# queryNeedRefreshUpdate()

```ts
function queryNeedRefreshUpdate<T>(task, changes, refresh_rules, recalculate_rules, readFields?): object;
```

Defined in: [rx/src/query/need\_refresh\_update.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/query/need_refresh_update.ts#L146)

判定一批 UPDATE 要不要回 SQL、能不能走 JS 增量。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter           | Type                                                                                                        | Default value | Description                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------- |
| `task`              | [`QueryTask`](/api/rx/classes/QueryTask.md)&lt;`T`&gt;                                                      | `undefined`   | 查询任务                                                         |
| `changes`           | [`AiaoRxEntityLocalUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalUpdatedEventData.md)&lt;`T`&gt;[] | `undefined`   | 本批更新事件，可含关系实体的事件                                 |
| `refresh_rules`     | [`RefreshMatchRules`](/api/rx/type-aliases/RefreshMatchRules.md)                                            | `undefined`   | 命中即回 SQL 的规则组                                            |
| `recalculate_rules` | [`RefreshMatchRules`](/api/rx/type-aliases/RefreshMatchRules.md)                                            | `undefined`   | 命中即走 JS 增量的规则组                                         |
| `readFields?`       | `Iterable`&lt;`string`&gt;                                                                                  | `[]`          | 任务在 where / orderBy 之外还读的实体属性（树查询的 `parentId`） |

## Returns

`object`

判定结论，以及按类型分好的原始事件

### count\_boundary\_crossed

```ts
count_boundary_crossed: boolean = false;
```

### current\_entities

```ts
current_entities: (AiaoRxEntityLocalUpdatedEventData < T) > [];
```

### recalculate

```ts
recalculate: boolean = false;
```

### refresh

```ts
refresh: boolean = true;
```

### relation\_entities

```ts
relation_entities: (AiaoRxEntityLocalUpdatedEventData < T) > [];
```
