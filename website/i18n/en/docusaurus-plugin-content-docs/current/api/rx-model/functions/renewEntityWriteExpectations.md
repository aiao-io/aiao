# renewEntityWriteExpectations()

```ts
function renewEntityWriteExpectations(rx, options?): Promise<void>;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L181)

用户明确切回表单打开时的那条分支之后，重新记下打开着的表单的预期分支

## Parameters

| Parameter            | Type                                  | Description                                                                                                                                                 |
| -------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rx`                 | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 表单所在的库                                                                                                                                                |
| `options?`           | \{ `anyBranch?`: `boolean`; \}        | -                                                                                                                                                           |
| `options.anyBranch?` | `boolean`                             | 宿主确认打开着的表单都是为库此刻所在的分支填的（用户明确选了回到本页的分支，或本机副本修复结束时回到了 本页打开着的分支）：不按打开时记下的分支筛，全部重记 |

## Returns

`Promise`&lt;`void`&gt;

## Remarks

另一个标签页切走、本页有未保存的输入时，宿主给出「切回原分支」的出路（ADMIN-US-250 AC#2）。切回本身是一次激活，激活次数随之变了，
打开时记下的预期分支按 C13 核对不过；用户既然明确选了回到这条分支，表单就是为它填的，切回之后的位置就是它的预期位置。
默认只动打开在此刻这条分支上的表单：在别的分支上打开的照旧按预期分支不符被拒。没有用户这一步的往返切换（甲 → 乙 → 甲）不调用本函数，
保存照旧被拒。记录基线不动：切走期间这条记录被改了，保存照样进冲突选择。

打开时的预期分支靠一次异步读取记下：页面负载高时读数可能晚于另一个标签页的切换，记下的就是切走之后的（别的）位置，按默认的筛法
这张表单永远「不是为这条分支填的」。宿主知道这个库上打开着的表单都是本页的、只会开在本页所在的那条分支上时，传 `anyBranch` 让它们
不按记下的分支筛，一律按此刻的位置重记。

## Example

```ts
await tasks.resume(context); // 宿主切回原分支
await renewEntityWriteExpectations(rx, { anyBranch: true });
```
