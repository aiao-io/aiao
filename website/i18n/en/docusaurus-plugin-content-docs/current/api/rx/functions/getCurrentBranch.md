# getCurrentBranch()

```ts
function getCurrentBranch(rx, tableSet?): Promise<AiaoRxBranch>;
```

Defined in: [rx/src/system/system-repositories.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system-repositories.ts#L154)

取当前分支：本实例挂的那套表持有的分支；主表集没有激活分支时激活（或新建）`main`。

## Parameters

| Parameter   | Type                                                      | Default value         | Description                                                                                                                                                       |
| ----------- | --------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rx`        | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                     | `undefined`           | AiaoRx 实例                                                                                                                                                       |
| `tableSet?` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | `rx.worktreeTableSet` | 读哪一套表持有的分支，缺省是本实例挂的那套。QueryCache 同步的实体只在主表集， 它的变更记在主检出位的分支名下：出站队列挂在可写检出位上也按主表集读（US-314 B2.1） |

## Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)&gt;

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 挂在可写检出位上、而那套表持有的分支已经不见了时

## Remarks

查法取 `WorktreeTableSet.heldBranchWhere`（US-314 B1.4）：主表集照旧按 `activated` 查。
影子表集没有「恢复」一说——持有分支不见了就是检出位已经关掉，替它挑一条分支等于把写入挪到别的分支名下。
