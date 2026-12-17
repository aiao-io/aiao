# isCanonicalUuidV4()

```ts
function isCanonicalUuidV4(value): value is string;
```

Defined in: [rx-devtools/src/v2/ids.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/ids.ts#L60)

判断值是否为 canonical（小写、带连字符）UUID v4。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

`value is string`

合规时为 `true`。

## Remarks

只接受小写形式。大小写混用会让「同一个 session 的两种写法」在字符串比较下变成两个
不同的 session，而这类分叉在测试里通常表现为偶发的 `session_invalid`。
