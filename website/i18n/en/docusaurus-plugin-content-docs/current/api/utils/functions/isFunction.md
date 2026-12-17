# isFunction()

```ts
function isFunction<T>(value): value is T & CallablePart<T>;
```

Defined in: [utils/src/types/isFunction.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isFunction.ts#L6)

检查值是否为可调用函数，并保留已有函数签名。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type |
| --------- | ---- |
| `value`   | `T`  |

## Returns

`value is T & CallablePart<T>`
