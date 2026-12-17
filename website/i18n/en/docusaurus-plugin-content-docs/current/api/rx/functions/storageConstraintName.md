# storageConstraintName()

```ts
function storageConstraintName(prefix, metadata, name, definition, kind): string;
```

Defined in: [rx/src/entity/constraint-name.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/constraint-name.ts#L50)

生成确定性约束名：`<prefix><表名>_<作者 name>_<规范化定义 8 位哈希>`。

## Parameters

| Parameter    | Type                                                       | Description                                      |
| ------------ | ---------------------------------------------------------- | ------------------------------------------------ |
| `prefix`     | `string`                                                   | `ck_` / `uq_` / `ex_`                            |
| `metadata`   | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 约束所在实体的元数据                             |
| `name`       | `string`                                                   | 作者给的约束名                                   |
| `definition` | `string`                                                   | 规范化定义（哈希输入）                           |
| `kind`       | `string`                                                   | 错误消息里的约束种类，如 `CHECK`、`条件唯一索引` |

## Returns

`string`

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 作者 `name` 不合 `[a-z][a-z0-9_]*`、表名含字母 / 数字 / 下划线以外的字符、
或整名超 63 UTF-8 字节时（AC#15）
