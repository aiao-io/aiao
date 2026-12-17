# getOperatorsForType()

```ts
function getOperatorsForType(type, operators?): OperatorDefinition[];
```

Defined in: packages/rx-model/dist/query-builder/models/operator.interface.d.ts:47

根据字段类型获取适用的操作符

## Parameters

| Parameter    | Type                                                                             | Description                                            |
| ------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `type`       | [`PropertyType`](/api/rx-model-angular/type-aliases/PropertyType.md)             | 字段类型                                               |
| `operators?` | [`OperatorDefinition`](/api/rx-model-angular/interfaces/OperatorDefinition.md)[] | 操作符定义列表（默认使用内置操作符 DEFAULT_OPERATORS） |

## Returns

[`OperatorDefinition`](/api/rx-model-angular/interfaces/OperatorDefinition.md)[]

适用于该字段类型的操作符数组
