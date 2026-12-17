# transformEntityValueToSql()

```ts
function transformEntityValueToSql(metadata, entity, opts?): Promise<SQLiteEntityData>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L380)

将实体值转换为 SQLite 格式

## Parameters

| Parameter  | Type                                                                                          | Description                                                                      |
| ---------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                    | 实体元数据                                                                       |
| `entity`   | [`EntityData`](/api/rx/type-aliases/EntityData.md)                                            | 实体对象                                                                         |
| `opts?`    | [`EncryptionContext`](/api/rx-adapter-sqlite-core/interfaces/EncryptionContext.md) & `object` | 可选加密上下文；当包含 keyring 时，会自动加密 `property.encrypted === true` 的列 |

## Returns

`Promise`&lt;`SQLiteEntityData`&gt;

转换后的实体对象，键为数据库列名

## Remarks

只收两类键：真实外键（`foreignKeyNames` 的属性名或 `foreignKeyColumnNames` 的物理列名），
以及已声明属性（属性名或物理列名）。其余键一律忽略，以 `Id` 结尾的也一样。
