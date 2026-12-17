# parseEntityFieldValue()

```ts
function parseEntityFieldValue(type, raw): unknown;
```

Defined in: [rx/src/entity/entity-value.utils.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L95)

按字段类型把原始值规范化成实体侧的运行时表示。

## Parameters

| Parameter | Type                                                                 | Description                                                                                                                                                                          |
| --------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`    | [`EntityFieldTypeName`](/api/rx/type-aliases/EntityFieldTypeName.md) | 封闭集合 [EntityFieldTypeName](/api/rx/type-aliases/EntityFieldTypeName.md)。不接受任意字符串：未知值一律抛错， 避免配置拼写错误、生成器版本漂移或新增枚举未实现被伪装成"解析成功"。 |
| `raw`     | `unknown`                                                            | 原始值；`null` 与空串统一归一化为 `null`                                                                                                                                             |

## Returns

`unknown`

## Throws

当 `type` 不是 [EntityFieldTypeName](/api/rx/type-aliases/EntityFieldTypeName.md) 的成员时抛出，错误信息带上该类型名
