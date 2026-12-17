# readableContentFor()

```ts
function readableContentFor(hex, fallback?): '#ffffff' | '#000000';
```

Defined in: [rx-admin/src/theme/style.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/theme/style.ts#L26)

按 WCAG 相对亮度为背景色挑选对比度更高的前景色。

## Parameters

| Parameter   | Type                       | Default value | Description          |
| ----------- | -------------------------- | ------------- | -------------------- |
| `hex`       | `string`                   | `undefined`   | `#rrggbb` 背景色。   |
| `fallback?` | `"#ffffff"` \| `"#000000"` | `'#ffffff'`   | 无法解析时的前景色。 |

## Returns

`"#ffffff"` \| `"#000000"`

`#ffffff` 或 `#000000`。
