# formatEntitySaveError()

```ts
function formatEntitySaveError(error, metadata, fields, i18n?): string;
```

Defined in: [rx-model/src/entity-detail/save-error.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/save-error.ts#L26)

用表单显示名解释当前实体的唯一字段冲突与写入前置条件的拒绝，其余写入错误保留原文。

## Parameters

| Parameter  | Type                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `error`    | `unknown`                                                                                                                                     |
| `metadata` | \| `Pick`&lt;`Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;, `"namespace"` \| `"name"`&gt; \| `undefined` |
| `fields`   | readonly [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[]                                                                   |
| `i18n?`    | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                                                                                          |

## Returns

`string`
