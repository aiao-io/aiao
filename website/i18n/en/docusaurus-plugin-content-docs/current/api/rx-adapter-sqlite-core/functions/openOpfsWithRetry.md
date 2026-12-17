# openOpfsWithRetry()

```ts
function openOpfsWithRetry<T>(open, options): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L61)

打开 OPFS 库；打开失败码为 `SQLITE_CANTOPEN`、或新建 VFS 时撞上没关的临时句柄时，按退避序列重试。
VFS 已等待超时时，先探测句柄是否释放，确认后最多重新打开一次。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type                                                                                     | Description                                                                               |
| --------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `open`    | () => `Promise`&lt;`T`&gt;                                                               | 一次完整的打开（每次都新建 VFS 与连接）                                                   |
| `options` | [`OpfsOpenRetryOptions`](/api/rx-adapter-sqlite-core/interfaces/OpfsOpenRetryOptions.md) | 见 [OpfsOpenRetryOptions](/api/rx-adapter-sqlite-core/interfaces/OpfsOpenRetryOptions.md) |

## Returns

`Promise`&lt;`T`&gt;

`open` 的结果

## Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteError.md) 重试用尽、句柄仍被占用时，或探针自己失败、判不出占用时；最后一次的打开错误挂在 `cause` 上
