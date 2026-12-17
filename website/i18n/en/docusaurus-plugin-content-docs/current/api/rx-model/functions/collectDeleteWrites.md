# collectDeleteWrites()

```ts
function collectDeleteWrites(table, columns, nonClearableFields, cellClearable?): object;
```

Defined in: [rx-model/src/entity-table/vtable/table-clipboard.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-clipboard.ts#L356)

从选区收集 Delete/Backspace 需要清空的单元格写入列表。
跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）；不可写的布尔列也不进 boolCells，
免得没有写入却把开关刷成关。

## Parameters

| Parameter            | Type                             | Description                                             |
| -------------------- | -------------------------------- | ------------------------------------------------------- |
| `table`              | `ListTableAll`                   | 目标表格实例                                            |
| `columns`            | readonly `object`[]              | 列定义列表（读取字段名、单元格类型与列级只读标记）      |
| `nonClearableFields` | `ReadonlySet`&lt;`string`&gt;    | 禁止清空的字段名集合                                    |
| `cellClearable?`     | (`record`, `field`) => `boolean` | 业务层回调判断单元格是否可清空，返回 false 跳过该单元格 |

## Returns

`object`

writes — 需要写入的清空操作；boolCells — 需要刷新视觉状态的布尔列坐标

### boolCells

```ts
boolCells: object[];
```

### writes

```ts
writes: PendingWrite[];
```
