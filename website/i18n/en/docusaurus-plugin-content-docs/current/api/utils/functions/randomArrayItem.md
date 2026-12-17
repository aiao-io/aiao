# randomArrayItem()

```ts
function randomArrayItem<T>(array): T | undefined;
```

Defined in: [utils/src/random/randomArrayItem.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/random/randomArrayItem.ts#L7)

从数组中随机选择一个元素。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type           | Description |
| --------- | -------------- | ----------- |
| `array`   | readonly `T`[] | 候选数组    |

## Returns

`T` \| `undefined`

随机元素；空数组返回 undefined
