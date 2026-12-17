# cloneStructured()

```ts
function cloneStructured<T>(value, seen?): T;
```

Defined in: packages/rx-model/dist/structural-equal.d.ts:12

深复制模型状态中的结构化值，保留日期、字节序列和循环引用。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                 |
| --------- | ------------------------------------ |
| `value`   | `T`                                  |
| `seen?`   | `WeakMap`&lt;`object`, `unknown`&gt; |

## Returns

`T`
