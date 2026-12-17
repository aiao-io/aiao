# restoreStateMachine()

```ts
function restoreStateMachine(snapshot, input): RestoreSnapshot;
```

Defined in: [rx-plugin-board/src/restore-machine.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L66)

纯函数状态机：`(快照, 输入) → 新快照`。

状态转换（US-537 技术笔记「切换用整页重载」表）：

- 启动选择：无活动位置记录时选择新建、装载演示数据或恢复；只有新建与装载才连接；
  恢复失败 / 取消后回到这里或原看板（由宿主按是否有活动位置决定）。
- 选择备份：文件选择本身不写库；已有库恢复先确认，取消不启动恢复。
- 恢复中：写「恢复中」标记；断开本页连接、生成新库名、在未连接的 adapter 上
  `restore()`。失败或取消 → 清理本次目标、清除标记，原活动位置不变。
- 切换中：恢复完成后写「待切换位置」并整页重载；启动时连接新库并读回，
  成功才写成活动位置并清除标记；读回失败 → 断开新库、清理本次目标。
- 已恢复：打开备份中的看板，后续操作沿正常看板流程。
- 失败：按错误类别展示重试 / 释放空间 / 清理入口，未完成目标不作为活动位置。

## Parameters

| Parameter  | Type                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `snapshot` | [`RestoreSnapshot`](/api/rx-plugin-board/interfaces/RestoreSnapshot.md) |
| `input`    | [`RestoreInput`](/api/rx-plugin-board/type-aliases/RestoreInput.md)     |

## Returns

[`RestoreSnapshot`](/api/rx-plugin-board/interfaces/RestoreSnapshot.md)
