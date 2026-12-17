# closeOthers()

```ts
function closeOthers(state, key): TabsResult;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L138)

关闭其余页签（保留固定页签与指定页签）。

## Parameters

| Parameter | Type                                                 | Description    |
| --------- | ---------------------------------------------------- | -------------- |
| `state`   | [`TabsState`](/api/rx-admin/interfaces/TabsState.md) | 当前状态。     |
| `key`     | `string`                                             | 保留的页签键。 |

## Returns

[`TabsResult`](/api/rx-admin/interfaces/TabsResult.md)

新状态与可能的跳转地址。
