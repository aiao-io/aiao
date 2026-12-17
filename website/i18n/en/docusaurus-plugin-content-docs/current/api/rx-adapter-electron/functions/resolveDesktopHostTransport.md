# resolveDesktopHostTransport()

```ts
function resolveDesktopHostTransport(): DesktopHostTransport;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-sqlite-client.d.ts:81

读取 preload 注入的传输层。

## Returns

[`DesktopHostTransport`](/api/rx-adapter-electron/interfaces/DesktopHostTransport.md)

preload 暴露的传输层

## Remarks

只认完整的桥接：只暴露了 `request` 的半成品比完全没暴露更难查，
与其让它带着一个缺方法的对象跑到第一次变更推送时才炸，不如在连接前就拦下来。

## Throws

[AiaoRxAdapterDesktopError](/api/rx-adapter-electron/classes/AiaoRxAdapterDesktopError.md) 未注入或桥接不完整时抛 `host_unavailable`
