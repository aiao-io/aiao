# describeHistoryBarrier()

```ts
function describeHistoryBarrier(operation, barrier, i18n?): string | null;
```

Defined in: [rx-model/src/entity-list/history-barrier.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/history-barrier.ts#L16)

撤销 / 重做按钮停用时的说明。

## Parameters

| Parameter   | Type                                                                                    | Description                                                            |
| ----------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `operation` | `"undo"` \| `"redo"`                                                                    | 撤销还是重做                                                           |
| `barrier`   | \| \{ `branchIds`: readonly `string`[]; `reason`: `"inherited_by_branch"`; \} \| `null` | 栈停下的原因：`HistoryScopeAPI.undoBarrier$` / `redoBarrier$` 的当前值 |
| `i18n?`     | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                                    | -                                                                      |

## Returns

`string` \| `null`

说明文字；栈不是被子分支拦住的（`null`）时也是 `null`

## Remarks

当前分支上不晚于子分支分叉点的变更已被子分支继承，撤销或重做它们会让子分支读到错值，所以栈停在分叉点（US-315）。
三端实体列表的撤销 / 重做按钮停用时把它放进 `title`，说明为什么点不了；文案只在这里写一份。
