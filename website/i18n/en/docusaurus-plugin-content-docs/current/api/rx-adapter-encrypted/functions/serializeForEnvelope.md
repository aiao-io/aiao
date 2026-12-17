# serializeForEnvelope()

```ts
function serializeForEnvelope(value, property): Uint8Array;
```

Defined in: [rx-adapter-encrypted/src/serialize.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/serialize.ts#L69)

按属性类型把单个非空业务值编码为信封明文字节。

`null` / `undefined` 的持久化由 adapter 旁路处理，不应调用本函数。写侧与 [deserializeFromEnvelope](/api/rx-adapter-encrypted/functions/deserializeFromEnvelope.md)
同样严格：读侧会拒绝的值在这里就拒绝——加密列不能进查询，读不回来的行找不到也清不掉。
boolean 只收 `true` / `false` 与 SQL 形态的 `0` / `1`；number 只收有限数，integer 只收安全整数；
date 只收合法 Date、有限毫秒数或可解析的日期串；`binary` 会复制当前 `Uint8Array` 视图；
JSON、keyValue 和数组必须可由 `JSON.stringify` 表示，且 keyValue / 数组按 JSON 往返后的形状校验；
bigint 限定为有符号 64 位。文本类型照原样编码，`Uint8Array` 视作已编好的明文直接放行。
落盘后改变同一列的 `PropertyType` 会破坏解码契约，必须先迁移数据。

## Parameters

| Parameter  | Type           |
| ---------- | -------------- |
| `value`    | `unknown`      |
| `property` | `PropertyLike` |

## Returns

`Uint8Array`

## Throws

TypeError 值与属性类型不匹配或无法序列化
