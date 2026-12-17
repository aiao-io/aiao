# labelTextColor()

```ts
function labelTextColor(color): '#000000' | '#ffffff';
```

Defined in: [rx-plugin-board/src/label-text-color.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/label-text-color.ts#L34)

按标签底色选择文字色（黑或白）。

## Parameters

| Parameter | Type     | Description                   |
| --------- | -------- | ----------------------------- |
| `color`   | `string` | 标签颜色，`#rgb` 或 `#rrggbb` |

## Returns

`"#000000"` \| `"#ffffff"`

`#000000`（浅底黑字）或 `#ffffff`（深底白字）

## Throws

颜色格式不合法时（`invalid_color`）
