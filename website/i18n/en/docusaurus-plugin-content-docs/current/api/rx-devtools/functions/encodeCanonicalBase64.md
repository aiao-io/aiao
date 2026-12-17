# encodeCanonicalBase64()

```ts
function encodeCanonicalBase64(bytes): string;
```

Defined in: [rx-devtools/src/v2/base64.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/base64.ts#L62)

把字节序列编码为 RFC 4648 标准 base64（带规范 padding）。

## Parameters

| Parameter | Type         | Description  |
| --------- | ------------ | ------------ |
| `bytes`   | `Uint8Array` | 待编码字节。 |

## Returns

`string`

规范 base64 字符串；空输入返回空串。
