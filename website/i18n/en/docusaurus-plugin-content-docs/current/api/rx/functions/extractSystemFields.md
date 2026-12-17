# ~~Function: extractSystemFields()~~

```ts
function extractSystemFields(metadata): EntityFieldConfig[];
```

Defined in: [rx/src/entity/entity-field.utils.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-field.utils.ts#L154)

## Parameters

| Parameter  | Type                                                       |
| ---------- | ---------------------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) |

## Returns

[`EntityFieldConfig`](/api/rx/interfaces/EntityFieldConfig.md)[]

## Deprecated

用 [describeEntityFields](/api/rx/functions/describeEntityFields.md) 取代：系统字段以 `source: 'system'`
混在同一张表里。本函数把主键硬编码成 `id` / `uuid` / `readonly: true`，
主键叫别的名字或声明成可写时会直接报错。
