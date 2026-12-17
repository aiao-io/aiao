# sha256Hex()

```ts
function sha256Hex(message): string;
```

Defined in: [rx/src/system/sha256.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/sha256.ts#L134)

算一段字节的 SHA-256。

## Parameters

| Parameter | Type         | Description                  |
| --------- | ------------ | ---------------------------- |
| `message` | `Uint8Array` | 待摘要的字节；**不会**被改动 |

## Returns

`string`

64 位小写 hex

## Remarks

同步、无状态、可重入：每次调用自带状态数组与消息调度表，两次并发调用互不影响。

入参是**字节**不是字符串：字符串要先经 `TextEncoder` 定死编码，否则同一段文本在不同
调用点可能按不同编码入摘要。
