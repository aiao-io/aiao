# TAURI_DESKTOP_REQUEST_COMMAND

```ts
const TAURI_DESKTOP_REQUEST_COMMAND: 'rx_desktop_request' = 'rx_desktop_request';
```

Defined in: [rx-adapter-tauri/src/tauri-host-transport.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-tauri/src/tauri-host-transport.ts#L26)

Rust 侧 `#[tauri::command]` 的名字。

## Remarks

`generate_handler!` 注册的应用自定义命令不受 capability 门禁约束，
因此接上桌面数据库**不需要**给应用授予 `sql` / `fs` / `shell` 任何插件权限（AC#1）。
