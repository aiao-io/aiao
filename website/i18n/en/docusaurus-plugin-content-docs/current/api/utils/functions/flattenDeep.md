# flattenDeep()

```ts
function flattenDeep<T>(array): T[];
```

Defined in: [utils/src/array/flattenDeep.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/array/flattenDeep.ts#L11)

将任意深度的嵌套数组完全扁平化为一维数组

## Type Parameters

| Type Parameter                    | Description        |
| --------------------------------- | ------------------ |
| <a id="type-parameter-t"></a> `T` | 数组元素的基础类型 |

## Parameters

| Parameter | Type                     | Description        |
| --------- | ------------------------ | ------------------ |
| `array`   | `NestedArray`&lt;`T`&gt; | 任意深度的嵌套数组 |

## Returns

`T`[]

完全扁平化后的一维数组

## Throws

循环引用时抛出 TypeError
