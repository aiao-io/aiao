# isArray

```ts
const isArray: (arg) => arg is any[] = Array.isArray;
```

Defined in: [utils/src/types/isArray.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isArray.ts#L19)

检查值是否为数组
这是对JavaScript内置Array.isArray函数的重导出

## Parameters

| Parameter | Type  |
| --------- | ----- |
| `arg`     | `any` |

## Returns

`arg is any[]`

如果值是数组则返回true，否则返回false

## Examples

```ts
isArray([]); // 返回 true
```

```ts
isArray([1, 2, 3]); // 返回 true
```

```ts
isArray({}); // 返回 false（对象不是数组）
```

```ts
isArray(null); // 返回 false（null不是数组）
```

```ts
isArray("array"); // 返回 false（字符串不是数组）
**注意：** 这是对原生Array.isArray函数的直接重导出，保持与原生函数相同的行为
```
