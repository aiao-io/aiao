# producesWorkingTreeEntry()

```ts
function producesWorkingTreeEntry(callsite): boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/trusted-callsite-capture.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/trusted-callsite-capture.ts#L23)

这条受信路径会产生工作树单元吗

## Parameters

| Parameter  | Type                                                       | Description  |
| ---------- | ---------------------------------------------------------- | ------------ |
| `callsite` | [`TrustedCallsite`](/api/rx/interfaces/TrustedCallsite.md) | 登记表的一行 |

## Returns

`boolean`

矩阵判成 `capture` 即 `true`

## Remarks

答案从 [classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md) 算出来，不在登记表里另抄一列。整行写入（受信路径全是批量
投影重写）配一个**已启用**的能力位与版本化目标表，是这些路径在运行时的真实形态。
