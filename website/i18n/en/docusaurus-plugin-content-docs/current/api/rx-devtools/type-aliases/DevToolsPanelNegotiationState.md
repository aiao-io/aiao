# DevToolsPanelNegotiationState

```ts
type DevToolsPanelNegotiationState = 'idle' | 'awaiting' | 'v2' | 'v1-facade';
```

Defined in: [rx-devtools/src/v2/negotiation-panel.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/negotiation-panel.ts#L40)

panel 协商机的状态。

## Remarks

`idle` 已初始化但尚无任何握手证据；`awaiting` 已暂存 legacy 握手、窗口计时中；
`v2` 已建立 session；`v1-facade` 为终态，只有 transport 重连才重新协商。
