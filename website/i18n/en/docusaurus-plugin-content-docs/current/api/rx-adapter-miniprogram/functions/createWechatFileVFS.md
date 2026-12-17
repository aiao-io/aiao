# createWechatFileVFS()

```ts
function createWechatFileVFS(module, options): MiniProgramFileVFS;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:578](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L578)

创建单连接、回滚日志模式的微信同步文件 VFS；`createMiniProgramFileVFS` 的微信封装。

## Parameters

| Parameter | Type                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------ |
| `module`  | [`WaSqliteEmscriptenModule`](/api/rx-adapter-miniprogram/interfaces/WaSqliteEmscriptenModule.md) |
| `options` | [`WechatFileVFSOptions`](/api/rx-adapter-miniprogram/interfaces/WechatFileVFSOptions.md)         |

## Returns

[`MiniProgramFileVFS`](/api/rx-adapter-miniprogram/interfaces/MiniProgramFileVFS.md)
