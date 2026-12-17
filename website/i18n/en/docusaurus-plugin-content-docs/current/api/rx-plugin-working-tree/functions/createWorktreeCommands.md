# createWorktreeCommands()

```ts
function createWorktreeCommands(database, patch): WorktreeCommands;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L151)

造一份检出位命令。

## Parameters

| Parameter  | Type                                                                                   | Description |
| ---------- | -------------------------------------------------------------------------------------- | ----------- |
| `database` | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                  | 主实例      |
| `patch`    | [`WorktreeStatePatch`](/api/rx-plugin-working-tree/type-aliases/WorktreeStatePatch.md) | 状态落点    |

## Returns

[`WorktreeCommands`](/api/rx-plugin-working-tree/interfaces/WorktreeCommands.md)

命令

## Throws

AiaoRxError 没装工作树插件
