# transaction_sqlite_result()

```ts
function transaction_sqlite_result<T>(
  adapter,
  EntityType,
  sqliteSuccessResult,
  forcedUpdate?,
  skipCreate?,
  mergeExternalChanges?,
  submissions?
): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction\_sqlite\_result.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction_sqlite_result.ts#L96)

处理 SQLite 事务结果，返回实体数组

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter               | Type                                                                                        | Default value | Description                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter`               | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) | `undefined`   | -                                                                                                                                                     |
| `EntityType`            | `T`                                                                                         | `undefined`   | -                                                                                                                                                     |
| `sqliteSuccessResult`   | [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)      | `undefined`   | -                                                                                                                                                     |
| `forcedUpdate?`         | `boolean`                                                                                   | `false`       | -                                                                                                                                                     |
| `skipCreate?`           | `boolean`                                                                                   | `false`       | 跳过创建新实体（仅更新已有缓存）                                                                                                                      |
| `mergeExternalChanges?` | `boolean`                                                                                   | `false`       | 合并数据库数据，同时保留未保存字段                                                                                                                    |
| `submissions?`          | `SqliteWriteSubmissions`&lt;`T`&gt; \| ((`data`) => `void`)                                 | `undefined`   | 写回合并句柄或本次写入的提交记录（按被写的实体索引）：命中的已缓存实体按 `EntityStatus.applyWriteResult` 收尾，以返回行推进基线并保留提交之后的新编辑 |

## Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;
