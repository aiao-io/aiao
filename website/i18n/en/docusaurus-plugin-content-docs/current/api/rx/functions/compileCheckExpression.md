# compileCheckExpression()

```ts
function compileCheckExpression(metadata, check): string;
```

Defined in: [rx/src/entity/check-constraint.ts:442](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L442)

编译实体级 CHECK 为规范化 SQL 表达式（不含 `CHECK (...)` 包装）。

## Parameters

| Parameter  | Type                                                                             | Description                             |
| ---------- | -------------------------------------------------------------------------------- | --------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                       | `transitionMetadata()` 产出的实体元数据 |
| `check`    | [`EntityCheckMetadataOptions`](/api/rx/interfaces/EntityCheckMetadataOptions.md) | 实体级 CHECK 声明                       |

## Returns

`string`

规范化表达式：列名双引号定界、字面量按列类型编译，两后端同一条语句

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 白名单外的操作符、关系路径、JSON / 键值 / 二进制 / 加密列、
超值域字面量等，消息点名约束与原因（AC#9 / AC#15）
