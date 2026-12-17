# reorderTab()

```ts
function reorderTab(state, key, toIndex): TabsState;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L199)

把页签移到目标位置；目标位置被限制在其所属分组（固定 / 非固定）之内。

## Parameters

| Parameter | Type                                                 | Description                  |
| --------- | ---------------------------------------------------- | ---------------------------- |
| `state`   | [`TabsState`](/api/rx-admin/interfaces/TabsState.md) | 当前状态。                   |
| `key`     | `string`                                             | 页签键。                     |
| `toIndex` | `number`                                             | 目标下标（相对整条页签栏）。 |

## Returns

[`TabsState`](/api/rx-admin/interfaces/TabsState.md)

新状态。
