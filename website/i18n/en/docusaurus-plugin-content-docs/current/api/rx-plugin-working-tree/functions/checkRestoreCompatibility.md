# checkRestoreCompatibility()

```ts
function checkRestoreCompatibility(executor, codec, target): Promise<RestoreCompatibility>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:313](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L313)

判断「把工作树恢复到目标 commit」在当前客户端是否可行。

## Parameters

| Parameter  | Type                                                                                                     | Description                                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                                       | 当前事务执行器                                                                                                              |
| `codec`    | [`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md) | 元数据解析上下文，见 [WorkingTreePatchCodecContext](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md) |
| `target`   | [`WorkingTreeRestoreTarget`](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreTarget.md)         | 恢复目标，见 [WorkingTreeRestoreTarget](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreTarget.md)                 |

## Returns

`Promise`&lt;[`RestoreCompatibility`](/api/rx-plugin-working-tree/type-aliases/RestoreCompatibility.md)&gt;

见 [RestoreCompatibility](/api/rx-plugin-working-tree/type-aliases/RestoreCompatibility.md)

## Throws

AiaoRxError 目标不在当前分支 HEAD 的第一父链上（不可达，或只在合并进来的侧枝上）

## Remarks

**本函数一个字节都不写。** 「检查」这个词本身就是只读的承诺；顺手写一行状态的话，它就没法
被 restore 之外的入口（比如 UI 的「这个版本能不能恢复」预览）安全复用，而那个预览正是
把这一段拆成独立函数的理由。

目标退不到时**抛**而不是返回失败出口：那是调用方的前置条件。`restore-command.ts` 先用
`resolveFirstParentReplayPath()` 判可达性并把它转成自己的失败 `reason`（`unreachable_target` /
`side_branch_target`），走到这里时「在第一父链上」已经成立；这条 throw 只会在有人跳过那一步时触发，
而那是代码缺陷，不是用户输入。
