# createEntityRowNavigator()

```ts
function createEntityRowNavigator(options): EntityRowNavigator;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:418](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L418)

创建行级键盘入口。

## Parameters

| Parameter | Type                                                                                 | Description                  |
| --------- | ------------------------------------------------------------------------------------ | ---------------------------- |
| `options` | [`EntityRowNavigatorOptions`](/api/rx-model/interfaces/EntityRowNavigatorOptions.md) | 宿主、表格实例与行内操作回调 |

## Returns

[`EntityRowNavigator`](/api/rx-model/classes/EntityRowNavigator.md)

行级键盘入口；记录或列变化时调用 [EntityRowNavigator.update](/api/rx-model/classes/EntityRowNavigator.md#update)，卸载时调用 [EntityRowNavigator.destroy](/api/rx-model/classes/EntityRowNavigator.md#destroy)
