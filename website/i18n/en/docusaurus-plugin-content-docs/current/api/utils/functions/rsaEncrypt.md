# rsaEncrypt()

```ts
function rsaEncrypt(text, publicKeyPem): Promise<string>;
```

Defined in: [utils/src/crypto/rsaEncrypt.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/crypto/rsaEncrypt.ts#L29)

RSA 加密

## Parameters

| Parameter      | Type     | Description  |
| -------------- | -------- | ------------ |
| `text`         | `string` | 明文         |
| `publicKeyPem` | `string` | PEM 格式公钥 |

## Returns

`Promise`&lt;`string`&gt;

Base64 编码密文
