# DesktopHostRequest

```ts
type DesktopHostRequest =
  | DesktopHostHandshakeRequest
  | DesktopHostOpenRequest
  | DesktopHostExecuteRequest
  | DesktopHostVersionRequest
  | DesktopHostCloseRequest
  | DesktopHostMuteRequest
  | DesktopHostDropRequest;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:171

renderer 可以发给 host 的全部请求。
