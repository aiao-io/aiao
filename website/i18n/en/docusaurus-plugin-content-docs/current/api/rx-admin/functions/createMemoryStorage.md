# createMemoryStorage()

```ts
function createMemoryStorage(initial?): StorageLike;
```

Defined in: [rx-admin/src/storage.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/storage.ts#L16)

创建内存存储，用于 SSR、测试或存储不可用时的会话内持久化。

## Parameters

| Parameter  | Type                                                 | Description |
| ---------- | ---------------------------------------------------- | ----------- |
| `initial?` | `Readonly`&lt;`Record`&lt;`string`, `string`&gt;&gt; | 初始内容。  |

## Returns

[`StorageLike`](/api/rx-admin/interfaces/StorageLike.md)

内存存储。
