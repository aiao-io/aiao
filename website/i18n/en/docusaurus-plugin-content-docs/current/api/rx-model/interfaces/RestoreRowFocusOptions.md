# RestoreRowFocusOptions

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L18)

[EntityRowNavigator.restoreFocus](/api/rx-model/classes/EntityRowNavigator.md#restorefocus) 的选项。

## Properties

### removed? \{#removed\}

```ts
readonly removed?: boolean;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L23)

这条记录已确认删除：等它从列表消失后把焦点落到相邻行（最后一行被删时落到上一行，列表变空时落到列表本身）；
缺省时回到同一条记录所在的行，记录已不在列表里时回到列表本身。
