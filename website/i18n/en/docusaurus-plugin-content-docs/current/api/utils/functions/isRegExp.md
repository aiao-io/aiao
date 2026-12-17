# isRegExp()

```ts
function isRegExp(value): value is RegExp;
```

Defined in: [utils/src/types/isRegExp.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/types/isRegExp.ts#L23)

检查值是否为正则表达式类型
使用instanceof运算符进行判断

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 要检查的值  |

## Returns

`value is RegExp`

如果值是正则表达式则返回true，否则返回false

## Examples

```ts
isRegExp(/abc/); // 返回 true
```

```ts
isRegExp(new RegExp('abc')); // 返回 true
```

```ts
isRegExp('/abc/'); // 返回 false（字符串不是正则表达式）
```

```ts
isRegExp(null); // 返回 false（null不是正则表达式）
```

```ts
isRegExp(undefined); // 返回 false（undefined不是正则表达式）
```

```ts
isRegExp({}); // 返回 false（普通对象不是正则表达式）
**注意：** 函数使用instanceof运算符判断是否为RegExp实例
**注意：** 正则表达式字面量和通过RegExp构造函数创建的正则表达式都会返回true
**注意：** 字符串形式的正则表达式（如'/abc/'）不会被识别为正则表达式
```
