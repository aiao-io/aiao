# hasCjk()

```ts
function hasCjk(value): boolean;
```

Defined in: [rx-adapter-sqlite-core/src/fts5/cjk-bigram.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/fts5/cjk-bigram.ts#L43)

判断字符串是否含有连续 CJK 文本。

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `value`   | `string` | 待检测文本  |

## Returns

`boolean`

含任意 CJK 字符时为 `true`
