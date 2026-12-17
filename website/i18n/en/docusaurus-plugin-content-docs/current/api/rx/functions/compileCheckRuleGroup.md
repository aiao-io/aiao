# compileCheckRuleGroup()

```ts
function compileCheckRuleGroup(metadata, group, subject): string;
```

Defined in: [rx/src/entity/check-constraint.ts:418](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/check-constraint.ts#L418)

把单行规则组编译成带括号的 SQL 表达式（只拼字面量）。

## Parameters

| Parameter  | Type                                                       | Description                                                                  |
| ---------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | `transitionMetadata()` 产出的实体元数据                                      |
| `group`    | [`CheckRuleGroup`](/api/rx/interfaces/CheckRuleGroup.md)   | 单行规则组                                                                   |
| `subject`  | `string`                                                   | 错误消息的主语，如 `CHECK qty_xor_formula`、`条件唯一索引 released 的 where` |

## Returns

`string`

规范化表达式：列名双引号定界、字面量按列类型编译，两后端同一条语句

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 白名单外的操作符、关系路径、JSON / 键值 / 二进制 / 加密列、
超值域字面量、畸形规则组等，消息点名主语与原因（AC#9 / AC#15）

## Remarks

CHECK 与条件唯一索引的 `where` 共用本函数：两者都是只看单行的确定性谓词，
PG 与 SQLite 的部分索引都接受白名单里的全部比较。
