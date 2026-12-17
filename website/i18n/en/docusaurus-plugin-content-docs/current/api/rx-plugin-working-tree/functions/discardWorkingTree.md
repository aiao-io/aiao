# discardWorkingTree()

```ts
function discardWorkingTree(executor, context, options): Promise<WorkingTreeDiscardResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/discard-command.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/discard-command.ts#L174)

把当前分支的工作树整体退回当前 HEAD，业务表一起退（FR-016、US-320）。

## Parameters

| Parameter  | Type                                                                                         | Description                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                           | 调用方那个写事务的执行器；本函数**不自己开事务**                                                                          |
| `context`  | `CommitWriteContext`                                                                         | 见 CommitWriteContext：解码条目补丁要的实体元数据，与 `commit()` / `restore()` 同源                                       |
| `options`  | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md) | 见 [WorkingTreeDiscardOptions](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardOptions.md)；三个捕获位全部必填 |

## Returns

`Promise`&lt;[`WorkingTreeDiscardResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardResult.md)&gt;

见 [WorkingTreeDiscardResult](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardResult.md)

## Throws

CommitGraphCorruptedError 当前分支的提交图已损坏时（FR-051）

## Throws

NoActiveBranchError 零 active 分支时

## Throws

[UnknownWorkingTreePatchEntityError](/api/rx-plugin-working-tree/classes/UnknownWorkingTreePatchEntityError.md) 有条目指向本客户端没注册的实体时；一个字节都没写

## Remarks

损坏分支上**先拒绝再说**：「反正这个分支坏了，顺手清干净」会让用户在唯一还能导出
诊断的时刻失去未提交的那部分数据。

no-op 的判据取**实际条目行数**而不是 `entryCount` 冗余列：两者万一已经分岔，按冗余列
判会把一批真实存在的条目永久留在表里（而 `status()` 报干净），按行数判则顺带把冗余列
收敛回真实值。真正发现分岔是 [assertWorkingTreeEntryCountIntact](/api/rx-plugin-working-tree/functions/assertWorkingTreeEntryCountIntact.md) 的职责。

**先回写业务表，再删条目、推 revision。** 原子性来自调用方的事务，顺序决定的是回写抛错时手上还剩什么：
排在前面，一条簿记语句都还没发；排在后面，失败之前条目已经删了、revision 已经推了，全靠回滚兜着。

恢复会话与条目**一并清除**（US-307 AC5）：丢弃掉的正是那次恢复写进工作树的全部内容，
留着会话会让 `status()` 继续报 `restoring`，而它指向的那批变更已经不在库里了。
discardActiveRestoreSession 排在状态行 UPDATE 之后，且只在非 no-op 路径上——
上面第 2 条要求 clean 丢弃一条写语句都不发。
