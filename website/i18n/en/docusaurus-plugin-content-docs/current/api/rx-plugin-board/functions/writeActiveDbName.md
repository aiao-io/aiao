# writeActiveDbName()

```ts
function writeActiveDbName(storage, dbName): void;
```

Defined in: [rx-plugin-board/src/board-storage.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-storage.ts#L29)

读回成功后才把新库写成活动位置（US-537：切换提交前中断仍回到旧位置）。

## Parameters

| Parameter | Type                                                              |
| --------- | ----------------------------------------------------------------- |
| `storage` | [`BoardStorage`](/api/rx-plugin-board/interfaces/BoardStorage.md) |
| `dbName`  | `string`                                                          |

## Returns

`void`
