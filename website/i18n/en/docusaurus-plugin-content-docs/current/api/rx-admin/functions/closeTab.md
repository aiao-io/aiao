# closeTab()

```ts
function closeTab(state, key): TabsResult;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L126)

关闭页签；固定页签不可关闭。关闭当前页签时挑选最近访问的页签作为下一个，没有历史则取右邻再取左邻。

## Parameters

| Parameter | Type                                                 | Description |
| --------- | ---------------------------------------------------- | ----------- |
| `state`   | [`TabsState`](/api/rx-admin/interfaces/TabsState.md) | 当前状态。  |
| `key`     | `string`                                             | 页签键。    |

## Returns

[`TabsResult`](/api/rx-admin/interfaces/TabsResult.md)

新状态与可能的跳转地址。
