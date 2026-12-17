# parseDesktopHostOpenResult()

```ts
function parseDesktopHostOpenResult(value): DesktopHostOpenResult;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:494

校验 `open` 响应。

## Parameters

| Parameter | Type      | Description           |
| --------- | --------- | --------------------- |
| `value`   | `unknown` | host 返回的未校验负载 |

## Returns

[`DesktopHostOpenResult`](/api/rx-adapter-electron/interfaces/DesktopHostOpenResult.md)

校验通过的打开结果

## Throws

形状非法或协议版本不匹配时抛 `protocol_violation`
