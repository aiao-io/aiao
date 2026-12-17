# aesDecrypt()

```ts
function aesDecrypt(cipherText, keyString, ivString): Promise<string>;
```

Defined in: [utils/src/crypto/aesDecrypt.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/crypto/aesDecrypt.ts#L18)

使用 AES-GCM 算法解密数据

## Parameters

| Parameter    | Type     | Description                   |
| ------------ | -------- | ----------------------------- |
| `cipherText` | `string` | Base64 编码的密文字符串       |
| `keyString`  | `string` | Base64 编码的 AES 密钥字符串  |
| `ivString`   | `string` | Base64 编码的初始化向量字符串 |

## Returns

`Promise`&lt;`string`&gt;

解密后的明文字符串

## Throws

当解密失败时抛出错误

## Example

```ts
const plaintext = await aesDecrypt('encryptedData', 'keyInBase64', 'ivInBase64');
console.log(plaintext); // 输出解密后的明文
**注意：** 使用 Web Crypto API 进行 AES-GCM 解密
**注意：** 密钥长度为 256 位
**注意：** 所有输入参数都应为有效的 Base64 字符串
```
