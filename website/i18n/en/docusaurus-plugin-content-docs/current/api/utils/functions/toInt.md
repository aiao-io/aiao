# toInt()

```ts
function toInt(value): number;
```

Defined in: [utils/src/number/toInt.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/number/toInt.ts#L22)

将值转换为整数，使用向下取整（正数）和向上取整（负数）的策略

## Parameters

| Parameter | Type                 | Description                    |
| --------- | -------------------- | ------------------------------ |
| `value`   | `string` \| `number` | 要转换的值，可以是数字或字符串 |

## Returns

`number`

转换后的整数，转换失败返回 NaN

## Examples

```ts
toInt('123'); // 返回 123
```

```ts
toInt(123.45); // 返回 123（向下取整）
```

```ts
toInt('-123.45'); // 返回 -123（向上取整，-123.45 -> -123）
```

```ts
toInt('123.9'); // 返回 123（向下取整）
```

```ts
toInt('-123.1'); // 返回 -123（向上取整）
```

```ts
toInt('abc'); // 返回 NaN（无法转换为数字）
```

```ts
toInt(null); // 返回 NaN
**注意：** 对于正数使用 Math.floor()，对于负数使用 Math.ceil()
**注意：** 这与 parseInt() 的行为不同，后者总是向零取整
```
