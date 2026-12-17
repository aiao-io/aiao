# toStorageConstraintViolationError()

```ts
function toStorageConstraintViolationError(cause, metadata, rows): unknown;
```

Defined in: [rx/src/system/exclusion-violation.ts:308](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L308)

写入路径的存储约束违约归一化：CHECK 归 [AiaoRxCheckViolationError](/api/rx/classes/AiaoRxCheckViolationError.md)、区间排他归
[AiaoRxExclusionViolationError](/api/rx/classes/AiaoRxExclusionViolationError.md)，其余原样返回。

## Parameters

| Parameter  | Type                                                             | Description                                                                         |
| ---------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `cause`    | `unknown`                                                        | 适配器抛出的原始错误                                                                |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)       | 写入实体的元数据                                                                    |
| `rows`     | readonly `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;[] | 适配器自己发出的行（CHECK 的冲突值只能取自它们，见 `toCheckViolationErrorForRows`） |

## Returns

`unknown`

归一后的错误，或原错误
