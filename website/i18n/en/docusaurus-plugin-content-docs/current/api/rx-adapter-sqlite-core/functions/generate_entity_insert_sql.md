# generate_entity_insert_sql()

```ts
function generate_entity_insert_sql<T>(metadata, tableSet, entity, context?): Promise<GenerateSqlResult>;
```

Defined in: [rx-adapter-sqlite-core/src/entity/insert\_sql.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/insert_sql.ts#L59)

生成创建实体的 sql 语句

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                       |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                        |
| `entity`   | `InstanceType`&lt;`T`&gt;                                                        |
| `context?` | [`InsertSqlOptions`](/api/rx-adapter-sqlite-core/interfaces/InsertSqlOptions.md) |

## Returns

`Promise`&lt;[`GenerateSqlResult`](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)&gt;
