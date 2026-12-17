# retitleTabs()

```ts
function retitleTabs(state, resolve): TabsState;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L219)

按解析函数更新页签标题（语言切换后重新取菜单标题）。

## Parameters

| Parameter | Type                                                 | Description                                   |
| --------- | ---------------------------------------------------- | --------------------------------------------- |
| `state`   | [`TabsState`](/api/rx-admin/interfaces/TabsState.md) | 当前状态。                                    |
| `resolve` | (`url`) => `string` \| `undefined`                   | 由地址返回标题；返回 `undefined` 保持原标题。 |

## Returns

[`TabsState`](/api/rx-admin/interfaces/TabsState.md)

新状态；没有变化时返回原对象。
