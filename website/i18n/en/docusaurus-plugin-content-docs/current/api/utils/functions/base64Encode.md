# base64Encode()

```ts
function base64Encode(value): string;
```

Defined in: [utils/src/crypto/base64Encode.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/crypto/base64Encode.ts#L36)

将 UTF-8 文本或字节数据编码为 Base64。

## Parameters

| Parameter | Type                                                                             | Description            |
| --------- | -------------------------------------------------------------------------------- | ---------------------- |
| `value`   | `string` \| `number`[] \| `ArrayBuffer` \| `Uint8Array`&lt;`ArrayBufferLike`&gt; | UTF-8 字符串或字节数据 |

## Returns

`string`

Base64 字符串
