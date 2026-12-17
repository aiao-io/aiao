# togglePin()

```ts
function togglePin(state, key): TabsState;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L186)

切换固定状态，固定页签集中排在最前并保持各自相对顺序。

## Parameters

| Parameter | Type                                                 | Description |
| --------- | ---------------------------------------------------- | ----------- |
| `state`   | [`TabsState`](/api/rx-admin/interfaces/TabsState.md) | 当前状态。  |
| `key`     | `string`                                             | 页签键。    |

## Returns

[`TabsState`](/api/rx-admin/interfaces/TabsState.md)

新状态。
