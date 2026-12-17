# splitHighlight()

```ts
function splitHighlight(text, ranges): TextSegment[];
```

Defined in: [rx-admin/src/palette/fuzzy.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/palette/fuzzy.ts#L98)

按命中区间切分文本，供界面安全渲染高亮（不使用 innerHTML）。

## Parameters

| Parameter | Type                                                                | Description |
| --------- | ------------------------------------------------------------------- | ----------- |
| `text`    | `string`                                                            | 原文。      |
| `ranges`  | readonly [`MatchRange`](/api/rx-admin/type-aliases/MatchRange.md)[] | 命中区间。  |

## Returns

[`TextSegment`](/api/rx-admin/interfaces/TextSegment.md)[]

交替的未命中 / 命中片段。
