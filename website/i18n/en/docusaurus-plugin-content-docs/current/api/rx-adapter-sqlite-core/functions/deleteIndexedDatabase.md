# deleteIndexedDatabase()

```ts
function deleteIndexedDatabase(name): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/worktree/drop-storage.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/worktree/drop-storage.ts#L26)

删一个 IndexedDB 库；库不存在时什么都不做。

## Parameters

| Parameter | Type     | Description    |
| --------- | -------- | -------------- |
| `name`    | `string` | IndexedDB 库名 |

## Returns

`Promise`&lt;`void`&gt;

## Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteError.md) 库被别的连接挡住超过宽限期；或删除本身失败
