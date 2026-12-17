# isNil()

```ts
function isNil(value): value is null | undefined;
```

Defined in: [utils/src/types/isNil.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isNil.ts#L20)

检查值是否为null或undefined
使用严格相等（===）进行比较

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 要检查的值  |

## Returns

value is null \| undefined

如果值是null或undefined则返回true，否则返回false

## Examples

```ts
isNil(null); // 返回 true
```

```ts
isNil(undefined); // 返回 true
```

```ts
isNil(0); // 返回 false（0不是null或undefined）
```

```ts
isNil(''); // 返回 false（空字符串不是null或undefined）
```

```ts
isNil(false); // 返回 false（false不是null或undefined）
**注意：** 此函数在判断null和undefined时使用严格相等运算符（===）
**注意：** 与isEmpty的区别：isNil仅检查null和undefined，而isEmpty还会检查空字符串、空数组等
```
