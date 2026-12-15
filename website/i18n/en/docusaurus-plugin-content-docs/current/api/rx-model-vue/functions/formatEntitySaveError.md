# formatEntitySaveError()

```ts
function formatEntitySaveError(error, metadata, fields, i18n?): string;
```

Defined in: packages/rx-model/dist/entity-detail/save-error.d.ts:5

用表单显示名解释当前实体的唯一字段冲突与写入前置条件的拒绝，其余写入错误保留原文。

## Parameters

| Parameter  | Type                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `error`    | `unknown`                                                                                                                                     |
| `metadata` | \| `Pick`&lt;`Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;, `"name"` \| `"namespace"`&gt; \| `undefined` |
| `fields`   | readonly [`FormFieldConfig`](/api/rx-model-vue/interfaces/FormFieldConfig.md)[]                                                               |
| `i18n?`    | [`ModelI18n`](/api/rx-model-vue/interfaces/ModelI18n.md)                                                                                      |

## Returns

`string`
