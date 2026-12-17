# isWorkingTreeDiffEmpty()

```ts
function isWorkingTreeDiffEmpty(diff): boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L297)

`diff()` 的空：这一页没有可展示的改动。

## Parameters

| Parameter | Type                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `diff`    | [`WorkingTreeDiff`](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md) |

## Returns

`boolean`

## Remarks

**两个粒度各看各的那一边。** `diff.ts` 按 `granularity` 只填 `entries` 或 `transactions`，
另一边恒为空数组；只判 `entries` 的话，事务粒度的 diff 永远是空——UI 在一个明明有改动的
工作树上显示空状态插画，而 `commit()` 那边照常提交出一个非空的提交。
