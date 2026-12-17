# findFirstReplayIncompatibility()

```ts
function findFirstReplayIncompatibility(executor, codec, path): Promise<RestoreIncompatibility | undefined>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:285](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L285)

沿一条**已选定**的路径找首个不兼容节点。

## Parameters

| Parameter  | Type                                                                                                     | Description                                          |
| ---------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                                       | 当前事务执行器                                       |
| `codec`    | [`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md) | 元数据解析上下文；这里只用到 `resolveTargetMetadata` |
| `path`     | readonly `string`[]                                                                                      | 重放路径，按重放顺序                                 |

## Returns

`Promise`&lt;
\| [`RestoreIncompatibility`](/api/rx-plugin-working-tree/interfaces/RestoreIncompatibility.md)
\| `undefined`&gt;

首个不兼容节点，全兼容则 `undefined`

## Remarks

只要结论、不要行的那一种用法（提交视图），读法与 readReplayPathChangeSets 是同一份。

单独导出的理由：调用方已经为「目标可不可达」调过一次 [selectRestoreReplayPath](/api/rx-plugin-working-tree/functions/selectRestoreReplayPath.md)（或
`resolveFirstParentReplayPath()`），再走一遍 [checkRestoreCompatibility](/api/rx-plugin-working-tree/functions/checkRestoreCompatibility.md) 会把整条父链
重新遍历一次，而那两次遍历之间没有任何东西能变（同一个事务）。
