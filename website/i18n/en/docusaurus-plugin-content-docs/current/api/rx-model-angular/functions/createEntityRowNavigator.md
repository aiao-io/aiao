# createEntityRowNavigator()

```ts
function createEntityRowNavigator(options): EntityRowNavigator;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:86

创建行级键盘入口。

## Parameters

| Parameter | Type                                                                                         | Description                  |
| --------- | -------------------------------------------------------------------------------------------- | ---------------------------- |
| `options` | [`EntityRowNavigatorOptions`](/api/rx-model-angular/interfaces/EntityRowNavigatorOptions.md) | 宿主、表格实例与行内操作回调 |

## Returns

[`EntityRowNavigator`](/api/rx-model-angular/classes/EntityRowNavigator.md)

行级键盘入口；记录或列变化时调用 [EntityRowNavigator.update](/api/rx-model-angular/classes/EntityRowNavigator.md#update)，卸载时调用 [EntityRowNavigator.destroy](/api/rx-model-angular/classes/EntityRowNavigator.md#destroy)
