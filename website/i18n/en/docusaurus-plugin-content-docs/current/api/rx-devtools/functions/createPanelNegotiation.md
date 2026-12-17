# createPanelNegotiation()

```ts
function createPanelNegotiation(ports): DevToolsPanelNegotiation;
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:281](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L281)

创建 panel 侧协商机。

## Parameters

| Parameter | Type                                                                                            | Description      |
| --------- | ----------------------------------------------------------------------------------------------- | ---------------- |
| `ports`   | [`DevToolsPanelNegotiationPorts`](/api/rx-devtools/interfaces/DevToolsPanelNegotiationPorts.md) | 收发回调与时钟。 |

## Returns

[`DevToolsPanelNegotiation`](/api/rx-devtools/interfaces/DevToolsPanelNegotiation.md)

平台无关的协商机。

## Remarks

一个实例只服务一次 transport connection。重连必须重新创建——复用会让 v1 facade 的终态
跨连接残留，而「终态」的边界正是重连。

## Throws

TypeError 当 `supportedVersions` 不是合法版本表时。
