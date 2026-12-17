# captureWorkingTreeWriteBaseline()

```ts
function captureWorkingTreeWriteBaseline(entity): WorkingTreeRecordBaseline;
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-preconditions.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-preconditions.ts#L148)

拍下一条记录此刻的基线

## Parameters

| Parameter | Type     | Description                    |
| --------- | -------- | ------------------------------ |
| `entity`  | `object` | 刚读出、或刚保存成功的实体实例 |

## Returns

[`WorkingTreeRecordBaseline`](/api/rx/type-aliases/WorkingTreeRecordBaseline.md)

各字段的落库值（实体的 `origin` 的深拷贝）

## Remarks

在**读出时**调用并自己留着，保存时作为 `baselines` 交给写入口。不要在保存时现取：实体的 `origin`
会被别处的写（含另一个标签页的广播）前移，那时再取就等于拿对方刚写的值当基线，同字段覆盖永远核对不出来。

## Example

```ts
const baseline = captureWorkingTreeWriteBaseline(note);
note.title = '新标题';
await rx.entityManager.save(note, { expectedBranch, baselines: new Map([[note, baseline]]) });
```
