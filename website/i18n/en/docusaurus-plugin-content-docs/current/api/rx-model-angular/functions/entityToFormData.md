# entityToFormData()

```ts
function entityToFormData(entity, fields): EntityFormData;
```

Defined in: packages/rx-model/dist/entity-form/form-data.d.ts:9

将实体对象转换为表单数据

## Parameters

| Parameter | Type                                                                       | Description  |
| --------- | -------------------------------------------------------------------------- | ------------ |
| `entity`  | `Record`&lt;`string`, `unknown`&gt;                                        | 源实体对象   |
| `fields`  | [`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[] | 表单字段配置 |

## Returns

[`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md)

仅包含字段配置中声明字段的表单数据

## Remarks

实体上不存在的字段以 null 填充
