# isOpfsAccessHandleBusy()

```ts
function isOpfsAccessHandleBusy(fileName): Promise<boolean>;
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L187)

OPFS 根目录下的库文件此刻是否被别的上下文占着同步访问句柄。

## Parameters

| Parameter  | Type     | Description |
| ---------- | -------- | ----------- |
| `fileName` | `string` | 库文件名    |

## Returns

`Promise`&lt;`boolean`&gt;

开得了句柄（随即关闭）或文件不存在时为 `false`；被占用（`NoModificationAllowedError`）时为 `true`

## Remarks

`createSyncAccessHandle()` 只在专用 Worker 里可用；OPFS VFS 本身也只在 Worker 里运行。
