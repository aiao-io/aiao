# transformEntityValueToSql()

```ts
function transformEntityValueToSql(metadata, entity, opts?): Promise<Record<string, unknown>>;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:450](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L450)

将实体值转换为 SQL 兼容格式

## Parameters

| Parameter  | Type                                                                                     | Description                                                                      |
| ---------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                               | -                                                                                |
| `entity`   | `object`                                                                                 | -                                                                                |
| `opts?`    | [`EncryptionContext`](/api/rx-adapter-pglite/interfaces/EncryptionContext.md) & `object` | 可选加密上下文；当包含 keyring 时，会自动加密 `property.encrypted === true` 的列 |

## Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;
