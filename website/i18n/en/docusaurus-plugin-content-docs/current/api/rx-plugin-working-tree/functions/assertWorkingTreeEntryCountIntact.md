# assertWorkingTreeEntryCountIntact()

```ts
function assertWorkingTreeEntryCountIntact(executor, branchId): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/status.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/status.ts#L217)

校验冗余列与实际条目行数一致（data-model.md §2.6）。

## Parameters

| Parameter  | Type                                                               | Description            |
| ---------- | ------------------------------------------------------------------ | ---------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 调用方那个事务的执行器 |
| `branchId` | `string`                                                           | 要校验的分支           |

## Returns

`Promise`&lt;`void`&gt;

## Throws

[WorkingTreeEntryCountMismatchError](/api/rx-plugin-working-tree/classes/WorkingTreeEntryCountMismatchError.md) 两者对不上时（**两个方向都抛**）

## Remarks

**只数本分支。** 不带 `branchId` 的话，隔壁分支的未提交条目会把本分支的计数撑爆，
于是这条断言会在一个完全健康的库上开始误报——而误报的不变量断言很快就会被人关掉。

两个方向都抛：冗余列比行数小同样是第二份真相，症状是 `status()` 报干净、
`commit()` 却提交出一批单元。
