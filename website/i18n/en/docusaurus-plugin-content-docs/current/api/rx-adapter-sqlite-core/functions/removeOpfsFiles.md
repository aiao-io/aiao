# removeOpfsFiles()

```ts
function removeOpfsFiles(names): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/worktree/drop-storage.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/worktree/drop-storage.ts#L61)

删 OPFS 根目录下的一组文件；不存在的跳过。

## Parameters

| Parameter | Type                | Description                      |
| --------- | ------------------- | -------------------------------- |
| `names`   | readonly `string`[] | 文件名（库文件与它的日志旁文件） |

## Returns

`Promise`&lt;`void`&gt;

## Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteError.md) 重试用尽仍被占用；原错误挂在 `cause` 上

## Remarks

断开之后同步访问句柄要等 VFS 关文件、或持有它的 Worker 退出才放开，这中间 `removeEntry` 报
`NoModificationAllowedError`（Chromium 在部分版本报 `InvalidModificationError`），按退避重试。
