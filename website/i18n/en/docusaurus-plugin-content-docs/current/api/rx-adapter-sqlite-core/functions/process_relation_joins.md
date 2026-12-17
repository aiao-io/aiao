# process_relation_joins()

```ts
function process_relation_joins(adapter, context, relations, joinTableName): void;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L158)

处理关系字段的 JOIN

## Parameters

| Parameter       | Type                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------- |
| `adapter`       | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `context`       | [`JoinContext`](/api/rx-adapter-sqlite-core/interfaces/JoinContext.md)                      |
| `relations`     | [`RelationPair`](/api/rx-adapter-sqlite-core/interfaces/RelationPair.md)[]                  |
| `joinTableName` | `string`                                                                                    |

## Returns

`void`
