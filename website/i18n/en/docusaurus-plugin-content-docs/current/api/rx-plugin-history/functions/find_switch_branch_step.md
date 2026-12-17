# find_switch_branch_step()

```ts
function find_switch_branch_step(options): SwitchBranchStep[];
```

Defined in: [rx-plugin-history/src/find-switch-branch-step.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/find-switch-branch-step.ts#L143)

**`Internal`**

算出树上两个节点之间的切换路径

## Parameters

| Parameter | Type                    | Description                                               |
| --------- | ----------------------- | --------------------------------------------------------- |
| `options` | `FindBranchPathOptions` | 起点分支、目标分支、两侧当前变更 id，以及**全量**分支集合 |

## Returns

[`SwitchBranchStep`](/api/rx-plugin-history/interfaces/SwitchBranchStep.md)[]

按执行顺序排好的步骤；两侧停在同一个变更 id 时为空数组

## Throws

AiaoRxError 父链成环或指向不存在的分支时（经 [find\_branch\_path\_to\_root](/api/rx-plugin-history/functions/find_branch_path_to_root.md)）

## Remarks

规则四条：

1. 两个节点有共同祖先时，路径是「当前节点 → 共同祖先 → 目标节点」
2. 没有共同祖先时，路径是「当前节点 → 根 → 目标节点」
3. 路径里每个节点都要算出自己那一段的变更区间，即 `fromChangeId → toChangeId`
4. `changeId` 在每条分支上都递增，所以**逆向还原**的那些步骤 `fromChangeId > toChangeId`，
   正向应用的则相反——方向由这两个数的大小关系表达，步骤上没有第二个方向字段

有两处**提前返回**会跳过父链遍历——变更 id 相同时返回空步骤，同分支不同变更 id 时返回
单步——因此本函数不是父链完整性的检查点，理由见 [find\_branch\_path\_to\_root](/api/rx-plugin-history/functions/find_branch_path_to_root.md)。
