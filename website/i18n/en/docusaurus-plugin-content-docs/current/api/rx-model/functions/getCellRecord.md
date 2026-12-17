# getCellRecord()

```ts
function getCellRecord(args): ColumnRecord | undefined;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:581](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L581)

通过 VTable 回调参数安全获取当前行记录

## Parameters

| Parameter | Type                       | Description     |
| --------- | -------------------------- | --------------- |
| `args`    | `StylePropertyFunctionArg` | VTable 回调参数 |

## Returns

`ColumnRecord` \| `undefined`

当前行记录；无法获取时返回 undefined
