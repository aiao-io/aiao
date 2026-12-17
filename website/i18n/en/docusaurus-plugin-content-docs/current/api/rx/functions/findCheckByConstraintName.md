# findCheckByConstraintName()

```ts
function findCheckByConstraintName(metadata, constraintName): EntityCheckMetadataOptions | undefined;
```

Defined in: [rx/src/entity/check-constraint.ts:496](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L496)

按约束名反查实体元数据里声明的 CHECK（漂移比对与违约归一化共用）。

## Parameters

| Parameter        | Type                                                       |
| ---------------- | ---------------------------------------------------------- |
| `metadata`       | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |
| `constraintName` | `string`                                                   |

## Returns

\| [`EntityCheckMetadataOptions`](/api/rx/interfaces/EntityCheckMetadataOptions.md)
\| `undefined`

约束名匹配的声明；没声明过（或编译失败）时为 `undefined`
