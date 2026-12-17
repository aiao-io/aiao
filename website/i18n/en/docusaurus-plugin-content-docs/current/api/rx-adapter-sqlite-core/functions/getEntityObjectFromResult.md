# getEntityObjectFromResult()

```ts
function getEntityObjectFromResult<T>(metadata, columns, rows, opts?): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:664](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L664)

从查询结果行创建实体对象

## Type Parameters

| Type Parameter                                       | Default type                                       |
| ---------------------------------------------------- | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object` | [`EntityData`](/api/rx/type-aliases/EntityData.md) |

## Parameters

| Parameter  | Type                                                                                         | Description |
| ---------- | -------------------------------------------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                   | 实体元数据  |
| `columns`  | `string`[]                                                                                   | 列名数组    |
| `rows`     | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] | 行数据数组  |
| `opts?`    | [`EncryptionContext`](/api/rx-adapter-sqlite-core/interfaces/EncryptionContext.md)           | -           |

## Returns

`Promise`&lt;`T`&gt;

实体对象，键为 JS 属性名
