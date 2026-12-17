# isMilliseconds()

```ts
function isMilliseconds(value): value is number;
```

Defined in: [utils/src/date/isMilliseconds.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/date/isMilliseconds.ts#L18)

判断是否是毫秒数

与 [isMSTime](/api/utils/functions/isMSTime.md) 互补：后者只收窄 `ms` 的**字符串**写法（`'1d'`、`'2 days'`），
数字走这里。两者的 true 集合不重叠（UTL-005）。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待判断的值  |

## Returns

`value is number`

是有限数时为 true（`NaN` / `Infinity` 没有时长语义）

## Example

```ts
isMilliseconds(200); // true
isMilliseconds('200'); // false —— 那是 MSTime
```
