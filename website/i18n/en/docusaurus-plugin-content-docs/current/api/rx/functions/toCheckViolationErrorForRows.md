# toCheckViolationErrorForRows()

```ts
function toCheckViolationErrorForRows(cause, metadata, rows): unknown;
```

Defined in: [rx/src/system/check-violation.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/check-violation.ts#L93)

多行批量写入的 CHECK 违约归一化：冲突值按行并列（批量 INSERT 命中哪一行原生消息不说，
全部候选行的值都列出）。

## Parameters

| Parameter  | Type                                                             |
| ---------- | ---------------------------------------------------------------- |
| `cause`    | `unknown`                                                        |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)       |
| `rows`     | readonly `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;[] |

## Returns

`unknown`
