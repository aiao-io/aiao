# isDevToolsIdentifier()

```ts
function isDevToolsIdentifier(value): value is string;
```

Defined in: [rx-devtools/src/v2/ids.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/ids.ts#L74)

判断值是否为合法的 `requestId` / `transferId`。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

`value is string`

合规时为 `true`。

## Remarks

限定 1～128 个 `[A-Za-z0-9._:-]` ASCII 字符。收窄字符集是为了让标识符能被安全地拼进
日志、文件名与内部 map key，而不需要每处各自转义。
