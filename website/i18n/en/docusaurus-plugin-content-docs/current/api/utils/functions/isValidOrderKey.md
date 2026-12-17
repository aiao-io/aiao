# isValidOrderKey()

```ts
function isValidOrderKey(key, digits?, intDigits?): key is string;
```

Defined in: [utils/src/indexing/fractional-indexing.ts:237](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/indexing/fractional-indexing.ts#L237)

判断一个值是否为指定字母表下的合法排序键

与 [generateKeyBetween](/api/utils/functions/generateKeyBetween.md) 内部的入参校验相比，本函数额外要求头字符之后的每个字符
都属于 `digits` 字母表，因此能识别出用其他字母表生成的键（如显式传 [BASE\_62\_DIGITS](/api/utils/variables/BASE_62_DIGITS.md)
得到的 `V0` 在默认字母表下非法）。不抛错，适合在写入前校验外部传入的键。

## Parameters

| Parameter    | Type      | Description                                                                              |
| ------------ | --------- | ---------------------------------------------------------------------------------------- |
| `key`        | `unknown` | 待校验的值                                                                               |
| `digits?`    | `string`  | 数字字母表，含义与 [generateKeyBetween](/api/utils/functions/generateKeyBetween.md) 相同 |
| `intDigits?` | `string`  | 头字母表，含义与 [generateKeyBetween](/api/utils/functions/generateKeyBetween.md) 相同   |

## Returns

`key is string`

合法时为 `true`

## Throws

当 `digits` / `intDigits` 本身不合法时抛出错误

## Example

```ts
isValidOrderKey('a0'); // true
isValidOrderKey('a00'); // false：小数部分以零结尾
isValidOrderKey('V0'); // false：BASE_62 头字母表生成的键
```
