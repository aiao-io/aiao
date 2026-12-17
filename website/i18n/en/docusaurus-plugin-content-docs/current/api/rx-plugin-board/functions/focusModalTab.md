# focusModalTab()

```ts
function focusModalTab(root, backwards): boolean;
```

Defined in: [rx-plugin-board/src/focus-trap.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/focus-trap.ts#L44)

将模态框的 Tab 限制在框内；空框聚焦容器，中间位置沿用浏览器顺序。

## Parameters

| Parameter   | Type          | Description          |
| ----------- | ------------- | -------------------- |
| `root`      | `HTMLElement` | 当前看板的根元素     |
| `backwards` | `boolean`     | 是否按下 Shift + Tab |

## Returns

`boolean`

已接管焦点时为 true
