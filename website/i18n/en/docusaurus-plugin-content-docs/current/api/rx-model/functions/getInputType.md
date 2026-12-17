# getInputType()

```ts
function getInputType(fieldType, operator, enumOptions?, operatorRegistry?): string;
```

Defined in: [rx-model/src/query-builder/utils/value-input.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/value-input.ts#L19)

根据字段类型和运算符确定查询条件值的输入控件类型。

## Parameters

| Parameter           | Type                                                            | Description                                          |
| ------------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| `fieldType`         | `string`                                                        | 字段类型（如 'string'、'number'、'date'、'enum' 等） |
| `operator`          | `string`                                                        | 运算符 key（如 'between'、'in'、'null' 等）          |
| `enumOptions?`      | `unknown`[]                                                     | 字段的枚举选项列表                                   |
| `operatorRegistry?` | [`OperatorRegistry`](/api/rx-model/classes/OperatorRegistry.md) | 运算符注册表（默认使用全局默认注册表）               |

## Returns

`string`

输入控件类型标识（如 'string'、'number'、'boolean'、'date'、'range'、'array'、'enum'、'enum-array'、'subquery'、'uuid'、'none'）
