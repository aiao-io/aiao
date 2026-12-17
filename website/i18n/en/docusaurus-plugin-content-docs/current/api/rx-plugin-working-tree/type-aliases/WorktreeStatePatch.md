# WorktreeStatePatch

```ts
type WorktreeStatePatch = <K>(key, state) => void;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L71)

往某一格状态里写一个新相位。

## Type Parameters

| Type Parameter                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-__typek"></a> `K` _extends_ keyof [`WorktreeAsyncStates`](/api/rx-plugin-working-tree/interfaces/WorktreeAsyncStates.md) |

## Parameters

| Parameter | Type                                                                                          | Description |
| --------- | --------------------------------------------------------------------------------------------- | ----------- |
| `key`     | `K`                                                                                           | 哪一格      |
| `state`   | [`WorktreeAsyncStates`](/api/rx-plugin-working-tree/interfaces/WorktreeAsyncStates.md)\[`K`\] | 新相位      |

## Returns

`void`
