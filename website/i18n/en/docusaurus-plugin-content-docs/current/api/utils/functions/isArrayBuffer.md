# isArrayBuffer()

```ts
function isArrayBuffer(value): value is ArrayBuffer;
```

Defined in: [utils/src/types/isArrayBuffer.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isArrayBuffer.ts#L23)

检查值是否为ArrayBuffer类型
使用instanceof运算符进行判断

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 要检查的值  |

## Returns

`value is ArrayBuffer`

如果值是ArrayBuffer则返回true，否则返回false

## Examples

```ts
isArrayBuffer(new ArrayBuffer(8)); // 返回 true
```

```ts
isArrayBuffer(new ArrayBuffer(0)); // 返回 true（空的ArrayBuffer）
```

```ts
isArrayBuffer([]); // 返回 false（数组不是ArrayBuffer）
```

```ts
isArrayBuffer(null); // 返回 false（null不是ArrayBuffer）
```

```ts
isArrayBuffer(undefined); // 返回 false（undefined不是ArrayBuffer）
```

```ts
isArrayBuffer(new Uint8Array()); // 返回 false（Uint8Array不是ArrayBuffer）
**注意：** 函数使用instanceof运算符判断是否为ArrayBuffer实例
**注意：** ArrayBuffer是用于表示通用的、固定长度的原始二进制数据缓冲区
**注意：** 与TypedArray（如Uint8Array）的区别：ArrayBuffer是原始二进制数据，而TypedArray是对其的视图
```
