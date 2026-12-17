# getOperatorsForType()

```ts
function getOperatorsForType(type, operators?): OperatorDefinition[];
```

Defined in: [rx-model/src/query-builder/models/operator.interface.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/models/operator.interface.ts#L210)

根据字段类型获取适用的操作符

## Parameters

| Parameter    | Type                                                                     | Default value       | Description                                            |
| ------------ | ------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------ |
| `type`       | [`PropertyType`](/api/rx-model/type-aliases/PropertyType.md)             | `undefined`         | 字段类型                                               |
| `operators?` | [`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[] | `DEFAULT_OPERATORS` | 操作符定义列表（默认使用内置操作符 DEFAULT_OPERATORS） |

## Returns

[`OperatorDefinition`](/api/rx-model/interfaces/OperatorDefinition.md)[]

适用于该字段类型的操作符数组
