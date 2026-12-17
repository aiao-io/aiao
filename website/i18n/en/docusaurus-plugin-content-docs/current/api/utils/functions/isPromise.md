# isPromise()

```ts
function isPromise<T>(value): value is Promise<T>;
```

Defined in: [utils/src/types/isPromise.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isPromise.ts#L4)

检查值是否包含可调用的 then 方法。

## Type Parameters

| Type Parameter                    | Default type |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | `unknown`    |

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

## Returns

`value is Promise<T>`
