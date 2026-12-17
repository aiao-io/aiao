# openTab()

```ts
function openTab(state, tab, options): TabsState;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L81)

打开（或激活）页签：已存在则更新标题并激活，不存在则追加到非固定区末尾；超出上限时淘汰最早的非固定、非当前页签。

## Parameters

| Parameter              | Type                                                   | Description                             |
| ---------------------- | ------------------------------------------------------ | --------------------------------------- |
| `state`                | [`TabsState`](/api/rx-admin/interfaces/TabsState.md)   | 当前状态。                              |
| `tab`                  | [`TabItem`](/api/rx-admin/interfaces/TabItem.md)       | 页签（`pinned` 对已存在的页签不生效）。 |
| `options`              | \{ `maxCount`: `number`; `visitHistory`: `boolean`; \} | 页签上限（0 不限）与是否记录访问历史。  |
| `options.maxCount`     | `number`                                               | -                                       |
| `options.visitHistory` | `boolean`                                              | -                                       |

## Returns

[`TabsState`](/api/rx-admin/interfaces/TabsState.md)

新状态。
