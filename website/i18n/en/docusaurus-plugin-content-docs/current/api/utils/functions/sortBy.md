# sortBy()

```ts
function sortBy(key): (a, b) => number;
```

Defined in: [utils/src/array/sortBy.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/array/sortBy.ts#L17)

创建按直接属性自然升序排列的比较函数

## Parameters

| Parameter | Type          | Description          |
| --------- | ------------- | -------------------- |
| `key`     | `PropertyKey` | 用于排序的直接属性名 |

## Returns

可传给 Array.sort 的比较函数

(`a`, `b`) => `number`
