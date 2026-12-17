# canonicalize()

```ts
function canonicalize(value): string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:346](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L346)

与键序无关的 JSON 编码

## Parameters

| Parameter | Type      | Description                                  |
| --------- | --------- | -------------------------------------------- |
| `value`   | `unknown` | 任意可 JSON 化的值；`Date` 按 ISO 字符串编码 |

## Returns

`string`

对象键按 UTF-16 码元排序后的 JSON 文本

## Remarks

不用 `localeCompare`：它按运行环境的语言区域与 ICU 版本排序，大小写、标点、`aa`（丹麦语）的先后因地而异，
同一份规则换个环境就是另一个指纹，分区进度随之作废、整区快照重拉。
