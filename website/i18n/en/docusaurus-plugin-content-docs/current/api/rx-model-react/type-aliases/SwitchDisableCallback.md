# SwitchDisableCallback

```ts
type SwitchDisableCallback = (args) => boolean;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:147

switch 禁用状态判断回调

## Parameters

| Parameter | Type                       | Description                           |
| --------- | -------------------------- | ------------------------------------- |
| `args`    | `StylePropertyFunctionArg` | VTable 回调参数（用于获取当前行记录） |

## Returns

`boolean`

true 表示禁用 switch
