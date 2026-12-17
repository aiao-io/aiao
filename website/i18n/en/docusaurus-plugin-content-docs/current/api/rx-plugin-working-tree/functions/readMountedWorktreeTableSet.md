# readMountedWorktreeTableSet()

```ts
function readMountedWorktreeTableSet(database): WorktreeTableSet;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L123)

本实例此刻挂的那套表：`worktreeTableSet$` 在订阅当下交出的那一套（US-314 C1）。

## Parameters

| Parameter  | Type                                  | Description |
| ---------- | ------------------------------------- | ----------- |
| `database` | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 主实例      |

## Returns

[`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)

挂着的表集

## Throws

AiaoRxError 流没在订阅当下交出当前那一套

## Remarks

三端 `useWorktrees()` 的 `mounted` 都从流取初值、不读 `rx.worktreeTableSet`：换挂事务里那个字段先变，
流要等实体缓存清空之后才发，读字段的一端会比另外两端早一步看到新的一套。只读内存里的流，不发 IO。
