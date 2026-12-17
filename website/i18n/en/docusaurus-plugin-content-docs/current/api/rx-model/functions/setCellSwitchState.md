# setCellSwitchState()

```ts
function setCellSwitchState(table, col, row, value): void;
```

Defined in: [rx-model/src/entity-table/vtable/vtable-compat.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/vtable-compat.ts#L27)

设置 switch/checkbox/radio 单元格视觉状态

## Parameters

| Parameter | Type           | Description  |
| --------- | -------------- | ------------ |
| `table`   | `ListTableAll` | 目标表格实例 |
| `col`     | `number`       | 列索引       |
| `row`     | `number`       | 行索引       |
| `value`   | `boolean`      | 目标布尔状态 |

## Returns

`void`
