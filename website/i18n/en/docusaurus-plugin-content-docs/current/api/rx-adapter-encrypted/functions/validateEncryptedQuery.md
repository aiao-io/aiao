# validateEncryptedQuery()

```ts
function validateEncryptedQuery(metadata, args, resolveEntity?, normalizeField?): void;
```

Defined in: [rx-adapter-encrypted/src/validate-encrypted-query.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/validate-encrypted-query.ts#L17)

把 AiaoRx 查询参数映射到通用加密查询校验器。

`resolveEntity` 用于关系路径，`normalizeField` 用于 adapter 自己引入的字段别名。
无法解析的带点路径会 fail-closed；普通未加密字段不受影响。

## Parameters

| Parameter          | Type                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `metadata`         | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                                                                                                                                                                |
| `args`             | \{ `groupBy?`: readonly `string`[]; `orderBy?`: readonly [`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[]; `projection?`: readonly `string`[]; `where?`: [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md); \} |
| `args.groupBy?`    | readonly `string`[]                                                                                                                                                                                                       |
| `args.orderBy?`    | readonly [`OrderBy`](/api/rx/interfaces/OrderBy.md)&lt;`string`&gt;[]                                                                                                                                                     |
| `args.projection?` | readonly `string`[]                                                                                                                                                                                                       |
| `args.where?`      | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)                                                                                                                                                                          |
| `resolveEntity?`   | [`EncryptedEntityResolver`](/api/rx-adapter-encrypted/type-aliases/EncryptedEntityResolver.md)                                                                                                                            |
| `normalizeField?`  | `EncryptedFieldPathNormalizer`                                                                                                                                                                                            |

## Returns

`void`

## Throws

[EncryptedQueryError](/api/rx-adapter-encrypted/classes/EncryptedQueryError.md) 查询命中加密列或跨层路径无法可靠解析
