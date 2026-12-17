# entityToFormData()

```ts
function entityToFormData(entity, fields): EntityFormData;
```

Defined in: [rx-model/src/entity-form/form-data.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-form/form-data.ts#L17)

将实体对象转换为表单数据

## Parameters

| Parameter | Type                                                               | Description  |
| --------- | ------------------------------------------------------------------ | ------------ |
| `entity`  | `Record`&lt;`string`, `unknown`&gt;                                | 源实体对象   |
| `fields`  | [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[] | 表单字段配置 |

## Returns

[`EntityFormData`](/api/rx-model/interfaces/EntityFormData.md)

仅包含字段配置中声明字段的表单数据

## Remarks

实体上不存在的字段以 null 填充
