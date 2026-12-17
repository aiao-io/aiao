# isWithinTransferLimit()

```ts
function isWithinTransferLimit(totalBytes, negotiatedLimit): boolean;
```

Defined in: [rx-devtools/src/provider/limits.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/limits.ts#L55)

判断声明的总字节数是否在协商上限之内。

## Parameters

| Parameter         | Type      | Description                                                                                             |
| ----------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `totalBytes`      | `unknown` | `TRANSFER_START` 声明的 `totalBytes`。                                                                  |
| `negotiatedLimit` | `number`  | [resolveNegotiatedTransferLimit](/api/rx-devtools/functions/resolveNegotiatedTransferLimit.md) 的结果。 |

## Returns

`boolean`

在限额内时为 `true`；超出时调用方返回 `transfer_size_exceeded`。
