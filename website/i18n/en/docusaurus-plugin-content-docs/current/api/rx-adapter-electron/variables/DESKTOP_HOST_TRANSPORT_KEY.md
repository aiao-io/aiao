# DESKTOP_HOST_TRANSPORT_KEY

```ts
const DESKTOP_HOST_TRANSPORT_KEY: '__aiaoRxDesktopHost__' = '__aiaoRxDesktopHost__';
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-sqlite-client.d.ts:70

preload 把传输层挂到 renderer 全局时使用的键。

## Remarks

Electron 下由 `contextBridge.exposeInMainWorld(DESKTOP_HOST_TRANSPORT_KEY, ...)` 注入。
名字带包前缀是为了避免与宿主应用自己的全局撞车。
