# needArray()

```ts
function needArray<T>(value): ArrayType<T>[];
```

Defined in: [utils/src/array/needArray.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/array/needArray.ts#L12)

将任意值标准化为数组格式

## Type Parameters

| Type Parameter                    | Default type | Description |
| --------------------------------- | ------------ | ----------- |
| <a id="type-parameter-t"></a> `T` | `unknown`    | 输入值类型  |

## Parameters

| Parameter | Type | Description          |
| --------- | ---- | -------------------- |
| `value`   | `T`  | 需要标准化为数组的值 |

## Returns

`ArrayType`&lt;`T`&gt;[]

数组原值、空数组或包含输入值的单元素数组
