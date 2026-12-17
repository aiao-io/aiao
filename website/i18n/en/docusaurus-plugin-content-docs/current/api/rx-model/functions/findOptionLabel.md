# findOptionLabel()

```ts
function findOptionLabel(options, selected, placeholder): string;
```

Defined in: [rx-model/src/query-builder/utils/popover-position.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/popover-position.ts#L57)

在弹出层选项列表中查找匹配项的 label。

## Parameters

| Parameter     | Type                | Description                                  |
| ------------- | ------------------- | -------------------------------------------- |
| `options`     | readonly `object`[] | 选项列表（value 为选中值、label 为显示文本） |
| `selected`    | `string`            | 当前选中的 value                             |
| `placeholder` | `string`            | 未找到匹配项时返回的占位文本                 |

## Returns

`string`

匹配项的 label；未找到时返回 placeholder
