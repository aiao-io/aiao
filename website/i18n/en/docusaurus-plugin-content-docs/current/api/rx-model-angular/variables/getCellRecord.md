# getCellRecord

```ts
const getCellRecord: (args) => ColumnRecord | undefined;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:140

通过 VTable 回调参数安全获取当前行记录

## Parameters

| Parameter | Type                       | Description     |
| --------- | -------------------------- | --------------- |
| `args`    | `StylePropertyFunctionArg` | VTable 回调参数 |

## Returns

`ColumnRecord` \| `undefined`

当前行记录；无法获取时返回 undefined
