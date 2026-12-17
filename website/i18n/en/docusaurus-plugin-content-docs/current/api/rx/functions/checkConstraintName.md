# checkConstraintName()

```ts
function checkConstraintName(metadata, check): string;
```

Defined in: [rx/src/entity/check-constraint.ts:450](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L450)

生成确定性约束名：`ck_<表名>_<作者 name>_<规范化表达式 8 位哈希>`。

## Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                       |
| `check`    | [`EntityCheckMetadataOptions`](/api/rx/interfaces/EntityCheckMetadataOptions.md) |

## Returns

`string`

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 作者 `name` 不合 `[a-z][a-z0-9_]*`、或整名超 63 UTF-8 字节时（AC#15）
