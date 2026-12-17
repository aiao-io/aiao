# sqliteLoad()

```ts
function sqliteLoad(dbName, options): Promise<SQLiteDBCore>;
```

Defined in: [rx-adapter-sqlite-wasm/src/sqlite-load.utils.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/sqlite-load.utils.ts#L134)

加载并初始化 @subframe7536/sqlite-wasm

## Parameters

| Parameter | Type                |
| --------- | ------------------- |
| `dbName`  | `string`            |
| `options` | `LoadModuleOptions` |

## Returns

`Promise`&lt;`SQLiteDBCore`&gt;

返回 `SQLiteDBCore`，包含 `sqlite`、`pointer`（db）、`vfs` 等字段

## Remarks

`opfs` 打开失败为 `SQLITE_CANTOPEN` 时退避重试：整页刷新时上一个页面可能还占着库文件的同步访问句柄
（见 `openOpfsWithRetry`）。每次重试都新建 VFS 与连接，失败那次的句柄先交出去；配置类错误在打开之前就抛出，不重试。
