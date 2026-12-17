# normalizeKVSchemaEntryType()

```ts
function normalizeKVSchemaEntryType(type): 'string' | 'number' | 'boolean' | 'date' | 'integer' | undefined;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L101)

将实体属性类型归一化为 keyValue Schema 值类型

仅 string / enum / uuid / number / integer / boolean / date 可直接映射，
其余类型返回 undefined。

## Parameters

| Parameter | Type                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Description                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `type`    | \| `"string"` \| `"number"` \| `"bigint"` \| `"boolean"` \| `"date"` \| [`uuid`](/api/rx/enumerations/PropertyType.md#uuid) \| [`string`](/api/rx/enumerations/PropertyType.md#string) \| [`enum`](/api/rx/enumerations/PropertyType.md#enum) \| [`number`](/api/rx/enumerations/PropertyType.md#number) \| [`integer`](/api/rx/enumerations/PropertyType.md#integer) \| [`bigint`](/api/rx/enumerations/PropertyType.md#bigint) \| [`boolean`](/api/rx/enumerations/PropertyType.md#boolean) \| [`date`](/api/rx/enumerations/PropertyType.md#date) \| [`binary`](/api/rx/enumerations/PropertyType.md#binary) \| [`stringArray`](/api/rx/enumerations/PropertyType.md#stringarray) \| [`numberArray`](/api/rx/enumerations/PropertyType.md#numberarray) \| [`keyValue`](/api/rx/enumerations/PropertyType.md#keyvalue) \| [`json`](/api/rx/enumerations/PropertyType.md#json) \| `"binary"` \| `"enum"` \| `"integer"` \| `"uuid"` \| `"numberArray"` \| `"stringArray"` \| `"keyValue"` \| `"json"` | 实体属性类型（PropertyType 枚举值） |

## Returns

`"string"` \| `"number"` \| `"boolean"` \| `"date"` \| `"integer"` \| `undefined`

对应的 KVSchemaEntry 值类型；无法映射时返回 undefined
