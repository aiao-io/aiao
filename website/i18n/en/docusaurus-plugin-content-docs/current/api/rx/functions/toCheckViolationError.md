# toCheckViolationError()

```ts
function toCheckViolationError(cause, metadata, row): unknown;
```

Defined in: [rx/src/system/check-violation.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/check-violation.ts#L83)

把 CHECK 违约的原始错误归一成 [AiaoRxCheckViolationError](/api/rx/classes/AiaoRxCheckViolationError.md)。

## Parameters

| Parameter  | Type                                                       | Description                                                    |
| ---------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| `cause`    | `unknown`                                                  | 适配器抛出的原始错误；不是本实体声明的 CHECK 违约时原样返回    |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 写入实体的元数据                                               |
| `row`      | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;      | 适配器自己发出的那一行（按**属性名**取值；键不存在的列不上报） |

## Returns

`unknown`

归一后的错误，或原错误

## Remarks

原生 CHECK 消息不带冲突值，所以冲突值只能取自已发出的那一行——约束声明引用的
每个列（含 `ref` 目标）与该行的值。行里**没有**该键的列（同步重放的增量 patch）
不上报，避免误导性的 `undefined` 冲突值。
