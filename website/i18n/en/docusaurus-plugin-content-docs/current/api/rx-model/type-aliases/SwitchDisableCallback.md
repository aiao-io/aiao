# SwitchDisableCallback

```ts
type SwitchDisableCallback = (args) => boolean;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:592](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L592)

switch 禁用状态判断回调

## Parameters

| Parameter | Type                       | Description                           |
| --------- | -------------------------- | ------------------------------------- |
| `args`    | `StylePropertyFunctionArg` | VTable 回调参数（用于获取当前行记录） |

## Returns

`boolean`

true 表示禁用 switch
