# parseCommaSeparatedInput()

```ts
function parseCommaSeparatedInput(text, fieldType): unknown[];
```

Defined in: [rx-model/src/query-builder/utils/value-input.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/value-input.ts#L96)

将逗号分隔的字符串解析为数组。
当 fieldType 为 'number' 时返回数字数组，否则返回字符串数组。

## Parameters

| Parameter   | Type     | Description                                        |
| ----------- | -------- | -------------------------------------------------- |
| `text`      | `string` | 逗号分隔的字符串                                   |
| `fieldType` | `string` | 字段类型；为 'number' 时各项解析为数字并过滤无效值 |

## Returns

`unknown`[]

解析后的数组（空白项被过滤）
