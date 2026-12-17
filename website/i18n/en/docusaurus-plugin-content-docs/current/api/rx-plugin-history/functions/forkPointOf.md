# forkPointOf()

```ts
function forkPointOf(branch): number;
```

Defined in: [rx-plugin-history/src/find-switch-branch-step.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/find-switch-branch-step.ts#L69)

**`Internal`**

读取分支的分叉点变更 id。

`fromChangeId === null` 的含义是**分叉于根**（这条分支不是从某条变更上长出来的）。
变更 id 从 1 开始递增，所以用 0 表示「根」既不会和任何真实变更撞上，又能让它
直接参与后面的区间运算。

抽成具名函数是为了让这个约定只存在一处：从前它以 `branch.fromChangeId ?? 0` 的形式
在本文件出现十余次，读的人无法判断哪一处是「表达根」、哪一处只是随手兜底。
合并预览找两条线的公共祖先点（`branch-compare.ts`）用的也是它，所以导出。

## Parameters

| Parameter | Type                                              | Description |
| --------- | ------------------------------------------------- | ----------- |
| `branch`  | [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md) | 分支行      |

## Returns

`number`

分叉点变更 id，分叉于根时为 0
