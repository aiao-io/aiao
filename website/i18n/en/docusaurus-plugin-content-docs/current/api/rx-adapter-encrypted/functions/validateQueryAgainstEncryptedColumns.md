# validateQueryAgainstEncryptedColumns()

```ts
function validateQueryAgainstEncryptedColumns(args): void;
```

Defined in: [rx-adapter-encrypted/src/metadata-validation.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/metadata-validation.ts#L289)

拒绝在加密列上过滤、排序、分组或显式投影。

关系路径必须能由 `resolveEntity` 完整解析；带点路径无法判定时会 fail-closed。
adapter 可用 `normalizeField` 把 SQL 别名还原为逻辑属性路径。

## Parameters

| Parameter              | Type                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `args`                 | \{ `entity`: [`EncryptedAwareEntity`](/api/rx-adapter-encrypted/interfaces/EncryptedAwareEntity.md); `group?`: readonly `string`[]; `normalizeField?`: `EncryptedFieldPathNormalizer`; `order?`: readonly `object`[]; `projection?`: readonly `string`[]; `resolveEntity?`: [`EncryptedEntityResolver`](/api/rx-adapter-encrypted/type-aliases/EncryptedEntityResolver.md); `where?`: `ParsedWhere`; \} |
| `args.entity`          | [`EncryptedAwareEntity`](/api/rx-adapter-encrypted/interfaces/EncryptedAwareEntity.md)                                                                                                                                                                                                                                                                                                                  |
| `args.group?`          | readonly `string`[]                                                                                                                                                                                                                                                                                                                                                                                     |
| `args.normalizeField?` | `EncryptedFieldPathNormalizer`                                                                                                                                                                                                                                                                                                                                                                          |
| `args.order?`          | readonly `object`[]                                                                                                                                                                                                                                                                                                                                                                                     |
| `args.projection?`     | readonly `string`[]                                                                                                                                                                                                                                                                                                                                                                                     |
| `args.resolveEntity?`  | [`EncryptedEntityResolver`](/api/rx-adapter-encrypted/type-aliases/EncryptedEntityResolver.md)                                                                                                                                                                                                                                                                                                          |
| `args.where?`          | `ParsedWhere`                                                                                                                                                                                                                                                                                                                                                                                           |

## Returns

`void`

## Throws

[EncryptedQueryError](/api/rx-adapter-encrypted/classes/EncryptedQueryError.md) 命中加密列或无法可靠解析跨层路径
