# uint8ArrayToString()

```ts
function uint8ArrayToString(u8): string;
```

Defined in: [utils/src/binary/uint8ArrayToString.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/binary/uint8ArrayToString.ts#L14)

将Uint8Array转换为UTF-8字符串
使用TextDecoder API进行解码，确保正确处理多字节字符

## Parameters

| Parameter | Type         | Description            |
| --------- | ------------ | ---------------------- |
| `u8`      | `Uint8Array` | 要转换的Uint8Array实例 |

## Returns

`string`

解码后的UTF-8字符串
**注意：** 使用默认的UTF-8编码，不支持其他字符编码

## Example

```ts
const bytes = new Uint8Array([72, 101, 108, 108, 111]);
uint8ArrayToString(bytes); // 返回 'Hello'
```
