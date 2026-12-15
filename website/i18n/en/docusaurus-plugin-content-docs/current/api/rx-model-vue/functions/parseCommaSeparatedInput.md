# parseCommaSeparatedInput()

```ts
function parseCommaSeparatedInput(text, fieldType): unknown[];
```

Defined in: packages/rx-model/dist/query-builder/utils/value-input.d.ts:30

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
