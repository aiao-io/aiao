# createMiniProgramFileVFS()

```ts
function createMiniProgramFileVFS(module, options): MiniProgramFileVFS;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:650](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L650)

创建单连接、回滚日志模式的小程序同步文件 VFS。

整库缓冲在内存、落盘走 `writeFileSync`；所有宿主共享同一张模块级单连接表，
同一数据库文件的第二个连接直接拒绝，不指望小程序提供文件锁。
存储布局由 `host.fileLayout` 决定，见 [MiniProgramFileLayout](/api/rx-adapter-miniprogram/type-aliases/MiniProgramFileLayout.md)。

## Parameters

| Parameter | Type                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------- |
| `module`  | [`WaSqliteEmscriptenModule`](/api/rx-adapter-miniprogram/interfaces/WaSqliteEmscriptenModule.md)   |
| `options` | [`MiniProgramFileVFSOptions`](/api/rx-adapter-miniprogram/interfaces/MiniProgramFileVFSOptions.md) |

## Returns

[`MiniProgramFileVFS`](/api/rx-adapter-miniprogram/interfaces/MiniProgramFileVFS.md)
